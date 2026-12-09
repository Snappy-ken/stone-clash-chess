import { describe, it, expect } from 'vitest';
import { createBrain } from '../src/ai/brain.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** A pretend Web Worker that runs the real engine (as the real worker file does) - but here, in the same thread. */
function fakeWorkerMaker(log) {
  return () => {
    const worker = {
      terminated: false,
      onmessage: null,
      async postMessage(data) {
        log.push(data);
        const { chooseMove } = await import('../src/ai/engine.js');
        const move = chooseMove(data.fen, { level: data.level, history: data.history, timeLimitMs: 200 });
        setTimeout(() => !worker.terminated && worker.onmessage?.({ data: { id: data.id, move } }), 5);
      },
      terminate() {
        worker.terminated = true;
      },
    };
    return worker;
  };
}

describe('the brain (the engine, thinking in a background worker)', () => {
  it('answers with a move for the position', async () => {
    const log = [];
    const brain = createBrain({ makeWorker: fakeWorkerMaker(log) });
    const move = await brain.think({ fen: START, level: 'easy', history: [] });
    expect(move).toMatchObject({ from: expect.any(String), to: expect.any(String) });
    expect(log[0]).toMatchObject({ fen: START, level: 'easy' });
  });

  it('cancel(): the question in progress gets no answer (null), and the next question still works', async () => {
    const log = [];
    const brain = createBrain({ makeWorker: fakeWorkerMaker(log) });
    const first = brain.think({ fen: START, level: 'easy', history: [] });
    brain.cancel();
    expect(await first).toBeNull();
    const second = await brain.think({ fen: START, level: 'easy', history: [] });
    expect(second).not.toBeNull();
  });

  it('without Web Workers (an old browser - or these tests) it thinks on the page itself', async () => {
    const brain = createBrain({ makeWorker: () => null });
    const move = await brain.think({ fen: START, level: 'easy', history: [] });
    expect(move).toMatchObject({ from: expect.any(String), to: expect.any(String) });
  });
});
