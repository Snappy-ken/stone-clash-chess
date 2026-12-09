import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  sphere,
  roundCone,
  ellipsoid,
  roundBox,
  cylinder,
  torus,
  union,
  smin,
  smoothUnion,
  smoothSubtract,
  intersect,
  mirrorX,
  rotated,
  folds,
  squashedX,
  displaced,
  bounded,
  chain,
} from '../sculpt/sdf.js';
import { sculptGeometry } from '../sculpt/surfaceNets.js';
import { bakeOcclusion, bakeEdges } from '../sculpt/occlusion.js';
import { lathe, arc, rod, rope, ball, ring, facing, sweep, slab, blade, prism, plankShield, shingledRoof } from './crisp.js';

/*
 * THE NORSE SET - six figures carved in code, in the spirit of old Norse carving.
 *
 *   pawn    a spearman: conical helmet with a nose guard, beard, round shield, spear
 *   rook    a wooden watchtower: stave walls, a door, arched windows, shingled roofs
 *           with dragon-head eaves
 *   knight  a dragon: its body coiled on the base, the neck rising, jaws open,
 *           horns and a crest of spines
 *   bishop  a seer in a deep pointed hood and a fur cloak, a long beard,
 *           a staff with a raven perched on top
 *   queen   a queen with two long braids, a crown of leaves, a fur cape,
 *           a drinking horn in her hand and a sword at her hip
 *   king    a jarl-king in a fur mantle: crown, forked and braided beard,
 *           a great axe at his side
 *
 * HOW A FIGURE IS MADE (buildNorse, at the bottom)
 *   1. Its body is carved from an SDF (see ../sculpt/sdf.js), on the grid the
 *      graphics quality asks for.
 *   2. Small, busy parts - heads, beards, the raven - are carved on their own on
 *      a grid twice as fine (a "fine region"): four times the detail where it
 *      counts, without the cost spreading over the whole figure. Faces get a
 *      grid finer still (FACE). The regions simply overlap the body and each
 *      other; the seams hide under helmets, hoods, beards, hair and capes.
 *   3. Thin, sharp things - weapons, the shield, crowns, the turned base - are
 *      built from triangles (crisp.js).
 *   4. Everything is merged into one mesh, and its creases are shaded
 *      (../sculpt/occlusion.js), worked out from one SDF of the whole figure.
 *   5. MOVING PARTS. What a figure fights with - an arm with its weapon, the
 *      pawn's shield arm, the dragon's neck - is carved apart from the body
 *      (a "part", built just like the body, steps 1-4) so it can turn: the
 *      fights swing it, the idle life sways it (see ../rig.js). Each part turns
 *      about its PIVOT - the shoulder, the fist, the base of the neck - which
 *      is the centre of the ball the part starts with, buried in what it hangs
 *      from: turning about the centre of a ball leaves the ball where it is, so
 *      the joint never opens. Parts are carved where they rest, so a figure
 *      looks exactly the same until something moves.
 *
 * Every figure faces -z, its right hand on the +x side. One square = 1 unit.
 */

const REACH = 0.42; // the carving box's half-width (the tests keep every figure within 0.39)
const FINE = 0.5; // fine regions are carved on a grid this much finer
const FACE = 0.35; // faces finer still: their features are only a few millimetres across
const ARM = 0.75; // the moving arms: a little finer than the body, for the hands

// ============================================================ small helpers

/**
 * Only where both shapes are, the edge between them rounded off by about k.
 * `b` should be the simple one (a plane, a slice): far outside it, its own
 * answer will do (never more than the true one), and `a` isn't asked at all.
 */
const smoothIntersect = (k, a, b) => (x, y, z) => {
  const db = b(x, y, z);
  return db > k + 0.12 ? db : -smin(-a(x, y, z), -db, k);
};
/** Everything further back than z0 (the back half of a figure: cloaks, pelts). */
const behind = (z0) => (x, y, z) => z0 - z;
/** Everything higher than y0. */
const higherThan = (y0) => (x, y, z) => y0 - y;
/** A horizontal slice of space, `half` above and below height y0. */
const sliceAt = (y0, half) => (x, y, z) => Math.abs(y - y0) - half;
/** The shape grown all round by d (a belt is the body grown a little, cut to a band). */
const grown = (shape, d) => (x, y, z) => shape(x, y, z) - d;
/** A box round the parts of a chain of points with radii (for bounded()): [lo, hi]. */
function boxOf(points, radii, slack = 0.01) {
  const r = Math.max(...radii) + slack;
  const lo = [0, 1, 2].map((a) => Math.min(...points.map((p) => p[a])) - r);
  const hi = [0, 1, 2].map((a) => Math.max(...points.map((p) => p[a])) + r);
  return [lo, hi];
}

/** The shape stretched by (sx, sy, sz) about the point c. (Never overstates the distance.) */
function stretched(shape, [sx, sy, sz], [cx, cy, cz]) {
  const k = Math.min(sx, sy, sz, 1);
  return (x, y, z) => shape(cx + (x - cx) / sx, cy + (y - cy) / sy, cz + (z - cz) / sz) * k;
}

/** A shape built round the origin facing +z, turned to face `dir` and moved to `at` - as crisp.facing() does to a mesh. */
function facingShape(shape, dir, at) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...dir).normalize());
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q.invert()).elements;
  return (x, y, z) => {
    const dx = x - at[0];
    const dy = y - at[1];
    const dz = z - at[2];
    return shape(m[0] * dx + m[4] * dy + m[8] * dz, m[1] * dx + m[5] * dy + m[9] * dz, m[2] * dx + m[6] * dy + m[10] * dz);
  };
}

/** Where a ray from `from` along `dir` first meets the shape (sphere tracing). */
function surfaceAlong(shape, from, dir) {
  const d = new THREE.Vector3(...dir).normalize();
  const p = new THREE.Vector3(...from);
  for (let i = 0; i < 200; i++) {
    const step = shape(p.x, p.y, p.z);
    if (step < 1e-4) break;
    p.addScaledVector(d, step * 0.8);
  }
  return [p.x, p.y, p.z];
}

/** Drop repeated points from a lathe profile (a zero-length step would leave a black spot). */
function clean(profile) {
  return profile.filter((p, i) => i === 0 || Math.hypot(p[0] - profile[i - 1][0], p[1] - profile[i - 1][1]) > 1e-6);
}

/**
 * The SDF of a lathe shape: the distance from the point to the profile's
 * outline, measured in the (radius, height) plane - spinning the outline
 * round the y axis spins the distances with it. (`profile` runs from the axis
 * at the bottom round to the axis at the top; Inigo Quilez's polygon distance.)
 */
function revolved(profile) {
  const v = clean(profile);
  return (x, y, z) => {
    const px = Math.hypot(x, z);
    let d = (px - v[0][0]) ** 2 + (y - v[0][1]) ** 2;
    let inside = false;
    for (let i = 0, j = v.length - 1; i < v.length; j = i, i++) {
      const ex = v[j][0] - v[i][0];
      const ey = v[j][1] - v[i][1];
      const wx = px - v[i][0];
      const wy = y - v[i][1];
      const t = Math.min(Math.max((wx * ex + wy * ey) / (ex * ex + ey * ey || 1), 0), 1);
      d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
      const c1 = y >= v[i][1];
      const c2 = y < v[j][1];
      const c3 = ex * wy > ey * wx;
      if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) inside = !inside;
    }
    return (inside ? -1 : 1) * Math.sqrt(d);
  };
}

// ============================================================ shared parts

/**
 * The turned base every figure stands on: a rounded foot, a cove, a bead and
 * a step up to the top, like wood turned on a lathe. Outer radius R, height H.
 */
function baseProfile(R, H) {
  return clean([
    [0, 0],
    [R - 0.006, 0],
    [R, 0.006],
    [R, 0.018],
    [R - 0.006, 0.024],
    [R - 0.015, 0.026],
    ...arc(R - 0.015, 0.038, 0.012, -Math.PI / 2, -Math.PI, 2),
    ...arc(R - 0.027, 0.05, 0.012, -Math.PI / 2, Math.PI / 2, 4),
    [R - 0.034, 0.065],
    [R - 0.038, H - 0.008],
    [R - 0.046, H],
    [0, H],
  ]);
}

/** A base: its mesh and its solid (for the shading). */
function turnedBase(R, H, seg) {
  const profile = baseProfile(R, H);
  return { mesh: lathe(profile, Math.round(seg * 0.8)), solid: bounded(revolved(profile), [-R, 0, -R], [R, H, R]) };
}

