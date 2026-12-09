import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { sphere, union, roundBox, subtract } from '../src/scene3d/sculpt/sdf.js';
import { sculptGeometry } from '../src/scene3d/sculpt/surfaceNets.js';
import { bakeOcclusion, bakeEdges } from '../src/scene3d/sculpt/occlusion.js';

const around = (r, cell) => ({ min: [-r, -r, -r], max: [r, r, r], cell, height: 1 });

/** Each point's shade (its colour's red part) with its position. */
function shades(geometry) {
  const pos = geometry.attributes.position;
  const color = geometry.attributes.color;
  return Array.from({ length: pos.count }, (_, i) => ({ x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i), shade: color.getX(i) }));
}
const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;

describe('bakeOcclusion: creases come out darker, like dust settled in a carving', () => {
  it('gives every point a grey colour between 0 and 1', async () => {
    const ball = sphere(0, 0, 0, 0.3);
    const geo = await sculptGeometry(ball, around(0.4, 0.03));
    bakeOcclusion(geo, ball);
    const color = geo.attributes.color;
    expect(color.itemSize).toBe(3);
    expect(color.count).toBe(geo.attributes.position.count);
    for (let i = 0; i < color.count; i++) {
      expect(color.getY(i)).toBe(color.getX(i));
      expect(color.getZ(i)).toBe(color.getX(i));
      expect(color.getX(i)).toBeGreaterThan(0);
      expect(color.getX(i)).toBeLessThanOrEqual(1);
    }
  });

  it('leaves an open, rounded surface unshaded', async () => {
    const ball = sphere(0, 0, 0, 0.3);
    const geo = await sculptGeometry(ball, around(0.4, 0.03));
    bakeOcclusion(geo, ball);
    expect(Math.min(...shades(geo).map((p) => p.shade))).toBeGreaterThan(0.97);
  });

  it('shades the crease where two shapes meet - and not their far sides', async () => {
    const pair = union(sphere(-0.2, 0, 0, 0.25), sphere(0.2, 0, 0, 0.25));
    const geo = await sculptGeometry(pair, { min: [-0.5, -0.3, -0.3], max: [0.5, 0.3, 0.3], cell: 0.02, height: 1 });
    bakeOcclusion(geo, pair);
    const points = shades(geo);
    expect(mean(points.filter((p) => Math.abs(p.x) < 0.04).map((p) => p.shade))).toBeLessThan(0.75);
    expect(Math.min(...points.filter((p) => Math.abs(p.x) > 0.38).map((p) => p.shade))).toBeGreaterThan(0.97);
  });

  it('shades the bottom of a narrow groove (a fold in a robe, the gap under an arm), not the open top beside it', async () => {
    const slotted = subtract(roundBox(0, 0, 0, 0.3, 0.2, 0.3, 0.02), roundBox(0, 0.2, 0, 0.025, 0.11, 0.25)); // a slot cut down into the top
    const geo = await sculptGeometry(slotted, around(0.4, 0.01));
    bakeOcclusion(geo, slotted);
    const points = shades(geo);
    const bottom = points.filter((p) => Math.abs(p.x) < 0.01 && Math.abs(p.y - 0.09) < 0.005 && Math.abs(p.z) < 0.15);
    const top = points.filter((p) => Math.abs(p.x) > 0.15 && Math.abs(p.x) < 0.25 && p.y > 0.195 && Math.abs(p.z) < 0.15);
    expect(bottom.length).toBeGreaterThan(5);
    expect(mean(bottom.map((p) => p.shade))).toBeLessThan(0.6);
    expect(Math.min(...top.map((p) => p.shade))).toBeGreaterThan(0.97);
  });

  it('works for any mesh with normals: a crisp part is shaded where the carved shape looms over it', () => {
    const floor = new THREE.PlaneGeometry(0.8, 0.8, 16, 16).rotateX(-Math.PI / 2); // flat at y = 0, facing up
    bakeOcclusion(floor, sphere(0, 0.12, 0, 0.1)); // a ball just above its middle
    const points = shades(floor);
    expect(Math.min(...points.filter((p) => Math.hypot(p.x, p.z) < 0.03).map((p) => p.shade))).toBeLessThan(0.7);
    expect(Math.min(...points.filter((p) => Math.hypot(p.x, p.z) > 0.35).map((p) => p.shade))).toBeGreaterThan(0.97);
  });

  it('is quick out in the open: a point with nothing near it costs only its few steps', () => {
    const ball = new THREE.SphereGeometry(0.2, 16, 12);
    let calls = 0;
    const counted = (x, y, z) => (calls++, sphere(0, 0, 0, 0.2)(x, y, z));
    bakeOcclusion(ball, counted, { steps: 5 });
    expect(calls).toBe(ball.attributes.position.count * 5);
  });
});

/** A sheet rippled across x (z = depth * cos(2 pi x / wave)), facing +z: ridges at x = 0, valleys half a wave away. */
function rippledSheet(depth = 0.012, wave = 0.1) {
  const sheet = new THREE.PlaneGeometry(1, 0.2, 100, 20); // (square cells: edges in every direction, like a carved mesh)
  const pos = sheet.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, depth * Math.cos((2 * Math.PI * pos.getX(i)) / wave));
  sheet.computeVertexNormals();
  return sheet;
}
/** The shade of the points of a geometry whose x is within 0.004 of `x` (away from the sheet's edges). */
const shadeNear = (geometry, x) => mean(shades(geometry).filter((p) => Math.abs(p.x - x) < 0.004 && Math.abs(p.y) < 0.06).map((p) => p.shade));

describe('bakeEdges: ridges come out brighter and narrow creases darker, so carved detail looks sharp', () => {
  it('leaves a flat surface as it was', () => {
    const flat = bakeEdges(new THREE.PlaneGeometry(1, 1, 20, 20));
    for (const p of shades(flat)) expect(p.shade).toBeCloseTo(1, 6);
  });

  it('brightens the ridges of a rippled surface and darkens its valleys', () => {
    const sheet = bakeEdges(rippledSheet());
    expect(shadeNear(sheet, 0)).toBeGreaterThan(1.05); // a ridge
    expect(shadeNear(sheet, 0.05)).toBeLessThan(0.95); // a valley
  });

  it('makes a small bead brighter than a big dome (tight bends count, gentle ones hardly do)', () => {
    const bead = bakeEdges(new THREE.SphereGeometry(0.006, 16, 12));
    const dome = bakeEdges(new THREE.SphereGeometry(0.5, 32, 24));
    expect(mean(shades(bead).map((p) => p.shade))).toBeGreaterThan(1.15);
    expect(mean(shades(dome).map((p) => p.shade))).toBeLessThan(1.02);
  });

  it('works on top of the crease shading: it multiplies the colour already there', () => {
    const sheet = rippledSheet();
    sheet.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(sheet.attributes.position.count * 3).fill(0.5), 3));
    const alone = shadeNear(bakeEdges(rippledSheet()), 0);
    expect(shadeNear(bakeEdges(sheet), 0)).toBeCloseTo(0.5 * alone, 5);
  });
});
