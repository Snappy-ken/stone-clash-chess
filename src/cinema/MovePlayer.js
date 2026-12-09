import { Emitter } from '../game/Emitter.js';

/**
 * MovePlayer - plays the 3D animations of moves one after another.
 *
 *   player.play(async () => { ...await tweens... });   // queue an animation
 *   player.skip();                                     // finish everything now
 *   await player.idle();                               // wait until nothing is playing
 *
 * Events:
 *   'busy'  (true / false)  started / finished playing. The app uses it to lock
 *                           move input and to show the Skip button.
 *   'error' (Error)         an animation crashed. The next one still plays, and
 *                           the 3D view rebuilds itself from the real board.
 */
export class MovePlayer extends Emitter {
  #timeline;
  #queue = [];
  #busy = false;
  #idleWaiters = [];

  /** @param {import('./Timeline.js').Timeline} timeline */
  constructor(timeline) {
    super();
    this.#timeline = timeline;
  }

  get busy() {
    return this.#busy;
  }

  /** Queue an animation: an async function. It starts at once if nothing else is playing. */
  play(job) {
    this.#queue.push(job);
    if (!this.#busy) this.#run();
  }

  /** Skip button: finish the current animation - and any queued ones - instantly. */
  skip() {
    if (this.#busy) this.#timeline.skip();
  }

  /** A promise that resolves once nothing is playing. */
  idle() {
    if (!this.#busy) return Promise.resolve();
    return new Promise((resolve) => this.#idleWaiters.push(resolve));
  }

  async #run() {
    this.#busy = true;
    this.emit('busy', true);
    while (this.#queue.length > 0) {
      const job = this.#queue.shift();
      try {
        await job();
      } catch (err) {
        console.error('[MovePlayer] an animation failed:', err);
        this.emit('error', err);
      }
    }
    this.#busy = false;
    this.#timeline.endSkip(); // the next move plays normally again
    this.emit('busy', false);
    for (const resolve of this.#idleWaiters.splice(0)) resolve();
  }
}
