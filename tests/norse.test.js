import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { buildNorse } from '../src/scene3d/pieces/norse.js';
import { QUALITY_PRESETS } from '../src/scene3d/quality.js';
import { restingPose, pointsOf } from '../src/cinema/restingPose.js';

const TYPES = ['p', 'r', 'n', 'b', 'q', 'k'];
const COARSE = 0.03; // quick to build, for the tests that don't need detail
const built = {};

beforeAll(async () => {
  for (const type of TYPES) built[type] = await buildNorse(type, { cell: COARSE });
}, 90_000);

/** Every part of a figure that moves, children too: [{ part, parent }] (parent null: it hangs from the body). */
function partsOf(figure) {
  const out = [];
  const walk = (parts, parent) => {
    for (const part of parts ?? []) {
      out.push({ part, parent });
      walk(part.parts, part);
    }
  };
  walk(figure.parts, null);
  return out;
}

/** All of a figure's meshes as they stand at rest: body, details, and every moving part's. */
const geometriesOf = (figure) => [figure, ...partsOf(figure).map(({ part }) => part)].flatMap(({ body, detail }) => [body, detail]).filter(Boolean);

/** Every [x, y, z] point of a figure, moving parts included. (Not restingPose's pointsOf: that one takes a 3D object.) */
function vertsOf(figure) {
  const out = [];
  for (const geo of geometriesOf(figure)) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) out.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
  }
  return out;
}

const triangleCount = (figure) => geometriesOf(figure).reduce((sum, g) => sum + (g.index ? g.index.count : g.attributes.position.count) / 3, 0);

/** How close the nearest point of a mesh comes to p. */
function nearest(geometry, [x, y, z]) {
  const pos = geometry.attributes.position;
  let best = Infinity;
  for (let i = 0; i < pos.count; i++) best = Math.min(best, Math.hypot(pos.getX(i) - x, pos.getY(i) - y, pos.getZ(i) - z));
  return best;
}

/**
 * The open edges of a mesh: triangle sides that no other triangle shares. (Points are
 * matched by where they are, not by number: a crisp edge has two copies of each point,
 * one per face, with different normals.)
 */
function openEdges(geometry) {
  const pos = geometry.attributes.position;
  const key = (i) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  const index = geometry.index.array;
  const uses = new Map();
  for (let t = 0; t < index.length; t += 3) {
    for (let c = 0; c < 3; c++) {
      const a = index[t + c];
      const b = index[t + ((c + 1) % 3)];
      const [ka, kb] = [key(a), key(b)];
      if (ka === kb) continue;
      const edge = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const use = uses.get(edge) ?? { count: 0, a, b };
      use.count++;
      uses.set(edge, use);
    }
  }
  return [...uses.values()].filter((u) => u.count === 1).map(({ a, b }) => [a, b].map((i) => [pos.getX(i), pos.getY(i), pos.getZ(i)]));
}

