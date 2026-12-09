import { describe, it, expect } from 'vitest';
import {
  sphere,
  roundCone,
  ellipsoid,
  roundBox,
  cylinder,
  torus,
  union,
  smoothUnion,
  subtract,
  intersect,
  above,
  mirrorX,
  rotated,
  translated,
  folds,
  squashedX,
  around,
  displaced,
  bounded,
  chain,
  MAX_RIPPLE,
} from '../src/scene3d/sculpt/sdf.js';
import { sculptGeometry } from '../src/scene3d/sculpt/surfaceNets.js';

describe('signed distance functions: negative inside, 0 on the surface, the distance outside', () => {
  it('sphere', () => {
    const f = sphere(0, 1, 0, 0.5);
    expect(f(0, 1, 0)).toBeCloseTo(-0.5);
    expect(f(0.5, 1, 0)).toBeCloseTo(0);
    expect(f(0, 2, 0)).toBeCloseTo(0.5);
  });

  it('roundCone: a capsule with its own radius at each end', () => {
    const cone = roundCone(0, 0, 0, 0, 1, 0, 0.3, 0.1);
    expect(cone(0, -0.3, 0)).toBeCloseTo(0); // under the wide end
    expect(cone(0, 1.1, 0)).toBeCloseTo(0); // over the narrow end
    expect(cone(0.3, 0, 0)).toBeCloseTo(0); // round the wide end
    expect(cone(0, 0.5, 0)).toBeLessThan(0);
    const capsule = roundCone(0, 0, 0, 0, 1, 0, 0.2, 0.2);
    expect(capsule(0.2, 0.5, 0)).toBeCloseTo(0);
    expect(capsule(0.5, 0.5, 0)).toBeCloseTo(0.3);
  });

  it('ellipsoid, roundBox, cylinder and torus have their inside where expected', () => {
    const egg = ellipsoid(0, 0, 0, 0.3, 0.1, 0.2);
    expect(egg(0.29, 0, 0)).toBeLessThan(0);
    expect(egg(0.31, 0, 0)).toBeGreaterThan(0);
    expect(egg(0, 0.09, 0)).toBeLessThan(0);
    expect(egg(0, 0.11, 0)).toBeGreaterThan(0);

    const box = roundBox(0, 0, 0, 0.2, 0.1, 0.3, 0.02);
    expect(box(0.19, 0, 0)).toBeLessThan(0);
    expect(box(0.21, 0, 0)).toBeCloseTo(0.01);

    const post = cylinder(0, 0, 0.2, 0, 0.5, 0.02); // standing from y = 0 to y = 0.5
    expect(post(0.19, 0.25, 0)).toBeLessThan(0);
    expect(post(0.21, 0.25, 0)).toBeCloseTo(0.01);
    expect(post(0, 0.51, 0)).toBeGreaterThan(0);
    expect(post(0, -0.01, 0)).toBeGreaterThan(0);

    const ring = torus(0, 1, 0, 0.3, 0.05); // lying flat at y = 1
    expect(ring(0.3, 1, 0)).toBeCloseTo(-0.05);
    expect(ring(0, 1, 0)).toBeCloseTo(0.25);
  });

  it('smoothUnion melts shapes together: never outside the plain union, and it fills the neck between them', () => {
    const a = sphere(-0.3, 0, 0, 0.35);
    const b = sphere(0.3, 0, 0, 0.35);
    const hard = union(a, b);
    const soft = smoothUnion(0.2, a, b);
    for (const [x, y, z] of [[0, 0, 0], [0, 0.3, 0], [0.5, 0.1, -0.2], [-1, 0, 0], [0, 0, 1]]) {
      expect(soft(x, y, z)).toBeLessThanOrEqual(hard(x, y, z) + 1e-12);
    }
    expect(soft(0, 0.2, 0)).toBeLessThan(hard(0, 0.2, 0));
    expect(soft(-1, 0, 0)).toBeCloseTo(hard(-1, 0, 0)); // far from the neck: unchanged
  });

  it('subtract carves, intersect keeps the overlap, above() cuts off everything below a height', () => {
    const shell = subtract(sphere(0, 0, 0, 0.5), sphere(0, 0, 0, 0.3));
    expect(shell(0, 0, 0)).toBeGreaterThan(0);
    expect(shell(0.4, 0, 0)).toBeLessThan(0);
    const lens = intersect(sphere(-0.2, 0, 0, 0.5), sphere(0.2, 0, 0, 0.5));
    expect(lens(0, 0, 0)).toBeLessThan(0);
    expect(lens(0.6, 0, 0)).toBeGreaterThan(0);
    const dome = above(sphere(0, 0, 0, 0.5), 0);
    expect(dome(0, 0.1, 0)).toBeLessThan(0);
    expect(dome(0, -0.1, 0)).toBeGreaterThan(0);
  });

  it('mirrorX copies a shape to the other side; rotated turns it; translated moves it', () => {
    const ears = mirrorX(sphere(0.2, 0, 0, 0.05));
    expect(ears(0.2, 0, 0)).toBeCloseTo(-0.05);
    expect(ears(-0.2, 0, 0)).toBeCloseTo(-0.05);

    const bar = rotated(roundBox(0, 0, 0, 0.5, 0.05, 0.05), { z: Math.PI / 2 }); // along x -> along y
    expect(bar(0, 0.4, 0)).toBeLessThan(0);
    expect(bar(0.4, 0, 0)).toBeGreaterThan(0);
    const leaning = rotated(roundBox(0, 0.5, 0, 0.05, 0.5, 0.05), { x: Math.PI / 2 }, [0, 0, 0]); // tipped forward round the origin
    expect(leaning(0, 0, 0.8)).toBeLessThan(0); // +y turned by +90 degrees round x points to +z
    expect(leaning(0, 0.8, 0)).toBeGreaterThan(0);

    const moved = translated(sphere(0, 0, 0, 0.1), 1, 2, 3);
    expect(moved(1, 2, 3)).toBeCloseTo(-0.1);
  });
});

