import { describe, it, expect, beforeAll } from 'vitest';
import { buildGuardian } from '../src/scene3d/pieces/guardians.js';
import * as THREE from 'three';
import { QUALITY_PRESETS } from '../src/scene3d/quality.js';
import { restingPose, pointsOf } from '../src/cinema/restingPose.js';

const TYPES = ['p', 'r', 'n', 'b', 'q', 'k'];
const COARSE = 0.03; // quick to build, for the tests that don't need detail
const built = {};

beforeAll(async () => {
  for (const type of TYPES) built[type] = await buildGuardian(type, { cell: COARSE });
}, 60_000);

/** Every [x, y, z] point of a figure (body and details). (Not restingPose's pointsOf: that one takes a 3D object.) */
function vertsOf({ body, detail }) {
  const out = [];
  for (const geo of [body, detail]) {
    if (!geo) continue;
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) out.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
  }
  return out;
}

const triangleCount = ({ body, detail }) =>
  [body, detail].reduce((sum, g) => sum + (g ? (g.index ? g.index.count : g.attributes.position.count) / 3 : 0), 0);

describe('the stone guardians (pieceFactory contract)', () => {
  it('every figure stands on the board: its lowest point is at y = 0', () => {
    for (const type of TYPES) {
      const lowest = Math.min(...vertsOf(built[type]).map((p) => p[1]));
      expect(lowest, type).toBeGreaterThan(-0.003);
      expect(lowest, type).toBeLessThan(0.003);
    }
  });

  it('heights: about 0.75 (pawn) to 1.5 (king), in chess order', () => {
    const RANGES = { p: [0.72, 0.85], r: [0.85, 1.0], n: [0.95, 1.1], b: [1.05, 1.2], q: [1.25, 1.4], k: [1.42, 1.58] };
    const heights = TYPES.map((type) => Math.max(...vertsOf(built[type]).map((p) => p[1])));
    TYPES.forEach((type, i) => {
      expect(heights[i], type).toBeGreaterThanOrEqual(RANGES[type][0]);
      expect(heights[i], type).toBeLessThanOrEqual(RANGES[type][1]);
    });
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan(heights[i - 1]);
  });

  it('every figure fits its square: nothing further than 0.39 from its centre', () => {
    for (const type of TYPES) {
      const reach = Math.max(...vertsOf(built[type]).map(([x, , z]) => Math.hypot(x, z)));
      expect(reach, type).toBeLessThanOrEqual(0.39);
    }
  });

  it('every figure faces -z: its eyes are on the front', () => {
    for (const type of TYPES) {
      const { detail } = built[type];
      expect(detail, type).not.toBeNull();
      detail.computeBoundingBox();
      const centreZ = (detail.boundingBox.min.z + detail.boundingBox.max.z) / 2;
      expect(centreZ, type).toBeLessThan(-0.02);
    }
  });

  it('the body has position, normal and uv (for the marble), and one shared index', () => {
    for (const type of TYPES) {
      const { body } = built[type];
      expect(Object.keys(body.attributes).sort(), type).toEqual(['normal', 'position', 'uv']);
      expect(body.index, type).not.toBeNull();
    }
  });

  it('the marble runs on from the carved body into the crisp parts at the same size (v = y / height everywhere)', () => {
    for (const type of TYPES) {
      const pos = built[type].body.attributes.position;
      const uv = built[type].body.attributes.uv;
      const ratios = [];
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.05) ratios.push(uv.getY(i) / pos.getY(i));
      expect(Math.max(...ratios) - Math.min(...ratios), type).toBeLessThan(1e-4);
    }
  });

  it('the carving shortcut (skipping empty air) changes nothing on any figure, at every graphics level', async () => {
    for (const level of ['low', 'medium', 'high']) {
      const { sculptCell: cell, latheSegments: segments } = QUALITY_PRESETS[level];
      for (const type of TYPES) {
        const quick = await buildGuardian(type, { cell, segments });
        const full = await buildGuardian(type, { cell, segments, exact: true });
        const label = `${level} ${type}`;
        expect(quick.body.attributes.position.count, label).toBe(full.body.attributes.position.count);
        expect(Array.from(quick.body.attributes.position.array), label).toEqual(Array.from(full.body.attributes.position.array));
        expect(Array.from(quick.body.index.array), label).toEqual(Array.from(full.body.index.array));
      }
    }
  }, 120_000);

  it('checkmate: the king figure falls well whichever way it goes - onto its side, not propped up or head-down', () => {
    for (const facing of [0, Math.PI]) { // (Black's king is turned round)
      const king = new THREE.Group().add(new THREE.Mesh(built.k.body), new THREE.Mesh(built.k.detail));
      king.rotation.y = facing;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const pose = restingPose(pointsOf(king), { x: Math.cos(a), z: Math.sin(a) });
        const degrees = THREE.MathUtils.radToDeg(pose.tilt);
        expect(degrees, `falling at ${Math.round((a * 180) / Math.PI)} degrees`).toBeGreaterThan(80);
        expect(degrees, `falling at ${Math.round((a * 180) / Math.PI)} degrees`).toBeLessThan(115);
        expect(pose.lift).toBeLessThan(0.1);
      }
    }
  });

  it('a finer grid carves more detail', async () => {
    const fine = await buildGuardian('p', { cell: 0.02 });
    expect(triangleCount(fine)).toBeGreaterThan(triangleCount(built.p) * 1.5);
  });

  it('light enough for integrated graphics: the Medium king has fewer than 25 000 triangles', async () => {
    const king = await buildGuardian('k', { cell: QUALITY_PRESETS.medium.sculptCell, segments: QUALITY_PRESETS.medium.latheSegments });
    expect(triangleCount(king)).toBeLessThan(25_000);
  }, 30_000);
});
