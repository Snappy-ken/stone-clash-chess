import { describe, it, expect, vi } from 'vitest';
import { GameController } from '../src/game/GameController.js';
import { ComputerPlayer } from '../src/ai/ComputerPlayer.js';

/** A pretend brain: each think() waits until the test answers it. */
function fakeBrain() {
  const brain = {
    asked: [], // { request, answer(move) }
    think(request) {
      return new Promise((resolve) => brain.asked.push({ request, answer: resolve }));
    },
    cancel: vi.fn(),
    /** Answer the latest question with that position's first legal move (or the move given). */
    answer(move) {
      const { request, answer } = brain.asked.at(-1);
      answer(move ?? firstMove(request.fen));
    },
  };
  return brain;
}
const firstMove = (fen) => {
  const m = new GameController({ fen }).legalMoves()[0];
  return { from: m.from, to: m.to, promotion: m.promotion ?? null };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({ color = 'b', level = 'medium', fen } = {}) {
  const controller = new GameController(fen ? { fen } : {});
  const brain = fakeBrain();
  const waits = [];
  const computer = new ComputerPlayer({ controller, brain, wait: (ms) => (waits.push(ms), Promise.resolve()) });
  computer.configure({ on: true, color, level });
  return { controller, brain, computer, waits };
}

describe('the computer player', () => {
  it('answers your move on its turn - and only then', async () => {
    const { controller, brain } = setup({ color: 'b' });
    await settle();
    expect(brain.asked).toHaveLength(0); // White (you) to move: it waits
    controller.tryMove('e4');
    await settle();
    expect(brain.asked).toHaveLength(1);
    expect(brain.asked[0].request).toMatchObject({ fen: controller.fen(), level: 'medium' });
    brain.answer({ from: 'e7', to: 'e5' });
    await settle();
    expect(controller.history()).toEqual(['e4', 'e5']);
    expect(brain.asked).toHaveLength(1); // and now it is your turn again
  });

  it('playing White, it opens straight away', async () => {
    const { controller, brain } = setup({ color: 'w' });
    await settle();
    brain.answer();
    await settle();
    expect(controller.history()).toHaveLength(1);
  });

  it('turns your moves away on its turn', async () => {
    const { controller } = setup({ color: 'w' });
    const result = controller.tryMove('e4');
    expect(result).toMatchObject({ ok: false, reason: 'not-your-turn', message: "It's the computer's turn." });
  });

  it('tells the page when it is thinking', async () => {
    const { controller, brain, computer } = setup({ color: 'b' });
    const seen = [];
    computer.on('thinking', (on) => seen.push(on));
    controller.tryMove('e4');
    await settle();
    expect(computer.thinking).toBe(true);
    brain.answer();
    await settle();
    expect(computer.thinking).toBe(false);
    expect(seen).toEqual([true, false]);
  });

  it('thinks for at least half a second', async () => {
    const { controller, waits } = setup({ color: 'b' });
    controller.tryMove('e4');
    await settle();
    expect(waits).toEqual([500]);
  });

  it('thinks while your move is still being shown - and moves once it is over', async () => {
    const { controller, brain, computer } = setup({ color: 'b' });
    controller.tryMove('e4');
    controller.setInputLocked(true); // the 3D view plays e4
    await settle();
    expect(brain.asked).toHaveLength(1); // already thinking...
    brain.answer({ from: 'e7', to: 'e5' });
    await settle();
    expect(controller.history()).toEqual(['e4']); // ...but its move waits
    expect(computer.thinking).toBe(true); // (still "thinking" on screen while its move waits)
    controller.setInputLocked(false);
    await settle();
    expect(controller.history()).toEqual(['e4', 'e5']);
    expect(computer.thinking).toBe(false);
  });

  it('gives the brain the game so far (so it can avoid going round in circles)', async () => {
    const { controller, brain } = setup({ color: 'b' });
    controller.tryMove('e4');
    await settle();
    brain.answer({ from: 'e7', to: 'e5' });
    await settle();
    controller.tryMove('Nf3');
    await settle();
    expect(brain.asked[1].request.history).toHaveLength(3); // the start, after e4, after e5
    expect(brain.asked[1].request.history[0]).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });

  it('Undo takes back its move and yours, so it is your turn again', async () => {
    const { controller, brain, computer } = setup({ color: 'b' });
    controller.tryMove('e4');
    await settle();
    brain.answer({ from: 'e7', to: 'e5' });
    await settle();
    computer.takeBack();
    await settle();
    expect(controller.history()).toEqual([]);
    expect(controller.turn).toBe('w');
    expect(brain.asked).toHaveLength(1); // (and it doesn't start thinking again)
  });

  it('Undo while it thinks stops the thinking, and its late answer is thrown away', async () => {
    const { controller, brain, computer } = setup({ color: 'b' });
    controller.tryMove('e4');
    await settle();
    computer.takeBack(); // takes back your e4
    await settle();
    expect(brain.cancel).toHaveBeenCalled();
    expect(computer.thinking).toBe(false);
    brain.asked[0].answer({ from: 'e7', to: 'e5' }); // the answer arrives anyway, too late
    await settle();
    expect(controller.history()).toEqual([]);
  });

  it('Undo when it opened the game as White: nothing of yours to take back, so nothing happens', async () => {
    const { controller, brain, computer } = setup({ color: 'w' });
    await settle();
    brain.answer({ from: 'e2', to: 'e4' });
    await settle();
    computer.takeBack();
    await settle();
    expect(controller.history()).toEqual(['e4']);
  });

  it('New game while it thinks: the late answer is thrown away (and playing White, it opens the new game)', async () => {
    const { controller, brain } = setup({ color: 'w' });
    await settle();
    controller.newGame();
    await settle();
    brain.asked[0].answer({ from: 'd2', to: 'd4' }); // the old game's answer
    await settle();
    expect(controller.history()).toEqual([]);
    expect(brain.asked).toHaveLength(2); // it is thinking about the new game
    brain.answer({ from: 'e2', to: 'e4' });
    await settle();
    expect(controller.history()).toEqual(['e4']);
  });

  it('never moves once the game is over', async () => {
    const { controller, brain } = setup({ color: 'b', fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2' });
    await settle();
    brain.answer({ from: 'd8', to: 'h4' }); // Qh4#
    await settle();
    expect(controller.isGameOver()).toBe(true);
    expect(brain.asked).toHaveLength(1);
  });

  it('turned off, it stops - and you play both sides again', async () => {
    const { controller, brain, computer } = setup({ color: 'b' });
    controller.tryMove('e4');
    await settle();
    computer.configure({ on: false, color: 'b', level: 'medium' });
    brain.asked[0].answer({ from: 'e7', to: 'e5' });
    await settle();
    expect(controller.history()).toEqual(['e4']);
    expect(controller.tryMove('e5').ok).toBe(true); // Black's move, made by you
  });

  it('switching sides mid-game: if it is now its turn, it moves', async () => {
    const { controller, brain, computer } = setup({ color: 'b' });
    computer.configure({ on: true, color: 'w', level: 'hard' });
    await settle();
    expect(brain.asked).toHaveLength(1);
    expect(brain.asked[0].request.level).toBe('hard');
    brain.answer();
    await settle();
    expect(controller.history()).toHaveLength(1);
  });

  it('a page reloaded with the computer to move: it moves once (not twice)', async () => {
    const { controller, brain, computer } = setup({ color: 'w' });
    computer.configure({ on: true, color: 'w', level: 'medium' }); // the settings applied again
    await settle();
    expect(brain.asked).toHaveLength(1);
    brain.answer();
    await settle();
    expect(controller.history()).toHaveLength(1);
  });
});