/** Every triangle as three [x, y, z] points. */
function triangles(geometry) {
  const pos = geometry.attributes.position;
  const index = geometry.index.array;
  const out = [];
  for (let t = 0; t < index.length; t += 3) {
    out.push([0, 1, 2].map((c) => [pos.getX(index[t + c]), pos.getY(index[t + c]), pos.getZ(index[t + c])]));
  }
  return out;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a) => Math.sqrt(dot(a, a));

describe('squashedX: a shape made narrower from side to side', () => {
  it("is narrower along x only (a horse's neck: deeper than it is wide)", () => {
    const thin = squashedX(sphere(0, 0, 0, 0.5), 0.5);
    expect(thin(0.25, 0, 0)).toBeCloseTo(0, 6); // the sides come in to x = 0.25
    expect(thin(0, 0.5, 0)).toBeCloseTo(0, 6); // the top and the front stay where they were
    expect(thin(0, 0, -0.5)).toBeCloseTo(0, 6);
    expect(thin(0.3, 0, 0)).toBeGreaterThan(0);
  });

  it('never overstates the distance (so the carving shortcut stays safe)', () => {
    const thin = squashedX(sphere(0, 0, 0, 0.5), 0.5);
    expect(thin(1, 0, 0)).toBeLessThanOrEqual(0.75 + 1e-9); // the true distance from (1, 0, 0) is 0.75
    expect(thin(0, 1, 0)).toBeLessThanOrEqual(0.5 + 1e-9); // ...and from (0, 1, 0), 0.5
  });
});

