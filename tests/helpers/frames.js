/** Helpers to "play" animations in tests, without a browser. */

export const FRAME = 1 / 60;

/** Let waiting promise callbacks run (the browser does this between frames). */
export const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Play `seconds` of animation on a Timeline, one 60 fps frame at a time. */
export async function playFor(timeline, seconds, onFrame) {
  const frames = Math.round(seconds / FRAME);
  for (let i = 0; i < frames; i++) {
    timeline.update(FRAME);
    onFrame?.();
    await settle();
  }
}

/**
 * Play frames until `promise` settles (or `maxSeconds` pass), calling onFrame
 * after each frame. Returns how many seconds it took; rethrows if it failed.
 */
export async function playUntilDone(timeline, promise, { onFrame, maxSeconds = 20 } = {}) {
  let done = false;
  const watched = promise.finally(() => {
    done = true;
  });
  // If it fails, the error is rethrown at the end (`await watched`). Until then,
  // this stops Node reporting it as an error nobody handled.
  watched.catch(() => {});
  let frames = 0;
  await settle();
  while (!done && frames * FRAME < maxSeconds) {
    timeline.update(FRAME);
    frames++;
    onFrame?.();
    await settle();
  }
  await watched;
  return frames * FRAME;
}