/**
 * A head looking along -z: centre (cx, cy, cz), radius r. A skull, a jaw, a
 * brow, a nose, cheekbones, and under the brow two shallow sockets with the
 * eyeballs sitting in them. (An empty, deep socket - what the first carving
 * had - reads as a skull. Only a small dark pupil is a detail: see eyes().)
 */
function head(cx, cy, cz, r, { brow = 1, nose = 1, jaw = 1, cheeks = 1 } = {}) {
  const skull = ellipsoid(cx, cy + 0.08 * r, cz + 0.06 * r, 0.86 * r, r, 0.98 * r);
  const jawShape = ellipsoid(cx, cy - 0.42 * r, cz - 0.2 * r, 0.66 * r * jaw, 0.52 * r, 0.68 * r);
  // The brow: two bars from the middle of the forehead back along each side.
  const browBar = (s) => roundCone(cx, cy + 0.2 * r, cz - 0.8 * r, cx + s * 0.55 * r, cy + 0.17 * r, cz - 0.6 * r, 0.18 * r * brow, 0.13 * r * brow);
  const noseShape = roundCone(cx, cy + 0.12 * r, cz - 0.88 * r, cx, cy - 0.3 * r, cz - 0.88 * r - 0.3 * r * nose, 0.1 * r * nose, 0.17 * r * nose);
  const cheek = (s) => ellipsoid(cx + s * 0.42 * r, cy - 0.22 * r, cz - 0.6 * r, 0.26 * r, 0.2 * r, 0.24 * r * cheeks);
  const socket = (s) => ellipsoid(cx + s * 0.34 * r, cy - 0.02 * r, cz - 0.96 * r, 0.22 * r, 0.14 * r, 0.17 * r);
  const eyeball = (s) => ellipsoid(cx + s * 0.34 * r, cy - 0.03 * r, cz - 0.8 * r, 0.17 * r, 0.095 * r, 0.11 * r);
  const lid = (s) => ellipsoid(cx + s * 0.34 * r, cy + 0.02 * r, cz - 0.805 * r, 0.185 * r, 0.07 * r, 0.118 * r);
  const face = smoothUnion(0.14 * r, skull, jawShape, browBar(1), browBar(-1), noseShape, cheek(1), cheek(-1));
  return smoothUnion(0.02 * r, smoothSubtract(0.04 * r, face, union(socket(1), socket(-1))), eyeball(1), eyeball(-1), lid(1), lid(-1));
}

/** The irises: a dark disc on the front of each of a head()'s eyeballs, its top under the lid. */
function eyes(cx, cy, cz, r, seg) {
  const n = Math.max(6, Math.round(seg / 4));
  return [1, -1].map((s) => new THREE.SphereGeometry(1, n, Math.max(4, n >> 1)).scale(0.065 * r, 0.065 * r, 0.03 * r).translate(cx + s * 0.34 * r, cy - 0.045 * r, cz - 0.902 * r));
}

/** A thick moustache under a head()'s nose, its ends drooping past the mouth. */
function moustache(cx, cy, cz, r) {
  const side = (s) =>
    chain(
      [[cx + s * 0.04 * r, cy - 0.38 * r, cz - 1.02 * r], [cx + s * 0.36 * r, cy - 0.5 * r, cz - 0.93 * r], [cx + s * 0.55 * r, cy - 0.84 * r, cz - 0.78 * r]],
      [0.11 * r, 0.095 * r, 0.045 * r],
    );
  return smoothUnion(0.08 * r, side(1), side(-1));
}

/**
 * A row of sharp V-cut grooves between rounded ridges, as a wave for
 * displaced(): +1 at the bottom of a groove, -1 on top of a ridge, `phase`
 * going once round (2 pi) from one groove to the next. |sin| has a sharp
 * corner where it is 0, so the grooves come out crisp - a plain cos() gives
 * soft, rounded ones, which looked like dripping wax at the carving's size.
 */
const grooves = (phase) => 1 - 2 * Math.abs(Math.sin(phase / 2));

/**
 * Strands (grooves) for a beard or long hair: they fan out from a point far
 * below, so they draw together towards the tip.
 */
function strands(cx, top, bottom, period) {
  const focus = bottom - (top - bottom) * 1.5; // the point they all aim at
  const spread = (top - focus) * ((2 * Math.PI) / period);
  return (x, y, z) => grooves(((x - cx) / Math.max(y - focus, 0.02)) * spread + 0.5 * Math.sin((y - top) * 45));
}

/**
 * A beard hanging from a head()'s jaw, `length` below the mouth, reaching
 * forward to `chestZ` at its lower end (so it lies on the chest). One solid
 * mass, combed with fine, shallow strands: the first carving cut deep grooves,
 * and the strands came apart like tentacles. `fork` (a length) splits its
 * lower end into two points.
 */
function beard(cx, cy, cz, r, { length, width = 1, chestZ, tip = 0.25, fork = 0 }) {
  const top = ellipsoid(cx, cy - 0.72 * r, cz - 0.4 * r, 0.78 * r * width, 0.4 * r, 0.6 * r);
  const y0 = cy - 0.66 * r;
  const y1 = y0 - length;
  const fall = stretched(
    roundCone(cx, y0, cz - 0.52 * r, cx, y1, chestZ, 0.58 * r * width, tip * r),
    [1, 1, 0.62],
    [cx, (y0 + y1) / 2, (cz - 0.52 * r + chestZ) / 2],
  );
  let mass = smoothUnion(0.25 * r, top, fall);
  if (fork) {
    const end = y1 - tip * r;
    mass = smoothSubtract(0.006, mass, roundCone(cx, end - 0.03, chestZ, cx, end + fork, chestZ - 0.004, 0.03, 0.002));
  }
  return displaced(mass, strands(cx, y0, y1 - tip * r, Math.max(0.3 * r, 0.026)), 0.003);
}

/**
 * Wavy fur running down a mantle or pelt: `count` sharp grooves round the
 * upright axis. (Keep them at least 3 carving cells apart - about 0.06 on
 * Medium - or the grid can't hold them and they blur.)
 */
const furWave = (count, waves = 10) => (x, y, z) => grooves(count * Math.atan2(z, x) + 2.2 * Math.sin(y * waves));

/**
 * A fur cape over the shoulders: the shoulders' own shape grown by `thick`,
 * cut off below `low` along a ragged edge of pointed tufts, and carved into
 * locks of fur, one above each tuft, with sharp grooves between them (they
 * run out from the neck over the shoulders and down). (The first version, a
 * ring with locks hanging from it, looked like dripping wax; the second, woolly
 * bumps all over, like lumpy dough - bumps that small are mush at the carving's
 * size.) `shoulders` should be a cheap shape - a couple of ellipsoids. `box` is
 * [lo, hi] round the cape, so the rest of the figure doesn't ask it.
 */
function furCape(shoulders, { low, thick, count = 16, box }) {
  const k = count / 2;
  // The tufts' points are where sin(k * angle) is 0; the grooves fall half-way between them.
  const edge = displaced(higherThan(low), (x, y, z) => 2 * Math.abs(Math.sin(k * Math.atan2(z, x))) - 1, 0.012);
  const locks = (x, y, z) => grooves(2 * k * Math.atan2(z, x) + Math.PI + 0.35 * Math.sin(y * 38));
  return bounded(displaced(smoothIntersect(0.01, grown(shoulders, thick), edge), locks, 0.006), ...box);
}

/** Everything lower than y0. */
const lowerThan = (y0) => (x, y) => y - y0;

/** A cloak hanging down the back from the shoulders (y1) to its hem (y0), with folds. */
function cloak({ y0, y1, r0, r1, z = 0, front = -0.02, count = 9, depth = 0.009 }) {
  const volume = folds(roundCone(0, y0, z, 0, y1, z, r0, r1), { count, depth, phase: 0.4 });
  const back = smoothIntersect(0.02, volume, behind(front));
  return smoothIntersect(0.02, smoothIntersect(0.012, back, higherThan(y0)), lowerThan(y1 + 0.01));
}

/** An arm: shoulder, elbow, wrist, and a fist round whatever it holds at `fist`. */
function arm(shoulder, elbow, wrist, fist, r) {
  const shape = smoothUnion(0.02, chain([shoulder, elbow, wrist], [r, r * 0.84, r * 0.7]), ellipsoid(...fist, r * 0.68, r * 0.78, r * 0.72));
  return bounded(shape, ...boxOf([shoulder, elbow, wrist, fist], [r]));
}

