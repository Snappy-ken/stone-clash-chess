import { describe, it, expect } from 'vitest';
import { GameController } from '../src/game/GameController.js';
import { Commands } from '../src/voice/commands.js';

const TWO_KNIGHTS = 'rnbqkbnr/pppppppp/8/8/8/5N2/PPP1PPPP/RNBQKB1R w KQkq - 0 1'; // Nb1 and Nf3 can both reach d2
const TWO_PAWNS_PROMOTE = '3r3k/2P1P3/8/8/8/8/8/K7 w - - 0 1'; // c7 and e7 can both take the rook on d8

function setup(fen) {
  const controller = new GameController(fen ? { fen } : {});
  const commands = new Commands(controller);
  return { controller, commands };
}

describe('Commands: typed moves', () => {
  it('a clear command plays the move', () => {
    const { controller, commands } = setup();
    const feedback = commands.submit('e4');
    expect(controller.history()).toEqual(['e4']);
    expect(feedback.kind).toBe('played');
    expect(feedback.text).toContain('e4');
  });

  it('nonsense or an impossible move plays nothing and says why', () => {
    const { controller, commands } = setup();
    expect(commands.submit('hello').kind).toBe('problem');
    const feedback = commands.submit('queen to e4');
    expect(feedback.kind).toBe('problem');
    expect(feedback.text).toMatch(/queen/);
    expect(controller.history()).toEqual([]);
  });

  it('an empty box does nothing', () => {
    const { controller, commands } = setup();
    expect(commands.submit('   ')).toBeNull();
    expect(controller.history()).toEqual([]);
  });
});

describe('Commands: asking which one', () => {
  it('asks which knight, then plays the one you name', () => {
    const { controller, commands } = setup(TWO_KNIGHTS);
    const question = commands.submit('knight to d2');
    expect(question.kind).toBe('question');
    expect(question.options).toEqual(['Knight on b1', 'Knight on f3']);
    expect(controller.history()).toEqual([]);

    expect(commands.submit('the one on f3').kind).toBe('played');
    expect(controller.history()).toEqual(['Nfd2']);
  });

  it('a click on a choice works too', () => {
    const { controller, commands } = setup(TWO_KNIGHTS);
    commands.submit('knight to d2');
    commands.choose(0);
    expect(controller.history()).toEqual(['Nbd2']);
  });

  it('one question can lead to the next: which pawn, then which promotion piece', () => {
    const { controller, commands } = setup(TWO_PAWNS_PROMOTE);
    expect(commands.submit('takes d8').options).toEqual(['Pawn on c7', 'Pawn on e7']);
    const next = commands.submit('e7');
    expect(next.kind).toBe('question');
    expect(next.options).toEqual(['Queen', 'Rook', 'Bishop', 'Knight']);
    commands.submit('knight');
    expect(controller.history()).toEqual(['exd8=N']);
  });

  it('a different command instead of an answer simply replaces the question', () => {
    const { controller, commands } = setup(TWO_KNIGHTS);
    commands.submit('knight to d2');
    commands.submit('e4');
    expect(controller.history()).toEqual(['e4']);
  });

  it('the question is dropped when the game moves on some other way', () => {
    const { controller, commands } = setup(TWO_KNIGHTS);
    commands.submit('knight to d2');
    controller.tryMove('h3'); // the 2D board
    expect(commands.feedback.kind).toBe('idle');
    controller.undo();
    commands.choose(0); // a stale button: nothing happens
    expect(controller.history()).toEqual([]);
  });
});

describe('Commands: the rules of the game still apply', () => {
  it('while a move is still playing in 3D, commands have to wait', () => {
    const { controller, commands } = setup();
    controller.setInputLocked(true);
    const feedback = commands.submit('e4');
    expect(feedback.kind).toBe('problem');
    expect(feedback.text).toMatch(/wait/i);
    expect(controller.history()).toEqual([]);
  });

  it('after checkmate there is nothing to play', () => {
    const { controller, commands } = setup();
    for (const san of ['f3', 'e5', 'g4', 'Qh4#']) controller.tryMove(san);
    const feedback = commands.submit('e4');
    expect(feedback.kind).toBe('problem');
    expect(feedback.text).toMatch(/over/i);
  });
});

describe('Commands: voice (several guesses at what was said)', () => {
  it('the first guess that makes a legal move wins', () => {
    const { controller, commands } = setup();
    const feedback = commands.submit(['night two have three', 'knight to f3', 'knight to f4']);
    expect(controller.history()).toEqual(['Nf3']);
    expect(feedback.heard).toBe('knight to f3');
  });

  it('when no guess works, the problem is about the best guess', () => {
    const { controller, commands } = setup();
    const feedback = commands.submit(['queen to e4', 'hello']);
    expect(feedback.kind).toBe('problem');
    expect(feedback.text).toMatch(/queen/);
    expect(feedback.heard).toBe('queen to e4');
    expect(controller.history()).toEqual([]);
  });
});

describe('online play', () => {
  it("says it's the opponent's turn instead of trying to read the move", () => {
    const game = new GameController();
    game.tryMove('e4');
    game.setMoveGate(() => "It's your opponent's turn.");
    const feedback = new Commands(game).submit('d4');
    expect(feedback.kind).toBe('problem');
    expect(feedback.text).toMatch(/opponent's turn/);
    expect(game.history()).toEqual(['e4']);
  });
});
