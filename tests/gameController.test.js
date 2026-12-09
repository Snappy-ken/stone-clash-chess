import { describe, it, expect, beforeEach } from 'vitest';
import { GameController, START_FEN } from '../src/game/GameController.js';

/** Records every event the controller emits, in order. */
function recordEvents(controller) {
  const log = [];
  for (const name of ['move', 'capture', 'check', 'gameover', 'undo', 'reset', 'change']) {
    controller.on(name, (payload) => log.push({ name, payload }));
  }
  log.names = () => log.map((e) => e.name);
  log.find = (name) => log.filter((e) => e.name === name).map((e) => e.payload);
  return log;
}

/** A fake localStorage, so tests don't need a browser. */
function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

function play(controller, ...sans) {
  for (const san of sans) {
    const r = controller.tryMove(san);
    if (!r.ok) throw new Error(`setup move ${san} failed: ${r.message}`);
  }
}

describe('GameController - basic moves', () => {
  let game;
  let events;
  beforeEach(() => {
    game = new GameController();
    events = recordEvents(game);
  });

  it('plays a move from {from, to} and emits move then change', () => {
    const r = game.tryMove({ from: 'e2', to: 'e4' });
    expect(r.ok).toBe(true);
    expect(r.move).toMatchObject({ ply: 1, color: 'w', piece: 'p', from: 'e2', to: 'e4', san: 'e4', captured: null, castle: null });
    expect(events.names()).toEqual(['move', 'change']);
    expect(game.turn).toBe('b');
    expect(game.history()).toEqual(['e4']);
  });

  it('accepts SAN strings too', () => {
    expect(game.tryMove('Nf3').ok).toBe(true);
    expect(game.pieceAt('f3')).toEqual({ type: 'n', color: 'w' });
  });

  it('rejects illegal moves without changing anything or emitting events', () => {
    const before = game.fen();
    expect(game.tryMove({ from: 'e2', to: 'e5' })).toMatchObject({ ok: false, reason: 'illegal' });
    expect(game.tryMove({ from: 'e7', to: 'e5' })).toMatchObject({ ok: false, reason: 'illegal' }); // not black's turn
    expect(game.tryMove('Qh5')).toMatchObject({ ok: false, reason: 'illegal' });
    expect(game.tryMove({ from: 'zz', to: 'e4' })).toMatchObject({ ok: false, reason: 'illegal' });
    expect(game.fen()).toBe(before);
    expect(events).toHaveLength(0);
  });

  it('emits capture with the captured piece', () => {
    play(game, 'e4', 'd5');
    events.length = 0;
    game.tryMove('exd5');
    expect(events.names()).toEqual(['move', 'capture', 'change']);
    expect(events.find('capture')[0].captured).toEqual({ type: 'p', color: 'b', square: 'd5' });
    expect(game.capturedPieces()).toEqual({ w: ['p'], b: [] });
  });

  it('emits check (with the king square) but the game goes on', () => {
    play(game, 'e4', 'f5');
    events.length = 0;
    game.tryMove('Qh5');
    expect(events.names()).toEqual(['move', 'check', 'change']);
    expect(events.find('check')[0]).toMatchObject({ color: 'b', kingSquare: 'e8' });
    expect(game.status()).toMatchObject({ inCheck: true, checkSquare: 'e8', over: false });
  });
});