/**
 * An arm as a moving part (see step 5 above): it turns at the shoulder, and
 * `more` adds what it carries (crisp, details, solids) and its child parts -
 * the weapon, turning in the fist. `side`: +1 for a right arm, -1 for a left
 * one (the fights mirror their sideways swings by it). Carved a little finer
 * than the body (ARM): a hand is small.
 */
function armPart(name, [shoulder, elbow, wrist, fist], r, more = {}) {
  // (The carving makes no faces in the outermost layer of its grid, so the box keeps
  // a good cell's width of air all round the arm - or the elbow would come out open.)
  const [min, max] = boxOf([shoulder, elbow, wrist, fist], [r], 0.04);
  return { name, pivot: shoulder, side: 1, regions: [{ shape: arm(shoulder, elbow, wrist, fist, r), min, max, scale: ARM }], ...more };
}

// ============================================================ the pawn: a spearman

function pawn(seg) {
  const R = 0.27;
  const H = 0.085;
  const base = turnedBase(R, H, seg);
  const r = 0.058;
  const [cx, cy, cz] = [0, 0.6, 0];

  const foot = (s) => ellipsoid(s * 0.046, 0.1, -0.03, 0.03, 0.022, 0.052);
  const leg = (s) => chain([[s * 0.045, 0.1, 0], [s * 0.05, 0.19, -0.01], [s * 0.052, 0.29, 0]], [0.029, 0.033, 0.042]);
  const skirt = smoothIntersect(0.01, folds(roundCone(0, 0.235, 0.004, 0, 0.37, 0, 0.1, 0.085), { count: 9, depth: 0.007 }), higherThan(0.228));
  const chest = ellipsoid(0, 0.44, 0.004, 0.104, 0.1, 0.066);
  const shoulders = ellipsoid(0, 0.505, 0.008, 0.126, 0.046, 0.072);
  const core = smoothUnion(0.025, skirt, chest, shoulders);
  const belt = smoothIntersect(0.004, grown(core, 0.01), sliceAt(0.345, 0.012));
  const spearAt = [0.146, -0.074]; // (x, z) of the spear shaft
  const rightArm = [[0.11, 0.495, 0.008], [0.143, 0.405, 0.03], [0.146, 0.387, -0.05], [spearAt[0], 0.385, spearAt[1]]];
  const leftArm = [[-0.11, 0.495, 0.008], [-0.146, 0.405, 0.022], [-0.122, 0.405, -0.06], [-0.116, 0.405, -0.078]];
  const back = cloak({ y0: 0.2, y1: 0.5, r0: 0.122, r1: 0.128, z: 0.012, front: -0.012, count: 8, depth: 0.008 });
  const body = smoothUnion(0.02, foot(1), foot(-1), leg(1), leg(-1), core, belt, back); // (the arms move: they are parts)

  // The head: the face and moustache (on the face grid), the beard and neck (on the fine grid).
  const face = smoothUnion(0.008, head(cx, cy, cz, r, { brow: 1.15 }), moustache(cx, cy, cz, r));
  const beardAndNeck = smoothUnion(0.008, roundCone(0, 0.51, 0.008, 0, 0.575, -0.004, 0.034, 0.031), beard(cx, cy, cz, r, { length: 0.05, chestZ: -0.06, width: 1.05 }));

  // The helmet: a pointed cone with a band, a nose guard and four ridges.
  const helm = [[0, 0.621], [0.05, 0.62], [0.064, 0.617], [0.067, 0.622], [0.067, 0.636], [0.062, 0.653], [0.051, 0.676], [0.033, 0.7], [0.013, 0.716], [0, 0.722]];
  const helmet = [lathe(helm, Math.round(seg * 0.75)), ring(0, 0.629, 0, 0.068, 0.0055, Math.round(seg * 0.75), 5)];
  helmet.push(slab([[-0.0065, 0], [0.0065, 0], [0.0045, -0.044], [-0.0045, -0.044]], 0.005, 0.001).translate(0, 0.633, -0.069));
  for (const a of [1, 3, 5, 7].map((k) => (k * Math.PI) / 4)) {
    const path = helm.slice(4, 9).map(([hr, y]) => [(hr + 0.0012) * Math.sin(a), y, (hr + 0.0012) * Math.cos(a)]);
    helmet.push(sweep(path, path.map(() => 0.0032), { seg: 5, steps: 10 }));
  }

  // The spear, the shield, a ring brooch at the right shoulder and a belt buckle.
  const [sx, sz] = spearAt;
  const spear = [
    rod([sx, 0.086, sz], [sx, 0.745, sz], 0.0095, 0.0085, 8),
    rod([sx, 0.733, sz], [sx, 0.762, sz], 0.0115, 0.0105, 8),
    blade([[0, 0], [0.0105, 0.001], [0.019, 0.016], [0.02, 0.026], [0.011, 0.042], [0, 0.058]], 0.32).translate(sx, 0.76, sz),
  ];
  const shieldDir = [-0.8, 0.05, -0.6];
  const shieldAt = [-0.158, 0.405, -0.04];
  const shield = plankShield(0.115, 0.016, { planks: 5, seg }).map((g) => facing(g, shieldDir, shieldAt));
  const brooch = [
    facing(new THREE.TorusGeometry(0.014, 0.0038, 6, 16), [0.3, 0.4, -1], [0.07, 0.505, -0.072]),
    facing(rod([-0.022, 0.006, 0], [0.022, -0.006, 0], 0.0022, 0.0022, 5), [0.3, 0.4, -1], [0.07, 0.505, -0.074]),
  ];
  const buckleZ = surfaceAlong(body, [0, 0.345, -0.3], [0, 0, 1])[2];
  const buckle = facing(new THREE.TorusGeometry(0.012, 0.0035, 4, 4).rotateZ(Math.PI / 4), [0, 0, -1], [0, 0.345, buckleZ - 0.002]);

  return {
    height: 0.82,
    cut: H - 0.05,
    bodyTop: 0.62,
    body,
    fine: [
      { shape: face, min: [-0.068, 0.53, -0.1], max: [0.068, 0.655, 0.075], scale: FACE }, // (its top is inside the helmet)
      { shape: beardAndNeck, min: [-0.065, 0.46, -0.1], max: [0.065, 0.62, 0.055] },
    ],
    crisp: [base.mesh, ...helmet, ...brooch, buckle],
    solids: [base.solid, bounded(revolved(helm), [-0.07, 0.61, -0.07], [0.07, 0.73, 0.07])],
    details: eyes(cx, cy, cz, r, seg),
    parts: [
      armPart('arm', rightArm, 0.035, {
        parts: [{ name: 'weapon', pivot: rightArm[3], crisp: spear, solids: [roundCone(sx, 0.09, sz, sx, 0.8, sz, 0.01, 0.01)] }],
      }),
      armPart('shield', leftArm, 0.035, {
        side: -1,
        crisp: shield,
        solids: [facingShape(rotated(cylinder(0, 0, 0.115, 0, 0.028, 0.006), { x: Math.PI / 2 }), shieldDir, shieldAt)],
      }),
    ],
  };
}

// ============================================================ the rook: a watchtower

