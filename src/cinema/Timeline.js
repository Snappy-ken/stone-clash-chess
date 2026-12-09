import { easeInOutCubic, easeInOutSine } from './easing.js';

/**
 * Timeline - animation you can `await`.
 *
 *   // move a piece up by 1 over half a second:
 *   await timeline.tween(0.5, (k) => { piece.position.y = k; });
 *
 *   // two things at the same time:
 *   await Promise.all([timeline.tween(...), timeline.tween(...)]);
 *
 * A tween calls update(k, t) once per frame: t is plain progress (0 -> 1),
 * k is the same progress after easing (see easing.js). The promise resolves
 * when the tween reaches the end. Because each step is awaited, a whole move
 * reads like a script: turn, hop, hop, land.
 *
 * Nothing moves by itself: update(dt) must be called every frame (the 3D stage
 * does that), which also means animations pause while the browser tab is hidden.
 */
export class Timeline {
  #tweens = new Set();
  #skipping = false;
  #slow = null; // slow motion in progress: { factor, total, left } (in real seconds)

  /** Playback speed: 1, 1.5 or 2 (the "animation speed" setting). */
  speed = 1;

  /**
   * Slow motion (the camera director uses it at the moment of impact): for
   * `realSeconds` of REAL time, everything plays at `factor` speed (0.3 = 30%).
   * It eases in and out so it doesn't jerk. It is counted in real time on
   * purpose - counted in timeline time, the slow motion would slow itself down
   * too and last forever. Skip cancels it.
   */
  slowMotion(factor, realSeconds) {
    if (this.#skipping || !(realSeconds > 0)) return;
    const total = realSeconds / this.speed; // at 2x, the slow motion is over sooner too
    this.#slow = { factor, total, left: total };
  }

  /** How much time is stretched right now: 1 normally, less during slow motion. */
  get timeScale() {
    const slow = this.#slow;
    if (!slow) return 1;
    const p = 1 - slow.left / slow.total; // 0 -> 1 through the slow motion
    // How much of the slow-down applies: ramps in over the first 15%, back out over the last 35%.
    const amount = p < 0.15 ? p / 0.15 : p > 0.65 ? (1 - p) / 0.35 : 1;
    return 1 - (1 - slow.factor) * easeInOutSine(Math.min(1, Math.max(0, amount)));
  }

  /** True while any tween is running. */
  get active() {
    return this.#tweens.size > 0;
  }

  /** True after skip(), until endSkip(). */
  get skipping() {
    return this.#skipping;
  }

  /**
   * Animate for `duration` seconds, calling update(k, t) every frame.
   * @returns {Promise<void>} resolves at the end (rejects if update throws)
   */
  tween(duration, update, ease = easeInOutCubic) {
    if (this.#skipping || !(duration > 0)) {
      // Skipping (or nothing to animate): jump straight to the end.
      try {
        update(ease(1), 1);
        return Promise.resolve();
      } catch (err) {
        return Promise.reject(err);
      }
    }
    return new Promise((resolve, reject) => {
      const tween = { duration, update, ease, elapsed: 0, resolve, reject };
      if (this.#step(tween, 0)) this.#tweens.add(tween); // draw the start position right away
    });
  }

  /** Do nothing for a while (still counts as animation, so Skip and speed apply). */
  wait(seconds) {
    return this.tween(seconds, () => {});
  }

  /** Advance every running tween by dt seconds (times the speed, and any slow motion). Called once per frame. */
  update(dt) {
    const scale = this.timeScale;
    if (this.#slow) {
      this.#slow.left -= dt; // real time
      if (this.#slow.left <= 0) this.#slow = null;
    }
    if (this.#tweens.size === 0) return;
    const step = dt * this.speed * scale;
    for (const tween of [...this.#tweens]) {
      if (!this.#step(tween, step)) continue; // it failed and was dropped
      if (tween.elapsed >= tween.duration) this.#finish(tween);
    }
  }

  /**
   * The Skip button: every running tween jumps to its end, and tweens started
   * from now on finish at once - so whatever is awaiting them races through
   * to the end too. Call endSkip() to go back to normal playback.
   */
  skip() {
    this.#skipping = true;
    this.#slow = null;
    for (const tween of [...this.#tweens]) {
      tween.elapsed = tween.duration;
      if (this.#step(tween, 0)) this.#finish(tween);
    }
  }

  endSkip() {
    this.#skipping = false;
  }

  /** Apply the tween's current position; false (and the promise rejects) if its update throws. */
  #step(tween, dt) {
    tween.elapsed = Math.min(tween.duration, tween.elapsed + dt);
    const t = tween.elapsed / tween.duration;
    try {
      tween.update(tween.ease(t), t);
      return true;
    } catch (err) {
      // One broken animation must not stop the others (or the frame loop).
      this.#tweens.delete(tween);
      tween.reject(err);
      return false;
    }
  }

  #finish(tween) {
    this.#tweens.delete(tween);
    tween.resolve();
  }
}