describe('sculptGeometry: an SDF becomes a mesh (naive surface nets)', () => {
  const ball = sphere(0, 0, 0, 0.5);
  const box = { min: [-0.62, -0.62, -0.62], max: [0.62, 0.62, 0.62] };

  it('a sphere: its points lie on the sphere, and its normals point straight out', async () => {
    const geo = await sculptGeometry(ball, { ...box, cell: 0.05, height: 1 });
    const pos = geo.attributes.position;
    const normal = geo.attributes.normal;
    expect(pos.count).toBeGreaterThan(500);
    for (let i = 0; i < pos.count; i++) {
      const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      expect(length(p)).toBeCloseTo(0.5, 2);
      const n = [normal.getX(i), normal.getY(i), normal.getZ(i)];
      expect(dot(n, p) / length(p)).toBeGreaterThan(0.98);
    }
  });

  it('a sphere comes out closed (no holes) and wound outwards (three.js draws the front of each triangle)', async () => {
    const geo = await sculptGeometry(ball, { ...box, cell: 0.05, height: 1 });
    const edges = new Map(); // edge (by position: the texture seam doubles some points) -> times used
    const key = (p) => p.map((v) => v.toFixed(5)).join(',');
    for (const [a, b, c] of triangles(geo)) {
      expect(dot(cross(sub(b, a), sub(c, a)), [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]])).toBeGreaterThan(0);
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const e = [key(p), key(q)].sort().join('|');
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every((n) => n === 2)).toBe(true);
  });

  it('the marble wraps round the shape without a seam: no triangle spans more than half the texture (except right on the axis)', async () => {
    const geo = await sculptGeometry(ball, { ...box, cell: 0.05, height: 1 });
    const uv = geo.attributes.uv;
    const pos = geo.attributes.position;
    const index = geo.index.array;
    for (let t = 0; t < index.length; t += 3) {
      const verts = [index[t], index[t + 1], index[t + 2]];
      const nearAxis = verts.some((v) => Math.hypot(pos.getX(v), pos.getZ(v)) < 0.08);
      if (nearAxis) continue;
      const us = verts.map((v) => uv.getX(v));
      expect(Math.max(...us) - Math.min(...us)).toBeLessThanOrEqual(0.5);
    }
    for (let v = 0; v < pos.count; v++) expect(uv.getY(v)).toBeCloseTo(pos.getY(v) / 1, 5); // v = y / height
  });

  it('a figure standing on y = 0 has no bottom (it is never seen), and still reaches down to 0', async () => {
    const puck = above(cylinder(0, 0, 0.3, -0.5, 0.2, 0.03), 0);
    const geo = await sculptGeometry(puck, { min: [-0.4, -0.1, -0.4], max: [0.4, 0.3, 0.4], cell: 0.04, height: 0.2 });
    let lowest = Infinity;
    for (const tri of triangles(geo)) {
      lowest = Math.min(lowest, ...tri.map((p) => p[1]));
      expect(tri.every((p) => p[1] < 0.01)).toBe(false); // no triangle lies flat on the bottom
    }
    expect(lowest).toBeCloseTo(0, 2);
  });

  it('a finer grid gives more detail (more triangles)', async () => {
    const coarse = await sculptGeometry(ball, { ...box, cell: 0.1, height: 1 });
    const fine = await sculptGeometry(ball, { ...box, cell: 0.05, height: 1 });
    expect(fine.index.count).toBeGreaterThan(coarse.index.count * 3);
  });

  it('it skips the empty air round the shape: far fewer questions than grid points', async () => {
    let calls = 0;
    const small = sphere(0, 0, 0, 0.2);
    const counted = (x, y, z) => {
      calls++;
      return small(x, y, z);
    };
    const wide = { min: [-1, -1, -1], max: [1, 1, 1], cell: 0.05, height: 1 }; // a big box round a small ball
    await sculptGeometry(counted, wide);
    const points = 41 ** 3; // (2 / 0.05 + 1) points along each side
    expect(calls).toBeLessThan(points * 0.2);
  });

  // Everything that bends the "distance" rules a little: blends, an egg, folds, a thin tilted plate.
  const tricky = above(
    smoothUnion(
      0.05,
      folds(roundCone(0, 0, 0, 0, 0.8, 0, 0.25, 0.1), { count: 11, depth: 0.012 }),
      ellipsoid(0.1, 0.9, 0, 0.026, 0.12, 0.05),
      rotated(roundBox(0, 0.5, -0.25, 0.12, 0.1, 0.008, 0.004), { x: 0.6 }, [0, 0.5, -0.25]),
    ),
    0,
  );

  it('...and skipping it changes nothing: the same mesh as asking about every grid point', async () => {
    for (const cell of [0.015, 0.02, 0.028, 0.05]) {
      const box = { min: [-0.42, -0.04, -0.42], max: [0.42, 1.1, 0.42], cell, height: 1 };
      const quick = await sculptGeometry(tricky, box);
      const full = await sculptGeometry(tricky, { ...box, exact: true });
      expect(quick.attributes.position.count, `cell ${cell}`).toBe(full.attributes.position.count);
      expect(Array.from(quick.attributes.position.array), `cell ${cell}`).toEqual(Array.from(full.attributes.position.array));
      expect(Array.from(quick.index.array), `cell ${cell}`).toEqual(Array.from(full.index.array));
    }
  });

  it('it lets the browser breathe while it works (calls tick)', async () => {
    let ticks = 0;
    await sculptGeometry(ball, { ...box, cell: 0.05, height: 1, tick: async () => ticks++ });
    expect(ticks).toBeGreaterThan(3);
  });
});

