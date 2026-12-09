import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { FRAME_OUTER, PLAY_SIZE, BOARD_TOP } from './coords.js';

export const FLOOR_Y = -1.08; // the hall floor, below the board's plinth and step

/**
 * The board: 64 marble squares, a carved frame with a-h / 1-8, and the stone
 * plinth + step it stands on.
 */
export function createBoard(materials) {
  const group = new THREE.Group();
  group.name = 'board';

  // 1. The squares: ONE flat plane wearing the 8x8 marble texture (one draw call instead of 64).
  const squaresGeo = new THREE.PlaneGeometry(PLAY_SIZE, PLAY_SIZE);
  squaresGeo.rotateX(-Math.PI / 2); // PlaneGeometry stands upright; lay it flat
  const squares = new THREE.Mesh(squaresGeo, materials.board);
  squares.position.y = BOARD_TOP;
  squares.receiveShadow = true;
  group.add(squares);

  // 2. The frame: a square ring (outer square with a square hole) extruded
  //    upwards, with bevelled - rounded - edges, like carved stone.
  const half = FRAME_OUTER / 2;
  const hole = (PLAY_SIZE + 0.06) / 2;
  const ring = new THREE.Shape().moveTo(-half, -half).lineTo(half, -half).lineTo(half, half).lineTo(-half, half).closePath();
  ring.holes.push(new THREE.Path().moveTo(-hole, -hole).lineTo(-hole, hole).lineTo(hole, hole).lineTo(hole, -hole).closePath());

  const depth = 0.3;
  const bevel = 0.04;
  const frameGeo = new THREE.ExtrudeGeometry(ring, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 1,
  });
  frameGeo.rotateX(-Math.PI / 2); // lie flat: the extrusion now points up (+y)
  frameGeo.translate(0, 0.05 - (depth + bevel), 0); // top face slightly above the squares
  // ExtrudeGeometry has two material slots: [0] the flat top/bottom faces, [1] the sides.
  const frame = new THREE.Mesh(frameGeo, [materials.frameTop, materials.frameSide]);
  frame.castShadow = true;
  frame.receiveShadow = true;
  group.add(frame);

  // 3. The stone plinth under the board, and a wider step under that.
  const plinth = new THREE.Mesh(new RoundedBoxGeometry(10.2, 0.5, 10.2, 3, 0.06), materials.plinth);
  plinth.position.y = -0.55; // spans y = -0.8 ... -0.3
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  group.add(plinth);

  const step = new THREE.Mesh(new RoundedBoxGeometry(12.4, 0.28, 12.4, 3, 0.06), materials.plinth);
  step.position.y = FLOOR_Y + 0.14; // spans the floor ... y = -0.8
  step.receiveShadow = true;
  group.add(step);

  return group;
}
