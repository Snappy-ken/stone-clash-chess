import { describe, it, expect } from 'vitest';
import { Room, RoomStore, makeRoomCode, ROOM_CODE_LETTERS } from '../server/rooms.js';

function room() {
  const r = new Room('TEST');
  r.join('white-token');
  r.join('black-token');
  return r;
}

describe('Room seats', () => {
  it('gives White to the first token, Black to the second, and makes everyone else a watcher', () => {
    const r = new Room('TEST');
    expect(r.join('a')).toBe('w');
    expect(r.join('b')).toBe('b');
    expect(r.join('c')).toBe(null);
  });

  it('gives a returning token its old seat back', () => {
    const r = room();
    expect(r.join('black-token')).toBe('b');
    expect(r.join('white-token')).toBe('w');
  });

  it('state() tells each token its seat and the whole game', () => {
    const r = room();
    r.move('white-token', { ply: 1, lan: 'e2e4' });
    expect(r.state('black-token')).toMatchObject({ type: 'state', seat: 'b', moves: ['e2e4'] });
    expect(r.state('someone')).toMatchObject({ seat: null });
  });
});

describe('Room moves', () => {
  it('accepts a legal move from the side to move', () => {
    const r = room();
    expect(r.move('white-token', { ply: 1, lan: 'e2e4' })).toMatchObject({ ok: true, move: { ply: 1, lan: 'e2e4' } });
    expect(r.move('black-token', { ply: 2, lan: 'e7e5' }).ok).toBe(true);
    expect(r.game.moves()).toEqual(['e2e4', 'e7e5']);
  });

  it("refuses a move from the wrong seat, a watcher, or out of turn", () => {
    const r = room();
    expect(r.move('black-token', { ply: 1, lan: 'e7e5' })).toMatchObject({ ok: false, reason: 'not-your-turn' });
    expect(r.move('watcher', { ply: 1, lan: 'e2e4' })).toMatchObject({ ok: false, reason: 'not-your-turn' });
    expect(r.game.moves()).toEqual([]);
  });

  it('refuses an illegal move', () => {
    const r = room();
    expect(r.move('white-token', { ply: 1, lan: 'e2e5' })).toMatchObject({ ok: false, reason: 'illegal' });
  });

  it('refuses a stale ply (the screens were out of step), so a move never counts twice', () => {
    const r = room();
    r.move('white-token', { ply: 1, lan: 'e2e4' });
    r.move('black-token', { ply: 2, lan: 'e7e5' });
    // White's screen missed something and still thinks this is move 1:
    expect(r.move('white-token', { ply: 1, lan: 'd2d4' })).toMatchObject({ ok: false, reason: 'out-of-step' });
    expect(r.game.moves()).toEqual(['e2e4', 'e7e5']);
  });

  it('handles promotion moves in LAN', () => {
    const r = new Room('P');
    r.join('w');
    r.join('b');
    // White's h-pawn takes its way up to h7, then takes the knight on g8 and promotes.
    const moves = ['h2h4', 'g7g5', 'h4g5', 'h7h6', 'g5h6', 'e7e6', 'h6h7', 'a7a6'];
    moves.forEach((lan, i) => r.move(i % 2 ? 'b' : 'w', { ply: i + 1, lan }));
    expect(r.game.moves()).toHaveLength(8);
    expect(r.move('w', { ply: 9, lan: 'h7g8q' })).toMatchObject({ ok: true, move: { lan: 'h7g8q' } });
  });
});

describe('Room requests (undo / new game)', () => {
  it('passes an undo request to the opponent, and undoes the last move when they allow it', () => {
    const r = room();
    r.move('white-token', { ply: 1, lan: 'e2e4' });
    expect(r.ask('white-token', 'undo')).toEqual({ ok: true, to: 'b' });
    expect(r.answer('black-token', 'undo', true)).toEqual({ ok: true, done: true });
    expect(r.game.moves()).toEqual([]);
  });

  it('a declined request changes nothing', () => {
    const r = room();
    r.move('white-token', { ply: 1, lan: 'e2e4' });
    r.ask('white-token', 'new');
    expect(r.answer('black-token', 'new', false)).toEqual({ ok: true, done: false });
    expect(r.game.moves()).toEqual(['e2e4']);
  });

  it('a new game starts over when allowed', () => {
    const r = room();
    r.move('white-token', { ply: 1, lan: 'e2e4' });
    r.ask('black-token', 'new');
    r.answer('white-token', 'new', true);
    expect(r.game.moves()).toEqual([]);
  });

  it("you can't answer your own request, watchers can't ask, and undo needs a move", () => {
    const r = room();
    expect(r.ask('white-token', 'undo')).toMatchObject({ ok: false });
    r.move('white-token', { ply: 1, lan: 'e2e4' });
    expect(r.ask('watcher', 'undo')).toMatchObject({ ok: false });
    r.ask('white-token', 'undo');
    expect(r.answer('white-token', 'undo', true)).toMatchObject({ ok: false });
    expect(r.answer('black-token', 'new', true)).toMatchObject({ ok: false }); // nobody asked for that
  });

  it('a move cancels a waiting request', () => {
    const r = room();
    r.move('white-token', { ply: 1, lan: 'e2e4' });
    r.ask('white-token', 'undo');
    r.move('black-token', { ply: 2, lan: 'e7e5' });
    expect(r.answer('black-token', 'undo', true)).toMatchObject({ ok: false });
    expect(r.game.moves()).toEqual(['e2e4', 'e7e5']);
  });
});

describe('room codes and the store', () => {
  it('makes 4-letter codes from easy-to-read letters', () => {
    const code = makeRoomCode();
    expect(code).toMatch(/^[A-Z0-9]{4}$/);
    for (const ch of code) expect(ROOM_CODE_LETTERS).toContain(ch);
    expect(ROOM_CODE_LETTERS).not.toMatch(/[01IO]/);
  });

  it('creates rooms with different codes and finds them (any case)', () => {
    const store = new RoomStore();
    const a = store.create();
    const b = store.create();
    expect(a.code).not.toBe(b.code);
    expect(store.get(a.code.toLowerCase())).toBe(a);
    expect(store.get('ZZZZZ')).toBe(null);
  });

  it('removes rooms that have been empty for 30 minutes', () => {
    const store = new RoomStore();
    const r = store.create(0);
    r.connected = 0;
    store.sweep(29 * 60_000);
    expect(store.get(r.code)).toBe(r);
    store.sweep(31 * 60_000);
    expect(store.get(r.code)).toBe(null);
  });

  it('keeps rooms that still have someone connected', () => {
    const store = new RoomStore();
    const r = store.create(0);
    r.connected = 1;
    store.sweep(60 * 60_000);
    expect(store.get(r.code)).toBe(r);
  });
});