function rook(seg) {
  const R = 0.3;
  const H = 0.1;
  const base = turnedBase(R, H, seg);
  const crisp = [base.mesh];
  const details = [];
  const side = Math.PI / 4; // the tower has 8 sides; side k looks towards angle k * 45 degrees (k = 4: the front, -z)
  const dirOf = (a) => [Math.sin(a), Math.cos(a)];

  // A stone footing, then the lower walls: an 8-sided core clad in upright planks, a post at each corner.
  crisp.push(prism(8, 0.238, 0.232, 0.1, 0.152));
  const wallR = 0.2;
  const apothem = wallR * Math.cos(Math.PI / 8);
  const faceWidth = 2 * wallR * Math.sin(Math.PI / 8);
  crisp.push(prism(8, wallR, wallR, 0.15, 0.5));
  for (let k = 0; k < 8; k++) {
    for (let i = 0; i < 4; i++) {
      if (k === 4 && (i === 1 || i === 2)) continue; // (the doorway)
      const w = faceWidth / 4;
      crisp.push(new THREE.BoxGeometry(w * 0.84, 0.35, 0.012).translate((i - 1.5) * w, 0.325, apothem + 0.004).rotateY(k * side));
    }
    const [ox, oz] = dirOf(k * side + side / 2);
    crisp.push(rod([ox * (wallR + 0.004), 0.15, oz * (wallR + 0.004)], [ox * (wallR + 0.004), 0.5, oz * (wallR + 0.004)], 0.013, 0.013, 6));
  }
  // The door: a dark arched opening in the front with a carved frame.
  const doorZ = -(apothem + 0.002);
  const arch = (w, y0, y1, n = 8) => {
    const pts = [[-w, y0], [-w, y1]];
    for (let i = 1; i < n; i++) pts.push([-w * Math.cos((i / n) * Math.PI), y1 + w * Math.sin((i / n) * Math.PI)]);
    pts.push([w, y1], [w, y0]);
    return pts;
  };
  details.push(slab(arch(0.034, 0.152, 0.29), 0.004).translate(0, 0, doorZ));
  crisp.push(sweep(arch(0.041, 0.152, 0.29).map(([x, y]) => [x, y, doorZ - 0.006]), new Array(11).fill(0.008), { seg: 6, steps: 40 }));

  // The lower roof: shingles, with a dragon's head curling up from every other corner.
  crisp.push(...shingledRoof(8, 0.278, 0.162, 0.47, 0.585, 3));
  const dragonHead = (a, y, r0, len) => {
    const [ox, oz] = dirOf(a);
    const at = (d, dy) => [ox * (r0 + d), y + dy, oz * (r0 + d)];
    return [sweep([at(-0.01, 0), at(len * 0.45, 0.008), at(len * 0.8, 0.03), at(len, 0.05)], [0.013, 0.011, 0.008, 0.002], { seg: 6, steps: 12 }), ball(...at(len * 0.82, 0.026), 0.009, 6)];
  };
  for (let k = 0; k < 4; k++) crisp.push(...dragonHead(side / 2 + k * 2 * side, 0.472, 0.27, 0.052));

  // The upper walls, with arched windows on the three front sides, under a steeper shingled roof.
  crisp.push(prism(8, 0.152, 0.152, 0.56, 0.71));
  const upperApothem = 0.152 * Math.cos(Math.PI / 8);
  for (const k of [3, 4, 5]) {
    details.push(slab(arch(0.019, 0.6, 0.65), 0.004).translate(0, 0, upperApothem + 0.002).rotateY(k * side));
    crisp.push(sweep(arch(0.025, 0.598, 0.65).map(([x, y]) => [x, y, upperApothem + 0.006]), new Array(11).fill(0.006), { seg: 5, steps: 32 }).rotateY(k * side));
  }
  crisp.push(...shingledRoof(8, 0.21, 0.05, 0.69, 0.845, 4));
  for (let k = 0; k < 4; k++) crisp.push(...dragonHead(side * 1.5 + k * 2 * side, 0.692, 0.205, 0.04));

  // The spire.
  crisp.push(prism(8, 0.05, 0.006, 0.835, 0.935), ring(0, 0.84, 0, 0.05, 0.006, seg), ball(0, 0.94, 0, 0.013, seg / 2));

  return {
    height: 0.95,
    body: null,
    fine: [],
    crisp,
    solids: [
      base.solid,
      cylinder(0, 0, 0.228, 0.1, 0.152, 0.004),
      cylinder(0, 0, 0.19, 0.15, 0.5),
      roundCone(0, 0.47, 0, 0, 0.585, 0, 0.255, 0.155),
      cylinder(0, 0, 0.142, 0.56, 0.71),
      roundCone(0, 0.69, 0, 0, 0.845, 0, 0.19, 0.045),
      roundCone(0, 0.835, 0, 0, 0.94, 0, 0.045, 0.006),
    ],
    details,
  };
}

// ============================================================ the knight: a dragon

