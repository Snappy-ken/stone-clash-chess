import * as THREE from 'three';
import { FRAME_OUTER } from '../scene3d/coords.js';
import { FLOOR_Y } from '../scene3d/board.js';
import { mulberry32 } from '../scene3d/textures.js';
import { linear } from './easing.js';
import { localHeight } from './motion.js';

/*
 * Shatter: a captured piece breaks into stone chunks made of its own material.
 * The chunks fly out, fall, bounce on the board, spin, and fade away.
 *
 * Two layers:
 *   - the PHYSICS (spawnChunks, stepChunks, groundHeight): plain maths on plain
 *     objects, so the tests can check it without a browser;
 *   - the DRAWING (createShatter): all the chunks of one burst are ONE
 *     InstancedMesh - one draw call for 40 chunks instead of 40.
 */

export const GRAVITY = -12; // board units per second squared (squares are 1 unit: real gravity would look far too fast)
const SUBSTEP = 1 / 120; // physics steps are small and fixed, so the result doesn't depend on the frame rate
const MAX_CHUNKS = 40;
const FADE_TIME = 0.55; // seconds of fading at the end of a burst
const CHUNKS_PER_TYPE = { p: 20, n: 28, b: 28, r: 30, q: 34, k: 40 };

/** How high the ground is at (x, z): the board, then the plinth, the step and the hall floor around it. */
export function groundHeight(x, z) {
  const d = Math.max(Math.abs(x), Math.abs(z));
  if (d <= FRAME_OUTER / 2) return 0; // the squares (and the frame, 5 mm higher - near enough)
  if (d <= 5.1) return -0.3; // the plinth's top
  if (d <= 6.2) return -0.8; // the step's top
  return FLOOR_Y;
}

/**
 * Where each chunk starts and how it flies. The chunks start inside the
 * piece: points in a rough cylinder (narrower towards the top), in the
 * piece's own space, moved into the world with `matrix` - so this works for a
 * standing piece and for a king lying on its side alike.
 *
 * @param {object} o
 * @param {number} o.count    how many chunks
 * @param {number} o.height   the piece's height
 * @param {THREE.Matrix4} o.matrix  the piece's world matrix
 * @param {THREE.Vector3|null} [o.push]  the direction of the blow (flat): chunks fly that way
 * @param {boolean} [o.crumble]  fall apart gently (checkmate) instead of bursting
 * @param {() => number} [o.rand]
 */
export function spawnChunks({ count, height, radius = 0.3, matrix, push = null, crumble = false, rand = Math.random }) {
  // Share the piece's volume out between the chunks. (An icosahedron with
  // corner-radius s has a volume of about 2.5 * s^3.)
  const volume = Math.PI * (radius * 0.75) ** 2 * height * 0.8;
  const size = Math.cbrt(volume / count / 2.5);
  const chunks = [];
  for (let i = 0; i < count; i++) {
    const h = rand() * height;
    const r = radius * (1 - 0.45 * (h / height)) * Math.sqrt(rand());
    const angle = rand() * Math.PI * 2;
    const out = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const p = new THREE.Vector3(out.x * r, h, out.z * r).applyMatrix4(matrix);

    const v = new THREE.Vector3();
    if (crumble) {
      v.addScaledVector(out, 0.2 + 0.7 * rand()).setY(0.2 + 1.0 * rand());
    } else {
      v.addScaledVector(out, 0.8 + 1.8 * rand()).setY((1.4 + 2.8 * rand()) * (0.6 + 0.6 * (h / height)));
      if (push) v.addScaledVector(push, 1.0 + 1.8 * rand());
    }

    const s = size * (0.7 + 0.6 * rand());
    const shape = new THREE.Vector3(0.65 + 0.7 * rand(), 0.65 + 0.7 * rand(), 0.65 + 0.7 * rand());
    chunks.push({
      p,
      v,
      axis: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
      angle: rand() * Math.PI * 2,
      spin: (crumble ? 1 + 4 * rand() : 4 + 10 * rand()) * (rand() < 0.5 ? -1 : 1), // radians per second
      size: shape.multiplyScalar(s),
      extent: s * 0.8, // roughly how far the chunk reaches below its centre
      resting: false,
    });
  }
  return chunks;
}

/** Move every chunk on by dt seconds: gravity, spin, and bouncing off the ground. */
export function stepChunks(chunks, dt) {
  for (const c of chunks) {
    if (c.resting) continue;
    c.v.y += GRAVITY * dt;
    c.p.addScaledVector(c.v, dt);
    c.angle += c.spin * dt;
    const ground = groundHeight(c.p.x, c.p.z) + c.extent;
    if (c.p.y < ground) {
      c.p.y = ground;
      if (c.v.y < -0.6) {
        // Bounce: a third of the speed back up, and stone grinds - lose some sideways speed and spin.
        c.v.y = -c.v.y * 0.32;
        c.v.x *= 0.62;
        c.v.z *= 0.62;
        c.spin *= 0.6;
      } else {
        // Too slow to bounce again: it stops where it is.
        c.v.set(0, 0, 0);
        c.spin = 0;
        c.resting = true;
      }
    }
  }
}

