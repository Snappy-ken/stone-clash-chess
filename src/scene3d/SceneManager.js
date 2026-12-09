import { FrameRateWatcher, lowerQuality } from './quality.js';

/**
 * Keeps ONE 3D view on screen, built at the chosen graphics quality.
 *
 *   show(level)                  build the 3D view at `level` (Low / Medium / High),
 *                                or rebuild it if it has another level
 *   show(level, { auto: true })  the same, for a level picked automatically: then it
 *                                drops a level by itself if the frame rate stays low
 *
 * Why rebuild? Smooth edges, texture detail and how round the pieces are can
 * only be chosen when the view is built. The game doesn't stop meanwhile: the
 * 2D board keeps working, and the new view starts from the current position.
 *
 * It doesn't know HOW a view is made - `build(level)` does that (main.js). A
 * view only needs `player` (its MovePlayer), `stage.onFrameTime(fn)` and
 * `dispose()`. That also lets the tests use stand-ins: no WebGL needed.
 * (This file doesn't import three.js either.)
 */
export class SceneManager {
  #build;
  #onStart;
  #onStop;
  #onAutoDrop;
  #onError;
  #watcher = new FrameRateWatcher(); // kept across rebuilds: it remembers whether a drop helped
  #view = null;
  #level = null; // the level #view was built at
  #wanted = null; // the level asked for last
  #auto = false; // was #wanted picked automatically (so it may drop)?
  #rebuilding = null; // the rebuild in progress (a promise), if any
  #dropping = false; // a drop is waiting for the move to finish
  #stopFrames = null;

  /**
   * @param {object} hooks
   * @param {(level: string) => Promise<object>} hooks.build  make a 3D view at `level`
   * @param {(view: object, level: string) => void} [hooks.onStart]  a new view is up: connect it to the page
   * @param {(view: object) => void} [hooks.onStop]  this view is going: disconnect it
   * @param {(level: string) => void} [hooks.onAutoDrop]  the frame rate stayed low: going down to `level`
   * @param {(err: Error) => void} [hooks.onError]  a view couldn't be built (say, no WebGL)
   */
  constructor({ build, onStart = () => {}, onStop = () => {}, onAutoDrop = () => {}, onError = (err) => console.error(err) }) {
    this.#build = build;
    this.#onStart = onStart;
    this.#onStop = onStop;
    this.#onAutoDrop = onAutoDrop;
    this.#onError = onError;
  }

  /** The 3D view on screen now, or null (still loading, being rebuilt, or it failed). */
  get view() {
    return this.#view;
  }

  /** The level the view on screen was built at, or null. */
  get level() {
    return this.#level;
  }

  /**
   * Show the 3D view at `level`. Returns a promise that resolves once the view
   * at the level asked for LAST is up (or building it failed).
   */
  show(level, { auto = false } = {}) {
    this.#wanted = level;
    this.#auto = auto;
    if (!this.#rebuilding && level !== this.#level) this.#rebuilding = this.#rebuild();
    return this.#rebuilding ?? Promise.resolve();
  }

  /**
   * Build views until one matches the level asked for last. One at a time: a
   * level picked while a view is being built waits for that build to finish,
   * and any levels picked in between are skipped - only the newest counts.
   */
  async #rebuild() {
    try {
      while (this.#level !== this.#wanted) {
        const level = this.#wanted;
        await this.#stop();
        let view;
        try {
          view = await this.#build(level);
        } catch (err) {
          this.#onError(err);
          return; // no 3D view then - the 2D board still works
        }
        this.#view = view;
        this.#level = level;
        this.#watcher.reset(); // the new view gets a few seconds to settle before it is judged
        this.#stopFrames = view.stage.onFrameTime((seconds) => this.#frame(seconds));
        this.#onStart(view, level);
      }
    } finally {
      // (This always runs after an `await` above - so after show() has stored the promise.)
      this.#rebuilding = null;
    }
  }

  /** Take the current view down (if there is one). */
  async #stop() {
    const view = this.#view;
    if (!view) return;
    this.#view = null;
    this.#level = null;
    this.#stopFrames?.();
    this.#onStop(view);
    await view.dispose();
  }

  /** Every frame: is the frame rate too low for this level? */
  #frame(seconds) {
    if (!this.#auto || this.#dropping) return;
    if (this.#watcher.add(seconds) !== 'drop') return;
    const lower = lowerQuality(this.#level);
    if (lower) this.#dropTo(lower);
  }

  async #dropTo(level) {
    const view = this.#view;
    this.#dropping = true;
    await view.player.idle(); // rebuilding cuts a move short: wait until it has finished playing
    this.#dropping = false;
    // Meanwhile, the player may have picked a level themselves: theirs wins.
    if (!this.#auto || this.#view !== view) return;
    this.#onAutoDrop(level);
    await this.show(level, { auto: true });
  }
}