function knight(seg) {
  const R = 0.3;
  const H = 0.1;
  const base = turnedBase(R, H, seg);

  // Its body lies coiled round the base: from the back, round by its left and
  // the front, tapering all the way, until the tail curls up at its right.
  // (A ring of even thickness - the first try - looked like a rubber ring.)
  const coilPoints = [];
  const coilRadii = [];
  for (let k = 0; k <= 10; k++) {
    const t = k / 10;
    const a = Math.PI / 2 + t * 1.62 * Math.PI; // its angle round the base, atan2(z, x)
    const reach = 0.17 - 0.035 * t;
    coilPoints.push([reach * Math.cos(a), 0.165 - 0.012 * t, reach * Math.sin(a)]);
    coilRadii.push(0.072 - 0.054 * t);
  }
  coilPoints.push([0.118, 0.2, 0.03], [0.1, 0.236, 0.012]); // the tail's tip, curling up
  coilRadii.push(0.011, 0.004);
  const coil = chain(coilPoints, coilRadii);
  // The neck rises from the back of the coil in an S.
  const neckPoints = [[0, 0.18, 0.15], [0, 0.34, 0.165], [0, 0.49, 0.125], [0, 0.61, 0.05], [0, 0.7, -0.004], [0, 0.78, -0.02]];
  const neckRadii = [0.08, 0.072, 0.064, 0.058, 0.054, 0.05];
  const neckFront = (y) => { // how far forward the neck's middle is at height y
    for (let i = 1; i < neckPoints.length; i++) {
      const [, y0, z0] = neckPoints[i - 1];
      const [, y1, z1] = neckPoints[i];
      if (y <= y1 || i === neckPoints.length - 1) return z0 + ((z1 - z0) * Math.min(Math.max((y - y0) / (y1 - y0), 0), 1));
    }
    return 0;
  };
  const plates = (x, y, z) => Math.min(Math.max((neckFront(y) - z) / 0.03, 0), 1) * Math.cos((2 * Math.PI * y) / 0.032);
  const neck = displaced(squashedX(chain(neckPoints, neckRadii), 0.88), plates, 0.0025);
  const body = bounded(coil, ...boxOf(coilPoints, coilRadii)); // (the neck moves: it is a part)

  // The head (carved finer): skull, brows, snout and an open lower jaw.
  const skull = ellipsoid(0, 0.862, 0.004, 0.056, 0.054, 0.074);
  const upperJaw = squashedX(roundCone(0, 0.86, -0.04, 0, 0.848, -0.19, 0.046, 0.03), 0.82);
  const lowerJaw = squashedX(roundCone(0, 0.828, -0.02, 0, 0.762, -0.16, 0.036, 0.021), 0.82);
  const nostrilBumps = mirrorX(sphere(0.017, 0.868, -0.197, 0.013));
  const brow = mirrorX(rotated(ellipsoid(0.032, 0.9, -0.04, 0.022, 0.015, 0.038), { y: -0.25 }, [0.032, 0.9, -0.04]));
  const cheek = mirrorX(ellipsoid(0.034, 0.846, -0.018, 0.026, 0.028, 0.036));
  const neckStub = roundCone(0, 0.85, 0.03, 0, 0.765, 0.0, 0.048, 0.05);
  const nostrils = mirrorX(sphere(0.017, 0.872, -0.211, 0.0062));
  const dragonHead = smoothSubtract(0.005, smoothUnion(0.018, skull, upperJaw, lowerJaw, nostrilBumps, brow, cheek, neckStub), nostrils);

  // Teeth, horns, a crest of spines down the back of the neck, spikes behind the jaw.
  const crisp = [base.mesh];
  const onHead = []; // (everything on the neck and the head turns with the neck)
  for (const s of [1, -1]) {
    for (let i = 0; i < 4; i++) {
      const z = -0.172 + i * 0.026;
      const tUp = (-0.04 - z) / 0.15;
      const yUp = 0.86 - 0.012 * tUp - (0.046 - 0.016 * tUp);
      const xUp = s * 0.82 * (0.046 - 0.016 * tUp) * 0.6;
      onHead.push(rod([xUp, yUp + 0.004, z], [xUp, yUp - (i === 0 ? 0.024 : 0.014), z - 0.002], 0.0042, 0.0004, 5));
      const tDown = (-0.02 - z) / 0.14;
      if (tDown > 1.02) continue;
      const yDown = 0.828 - 0.066 * tDown + (0.036 - 0.015 * tDown);
      const xDown = s * 0.82 * (0.036 - 0.015 * tDown) * 0.6;
      onHead.push(rod([xDown, yDown - 0.004, z + 0.008], [xDown, yDown + (i === 0 ? 0.02 : 0.012), z + 0.006], 0.0038, 0.0004, 5));
    }
    onHead.push(sweep([[s * 0.03, 0.9, 0.03], [s * 0.045, 0.945, 0.08], [s * 0.058, 0.975, 0.14], [s * 0.062, 0.992, 0.2]], [0.016, 0.012, 0.007, 0], { seg: 7, steps: 14 }));
    for (const [dy, dz, len] of [[0, 0, 0.05], [-0.025, 0.005, 0.04]]) {
      onHead.push(rod([s * 0.045, 0.85 + dy, 0.02 + dz], [s * 0.078, 0.858 + dy, 0.02 + dz + len], 0.008, 0, 5));
    }
  }
  const spine = new THREE.CatmullRomCurve3(neckPoints.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  for (let i = 0; i < 11; i++) {
    const t = 0.1 + (0.84 * i) / 10;
    const p = spine.getPoint(t);
    const along = spine.getTangent(t);
    const out = new THREE.Vector3(0, -along.z, along.y).normalize(); // square to the neck, towards its back
    const r = neckRadii[0] + (neckRadii[neckRadii.length - 1] - neckRadii[0]) * t;
    const h = 0.024 + 0.026 * t;
    const len = 0.034 + 0.01 * t;
    const fin = slab([[-len / 2, 0], [len / 2, 0], [-len * 0.75, h]], 0.0065, 0.0012);
    fin.applyMatrix4(new THREE.Matrix4().makeBasis(along, out, new THREE.Vector3(1, 0, 0)));
    onHead.push(fin.translate(p.x + out.x * r * 0.8, p.y + out.y * r * 0.8, p.z + out.z * r * 0.8));
  }

  // A row of smaller fins along the coil's back, getting smaller towards the tail.
  const coilCurve = new THREE.CatmullRomCurve3(coilPoints.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  for (let i = 0; i < 8; i++) {
    const t = 0.1 + (0.72 * i) / 7;
    const p = coilCurve.getPoint(t);
    const along = coilCurve.getTangent(t);
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(along, -along.y).normalize();
    const r = coilRadii[0] + (coilRadii[10] - coilRadii[0]) * Math.min(t / 0.9, 1);
    const h = 0.026 - 0.016 * t;
    const len = 0.03 - 0.012 * t;
    const fin = slab([[-len / 2, 0], [len / 2, 0], [-len * 0.75, h]], 0.0055, 0.001);
    fin.applyMatrix4(new THREE.Matrix4().makeBasis(along, up, new THREE.Vector3().crossVectors(along, up)));
    crisp.push(fin.translate(p.x + up.x * r * 0.8, p.y + up.y * r * 0.8, p.z + up.z * r * 0.8));
  }

  const eyeAt = (s) => surfaceAlong(dragonHead, [s * 0.12, 0.884, -0.058], [-s, 0, 0]);
  const details = [1, -1].map((s) => {
    const [x, y, z] = eyeAt(s);
    return ball(x - s * 0.002, y, z, 0.0085, 8);
  });
  details.push(...[1, -1].map((s) => ball(s * 0.017, 0.872, -0.206, 0.0045, 6)));

  const [neckMin, neckMax] = boxOf(neckPoints, neckRadii, 0.04); // (air all round: see armPart)
  return {
    height: 1.0,
    cut: H - 0.05,
    bodyTop: 0.3, // (just the coil; the neck is carved as a part)
    body,
    fine: [],
    crisp,
    solids: [base.solid],
    details: [],
    parts: [
      {
        name: 'neck',
        pivot: neckPoints[0], // the centre of the ball the neck starts with, inside the coil
        regions: [
          { shape: neck, min: neckMin, max: neckMax },
          { shape: dragonHead, min: [-0.1, 0.7, -0.25], max: [0.1, 0.96, 0.11], scale: FINE },
        ],
        crisp: onHead,
        details,
      },
    ],
  };
}

// ============================================================ the bishop: a hooded seer

function bishop(seg) {
  const R = 0.3;
  const H = 0.1;
  const base = turnedBase(R, H, seg);
  const r = 0.064;
  const [cx, cy, cz] = [0, 0.975, -0.01];

  const robe = folds(roundCone(0, 0.105, 0, 0, 0.62, 0, 0.17, 0.112), { count: 11, depth: 0.008 });
  const hem = torus(0, 0.112, 0, 0.168, 0.015);
  const chest = ellipsoid(0, 0.75, 0.006, 0.12, 0.15, 0.085);
  const shoulders = ellipsoid(0, 0.87, 0.014, 0.143, 0.048, 0.084);
  const core = smoothUnion(0.03, robe, hem, chest, shoulders);
  // A fur cloak down his back, its lower edge ragged.
  const peltVolume = displaced(roundCone(0, 0.32, 0.05, 0, 0.91, 0.035, 0.152, 0.132), furWave(16, 12), 0.006);
  const ragged = (x, y, z) => 0.34 - y + 0.015 * Math.sin(37 * x) * Math.cos(29 * z);
  const pelt = smoothIntersect(0.02, smoothIntersect(0.012, smoothIntersect(0.02, peltVolume, behind(-0.01)), ragged), lowerThan(0.925));
  const staffAt = [0.172, -0.077];
  const rightArm = [[0.135, 0.87, 0.014], [0.18, 0.72, 0.04], [0.174, 0.68, -0.05], [staffAt[0], 0.67, staffAt[1]]];
  const leftArm = arm([-0.135, 0.87, 0.014], [-0.17, 0.7, 0.02], [-0.11, 0.62, -0.08], [-0.095, 0.61, -0.1], 0.036);
  const body = smoothUnion(0.02, core, pelt, leftArm); // (the staff arm moves: it is a part)

  // The head (carved finer): the seer's face and beard in a deep, pointed hood - a cone
  // leaning back, its tip flopped over, the face looking out of its opening. (The
  // pointed top keeps the bishop's tall silhouette.)
  const face = head(cx, cy, cz, r, { brow: 1.2, nose: 1.1 });
  const hoodShell = smoothUnion(
    0.02,
    roundCone(cx, cy - 0.35 * r, cz + 0.2 * r, cx, cy + 1.95 * r, cz + 0.6 * r, 1.3 * r, 0.3 * r),
    roundCone(cx, cy + 1.95 * r, cz + 0.6 * r, cx, cy + 2.3 * r, cz + 1.15 * r, 0.3 * r, 0.09 * r),
  );
  const opening = ellipsoid(cx, cy - 0.12 * r, cz - 1.05 * r, 0.84 * r, 1.08 * r, 0.9 * r);
  const hood = smoothSubtract(0.012, hoodShell, opening);
  const beardShape = beard(cx, cy, cz, r, { length: 0.24, chestZ: -0.095, width: 1.0, tip: 0.22 });
  const seerFace = smoothUnion(0.008, face, moustache(cx, cy, cz, r));
  const seer = smoothUnion(0.008, roundCone(0, 0.86, 0.01, 0, 0.94, -0.005, 0.042, 0.038), hood, beardShape);

  // The raven on the staff (carved finer still: it is small).
  const [rx, rz] = staffAt;
  const ry = 1.035;
  const raven = smoothUnion(
    0.006,
    rotated(ellipsoid(rx, ry, rz, 0.018, 0.021, 0.038), { x: 0.5 }, [rx, ry, rz]),
    sphere(rx, ry + 0.028, rz - 0.03, 0.0128),
    chain([[rx, ry + 0.027, rz - 0.04], [rx, ry + 0.022, rz - 0.062], [rx, ry + 0.015, rz - 0.071]], [0.0085, 0.0042, 0.0012]), // (a raven's heavy beak)
    rotated(roundBox(rx, ry - 0.02, rz + 0.045, 0.014, 0.004, 0.024, 0.003), { x: 0.6 }, [rx, ry - 0.02, rz + 0.045]),
    ...[1, -1].map((s) => rotated(ellipsoid(rx + s * 0.016, ry + 0.003, rz + 0.008, 0.008, 0.018, 0.034), { x: 0.5 }, [rx + s * 0.016, ry + 0.003, rz + 0.008])),
    roundCone(rx, ry - 0.015, rz, rx, ry - 0.035, rz, 0.008, 0.006),
  );

  // Crisp parts: the staff (it turns with his arm), the rope belt with its knot and hanging ends.
  const staff = [
    sweep([[rx, 0.1, rz], [rx - 0.003, 0.4, rz + 0.002], [rx + 0.002, 0.7, rz - 0.001], [rx, 1.0, rz]], [0.012, 0.0115, 0.011, 0.012], { seg: 8, steps: 20 }),
    ball(rx, 1.005, rz, 0.014, 8),
  ];
  const crisp = [base.mesh];
  const beltY = 0.6;
  const beltPoints = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    const [x, , z] = surfaceAlong(core, [Math.cos(a) * 0.35, beltY, Math.sin(a) * 0.35], [-Math.cos(a), 0, -Math.sin(a)]);
    return [x + Math.cos(a) * 0.004, beltY, z + Math.sin(a) * 0.004];
  });
  crisp.push(...rope(beltPoints, 0.0055, { strands: 2, turns: 14, steps: 84, loop: true }));
  const knot = surfaceAlong(core, [0.03, beltY, -0.35], [0, 0, 1]);
  crisp.push(ball(knot[0], beltY, knot[2] - 0.008, 0.014, 8));
  for (const s of [1, -1]) {
    const end = [[knot[0], beltY - 0.01, knot[2] - 0.012], [knot[0] + s * 0.012, beltY - 0.08, knot[2] - 0.014], [knot[0] + s * 0.02, beltY - 0.15, knot[2] - 0.006]];
    crisp.push(...rope(end, 0.005, { strands: 2, turns: 3, steps: 18 }));
    crisp.push(sweep([end[2], [end[2][0], end[2][1] - 0.025, end[2][2]]], [0.008, 0.002], { seg: 6, steps: 3 }));
  }

  const details = eyes(cx, cy, cz, r, seg);
  const ravenEyes = [1, -1].map((s) => ball(rx + s * 0.0115, ry + 0.032, rz - 0.035, 0.0033, 6));

  return {
    height: 1.17,
    cut: H - 0.05,
    bodyTop: 1.0,
    body,
    fine: [
      { shape: seerFace, min: [-0.068, 0.9, -0.11], max: [0.068, 1.06, 0.0], scale: FACE }, // (its back is inside the hood)
      { shape: seer, min: [-0.13, 0.62, -0.19], max: [0.13, 1.19, 0.13] },
    ],
    crisp,
    solids: [base.solid],
    details,
    parts: [
      armPart('arm', rightArm, 0.036, {
        parts: [
          {
            name: 'weapon', // the staff, with the raven on it
            pivot: rightArm[3],
            regions: [{ shape: raven, min: [0.135, 0.965, -0.165], max: [0.21, 1.095, 0.015], scale: 0.35 }],
            crisp: staff,
            details: ravenEyes,
            solids: [roundCone(rx, 0.1, rz, rx, 1.0, rz, 0.012, 0.012), sphere(rx, 1.005, rz, 0.014)],
          },
        ],
      }),
    ],
  };
}