/** A rough rock: an icosahedron with its corners pushed in and out a little. */
function rockGeometry() {
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const pos = geometry.attributes.position;
  const rand = mulberry32(42);
  // The same corner appears once per face that touches it: move every copy by
  // the same amount, or the rock would crack open along its edges.
  const moved = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    if (!moved.has(key)) moved.set(key, 0.75 + 0.5 * rand());
    const s = moved.get(key);
    pos.setXYZ(i, pos.getX(i) * s, pos.getY(i) * s, pos.getZ(i) * s);
  }
  geometry.computeVertexNormals(); // flat faces: chipped stone
  return geometry;
}

/**
 * The drawing side. Each colour has a few reusable "slots": an InstancedMesh
 * with its own see-through copy of that colour's stone material (so each
 * burst can fade on its own). All are created at load time, so their shaders
 * are compiled before the game starts (see warmUp).
 *
 * @param {THREE.Scene} scene
 * @param {object} o
 * @param {{ piece: { w: THREE.Material, b: THREE.Material } }} o.materials
 * @param {import('./Timeline.js').Timeline} o.timeline
 * @param {boolean} [o.castShadow]
 * @param {number} [o.amount]  1 = 20-40 chunks a piece; less on low graphics quality
 */
export function createShatter(scene, { materials, timeline, castShadow = true, amount = 1 }) {
  const geometry = rockGeometry();
  const slots = { w: [], b: [] };
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  function addSlot(color) {
    const material = materials.piece[color].clone();
    material.name = `chunks-${color}`;
    material.transparent = true;
    const mesh = new THREE.InstancedMesh(geometry, material, MAX_CHUNKS);
    mesh.name = 'fx-chunks';
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // the chunks fly all over: never skip drawing them
    mesh.count = 0;
    mesh.visible = false;
    scene.add(mesh);
    const slot = { mesh, material, busy: false };
    slots[color].push(slot);
    return slot;
  }
  for (const color of ['w', 'b']) {
    addSlot(color);
    addSlot(color);
  }

  function draw(slot, chunks, shrink) {
    chunks.forEach((c, i) => {
      turn.setFromAxisAngle(c.axis, c.angle);
      matrix.compose(c.p, turn, scale.copy(c.size).multiplyScalar(shrink));
      slot.mesh.setMatrixAt(i, matrix);
    });
    slot.mesh.instanceMatrix.needsUpdate = true;
  }

  function release(slot) {
    slot.busy = false;
    slot.mesh.visible = false;
    slot.mesh.count = 0;
  }

  return {
    /**
     * Break `piece` into chunks. The piece itself is hidden at once.
     * Resolves when the last chunk has faded away.
     */
    burst(piece, { push = null, crumble = false } = {}) {
      const color = piece.userData.color === 'b' ? 'b' : 'w';
      const slot = slots[color].find((s) => !s.busy) ?? addSlot(color);
      slot.busy = true;

      piece.updateMatrixWorld(true);
      const count = Math.min(MAX_CHUNKS, Math.max(20, Math.round((CHUNKS_PER_TYPE[piece.userData.type] ?? 28) * amount)));
      const chunks = spawnChunks({ count, height: localHeight(piece), matrix: piece.matrixWorld, push, crumble });
      piece.visible = false; // only its chunks are left

      slot.mesh.count = chunks.length;
      slot.mesh.visible = true;
      slot.material.opacity = 1;
      draw(slot, chunks, 1);

      const life = crumble ? 2.4 : 1.7; // seconds
      let simulated = 0;
      const done = timeline.tween(life, (k, t) => {
        if (t >= 1) return release(slot); // (also what Skip does: straight to the end)
        const until = t * life;
        while (simulated < until) {
          const dt = Math.min(SUBSTEP, until - simulated);
          stepChunks(chunks, dt);
          simulated += dt;
        }
        const fade = Math.min(1, (life - until) / FADE_TIME); // 1 until the last FADE_TIME seconds
        slot.material.opacity = fade;
        draw(slot, chunks, 0.7 + 0.3 * fade); // shrink a little as they fade
      }, linear);
      done.catch(() => release(slot));
      return done;
    },

    /** Put every chunk away at once (Undo / New game). */
    clear() {
      for (const slot of [...slots.w, ...slots.b]) release(slot);
    },

    /**
     * For the warm-up frame at load time: one tiny chunk of each colour,
     * hidden inside the stone plinth under the board. Drawing it once compiles
     * its shaders (including the shadow one) before the game starts.
     */
    warmUp(on) {
      for (const color of ['w', 'b']) {
        const { mesh } = slots[color][0];
        mesh.setMatrixAt(0, matrix.makeTranslation(0, -0.55, 0).scale(scale.setScalar(0.1)));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.count = on ? 1 : 0;
        mesh.visible = on;
      }
    },
  };
}
