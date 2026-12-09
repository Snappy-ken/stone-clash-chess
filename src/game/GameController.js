import { Chess } from 'chess.js';
import { Emitter } from './Emitter.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const COLOR_NAMES = { w: 'White', b: 'Black' };
export const PROMOTION_CHOICES = ['q', 'r', 'b', 'n'];

const SAVE_VERSION = 1;

/**
 * GameController: the single owner of the game state.
 *
 * - chess.js does the rules (legal moves, check, mate, draws, SAN).
 * - Every input method (2D board, voice, typed commands) calls tryMove(...).
 * - Everything else (2D board, 3D scene, sound) only LISTENS to events:
 *
 *   'move'     (MoveInfo)                        after every move
 *   'capture'  ({ move, captured })              after a move that captured something
 *   'check'    ({ color, kingSquare, move })     the side to move is in check (but not mated)
 *   'gameover' ({ reason, winner, move })        checkmate or a draw
 *   'undo'     ({ move })                        a move was taken back
 *   'reset'    ({ reason: 'new' })               a new game started
 *   'change'   (status())                        after ANY of the above - handy for redrawing UI
 *   'lock'     ({ locked })                      move input was locked / unlocked (see setInputLocked)
 *
 * MoveInfo is a plain object (not a chess.js class), so it is easy to log,
 * test, and later send over the network:
 *   { ply, color, piece, from, to, san, lan, promotion,
 *     captured: { type, color, square } | null,   // square differs from `to` for en passant
 *     castle: { side, rookFrom, rookTo } | null,
 *     enPassant, check, checkmate, fenBefore, fenAfter }
 */
export class GameController extends Emitter {
  #chess;
  #startFen;
  #storage;
  #storageKey;
  #inputLocked = false;
  #moveGate = null; // online play: says whose moves this screen may make (see setMoveGate)

  /**
   * @param {object} [options]
   * @param {string} [options.fen]        start position (tests use this; the app uses the normal start)
   * @param {Storage|null} [options.storage]  something with getItem/setItem/removeItem (e.g. localStorage)
   * @param {string} [options.storageKey]
   */
  constructor({ fen = START_FEN, storage = null, storageKey = 'stone-clash:game' } = {}) {
    super();
    this.#storage = storage;
    this.#storageKey = storageKey;
    this.#startFen = fen;
    this.#chess = new Chess(fen);
    if (storage) this.#restore();
  }

  // ---------------------------------------------------------------- reading state

  get turn() {
    return this.#chess.turn();
  }

  fen() {
    return this.#chess.fen();
  }

  /** The piece on a square, e.g. pieceAt('e1') -> { type: 'k', color: 'w' }, or null. */
  pieceAt(square) {
    return this.#chess.get(square) ?? null;
  }

  /** SAN list of all moves so far, e.g. ['e4', 'e5', 'Nf3']. */
  history() {
    return this.#chess.history();
  }

  /** All moves so far in LAN, e.g. ['e2e4', 'e7e5', 'e7e8q']. Online play sends these. */
  moves() {
    return this.#chess.history({ verbose: true }).map((m) => m.lan);
  }

  /** Every legal move for the side to move (chess.js verbose moves). The voice/text parser uses this. */
  legalMoves() {
    return this.#chess.moves({ verbose: true });
  }

  /** Legal moves of the piece on `square` as simple objects: { from, to, san, isCapture, promotion }. */
  legalMovesFrom(square) {
    let moves = [];
    try {
      moves = this.#chess.moves({ square, verbose: true });
    } catch {
      return [];
    }
    return moves.map((m) => ({
      from: m.from,
      to: m.to,
      san: m.san,
      isCapture: m.isCapture(),
      promotion: m.promotion ?? null,
    }));
  }

  /** True if moving from -> to is a pawn promotion (so the UI must ask Q/R/B/N first). */
  needsPromotion(from, to) {
    return this.legalMovesFrom(from).some((m) => m.to === to && m.promotion);
  }

  /** The last move played, as { from, to }, or null. Used for highlighting. */
  lastMove() {
    const all = this.#chess.history({ verbose: true });
    const last = all[all.length - 1];
    return last ? { from: last.from, to: last.to } : null;
  }

  /** Pieces each side has captured: { w: ['p','n'], b: ['q'] } (w = taken BY white). */
  capturedPieces() {
    const result = { w: [], b: [] };
    for (const m of this.#chess.history({ verbose: true })) {
      if (m.captured) result[m.color].push(m.captured);
    }
    return result;
  }

