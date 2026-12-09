import * as THREE from 'three';
import { easeInOutCubic, shortestTurn } from '../cinema/easing.js';

/*
 * Camera positions are easiest to think about in SPHERICAL coordinates around
 * the board's centre, instead of x / y / z:
 *   radius  how far away the camera is
 *   phi     how far down from straight above (0 = looking straight down)
 *   theta   how far around the board (0 = White's side, PI = Black's side)
 */

/** How high and low the camera may go - shared by the orbit controls and scripted camera moves. */
export const MIN_POLAR = 0.12; // never quite straight down (the view would spin wildly)
export const MAX_POLAR = THREE.MathUtils.degToRad(72); // never down at (or under) the board's level

/** The default "wide three-quarter view": from a player's side, turned 25 degrees, looking down ~40 degrees. */
export const DEFAULT_VIEW = { distance: 15, polarDeg: 50, azimuthDeg: 25 };

/** The default view for side 'w' or 'b'. Black's is White's turned half-way round the board. */
export function defaultView(side) {
  const azimuthDeg = DEFAULT_VIEW.azimuthDeg + (side === 'b' ? 180 : 0);
  return new THREE.Spherical(
    DEFAULT_VIEW.distance,
    THREE.MathUtils.degToRad(DEFAULT_VIEW.polarDeg),
    THREE.MathUtils.degToRad(azimuthDeg),
  );
}

/**
 * Where the camera is part-way through a swing from `from` to `to`
 * (both Sphericals), for t = 0 (start) ... 1 (end).
 * It turns the short way round the board, and rises a little in the middle
 * (like a crane shot) - more for a long swing, hardly at all for a short one.
 */
export function swingView(from, to, t) {
  const e = easeInOutCubic(t);
  const turn = shortestTurn(from.theta, to.theta);
  const lift = 0.15 * (Math.abs(turn) / Math.PI) * Math.sin(Math.PI * t); // 0 at both ends
  const phi = THREE.MathUtils.lerp(from.phi, to.phi, e) - lift; // smaller phi = higher up
  return new THREE.Spherical(
    THREE.MathUtils.lerp(from.radius, to.radius, e),
    THREE.MathUtils.clamp(phi, MIN_POLAR, MAX_POLAR),
    from.theta + turn * e,
  );
}