// ============================================================ the queen

function queen(seg) {
  const R = 0.32;
  const H = 0.1;
  const base = turnedBase(R, H, seg);
  const r = 0.076;
  const [cx, cy, cz] = [0, 1.125, -0.006];
  const k = r / 0.068; // (the crown was drawn for a head of radius 0.068)

  const gown = folds(roundCone(0, 0.105, 0, 0, 0.66, 0.004, 0.19, 0.108), { count: 16, depth: 0.006 });
  const hem = torus(0, 0.112, 0, 0.188, 0.016);
  const waist = ellipsoid(0, 0.68, 0, 0.106, 0.07, 0.082);
  const bodice = ellipsoid(0, 0.82, 0.004, 0.122, 0.16, 0.086);
  const bust = (s) => ellipsoid(s * 0.045, 0.835, -0.05, 0.048, 0.042, 0.04);
  const shoulders = ellipsoid(0, 0.955, 0.012, 0.15, 0.05, 0.088);
  const core = smoothUnion(0.03, gown, hem, waist, bodice, bust(1), bust(-1), shoulders);
  const belt = smoothIntersect(0.004, grown(core, 0.009), sliceAt(0.68, 0.013));
  const back = cloak({ y0: 0.13, y1: 0.95, r0: 0.215, r1: 0.152, z: 0.035, front: -0.03, count: 10, depth: 0.01 });
  const cape = furCape(smoothUnion(0.03, bodice, shoulders), { low: 0.915, thick: 0.024, count: 16, box: [[-0.21, 0.87, -0.14], [0.21, 1.07, 0.14]] });
  const hornHand = [0.112, 0.772, -0.112];
  const swordHand = [-0.152, 0.688, -0.094];
  const rightArm = arm([0.15, 0.94, 0.012], [0.19, 0.78, 0.04], [0.13, 0.765, -0.085], hornHand, 0.04);
  const leftArm = [[-0.15, 0.94, 0.012], [-0.2, 0.78, 0.025], [-0.16, 0.7, -0.075], swordHand];
  const neck = roundCone(0, 0.95, 0.008, 0, 1.075, -0.004, 0.042, 0.038);
  const body = smoothUnion(0.02, core, belt, back, cape, neck, rightArm); // (the sword arm moves: it is a part)

  // The head (on the face grid): face, hair parted in the middle and swept back.
  const face = head(cx, cy, cz, r, { brow: 0.55, nose: 0.6, jaw: 0.82, cheeks: 0.9 });
  const mouth = roundCone(cx - 0.17 * r, cy - 0.56 * r, cz - 0.86 * r, cx + 0.17 * r, cy - 0.56 * r, cz - 0.86 * r, 0.035 * r, 0.035 * r);
  const hairShell = ellipsoid(cx, cy + 0.12 * r, cz + 0.1 * r, 0.95 * r, 1.03 * r, 1.05 * r);
  const hairline = union(behind(cz - 0.42 * r), higherThan(cy + 0.42 * r));
  const parting = roundCone(cx, cy + 1.15 * r, cz - 0.9 * r, cx, cy + 1.1 * r, cz + 0.6 * r, 0.04 * r, 0.04 * r);
  const hair = smoothSubtract(
    0.004,
    displaced(intersect(hairShell, hairline), (x, y, z) => Math.cos(22 * Math.atan2(x - cx, y - cy + 2 * r)), 0.0025),
    parting,
  );
  const queenHead = smoothUnion(0.008, smoothSubtract(0.004, face, mouth), hair);

  const crisp = [base.mesh];
  // Two long braids from behind her ears, over her shoulders, down her front.
  for (const s of [1, -1]) {
    const braid = [[s * 0.066, 1.06, 0.03], [s * 0.09, 1.025, -0.035], [s * 0.096, 0.905, -0.098], [s * 0.086, 0.79, -0.106], [s * 0.078, 0.7, -0.098]];
    crisp.push(...rope(braid, 0.0082, { strands: 3, turns: 9, steps: 48 }));
    crisp.push(facing(new THREE.TorusGeometry(0.014, 0.004, 6, 12), [0, 1, 0], [s * 0.078, 0.7, -0.098]));
    crisp.push(sweep([[s * 0.078, 0.696, -0.098], [s * 0.077, 0.67, -0.097], [s * 0.076, 0.655, -0.096]], [0.012, 0.008, 0.002], { seg: 7, steps: 6 }));
  }
  // The crown: a band with leaves, tall and short in turn, a bead on each.
  const bandY = cy + 0.3 * r;
  const band = [[0.066, 0], [0.073, 0], [0.076, 0.006], [0.076, 0.02], [0.073, 0.026], [0.066, 0.026], [0.066, 0]];
  crisp.push(lathe(band.map(([br, by]) => [br * k, bandY + by * k]), Math.round(seg * 0.75)));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const tall = (i % 2 === 0 ? 1 : 0.62) * k;
    const leaf = blade([[0, 0], [0.009 * k, 0.001], [0.014 * tall + 0.003, 0.022 * tall], [0.012 * tall + 0.002, 0.048 * tall], [0.005 * k, 0.07 * tall], [0, 0.085 * tall]], 0.35);
    leaf.rotateX(0.14).rotateY(a).translate(Math.sin(a) * 0.072 * k, bandY + 0.022 * k, Math.cos(a) * 0.072 * k);
    crisp.push(leaf);
    const lean = 0.085 * tall;
    const out = 0.072 * k + lean * Math.sin(0.14);
    crisp.push(ball(Math.sin(a) * out, bandY + 0.022 * k + lean * Math.cos(0.14) + 0.004, Math.cos(a) * out, 0.0065 * k, 6));
  }
  // Two oval brooches on her chest with strings of beads swagged between them.
  for (const s of [1, -1]) {
    const [x, y, z] = surfaceAlong(core, [s * 0.05, 0.872, -0.3], [0, 0, 1]);
    crisp.push(new THREE.SphereGeometry(1, seg / 2, 8).scale(0.024, 0.018, 0.011).translate(x, y, z + 0.002));
    crisp.push(facing(new THREE.TorusGeometry(0.022, 0.0028, 5, 16).scale(1, 0.75, 1), [0, 0, -1], [x, y, z - 0.002]));
    crisp.push(ball(x, y, z - 0.009, 0.004, 6));
  }
  for (const sag of [0.05, 0.085]) {
    for (let i = 1; i < 14; i++) {
      const t = i / 14;
      const x = -0.05 + 0.1 * t;
      const y = 0.867 - sag * 4 * t * (1 - t);
      const z = surfaceAlong(core, [x, y, -0.3], [0, 0, 1])[2];
      crisp.push(ball(x, y, z - 0.002, 0.0048, 6));
    }
  }
  // The drinking horn in her right hand, banded at the rim and the tip.
  const hornPath = [[0.104, 0.87, -0.128], [0.11, 0.8, -0.116], [0.124, 0.742, -0.1], [0.146, 0.703, -0.076], [0.162, 0.692, -0.052]];
  crisp.push(sweep(hornPath, [0.026, 0.02, 0.013, 0.007, 0.002], { seg: 10, steps: 20 }));
  crisp.push(facing(new THREE.TorusGeometry(0.0262, 0.0035, 6, 16), [-0.08, 1, -0.17], [0.104, 0.866, -0.127]));
  crisp.push(ball(0.163, 0.691, -0.05, 0.005, 6));
  // A sword at her left hip, her hand on its pommel (it turns with her arm).
  const [hx, hy, hz] = swordHand;
  const pommel = [hx, hy - 0.02, hz - 0.004];
  const sword = [
    ball(...pommel, 0.012, 8),
    rod([hx, hy - 0.028, hz - 0.002], [hx - 0.006, hy - 0.075, hz + 0.012], 0.0075, 0.0075, 6),
    rod([hx - 0.035, hy - 0.082, hz + 0.02], [hx + 0.024, hy - 0.08, hz + 0.008], 0.0055, 0.0055, 6),
    sweep([[hx - 0.007, hy - 0.08, hz + 0.014], [hx - 0.02, hy - 0.3, hz + 0.065], [hx - 0.034, hy - 0.52, hz + 0.115]], [0.014, 0.0135, 0.011], { seg: 8, steps: 10 }),
    ball(hx - 0.035, hy - 0.525, hz + 0.116, 0.012, 6),
  ];

  return {
    height: 1.28,
    cut: H - 0.05,
    bodyTop: 1.12, // (the whole neck, its top inside the head)
    body,
    fine: [{ shape: queenHead, min: [-0.092, 1.035, -0.125], max: [0.092, 1.225, 0.095], scale: FACE }],
    crisp,
    solids: [
      base.solid,
      roundCone(0.104, 0.87, -0.128, 0.146, 0.703, -0.076, 0.026, 0.007),
      cylinder(0, 0, 0.074 * k, bandY, bandY + 0.026 * k),
      ...[1, -1].map((s) => chain([[s * 0.09, 1.025, -0.035], [s * 0.096, 0.905, -0.098], [s * 0.086, 0.79, -0.106], [s * 0.078, 0.7, -0.098]], [0.02, 0.02, 0.02, 0.02])),
    ],
    details: eyes(cx, cy, cz, r, seg),
    parts: [
      armPart('arm', leftArm, 0.04, {
        side: -1, // (her sword arm is her left)
        parts: [
          {
            name: 'weapon',
            pivot: pommel, // (her hand rests on it)
            crisp: sword,
            solids: [sphere(...pommel, 0.012), roundCone(hx - 0.007, hy - 0.08, hz + 0.014, hx - 0.034, hy - 0.52, hz + 0.115, 0.014, 0.011)],
          },
        ],
      }),
    ],
  };
}