  /** null while the game is running, otherwise { reason, winner } (winner is null for draws). */
  result() {
    const c = this.#chess;
    // Checkmate is checked first: a mate on the 100th half-move still wins.
    if (c.isCheckmate()) return { reason: 'checkmate', winner: c.turn() === 'w' ? 'b' : 'w' };
    if (c.isStalemate()) return { reason: 'stalemate', winner: null };
    if (c.isInsufficientMaterial()) return { reason: 'insufficient-material', winner: null };
    if (c.isThreefoldRepetition()) return { reason: 'threefold-repetition', winner: null };
    if (c.isDrawByFiftyMoves()) return { reason: 'fifty-move-rule', winner: null };
    return null;
  }

  isGameOver() {
    return this.result() !== null;
  }

  /** A snapshot of everything the UI needs to draw itself. */
  status() {
    const inCheck = this.#chess.inCheck();
    const result = this.result();
    return {
      turn: this.turn,
      fen: this.fen(),
      ply: this.#chess.history().length,
      inCheck,
      checkSquare: inCheck ? this.#kingSquare(this.turn) : null,
      over: result !== null,
      result,
      lastMove: this.lastMove(),
    };
  }

  /** Online play: why this screen can't move right now (the move gate's message), or null. */
  moveBlocked() {
    return this.#moveGate?.(this.turn) ?? null;
  }

  // ---------------------------------------------------------------- changing state

  /**
   * Input lock. While the 3D view plays a move, the next move has to wait:
   * tryMove() refuses with reason 'busy'. Because every input method (2D board,
   * voice, typed commands) goes through tryMove(), one lock here covers them all.
   * Undo and New game still work while locked.
   */
  setInputLocked(locked) {
    const value = Boolean(locked);
    if (value === this.#inputLocked) return;
    this.#inputLocked = value;
    this.emit('lock', { locked: value });
  }

  get inputLocked() {
    return this.#inputLocked;
  }

  /**
   * Online play: a function that is asked before every move made ON THIS SCREEN.
   * It gets the side to move ('w' / 'b') and returns null to allow the move, or a
   * message to refuse it (reason 'not-your-turn'). Moves that came from the
   * other player over the network pass { remote: true } to tryMove and skip it.
   * setMoveGate(null) removes it (local play).
   */
  setMoveGate(gate) {
    this.#moveGate = typeof gate === 'function' ? gate : null;
  }

  /**
   * The ONE way to make a move. Accepts either
   *   - an object: { from: 'e2', to: 'e4', promotion?: 'q' }
   *   - a SAN string: 'Nf3', 'exd5', 'O-O', 'e8=Q'
   *
   * Returns { ok: true, move: MoveInfo } or { ok: false, reason, message }.
   * reason is one of: 'game-over' | 'not-your-turn' | 'busy' | 'illegal' | 'needs-promotion'.
   * Illegal moves never change the game - they just return ok: false.
   * options.remote: the move came from the other player online (skips the move gate).
   */
  tryMove(input, { remote = false } = {}) {
    if (this.isGameOver()) {
      return fail('game-over', 'The game is over. Start a new game to play again.');
    }
    if (!remote && this.#moveGate) {
      const refusal = this.#moveGate(this.turn);
      if (refusal) return fail('not-your-turn', refusal);
    }
    if (this.#inputLocked) {
      return fail('busy', 'Wait for the move to finish (or press Skip).');
    }

    let move;
    if (typeof input === 'string') {
      try {
        move = this.#chess.move(input.trim());
      } catch {
        return fail('illegal', `"${input}" isn't a legal move right now.`);
      }
    } else {
      const { from, to, promotion } = input ?? {};
      const candidates = this.legalMovesFrom(from).filter((m) => m.to === to);
      if (candidates.length === 0) {
        return fail('illegal', `${from ?? '?'} to ${to ?? '?'} isn't a legal move right now.`);
      }
      const isPromotion = candidates.some((m) => m.promotion);
      if (isPromotion && !promotion) {
        return { ok: false, reason: 'needs-promotion', from, to, options: PROMOTION_CHOICES, message: 'Choose a piece to promote to.' };
      }
      const promo = isPromotion ? String(promotion).toLowerCase() : undefined;
      if (isPromotion && !PROMOTION_CHOICES.includes(promo)) {
        return fail('illegal', `A pawn can't promote to "${promotion}".`);
      }
      move = this.#chess.move({ from, to, promotion: promo });
    }

    const info = describeMove(move, this.#chess.history().length);
    this.#save();

    // Events go out in a fixed order: move -> capture -> check -> gameover -> change.
    this.emit('move', info);
    if (info.captured) this.emit('capture', { move: info, captured: info.captured });
    const result = this.result();
    if (this.#chess.inCheck() && !this.#chess.isCheckmate()) {
      this.emit('check', { color: this.turn, kingSquare: this.#kingSquare(this.turn), move: info });
    }
    if (result) this.emit('gameover', { ...result, move: info });
    this.emit('change', this.status());

    return { ok: true, move: info };
  }

  /** Take back the last half-move. Returns the undone MoveInfo, or null if there was nothing to undo. */
  undo() {
    const ply = this.#chess.history().length;
    const undone = this.#chess.undo();
    if (!undone) return null;
    const info = describeMove(undone, ply);
    this.#save();
    this.emit('undo', { move: info });
    this.emit('change', this.status());
    return info;
  }

  /** Start over from the normal starting position. */
  newGame() {
    this.#startFen = START_FEN;
    this.#chess = new Chess(START_FEN);
    this.#save();
    this.emit('reset', { reason: 'new' });
    this.emit('change', this.status());
  }

  /**
   * Replace the whole game with a list of LAN moves (online play: the server's
   * copy of the game is the real one). Returns false - and changes nothing - if
   * the list isn't a legal game. Never saves: an online game must not
   * overwrite the local saved game.
   */
  loadGame({ startFen = START_FEN, moves = [] } = {}) {
    let chess;
    try {
      chess = replay(startFen, moves);
    } catch {
      return false;
    }
    this.#chess = chess;
    this.#startFen = startFen;
    this.emit('reset', { reason: 'load' });
    this.emit('change', this.status());
    return true;
  }

  // ---------------------------------------------------------------- saving

  /*
   * We save the LIST OF MOVES, not just the current FEN. Replaying the moves on
   * load rebuilds chess.js's full history, which keeps Undo and the
   * threefold-repetition rule working after a page refresh.
   */
  #save() {
    if (!this.#storage) return;
    const data = {
      v: SAVE_VERSION,
      startFen: this.#startFen,
      moves: this.#chess.history({ verbose: true }).map((m) => m.lan), // e.g. 'e2e4', 'e7e8q'
    };
    try {
      this.#storage.setItem(this.#storageKey, JSON.stringify(data));
    } catch {
      // Storage full or blocked (private mode) - the game still works, it just won't survive a refresh.
    }
  }

  #restore() {
    let data;
    try {
      data = JSON.parse(this.#storage.getItem(this.#storageKey) ?? 'null');
    } catch {
      data = null;
    }
    if (!data || data.v !== SAVE_VERSION || !Array.isArray(data.moves)) return;

    try {
      this.#chess = replay(data.startFen ?? START_FEN, data.moves); // throws if corrupt
      this.#startFen = data.startFen ?? START_FEN;
    } catch {
      // A broken save should never break the app: forget it and start fresh.
      try {
        this.#storage.removeItem(this.#storageKey);
      } catch { /* ignore */ }
    }
  }

  #kingSquare(color) {
    return this.#chess.findPiece({ type: 'k', color })[0] ?? null;
  }
}

// ---------------------------------------------------------------- helpers

/** A chess.js game built from a start FEN and LAN moves like 'e2e4' / 'e7e8q'. Throws on an illegal move. */
function replay(startFen, moves) {
  const chess = new Chess(startFen);
  for (const lan of moves) {
    chess.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] });
  }
  return chess;
}

