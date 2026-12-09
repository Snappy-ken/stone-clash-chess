import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import { perft, chooseMove } from '../src/ai/engine.js';

/** A random number generator that gives the same numbers every run (so a test can't pass by luck). */
function seeded(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/** The engine's answer, played on a chess.js board (which throws if the move is illegal). */
function play(fen, options) {
  const choice = chooseMove(fen, { random: seeded(7), ...options });
  const chess = new Chess(fen);
  const move = chess.move({ from: choice.from, to: choice.to, promotion: choice.promotion ?? undefined });
  return { choice, move, chess };
}

describe('the chess brain: its moves (perft)', () => {
  // "Perft" counts every possible sequence of moves to a given depth. The right
  // totals for these positions are well known, and every rule - castling, en
  // passant, promotion, pins, checks - has to be exactly right to match them.
  it.each([
    ['the start', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902, 197281]],
    ['"Kiwipete": castling, pins, en passant', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
    ['an endgame full of checks and en passant', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
    ['promotions everywhere', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
  ])('%s', (name, fen, counts) => {
    counts.forEach((count, i) => expect(perft(fen, i + 1), `depth ${i + 1}`).toBe(count));
  });
});

describe('the chess brain: how it plays', () => {
  it('takes a queen left hanging - at every level', () => {
    const fen = 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3'; // 2...Qh4?? - the knight takes it
    for (const level of ['easy', 'medium', 'hard']) {
      const { move } = play(fen, { level, timeLimitMs: 400 });
      expect(move.san, level).toBe('Nxh4');
    }
  });

  it('finds a mate in one - at every level', () => {
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4'; // Qxf7#
    for (const level of ['easy', 'medium', 'hard']) {
      const { chess } = play(fen, { level, timeLimitMs: 400 });
      expect(chess.isCheckmate(), level).toBe(true);
    }
  });

  it('finds a mate in two (Medium and Hard)', () => {
    const fen = '7k/8/8/8/8/8/R7/1R4K1 w - - 0 1'; // the two rooks: 1.Rb7 (or Ra7) Kg8 2.Ra8# (or Rb8#)
    for (const level of ['medium', 'hard']) {
      const { chess } = play(fen, { level, timeLimitMs: 1000 });
      // Whatever Black answers, White has a mate next move:
      for (const reply of chess.moves()) {
        chess.move(reply);
        const mates = chess.moves().some((m) => {
          chess.move(m);
          const mate = chess.isCheckmate();
          chess.undo();
          return mate;
        });
        expect(mates, `${level}: after ${reply}`).toBe(true);
        chess.undo();
      }
    }
  });

  it('moves its queen out of danger', () => {
    const fen = 'rnbqkbnr/pp1ppppp/2p5/3Q4/8/8/PPPP1PPP/RNB1KBNR w KQkq - 0 3'; // the c6 pawn attacks the queen
    for (const level of ['medium', 'hard']) {
      const { choice } = play(fen, { level, timeLimitMs: 400 });
      expect(choice.from, level).toBe('d5');
    }
  });

  it('promotes a pawn to a queen', () => {
    const { choice } = play('8/4P1k1/8/8/8/8/8/K7 w - - 0 1', { level: 'medium' });
    expect(choice).toMatchObject({ from: 'e7', to: 'e8', promotion: 'q' });
  });

  it('plays Black too', () => {
    const { move } = play('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', { level: 'medium' });
    expect(move.color).toBe('b');
  });

  it('only ever plays legal moves, through whole games at every level', () => {
    const random = seeded(3);
    for (const level of ['easy', 'medium']) {
      const chess = new Chess();
      for (let ply = 0; ply < 24 && !chess.isGameOver(); ply++) {
        const choice = chooseMove(chess.fen(), { level, random, timeLimitMs: 300 });
        expect(() => chess.move({ from: choice.from, to: choice.to, promotion: choice.promotion ?? undefined })).not.toThrow();
      }
    }
  });

  it('varies its play: the same opening position does not always get the same answer', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const random = seeded(11);
    const answers = new Set();
    for (let i = 0; i < 12; i++) {
      const c = chooseMove(fen, { level: 'medium', random, timeLimitMs: 300 });
      answers.add(c.from + c.to);
    }
    expect(answers.size).toBeGreaterThan(1);
  });

  it('Easy is looser: it picks among many more moves than Medium', () => {
    // Medium keeps to moves within a whisker of its best; Easy allows moves up to
    // a pawn and a half worse - so over many tries it plays more different moves.
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    const random = seeded(5);
    const variety = (level) => {
      const answers = new Set();
      for (let i = 0; i < 15; i++) {
        const c = chooseMove(fen, { level, random, timeLimitMs: 300 });
        answers.add(c.from + c.to);
      }
      return answers.size;
    };
    expect(variety('easy')).toBeGreaterThan(variety('medium'));
  });

  it('when it is winning, it will not repeat an earlier position of the game (that could end in a draw)', () => {
    const fen = '8/8/3k4/8/8/8/3QK3/8 w - - 0 1'; // a queen up: it should be pressing on, never going round in circles
    const first = chooseMove(fen, { level: 'medium', random: seeded(2) });
    const chess = new Chess(fen);
    chess.move({ from: first.from, to: first.to });
    const repeated = chess.fen(); // the position its favourite move leads to...
    const again = chooseMove(fen, { level: 'medium', random: seeded(2), history: [repeated] }); // ...has been seen before
    expect(again.from + again.to).not.toBe(first.from + first.to);
    expect(again.score).toBeGreaterThan(500); // (and it still plays to win)
  });

  it('keeps to its time budget', () => {
    const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
    const start = Date.now();
    const choice = chooseMove(fen, { level: 'hard', timeLimitMs: 300 });
    expect(Date.now() - start).toBeLessThan(800);
    expect(choice.depth).toBeGreaterThanOrEqual(2);
  });

  it('has no move to give when the game is already over', () => {
    expect(chooseMove('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', { level: 'easy' })).toBeNull(); // mated
    expect(chooseMove('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', { level: 'easy' })).toBeNull(); // stalemate
  });
});