// ============================================================ the king: a jarl-king

function king(seg) {
  const R = 0.34;
  const H = 0.1;
  const base = turnedBase(R, H, seg);
  const r = 0.09;
  const [cx, cy, cz] = [0, 1.265, -0.01];

  const robe = folds(roundCone(0, 0.11, 0, 0, 0.74, 0, 0.205, 0.152), { count: 13, depth: 0.008 });
  const hem = torus(0, 0.116, 0, 0.2, 0.02);
  const shoes = mirrorX(ellipsoid(0.065, 0.11, -0.19, 0.036, 0.024, 0.04));
  const torso = ellipsoid(0, 0.93, 0.01, 0.165, 0.22, 0.108);
  const belly = ellipsoid(0, 0.77, -0.012, 0.158, 0.12, 0.122);
  const shoulders = ellipsoid(0, 1.075, 0.012, 0.2, 0.072, 0.11);
  const core = smoothUnion(0.035, robe, hem, torso, belly, shoulders);
  const belt = smoothIntersect(0.005, grown(core, 0.012), sliceAt(0.725, 0.017));
  // The fur mantle down his back to the knees, open at the front; a woolly fur cape over his shoulders.
  const mantleVolume = displaced(roundCone(0, 0.17, 0.035, 0, 1.06, 0.02, 0.25, 0.19), furWave(24), 0.006);
  const mantle = smoothIntersect(0.025, smoothIntersect(0.02, smoothIntersect(0.025, mantleVolume, behind(-0.075)), higherThan(0.175)), lowerThan(1.085));
  const cape = furCape(smoothUnion(0.035, torso, shoulders), { low: 1.035, thick: 0.03, count: 18, box: [[-0.27, 0.99, -0.17], [0.27, 1.2, 0.17]] });
  const axeAt = [0.255, -0.05]; // (x, z) of the axe's haft
  const rightArm = [[0.185, 1.05, 0.01], [0.24, 0.9, 0.045], [0.252, 0.855, -0.025], [axeAt[0], 0.835, axeAt[1]]];
  const leftArm = arm([-0.185, 1.05, 0.01], [-0.205, 0.88, 0.04], [-0.14, 0.77, -0.105], [-0.115, 0.76, -0.13], 0.056);
  const body = smoothUnion(0.022, core, shoes, belt, mantle, cape, leftArm); // (the axe arm moves: it is a part)

  // The head: face and moustache (on the face grid); the beard, the neck and long hair down his back (on the fine grid).
  const face = head(cx, cy, cz, r, { brow: 1.15, nose: 1.05 });
  const beardShape = beard(cx, cy, cz, r, { length: 0.16, chestZ: -0.122, width: 1.05, tip: 0.42, fork: 0.05 });
  const hair = displaced(ellipsoid(cx, cy - 0.3 * r, cz + 0.52 * r, 0.93 * r, 1.2 * r, 0.72 * r), (x, y, z) => Math.cos(26 * Math.atan2(x - cx, z - cz)), 0.004);
  const kingHead = smoothUnion(0.01, face, moustache(cx, cy, cz, r));
  const beardAndNeck = smoothUnion(0.01, roundCone(0, 1.08, 0.012, 0, 1.2, -0.004, 0.056, 0.05), beardShape, hair);

  const crisp = [base.mesh];
  // The beard ends in two braids, each with a ring.
  for (const s of [1, -1]) {
    const braid = [[s * 0.018, 1.05, -0.128], [s * 0.026, 0.99, -0.134], [s * 0.032, 0.935, -0.13]];
    crisp.push(...rope(braid, 0.0085, { strands: 3, turns: 4, steps: 20 }));
    crisp.push(facing(new THREE.TorusGeometry(0.012, 0.004, 6, 12), [0, 1, 0], [s * 0.032, 0.94, -0.13]));
    crisp.push(sweep([[s * 0.032, 0.937, -0.13], [s * 0.033, 0.915, -0.129], [s * 0.034, 0.902, -0.128]], [0.0105, 0.007, 0.002], { seg: 7, steps: 6 }));
  }
  // The crown: a band with eight points, each tipped with a ball, two arches and an orb on top.
  const bandY = 1.3;
  crisp.push(lathe([[0.074, bandY], [0.085, bandY], [0.089, bandY + 0.008], [0.089, bandY + 0.04], [0.085, bandY + 0.048], [0.074, bandY + 0.048], [0.074, bandY]], Math.round(seg * 0.75)));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const point = blade([[0, 0], [0.012, 0.001], [0.013, 0.012], [0.007, 0.05], [0, 0.075]], 0.35);
    point.rotateX(0.12).rotateY(a).translate(Math.sin(a) * 0.084, bandY + 0.044, Math.cos(a) * 0.084);
    crisp.push(point);
    crisp.push(ball(Math.sin(a) * (0.084 + 0.009), bandY + 0.044 + 0.0745 + 0.006, Math.cos(a) * (0.084 + 0.009), 0.008, 6));
  }
  crisp.push(lathe([[0.08, bandY + 0.044], [0.07, bandY + 0.075], [0.05, bandY + 0.1], [0.025, bandY + 0.113], [0, bandY + 0.117]], Math.round(seg * 0.75)));
  for (const a of [0, Math.PI / 2]) {
    crisp.push(new THREE.TorusGeometry(0.079, 0.0065, 5, Math.round(seg / 2), Math.PI).rotateY(a).translate(0, bandY + 0.036, 0));
  }
  crisp.push(ball(0, bandY + 0.14, 0, 0.017, seg / 2));
  crisp.push(rod([0, bandY + 0.152, 0], [0, bandY + 0.19, 0], 0.0045, 0.0045, 6), rod([-0.014, bandY + 0.176, 0], [0.014, bandY + 0.176, 0], 0.0045, 0.0045, 6));
  // A ring brooch pinning the mantle at his right shoulder.
  const broochAt = surfaceAlong(cape, [0.118, 1.08, -0.3], [0, 0, 1]).map((v, i) => (i === 2 ? v - 0.004 : v));
  const broochDir = [0.15, 0.35, -1];
  crisp.push(facing(new THREE.TorusGeometry(0.026, 0.0062, 6, 20), broochDir, broochAt));
  crisp.push(facing(rod([-0.04, 0.03, 0.006], [0.034, -0.026, 0.006], 0.003, 0.003, 6), broochDir, broochAt));
  for (const a of [Math.PI * 0.375, Math.PI * 0.125]) {
    crisp.push(facing(ball(Math.cos(a) * 0.026, Math.sin(a) * 0.026, 0, 0.0085, 6), broochDir, broochAt));
  }
  // The belt buckle.
  const buckleZ = surfaceAlong(body, [0, 0.725, -0.4], [0, 0, 1])[2];
  crisp.push(facing(new THREE.TorusGeometry(0.019, 0.0048, 4, 4).rotateZ(Math.PI / 4), [0, 0, -1], [0, 0.725, buckleZ - 0.003]));
  // The great axe, standing at his right side: haft, a bearded blade on top (it turns with his arm).
  const [ax, az] = axeAt;
  const axe = [rod([ax, 0.1, az], [ax, 1.38, az], 0.0125, 0.011, 8), rod([ax, 0.1, az], [ax, 0.13, az], 0.016, 0.015, 8), rod([ax, 1.25, az], [ax, 1.335, az], 0.017, 0.017, 8)];
  const axeBlade = slab(
    [[0, 0.04], [0.035, 0.032], [0.075, 0.055], [0.112, 0.08], [0.12, 0.05], [0.118, 0.0], [0.11, -0.052], [0.092, -0.075], [0.07, -0.06], [0.05, -0.025], [0.03, -0.012], [0, -0.016]],
    0.011,
    0.002,
  );
  axe.push(axeBlade.rotateY(Math.PI / 2).translate(ax, 1.29, az - 0.01));

  return {
    height: 1.49,
    cut: H - 0.05,
    bodyTop: 1.2,
    body,
    fine: [
      { shape: kingHead, min: [-0.092, 1.165, -0.15], max: [0.092, 1.38, 0.105], scale: FACE },
      { shape: beardAndNeck, min: [-0.1, 0.99, -0.165], max: [0.1, 1.37, 0.12] },
    ],
    crisp,
    solids: [
      base.solid,
      cylinder(0, 0, 0.089, bandY, bandY + 0.048),
      ...[1, -1].map((s) => roundCone(s * 0.018, 1.05, -0.128, s * 0.034, 0.905, -0.128, 0.016, 0.01)),
    ],
    details: eyes(cx, cy, cz, r, seg),
    parts: [
      armPart('arm', rightArm, 0.056, {
        parts: [
          {
            name: 'weapon',
            pivot: rightArm[3],
            crisp: axe,
            solids: [roundCone(ax, 0.1, az, ax, 1.38, az, 0.013, 0.012), roundBox(ax, 1.29, az - 0.07, 0.006, 0.065, 0.06, 0.004)],
          },
        ],
      }),
    ],
  };
}

