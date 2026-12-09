/*
 * Easing functions "bend" time, so a movement starts and stops gently instead
 * of jerking to full speed. Each one takes t from 0 (start) to 1 (end) and
 * returns how far along the movement is, also from 0 to 1.
 */

export const linear = (t) => t;
export const easeInQuad = (t) => t * t; // starts slow, ends fast (like falling)
export const easeOutQuad = (t) => 1 - (1 - t) * (1 - t); // starts fast, ends slow (like braking)
export const easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
export const easeOutCubic = (t) => 1 - (1 - t) ** 3;
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const easeInOutSine = (t) => (1 - Math.cos(Math.PI * t)) / 2;

/** Blend from a to b: lerp(a, b, 0) = a, lerp(a, b, 1) = b, lerp(a, b, 0.5) = half-way. */
export const lerp = (a, b, t) => a + (b - a) * t;

/**
 * How far to turn (in radians, -PI .. PI) to get from angle `from` to angle
 * `to` the SHORT way round. Angles wrap: 350 degrees -> 20 degrees is a 30
 * degree turn, not 330. When the two are exactly opposite either way is
 * equally short, so we always pick +PI - otherwise tiny rounding errors would
 * decide, and the same turn would go a different way each time.
 */
export function shortestTurn(from, to) {
  const TAU = Math.PI * 2;
  let turn = (((to - from) % TAU) + TAU) % TAU; // 0 .. 2PI
  if (turn > Math.PI + 1e-6) turn -= TAU; // the other way round is shorter
  return turn;
}
