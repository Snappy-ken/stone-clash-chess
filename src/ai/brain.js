import { chooseMove } from './engine.js';

/**
 * The brain: asks the engine for a move, in a background worker (worker.js) so
 * the page never freezes while it thinks.
 *
 *   const brain = createBrain();
 *   const move = await brain.think({ fen, level, history }); // { from, to, promotion } or null
 *   brain.cancel(); // the question in progress is answered with null
 *
 * A worker can't be interrupted in the middle of a calculation, so cancel()
 * simply ends it (terminate) - and the next question starts a new one.
 * Without Web Workers (a very old browser) it thinks on the page itself.
 *
 * @param {object} [o]
 * @param {() => Worker|null} [o.makeWorker]  (tests pass a pretend one)
 */
export function createBrain({ makeWorker = defaultWorker } = {}) {
  let worker = null;
  let pending = null; // { id, resolve }
  let nextId = 1;

  function start() {
    if (worker) return worker;
    worker = makeWorker();
    if (worker) {
      worker.onmessage = ({ data }) => {
        if (!pending || data.id !== pending.id) return; // an answer to a question that was cancelled
        const { resolve } = pending;
        pending = null;
        resolve(data.move ?? null);
      };
    }
    return worker;
  }

  return {
    think({ fen, level, history = [] }) {
      if (pending) this.cancel(); // one question at a time
      const w = start();
      if (!w) {
        // No worker: think here, a moment later (so the page can draw "thinking..." first).
        return new Promise((resolve) => setTimeout(() => resolve(chooseMove(fen, { level, history })), 20));
      }
      return new Promise((resolve) => {
        pending = { id: nextId++, resolve };
        w.postMessage({ id: pending.id, fen, level, history });
      });
    },

    cancel() {
      if (!pending) return;
      const { resolve } = pending;
      pending = null;
      worker?.terminate();
      worker = null;
      resolve(null);
    },

    dispose() {
      this.cancel();
      worker?.terminate();
      worker = null;
    },
  };
}

function defaultWorker() {
  if (typeof Worker === 'undefined') return null;
  try {
    // Vite sees `new URL(..., import.meta.url)` and bundles worker.js (and the engine) as its own file.
    return new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}