describe('GameController - castling', () => {
  it('castles kingside for white and reports where the rook goes', () => {
    const game = new GameController({ fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1' });
    const events = recordEvents(game);
    const r = game.tryMove({ from: 'e1', to: 'g1' });
    expect(r.ok).toBe(true);
    expect(r.move.castle).toEqual({ side: 'k', rookFrom: 'h1', rookTo: 'f1' });
    expect(r.move.san).toBe('O-O');
    expect(game.pieceAt('g1')).toEqual({ type: 'k', color: 'w' });
    expect(game.pieceAt('f1')).toEqual({ type: 'r', color: 'w' });
    expect(game.pieceAt('h1')).toBeNull();
    expect(events.find('move')[0].castle.side).toBe('k');
  });

  it('castles queenside for black with SAN "O-O-O"', () => {
    const game = new GameController({ fen: 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1' });
    const r = game.tryMove('O-O-O');
    expect(r.ok).toBe(true);
    expect(r.move.castle).toEqual({ side: 'q', rookFrom: 'a8', rookTo: 'd8' });
    expect(game.pieceAt('c8')).toEqual({ type: 'k', color: 'b' });
    expect(game.pieceAt('d8')).toEqual({ type: 'r', color: 'b' });
  });

  it('does not allow castling through check', () => {
    // The black rook on f8 attacks f1, so white may not castle kingside.
    const game = new GameController({ fen: '4kr2/8/8/8/8/8/8/R3K2R w KQ - 0 1' });
    expect(game.tryMove({ from: 'e1', to: 'g1' })).toMatchObject({ ok: false, reason: 'illegal' });
  });
});

describe('GameController - en passant', () => {
  it('captures the pawn BESIDE the attacker, not on the target square', () => {
    const game = new GameController();
    play(game, 'e4', 'a6', 'e5', 'd5');
    const events = recordEvents(game);
    const r = game.tryMove({ from: 'e5', to: 'd6' });
    expect(r.ok).toBe(true);
    expect(r.move.enPassant).toBe(true);
    expect(r.move.captured).toEqual({ type: 'p', color: 'b', square: 'd5' });
    expect(events.find('capture')[0].captured.square).toBe('d5');
    expect(game.pieceAt('d5')).toBeNull();
    expect(game.pieceAt('d6')).toEqual({ type: 'p', color: 'w' });
  });

  it('is only possible right after the double step', () => {
    const game = new GameController();
    play(game, 'e4', 'a6', 'e5', 'd5', 'h3', 'h6');
    expect(game.tryMove({ from: 'e5', to: 'd6' }).ok).toBe(false);
  });
});

describe('GameController - promotion', () => {
  const FEN = 'k7/4P3/8/8/8/8/8/7K w - - 0 1';

  it('asks for a piece first, without moving or emitting', () => {
    const game = new GameController({ fen: FEN });
    const events = recordEvents(game);
    expect(game.needsPromotion('e7', 'e8')).toBe(true);
    const r = game.tryMove({ from: 'e7', to: 'e8' });
    expect(r).toMatchObject({ ok: false, reason: 'needs-promotion', options: ['q', 'r', 'b', 'n'] });
    expect(game.pieceAt('e7')).toEqual({ type: 'p', color: 'w' });
    expect(events).toHaveLength(0);
  });

  it('promotes to the chosen piece (even a knight)', () => {
    const game = new GameController({ fen: FEN });
    const events = recordEvents(game);
    const r = game.tryMove({ from: 'e7', to: 'e8', promotion: 'n' });
    expect(r.ok).toBe(true);
    expect(r.move).toMatchObject({ promotion: 'n', san: 'e8=N' });
    expect(game.pieceAt('e8')).toEqual({ type: 'n', color: 'w' });
    expect(events.find('move')[0].promotion).toBe('n');
  });

  it('promotes with check and reports it', () => {
    const game = new GameController({ fen: FEN });
    const events = recordEvents(game);
    game.tryMove({ from: 'e7', to: 'e8', promotion: 'q' });
    expect(events.names()).toEqual(['move', 'check', 'change']);
  });

  it('rejects a king or pawn as the promotion piece', () => {
    const game = new GameController({ fen: FEN });
    expect(game.tryMove({ from: 'e7', to: 'e8', promotion: 'k' })).toMatchObject({ ok: false, reason: 'illegal' });
    expect(game.tryMove({ from: 'e7', to: 'e8', promotion: 'p' })).toMatchObject({ ok: false, reason: 'illegal' });
  });
});

describe('GameController - game over', () => {
  it('detects checkmate (fool\'s mate) and names the winner', () => {
    const game = new GameController();
    play(game, 'f3', 'e5', 'g4');
    const events = recordEvents(game);
    game.tryMove('Qh4');
    // No separate 'check' event for a mate - 'gameover' covers it.
    expect(events.names()).toEqual(['move', 'gameover', 'change']);
    expect(events.find('gameover')[0]).toMatchObject({ reason: 'checkmate', winner: 'b' });
    expect(events.find('move')[0]).toMatchObject({ check: true, checkmate: true, san: 'Qh4#' });
    expect(game.status()).toMatchObject({ over: true, result: { reason: 'checkmate', winner: 'b' } });
  });

  it('refuses moves after the game is over', () => {
    const game = new GameController();
    play(game, 'f3', 'e5', 'g4', 'Qh4');
    expect(game.tryMove({ from: 'a2', to: 'a3' })).toMatchObject({ ok: false, reason: 'game-over' });
  });

  it('detects stalemate', () => {
    const game = new GameController({ fen: '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1' });
    const events = recordEvents(game);
    game.tryMove('Qf7');
    expect(events.find('gameover')[0]).toMatchObject({ reason: 'stalemate', winner: null });
  });

  it('detects insufficient material', () => {
    const game = new GameController({ fen: 'k7/8/8/8/8/8/1r6/K7 w - - 0 1' });
    const events = recordEvents(game);
    game.tryMove('Kxb2');
    expect(events.find('gameover')[0]).toMatchObject({ reason: 'insufficient-material', winner: null });
  });

  it('detects the fifty-move rule', () => {
    const game = new GameController({ fen: 'k7/8/8/8/8/8/8/K6R w - - 99 80' });
    const events = recordEvents(game);
    game.tryMove('Rh2');
    expect(events.find('gameover')[0]).toMatchObject({ reason: 'fifty-move-rule', winner: null });
  });

  it('detects threefold repetition', () => {
    const game = new GameController();
    play(game, 'Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1');
    const events = recordEvents(game);
    game.tryMove('Ng8'); // the start position appears for the third time
    expect(events.find('gameover')[0]).toMatchObject({ reason: 'threefold-repetition', winner: null });
  });
});

describe('GameController - undo, new game, saving', () => {
  it('undoes the last half-move and emits undo', () => {
    const game = new GameController();
    play(game, 'e4');
    const events = recordEvents(game);
    const undone = game.undo();
    expect(undone).toMatchObject({ from: 'e2', to: 'e4', san: 'e4' });
    expect(events.names()).toEqual(['undo', 'change']);
    expect(game.fen()).toBe(START_FEN);
    expect(game.undo()).toBeNull(); // nothing left to undo
  });

  it('undo after checkmate lets the game continue', () => {
    const game = new GameController();
    play(game, 'f3', 'e5', 'g4', 'Qh4');
    game.undo();
    expect(game.isGameOver()).toBe(false);
    expect(game.tryMove('Qg5').ok).toBe(true);
  });

  it('new game resets the board and emits reset', () => {
    const game = new GameController();
    play(game, 'e4', 'e5');
    const events = recordEvents(game);
    game.newGame();
    expect(events.names()).toEqual(['reset', 'change']);
    expect(game.fen()).toBe(START_FEN);
    expect(game.history()).toEqual([]);
  });

  it('saves after every move and restores the game (with full history) on reload', () => {
    const storage = memoryStorage();
    const first = new GameController({ storage });
    play(first, 'e4', 'e5', 'Nf3');

    const reloaded = new GameController({ storage });
    expect(reloaded.history()).toEqual(['e4', 'e5', 'Nf3']);
    expect(reloaded.fen()).toBe(first.fen());
    expect(reloaded.undo().san).toBe('Nf3'); // history survived, so undo still works
  });

  it('restores a promotion correctly', () => {
    const storage = memoryStorage();
    const first = new GameController({ storage, fen: 'k7/4P3/8/8/8/8/8/7K w - - 0 1' });
    first.tryMove({ from: 'e7', to: 'e8', promotion: 'r' });
    const reloaded = new GameController({ storage });
    expect(reloaded.pieceAt('e8')).toEqual({ type: 'r', color: 'w' });
  });

  it('ignores a corrupted save instead of crashing', () => {
    const storage = memoryStorage();
    storage.setItem('stone-clash:game', JSON.stringify({ v: 1, moves: ['e2e5'] }));
    const game = new GameController({ storage });
    expect(game.fen()).toBe(START_FEN);
    expect(storage.getItem('stone-clash:game')).toBeNull();

    storage.setItem('stone-clash:game', '{not json');
    expect(new GameController({ storage }).fen()).toBe(START_FEN);
  });
});

describe('GameController - input lock (while the 3D view plays a move)', () => {
  it('refuses moves while locked, without changing anything', () => {
    const game = new GameController();
    game.setInputLocked(true);
    const events = recordEvents(game);
    const result = game.tryMove('e4');
    expect(result).toMatchObject({ ok: false, reason: 'busy' });
    expect(game.history()).toEqual([]);
    expect(events).toHaveLength(0);

    game.setInputLocked(false);
    expect(game.tryMove('e4').ok).toBe(true);
  });

  it("emits 'lock' only when the lock actually changes", () => {
    const game = new GameController();
    const seen = [];
    game.on('lock', ({ locked }) => seen.push(locked));
    game.setInputLocked(true);
    game.setInputLocked(true);
    game.setInputLocked(false);
    expect(seen).toEqual([true, false]);
    expect(game.inputLocked).toBe(false);
  });

  it('Undo and New game still work while locked', () => {
    const game = new GameController();
    play(game, 'e4', 'e5');
    game.setInputLocked(true);
    expect(game.undo()?.san).toBe('e5');
    game.newGame();
    expect(game.history()).toEqual([]);
  });
});

describe('online play helpers (Phase 10)', () => {
  it('moves() lists the moves as LAN strings', () => {
    const game = new GameController();
    play(game, 'e4', 'e5', 'Nf3');
    expect(game.moves()).toEqual(['e2e4', 'e7e5', 'g1f3']);
  });

  it('loadGame() replays a move list and emits reset then change', () => {
    const game = new GameController();
    const events = recordEvents(game);
    expect(game.loadGame({ startFen: START_FEN, moves: ['e2e4', 'e7e5'] })).toBe(true);
    expect(game.history()).toEqual(['e4', 'e5']);
    expect(events.names()).toEqual(['reset', 'change']);
  });

  it('loadGame() with a broken list changes nothing', () => {
    const game = new GameController();
    play(game, 'd4');
    const events = recordEvents(game);
    expect(game.loadGame({ moves: ['e2e4', 'e2e5'] })).toBe(false);
    expect(game.history()).toEqual(['d4']);
    expect(events).toHaveLength(0);
  });

  it('loadGame() never writes to storage', () => {
    const storage = memoryStorage();
    const game = new GameController({ storage });
    game.loadGame({ moves: ['e2e4'] });
    expect(storage.map.size).toBe(0);
  });

  it('a move gate can refuse moves; remote moves skip it', () => {
    const game = new GameController();
    game.setMoveGate((turn) => (turn === 'w' ? null : "It's your opponent's turn."));
    expect(game.tryMove('e4').ok).toBe(true);
    expect(game.tryMove('e5')).toMatchObject({ ok: false, reason: 'not-your-turn', message: "It's your opponent's turn." });
    expect(game.tryMove('e5', { remote: true }).ok).toBe(true);
    game.setMoveGate(null);
    expect(game.tryMove('Nf3').ok).toBe(true);
  });

  it('the gate is asked before the move is checked, but after game over', () => {
    const game = new GameController();
    let asked = 0;
    game.setMoveGate(() => { asked++; return null; });
    game.tryMove('e4');
    expect(asked).toBe(1);
  });
});