/** The same "random" points every run (a tiny seeded generator). */
function randomPoints(count, [x0, y0, z0], [x1, y1, z1], seed = 7) {
  let state = seed;
  const rand = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: count }, () => [x0 + rand() * (x1 - x0), y0 + rand() * (y1 - y0), z0 + rand() * (z1 - z0)]);
}

/** The carving shortcut must change nothing: the same mesh as asking about every grid point. */
async function expectShortcutSafe(shape, box) {
  const quick = await sculptGeometry(shape, box);
  const full = await sculptGeometry(shape, { ...box, exact: true });
  expect(quick.index.count).toBeGreaterThan(0);
  expect(Array.from(quick.attributes.position.array)).toEqual(Array.from(full.attributes.position.array));
  expect(Array.from(quick.index.array)).toEqual(Array.from(full.index.array));
}

describe('around: copies of a shape all the way round the upright axis (fur, shingles, crown points)', () => {
  const step = (2 * Math.PI) / 6;
  const petal = ellipsoid(0.25, 0.1, 0, 0.06, 0.05, 0.05);
  const ring = around(petal, 6);
  /** The same 6 copies the long way: the point turned back to each copy in turn. */
  const everyCopy = (x, y, z) => {
    let best = Infinity;
    for (let k = 0; k < 6; k++) {
      const c = Math.cos(k * step);
      const s = Math.sin(k * step);
      best = Math.min(best, petal(x * c + z * s, y, -x * s + z * c));
    }
    return best;
  };

  it('puts `count` copies evenly round, the first one where the shape was made', () => {
    for (let k = 0; k < 6; k++) {
      expect(ring(0.25 * Math.cos(k * step), 0.1, 0.25 * Math.sin(k * step)), `copy ${k}`).toBeLessThan(-0.045); // (deep inside)
    }
    expect(ring(0.25 * Math.cos(step / 2), 0.1, 0.25 * Math.sin(step / 2))).toBeGreaterThan(0); // between two copies
  });

  it('answers exactly as asking every copy would (though it only asks the nearest three)', () => {
    for (const [x, y, z] of randomPoints(3000, [-0.6, -0.3, -0.6], [0.6, 0.5, 0.6])) {
      expect(ring(x, y, z)).toBeCloseTo(everyCopy(x, y, z), 9);
    }
  });
});

