import * as THREE from 'three';
import { FLOOR_Y } from './board.js';

export const HALL_RADIUS = 22; // the round wall; the camera never gets this far out
const PILLAR_RADIUS = 18.5;
const PILLAR_COUNT = 10;
const PILLAR_HEIGHT = 11;

/**
 * The dark stone hall around the board: a tiled floor, a ring of pillars and a
 * round wall. The fog (set on the scene) swallows the far parts, so the hall
 * fades into darkness.
 */
export function createHall(materials) {
  const group = new THREE.Group();
  group.name = 'hall';

  const floor = new THREE.Mesh(new THREE.CircleGeometry(HALL_RADIUS + 1, 64), materials.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = FLOOR_Y;
  floor.receiveShadow = true;
  group.add(floor);

  // The wall: the inside of a cylinder (BackSide = we see it from inside).
  const wallGeo = new THREE.CylinderGeometry(HALL_RADIUS, HALL_RADIUS, PILLAR_HEIGHT + 4, 64, 1, true);
  const wallMat = materials.wall.clone();
  wallMat.side = THREE.BackSide;
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.position.y = FLOOR_Y + (PILLAR_HEIGHT + 4) / 2;
  group.add(wall);

  // Pillars: InstancedMesh draws all 10 copies in ONE draw call.
  const shaft = new THREE.CylinderGeometry(0.75, 0.85, PILLAR_HEIGHT, 20);
  const block = new THREE.BoxGeometry(2.1, 0.5, 2.1);
  const shafts = new THREE.InstancedMesh(shaft, materials.plinth, PILLAR_COUNT);
  const bases = new THREE.InstancedMesh(block, materials.plinth, PILLAR_COUNT);
  const capitals = new THREE.InstancedMesh(block, materials.plinth, PILLAR_COUNT);
  const m = new THREE.Matrix4();
  for (let i = 0; i < PILLAR_COUNT; i++) {
    const a = (i / PILLAR_COUNT) * Math.PI * 2 + Math.PI / PILLAR_COUNT;
    const x = Math.cos(a) * PILLAR_RADIUS;
    const z = Math.sin(a) * PILLAR_RADIUS;
    shafts.setMatrixAt(i, m.makeTranslation(x, FLOOR_Y + PILLAR_HEIGHT / 2, z));
    bases.setMatrixAt(i, m.makeTranslation(x, FLOOR_Y + 0.25, z));
    capitals.setMatrixAt(i, m.makeTranslation(x, FLOOR_Y + PILLAR_HEIGHT - 0.25, z));
  }
  for (const mesh of [shafts, bases, capitals]) {
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