function fail(reason, message) {
  return { ok: false, reason, message };
}

/** Turn a chess.js Move into our plain MoveInfo object (see the class comment). */
function describeMove(m, ply) {
  const enemy = m.color === 'w' ? 'b' : 'w';
  const rank = m.from[1];

  let captured = null;
  if (m.captured) {
    // En passant: the captured pawn is NOT on the target square, it is beside the
    // attacker - same file as `to`, same rank as `from`.
    const square = m.isEnPassant() ? m.to[0] + m.from[1] : m.to;
    captured = { type: m.captured, color: enemy, square };
  }

  let castle = null;
  if (m.isKingsideCastle()) castle = { side: 'k', rookFrom: 'h' + rank, rookTo: 'f' + rank };
  if (m.isQueensideCastle()) castle = { side: 'q', rookFrom: 'a' + rank, rookTo: 'd' + rank };

  return {
    ply,
    color: m.color,
    piece: m.piece,
    from: m.from,
    to: m.to,
    san: m.san,
    lan: m.lan,
    promotion: m.promotion ?? null,
    captured,
    castle,
    enPassant: m.isEnPassant(),
    check: /[+#]$/.test(m.san),
    checkmate: m.san.endsWith('#'),
    fenBefore: m.before,
    fenAfter: m.after,
  };
}