const FIGURES = { p: pawn, r: rook, n: knight, b: bishop, q: queen, k: king };

// ============================================================ building a figure

/**
 * Texture coordinates for a crisp part, the same way the carving gives them
 * (u = the angle round the upright axis, v = height / `height`), so the
 * marble runs on from the carved body into it without a break.
 */
function wrapLikeBody(geometry, height) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[2 * i] = Math.atan2(-pos.getX(i), -pos.getZ(i)) / (2 * Math.PI) + 0.5;
    uv[2 * i + 1] = pos.getY(i) / height;
  }
  for (let t = 0; t < pos.count; t += 3) {
    const top = Math.max(uv[2 * t], uv[2 * t + 2], uv[2 * t + 4]);
    for (let c = 0; c < 3; c++) if (top - uv[2 * (t + c)] > 0.5) uv[2 * (t + c)] += 1;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** One indexed geometry from many: position, normal and uv only. */
function mergeParts(geometries) {
  if (geometries.length === 0) return null;
  const parts = geometries.map((g) => {
    const geo = g.index ? g : mergeVertices(g);
    geo.clearGroups();
    for (const name of Object.keys(geo.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
    }
    return geo;
  });
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Build one figure of the Norse set.
 *
 * @param {'p'|'n'|'b'|'r'|'q'|'k'} type
 * @param {object} [o]
 * @param {number} [o.cell]      the carving grid (quality: sculptCell); fine regions use half of it
 * @param {number} [o.segments]  how round the round crisp parts are (quality: latheSegments)
 * @param {() => Promise<void>} [o.tick]  called now and then while carving, to let the page breathe
 * @param {boolean} [o.exact]    carve without the shortcut (the tests compare the two)
 * @returns {Promise<{ body: THREE.BufferGeometry, detail: THREE.BufferGeometry, solid: Function, bodySolid: Function, parts: object[] }>}
 *   body: the stone, with the crease and edge shading in its 'color'; detail: the dark
 *   eyes (or the tower's door and windows); solid: the whole figure at rest as one SDF;
 *   bodySolid: the same without the moving parts; parts: the moving parts, each
 *   { name, pivot, side, body, detail, solid, parts } - carved where they rest, in the
 *   figure's own coordinates (the pieceFactory hangs them on joints at their pivots).
 */
export async function buildNorse(type, { cell = 0.02, segments = 40, tick, exact = false } = {}) {
  const seg = Math.max(8, Math.round(segments));
  const figure = FIGURES[type](seg);
  const { height } = figure;
  /** Carve one region of an SDF, on a grid `scale` times the body's. */
  const carve = (region, scale) => sculptGeometry(region.shape, { min: region.min, max: region.max, cell: cell * scale, height, tick, exact });

  const meshes = [];
  if (figure.body) meshes.push(await carve({ shape: figure.body, min: [-REACH, figure.cut, -REACH], max: [REACH, figure.bodyTop, REACH] }, 1));
  for (const region of figure.fine) meshes.push(await carve(region, region.scale ?? FINE));
  for (const part of figure.crisp) meshes.push(wrapLikeBody(part, height));
  const body = mergeParts(meshes);
  const bodySolid = union(...[figure.body, ...figure.fine.map((f) => bounded(f.shape, f.min, f.max)), ...figure.solids].filter(Boolean));

  // The moving parts (step 5), each carved like the body, with its own child parts.
  const everyPart = [];
  async function buildPart(spec) {
    const partMeshes = [];
    for (const region of spec.regions ?? []) partMeshes.push(await carve(region, region.scale ?? 1));
    for (const g of spec.crisp ?? []) partMeshes.push(wrapLikeBody(g, height));
    const part = {
      name: spec.name,
      pivot: spec.pivot,
      side: spec.side ?? 1,
      body: mergeParts(partMeshes),
      detail: mergeParts(spec.details ?? []),
      solid: union(...(spec.regions ?? []).map((r) => bounded(r.shape, r.min, r.max)), ...(spec.solids ?? [])),
      parts: [],
    };
    everyPart.push(part);
    for (const child of spec.parts ?? []) part.parts.push(await buildPart(child));
    return part;
  }
  const parts = [];
  for (const spec of figure.parts ?? []) parts.push(await buildPart(spec));

  // The shading, from the whole figure at rest: a part shades the body and the body the part.
  const solid = union(bodySolid, ...everyPart.map((part) => part.solid));
  for (const geometry of [body, ...everyPart.map((part) => part.body)]) {
    bakeOcclusion(geometry, solid); // the big hollows...
    bakeEdges(geometry); // ...and the small stuff: bright ridges, dark grooves (both in the 'color')
  }
  return { body, detail: mergeParts(figure.details), solid, bodySolid, parts };
}