describe('displaced: a surface pushed in and out a little (fur, wood grain, beard strands)', () => {
  const ball = sphere(0, 0, 0, 0.4);
  const wave = (x, y, z) => Math.sin(90 * x) * Math.sin(90 * y) * Math.sin(90 * z);
  const furry = displaced(ball, wave, MAX_RIPPLE);

  it('moves the surface by at most the amplitude', () => {
    let biggest = 0;
    for (const p of randomPoints(2000, [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5])) biggest = Math.max(biggest, Math.abs(furry(...p) - ball(...p)));
    expect(biggest).toBeLessThanOrEqual(MAX_RIPPLE + 1e-12);
    expect(biggest).toBeGreaterThan(MAX_RIPPLE * 0.9);
  });

  it('refuses ripples deeper than the carving shortcut allows for', () => {
    expect(() => displaced(ball, wave, MAX_RIPPLE * 1.01)).toThrow(RangeError);
  });

  it('the carving shortcut still changes nothing, however fine the ripples', async () => {
    await expectShortcutSafe(furry, { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5], cell: 0.02, height: 1 });
  });
});

describe('bounded: a quick answer far from a part, the exact one near it', () => {
  // (Exact distances here - a plain union - so "never more than the real distance" can be checked.)
  const part = union(sphere(0.3, 0.5, 0, 0.08), roundCone(0.3, 0.4, 0, 0.3, 0.62, 0, 0.04, 0.03));
  const min = [0.2, 0.34, -0.09];
  const max = [0.4, 0.66, 0.09]; // the part fits inside this box

  const boxDistance = ([x, y, z]) =>
    Math.hypot(Math.max(min[0] - x, 0, x - max[0]), Math.max(min[1] - y, 0, y - max[1]), Math.max(min[2] - z, 0, z - max[2]));

  it('near the part (within 0.12 of its box) it answers exactly as the part does', () => {
    const quick = bounded(part, min, max);
    let checked = 0;
    for (const p of randomPoints(3000, [0.05, 0.19, -0.24], [0.55, 0.81, 0.24])) {
      if (boxDistance(p) > 0.12) continue;
      expect(quick(...p)).toBe(part(...p));
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('far away it answers less than the part would (never more), without asking the part at all', () => {
    let asked = 0;
    const counted = (x, y, z) => {
      asked++;
      return part(x, y, z);
    };
    const quick = bounded(counted, min, max);
    for (const p of randomPoints(2000, [-1, -1, -1], [1, 2, 1])) {
      if (boxDistance(p) < 0.2) continue;
      expect(quick(...p)).toBeLessThanOrEqual(part(...p) + 1e-12);
    }
    expect(asked).toBe(0);
  });

  it('the carving shortcut changes nothing', async () => {
    const figure = smoothUnion(0.04, roundCone(0, 0, 0, 0, 0.6, 0, 0.2, 0.1), bounded(part, min, max));
    for (const cell of [0.015, 0.028]) {
      await expectShortcutSafe(figure, { min: [-0.3, -0.04, -0.3], max: [0.5, 0.8, 0.3], cell, height: 1 });
    }
  });
});

describe('chain: round cones joined end to end (necks, braids, tails)', () => {
  it('passes through every joint, as thick there as that joint\'s radius', () => {
    const neck = chain([[0, 0, 0], [0, 0.3, 0.1], [0, 0.5, 0]], [0.1, 0.07, 0.05]);
    expect(neck(0, 0, 0)).toBeCloseTo(-0.1);
    expect(neck(0, 0.3, 0.1)).toBeCloseTo(-0.07);
    expect(neck(0, 0.5, 0)).toBeCloseTo(-0.05);
    expect(neck(0, 0.6, 0)).toBeCloseTo(0.05);
    expect(neck(0.2, 0.3, 0.1)).toBeGreaterThan(0.1);
  });
});
