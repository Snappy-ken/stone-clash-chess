import { Vector3 } from 'three';

/*
 * Board coordinates in the 3D world (1 unit = 1 square):
 *
 *        far side (Black)          x = -3.5 ... +3.5   for files a ... h
 *     a8 ........ h8               z = -3.5 ... +3.5   for ranks 8 ... 1
 *     .            .               y = 0               the top of the squares
 *     a1 ........ h1
 *        near side (White, +z)
 *
 * Pieces are built facing -z ("forward" for White). Black pieces are turned
 * around (rotation.y = PI) so they face +z.
 */
export const BOARD_TOP = 0;
export const PLAY_SIZE = 8; // the 8 x 8 squares
export const FRAME_OUTER = 9.4; // the carved frame around them

export function squareToWorld(square, target = new Vector3()) {
  const file = square.charCodeAt(0) - 97; // 'a' -> 0
  const rank = Number(square[1]);
  return target.set(file - 3.5, BOARD_TOP, 4.5 - rank);
}

/** Which way a piece of this colour faces when it is standing still. */
export function restingRotation(color) {
  return color === 'w' ? 0 : Math.PI;
}
