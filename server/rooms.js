/**
 * Rooms: the game logic of the online server, with no networking in it
 * (server/app.js does the sockets). That keeps it easy to test.
 *
 * A Room holds ONE real game - a GameController, the same class the browser
 * uses, so both sides follow exactly the same chess rules. Players are known
 * by a "token": a random string their browser makes once per room and keeps
 * in localStorage. The token is how a player who refreshes the page (or whose
 * Wi-Fi drops) gets their old seat back.
 */
import { randomInt } from 'node:crypto';
import { GameController, START_FEN } from '../src/game/GameController.js';

// No 0/O or 1/I: a code read out loud or typed from a phone must not be ambiguous.
export const ROOM_CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;
export const EMPTY_ROOM_MINUTES = 30;

export function makeRoomCode(rand = randomInt) {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ROOM_CODE_LETTERS[rand(ROOM_CODE_LETTERS.length)];
  return code;
}

export class Room {
  /** @param {string} code  @param {number} [now] */
  constructor(code, now = Date.now()) {
    this.code = code;
    this.game = new GameController(); // no storage: the server keeps the game in memory
    this.seats = { w: null, b: null }; // seat -> token
    this.request = null; // a waiting undo / new-game request: { what: 'undo' | 'new', from: 'w' | 'b' }
    this.connected = 0; // open sockets (app.js keeps this up to date)
    this.emptySince = now;
  }

  /** Sit a token down: its old seat, else the first free one, else watching (null). */
  join(token) {
    const old = this.seatOf(token);
    if (old) return old;
    for (const seat of ['w', 'b']) {
      if (!this.seats[seat]) {
        this.seats[seat] = token;
        return seat;
      }
    }
    return null;
  }

  /** 'w' / 'b' for a seated token, null for a watcher. */
  seatOf(token) {
    if (token && this.seats.w === token) return 'w';
    if (token && this.seats.b === token) return 'b';
    return null;
  }

  /** Who has a seat (taken = someone joined it; app.js adds who is online right now). */
  players() {
    return { w: Boolean(this.seats.w), b: Boolean(this.seats.b) };
  }

  /** Everything a browser needs to (re)build the game. */
  state(token) {
    return {
      type: 'state',
      room: this.code,
      seat: this.seatOf(token),
      startFen: START_FEN,
      moves: this.game.moves(),
      request: this.request,
    };
  }

  /**
   * A move from a browser: { ply, lan }. `ply` is the move's number (1 = White's
   * first move). If it doesn't match, the browser was out of step - maybe both
   * players clicked at once - so the move is refused instead of counted twice.
   * Returns { ok: true, move: { ply, lan } } or { ok: false, reason, message }.
   */
  move(token, { ply, lan } = {}) {
    const seat = this.seatOf(token);
    if (!seat || seat !== this.game.turn) {
      return { ok: false, reason: 'not-your-turn', message: "It isn't your turn." };
    }
    if (ply !== this.game.moves().length + 1) {
      return { ok: false, reason: 'out-of-step', message: 'The game was out of step - reloaded.' };
    }
    if (typeof lan !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(lan)) {
      return { ok: false, reason: 'illegal', message: 'That move makes no sense.' };
    }
    const result = this.game.tryMove({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] });
    if (!result.ok) return { ok: false, reason: 'illegal', message: result.message };
    this.request = null; // a move answers any waiting "undo?" / "new game?" with "never mind"
    return { ok: true, move: { ply, lan: result.move.lan } };
  }

  /** A player asks for 'undo' or 'new'. Returns { ok: true, to: seat that must answer }. */
  ask(token, what) {
    const seat = this.seatOf(token);
    if (!seat) return { ok: false, message: 'Watchers can only watch.' };
    if (what !== 'undo' && what !== 'new') return { ok: false, message: 'Unknown request.' };
    if (what === 'undo' && this.game.moves().length === 0) return { ok: false, message: 'There is nothing to undo.' };
    this.request = { what, from: seat };
    return { ok: true, to: other(seat) };
  }

  /** The opponent answers. Returns { ok: true, done } - done = the game changed. */
  answer(token, what, yes) {
    const seat = this.seatOf(token);
    const req = this.request;
    if (!seat || !req || req.what !== what || req.from === seat) {
      return { ok: false, message: 'There is no request to answer.' };
    }
    this.request = null;
    if (!yes) return { ok: true, done: false };
    if (what === 'undo') this.game.undo();
    else this.game.newGame();
    return { ok: true, done: true };
  }
}

export class RoomStore {
  #rooms = new Map();

  create(now = Date.now()) {
    let code;
    do code = makeRoomCode();
    while (this.#rooms.has(code));
    const room = new Room(code, now);
    this.#rooms.set(code, room);
    return room;
  }

  get(code) {
    return this.#rooms.get(String(code ?? '').toUpperCase()) ?? null;
  }

  get size() {
    return this.#rooms.size;
  }

  /** Forget rooms nobody has been connected to for EMPTY_ROOM_MINUTES. */
  sweep(now = Date.now()) {
    for (const [code, room] of this.#rooms) {
      if (room.connected === 0 && now - room.emptySince > EMPTY_ROOM_MINUTES * 60_000) this.#rooms.delete(code);
    }
  }
}

const other = (seat) => (seat === 'w' ? 'b' : 'w');