describe('the Norse figures (pieceFactory contract)', () => {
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

  it('every figure faces -z: its eyes (or the tower\'s door) are on the front', () => {
    for (const type of TYPES) {
      const detail = built[type].detail ?? partsOf(built[type]).map(({ part }) => part.detail).find(Boolean); // (the dragon's eyes turn with its neck)
      expect(detail, type).toBeTruthy();
      detail.computeBoundingBox();
      const centreZ = (detail.boundingBox.min.z + detail.boundingBox.max.z) / 2;
      expect(centreZ, type).toBeLessThan(-0.02);
    }
  });

  it('the body has position, normal, uv (for the marble) and color (the crease shading), and one shared index', () => {
    for (const type of TYPES) {
      const { body } = built[type];
      expect(Object.keys(body.attributes).sort(), type).toEqual(['color', 'normal', 'position', 'uv']);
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

  it('no holes: every open edge is on the floor or buried inside the figure (where parts are joined)', () => {
    for (const type of TYPES) {
      const { body, solid } = built[type];
      const visible = openEdges(body).filter((edge) => edge.some(([x, y, z]) => y > 0.002 && solid(x, y, z) > -0.002));
      expect(visible.length, `${type}: open edges in sight, e.g. ${JSON.stringify(visible[0])}`).toBe(0);
    }
  });

  it('the creases are shaded, the open surfaces are not', () => {
    for (const type of TYPES) {
      const { body, solid } = built[type];
      const { position: pos, normal: nor, color } = body.attributes;
      const shades = [];
      const seen = []; // the surface you can see: a small step out of it leaves the figure.
      for (let i = 0; i < color.count; i++) { // (Where parts overlap, the surface inside the other part is hidden - and rightly dark.)
        shades.push(color.getX(i));
        const out = solid(pos.getX(i) + nor.getX(i) * 0.01, pos.getY(i) + nor.getY(i) * 0.01, pos.getZ(i) + nor.getZ(i) * 0.01);
        if (out > 0.002) seen.push(color.getX(i));
      }
      seen.sort((a, b) => a - b);
      expect(Math.min(...shades), type).toBeLessThan(0.7); // the darkest crease
      expect(seen.length, type).toBeGreaterThan(color.count / 3); // (the watchtower's planks and posts overlap a lot)
      expect(seen[Math.floor(seen.length / 2)], type).toBeGreaterThan(0.85); // most of what you see is open
    }
  });

  it('sharp edges: ridges catch the light (brighter than the open surface) and no point is blown out', async () => {
    for (const type of TYPES) {
      const { body } = await buildNorse(type, { cell: QUALITY_PRESETS.medium.sculptCell });
      const color = body.attributes.color;
      let bright = 0;
      let brightest = 0;
      for (let i = 0; i < color.count; i++) {
        if (color.getX(i) > 1.05) bright++;
        brightest = Math.max(brightest, color.getX(i));
      }
      expect(bright / color.count, type).toBeGreaterThan(0.02); // nose ridges, rims, braids, strands, plank edges...
      expect(brightest, type).toBeLessThanOrEqual(1.25 + 1e-6);
    }
  }, 60_000);

  it('the carving shortcut (skipping empty air) changes nothing on any figure, at every graphics level', async () => {
    for (const level of ['low', 'medium', 'high']) {
      const { sculptCell: cell, latheSegments: segments } = QUALITY_PRESETS[level];
      for (const type of TYPES) {
        const quick = await buildNorse(type, { cell, segments });
        const full = await buildNorse(type, { cell, segments, exact: true });
        const label = `${level} ${type}`;
        expect(quick.body.attributes.position.count, label).toBe(full.body.attributes.position.count);
        expect(Array.from(quick.body.attributes.position.array), label).toEqual(Array.from(full.body.attributes.position.array));
        expect(Array.from(quick.body.index.array), label).toEqual(Array.from(full.body.index.array));
      }
    }
  }, 300_000);

  it('checkmate: the king figure falls well whichever way it goes - onto its side, not propped up or head-down', () => {
    for (const facing of [0, Math.PI]) { // (Black's king is turned round)
      const king = new THREE.Group().add(...geometriesOf(built.k).map((g) => new THREE.Mesh(g))); // (the axe and its arm at rest)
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
    const fine = await buildNorse('k', { cell: 0.02 });
    expect(triangleCount(fine)).toBeGreaterThan(triangleCount(built.k) * 1.4);
  }, 30_000);

  it('light enough for integrated graphics: a whole Medium board (32 figures) has fewer than 450 000 triangles, no figure more than 32 000', async () => {
    const onBoard = { p: 16, r: 4, n: 4, b: 4, q: 2, k: 2 };
    const { sculptCell: cell, latheSegments: segments } = QUALITY_PRESETS.medium;
    let board = 0;
    for (const type of TYPES) {
      const figure = triangleCount(await buildNorse(type, { cell, segments }));
      expect(figure, type).toBeLessThan(32_000);
      board += figure * onBoard[type];
    }
    expect(board).toBeLessThan(450_000);
  }, 60_000);
});

describe('moving parts (for the fights and the idle life)', () => {
  const MOVING = { p: ['arm', 'shield', 'weapon'], r: [], n: ['neck'], b: ['arm', 'weapon'], q: ['arm', 'weapon'], k: ['arm', 'weapon'] };
  // A point on each weapon well away from the hand: the spear's point, the middle of the staff, the sword's point, the top of the axe's haft.
  const WEAPON_POINTS = { p: [0.146, 0.815, -0.074], b: [0.172, 0.45, -0.077], q: [-0.187, 0.165, 0.022], k: [0.255, 1.375, -0.05] };

  it("each figure has its moving parts: weapon arms and weapons, the pawn's shield, the dragon's neck (the tower has none)", () => {
    for (const type of TYPES) {
      expect(partsOf(built[type]).map(({ part }) => part.name).sort(), type).toEqual(MOVING[type]);
    }
  });

  it('every part turns about a pivot buried in both itself and what it hangs from, so turning it never opens a gap', () => {
    for (const type of TYPES) {
      for (const { part, parent } of partsOf(built[type])) {
        const [x, y, z] = part.pivot;
        expect(part.solid(x, y, z), `${type} ${part.name}`).toBeLessThan(-0.004);
        expect((parent ?? { solid: built[type].bodySolid }).solid(x, y, z), `${type} ${part.name} in ${parent?.name ?? 'the body'}`).toBeLessThan(-0.004);
      }
    }
  });

  it('the weapons are carried by the weapon part, not carved into the body', () => {
    for (const [type, point] of Object.entries(WEAPON_POINTS)) {
      const weapon = partsOf(built[type]).find(({ part }) => part.name === 'weapon').part;
      expect(nearest(weapon.body, point), type).toBeLessThan(0.015);
      expect(nearest(built[type].body, point), type).toBeGreaterThan(0.03);
    }
  });

  it('the parts are made like the body (marble, normals, shading) and have no holes', () => {
    for (const type of TYPES) {
      for (const { part } of partsOf(built[type])) {
        expect(Object.keys(part.body.attributes).sort(), `${type} ${part.name}`).toEqual(['color', 'normal', 'position', 'uv']);
        const { solid } = built[type];
        const visible = openEdges(part.body).filter((edge) => edge.some(([x, y, z]) => y > 0.002 && solid(x, y, z) > -0.002));
        expect(visible.length, `${type} ${part.name}: open edges in sight, e.g. ${JSON.stringify(visible[0])}`).toBe(0);
      }
    }
  });
});
