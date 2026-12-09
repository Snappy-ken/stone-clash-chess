import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { spawnChunks, stepChunks, groundHeight, createShatter } from '../src/cinema/shatter.js';
import { FLOOR_Y } from '../src/scene3d/board.js';
import { mulberry32 } from '../src/scene3d/textures.js';
import { squareToWorld } from '../src/scene3d/coords.js';
import { Timeline } from '../src/cinema/Timeline.js';
import { playUntilDone } from './helpers/frames.js';

/** A piece standing on `square` (its world matrix). */
const standingOn = (square) => new THREE.Matrix4().setPosition(squareToWorld(square));

describe('shatter: the physics', () => {
  it('knows the ground: the board, then the plinth, the step and the hall floor around it', () => {
    expect(groundHeight(0, 0)).toBe(0);
    expect(groundHeight(3.9, -3.9)).toBe(0); // the corner square
    expect(groundHeight(4.9, 0)).toBe(-0.3);
    expect(groundHeight(0, -5.5)).toBe(-0.8);
    expect(groundHeight(7, 7)).toBe(FLOOR_Y);
  });

  it('chunks start inside the piece, and fly up and out - most of them the way the blow pushes', () => {
    const push = new THREE.Vector3(1, 0, 0);
    const chunks = spawnChunks({ count: 30, height: 1.2, matrix: standingOn('e4'), push, rand: mulberry32(7) });
    expect(chunks).toHaveLength(30);
    const centre = squareToWorld('e4');
    for (const c of chunks) {
      expect(Math.hypot(c.p.x - centre.x, c.p.z - centre.z)).toBeLessThanOrEqual(0.3 + 1e-9);
      expect(c.p.y).toBeGreaterThanOrEqual(0);
      expect(c.p.y).toBeLessThanOrEqual(1.2);
      expect(c.v.y).toBeGreaterThan(0);
    }
    const meanSpeedX = chunks.reduce((sum, c) => sum + c.v.x, 0) / chunks.length;
    expect(meanSpeedX).toBeGreaterThan(1);
  });

  it('chunks fall, bounce and come to rest - never below the ground, even off the edge of the board', () => {
    // A corner square, pushed off the board: the chunks land on the plinth, the step and the floor too.
    const chunks = spawnChunks({ count: 40, height: 1.5, matrix: standingOn('a1'), push: new THREE.Vector3(-1, 0, 0), rand: mulberry32(3) });
    let lowestGap = Infinity; // how far the lowest chunk was above the ground under it
    let bounces = 0;
    for (let t = 0; t < 6; t += 1 / 120) {
      const falling = chunks.map((c) => c.v.y < 0);
      stepChunks(chunks, 1 / 120);
      chunks.forEach((c, i) => {
        lowestGap = Math.min(lowestGap, c.p.y - c.extent - groundHeight(c.p.x, c.p.z));
        if (falling[i] && c.v.y > 0) bounces++;
      });
    }
    expect(lowestGap).toBeGreaterThanOrEqual(-1e-9);
    expect(bounces).toBeGreaterThan(20);
    expect(chunks.every((c) => c.resting)).toBe(true);
    expect(chunks.some((c) => groundHeight(c.p.x, c.p.z) < 0)).toBe(true); // some fell off the board
  });

  it('a crumble (checkmate) falls apart gently instead of bursting', () => {
    const fastest = (chunks) => Math.max(...chunks.map((c) => c.v.length()));
    const burst = spawnChunks({ count: 40, height: 1.5, matrix: standingOn('e1'), rand: mulberry32(5) });
    const crumble = spawnChunks({ count: 40, height: 1.5, matrix: standingOn('e1'), crumble: true, rand: mulberry32(5) });
    expect(fastest(burst)).toBeGreaterThan(3);
    expect(fastest(crumble)).toBeLessThanOrEqual(1.5);
  });
});

describe('shatter: the drawing', () => {
  function setup(options) {
    const scene = new THREE.Scene();
    const timeline = new Timeline();
    const materials = {
      piece: { w: new THREE.MeshStandardMaterial({ color: 0xeeeeee }), b: new THREE.MeshStandardMaterial({ color: 0x222222 }) },
    };
    const shatter = createShatter(scene, { materials, timeline, ...options });
    const piece = (type, color) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.6).translate(0, 0.6, 0));
      mesh.userData = { type, color };
      mesh.position.copy(squareToWorld('d4'));
      scene.add(mesh);
      return mesh;
    };
    const shown = () => scene.children.filter((o) => o.isInstancedMesh && o.visible);
    return { scene, timeline, materials, shatter, piece, shown };
  }

  it('a burst hides the piece and shows 20-40 chunks of its own stone, which fade and are put away', async () => {
    const { timeline, materials, shatter, piece, shown } = setup();
    for (const [type, color, count] of [['p', 'w', 20], ['k', 'b', 40]]) {
      const victim = piece(type, color);
      const done = shatter.burst(victim, { push: new THREE.Vector3(0, 0, -1) });
      expect(victim.visible).toBe(false);
      const [chunks] = shown();
      expect(chunks.count).toBe(count);
      expect(chunks.material.color.getHex()).toBe(materials.piece[color].color.getHex()); // the same stone...
      expect(chunks.material.transparent).toBe(true); // ...in a copy that can fade
      expect(await playUntilDone(timeline, done)).toBeCloseTo(1.7, 1);
      expect(shown()).toHaveLength(0);
    }
  });

  it('low graphics quality: fewer chunks - but never fewer than 20', () => {
    const { shatter, piece, shown } = setup({ amount: 0.75 });
    shatter.burst(piece('k', 'w'));
    shatter.burst(piece('p', 'w'));
    expect(shown().map((m) => m.count)).toEqual([30, 20]);
  });

  it('clear() puts every chunk away at once (Undo / New game)', () => {
    const { shatter, piece, shown } = setup();
    shatter.burst(piece('q', 'w'));
    shatter.burst(piece('r', 'b'));
    expect(shown()).toHaveLength(2);
    shatter.clear();
    expect(shown()).toHaveLength(0);
  });
});
