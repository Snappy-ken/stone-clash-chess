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
  smoothUnion,
  subtract,
  smoothSubtract,
  intersect,
  above,
  mirrorX,
  rotated,
  translated,
  folds,
  squashedX,
} from '../sculpt/sdf.js';
import { sculptGeometry } from '../sculpt/surfaceNets.js';

/*
 * THE STONE GUARDIANS - six original figures, carved in code.
 *
 * Each figure is written as soft shapes melted together (see sculpt/sdf.js),
 * like modelling in clay - balls, capsules and eggs for heads, arms and
 * bodies, joined with smoothUnion so that an arm grows out of a shoulder - and
 * then carved out of a 3D grid as one smooth mesh (sculpt/surfaceNets.js).
 *
 * The carving grid is about 2 cm wide (0.02 of a square, on Medium), so
 * nothing thinner than that can be carved: spear shafts, staffs, the shield,
 * crown points, the king's cross and sword, noses. Those are ordinary crisp
 * three.js shapes, merged into the same mesh - with the marble wrapped round
 * them exactly as round the carved body, so the veins run on. Eyes and the
 * bishop's slit are separate dark "details".
 *
 * Each figure keeps the outline of its classic chess piece, so the type reads
 * at a glance from across the board: the pawn is small with a round helmet, the
 * rook has battlements, the knight is a horse, the bishop a pointed hat with a
 * slit, the queen a crown of points, and the king - the tallest - a cross.
 *
 * Units: one square = 1. y is up, the figure faces -z, its right hand is +x.
 */

const REACH = 0.42; // the sculpting box: this far round the centre (the figures stay within 0.39)

// ------------------------------------------------------------------ helpers for sculpting

/**
 * The round carved stand every figure is on: a wide step, and a narrower one on
 * top. Every edge is rounded off - even the bottom one, on the board: the grid
 * can't follow a sharp edge, and it would come out ragged.
 */
function plinth(radius, height) {
  return smoothUnion(
    0.02,
    cylinder(0, 0, radius, 0, height * 0.55, 0.02),
    cylinder(0, 0, radius * 0.84, 0, height, 0.02),
  );
}

/** A limb: round cones from joint to joint (shoulder, elbow, hand), with a radius at each joint. */
function limb(joints, radii) {
  const parts = [];
  for (let i = 0; i < joints.length - 1; i++) parts.push(roundCone(...joints[i], ...joints[i + 1], radii[i], radii[i + 1]));
  return union(...parts);
}

/** A soft shape turned by x, then y, then z (radians, round the origin), then moved to `at`. */
function place(shape, { x = 0, y = 0, z = 0 }, at) {
  return translated(rotated(rotated(rotated(shape, { x }), { y }), { z }), ...at);
}

/**
 * Slide from `from` along `dir` (pointing INTO the figure) until we reach the
 * surface. Each step moves by the distance the SDF reports, so it can never
 * jump through the surface ("sphere tracing"); from inside, the negative
 * distance moves it back out. Used to set eyes and noses exactly on a face.
 */
function onSurface(shape, from, dir) {
  let [x, y, z] = from;
  for (let i = 0; i < 60; i++) {
    const d = shape(x, y, z);
    x += dir[0] * d;
    y += dir[1] * d;
    z += dir[2] * d;
    if (Math.abs(d) < 1e-5) break;
  }
  return [x, y, z];
}

/** Two dark eyes, found by looking at the face along `dir` from (+-dx, y), sunk a little into it. */
function eyes(shape, { dx, y, z = -0.5, r, dir = [0, 0, 1], seg }) {
  return [-1, 1].map((side) => {
    const start = dir[0] === 0 ? [side * dx, y, z] : [side * 0.5, y, z];
    const d = dir[0] === 0 ? dir : [-side, 0, 0]; // eyes on the sides of a head look in from the sides
    const [x, yy, zz] = onSurface(shape, start, d);
    return ball(x + d[0] * r * 0.35, yy + d[1] * r * 0.35, zz + d[2] * r * 0.35, r, seg);
  });
}

// ------------------------------------------------------------------ helpers for the crisp parts

function rod(x, z, y0, y1, r, seg) {
  const g = new THREE.CylinderGeometry(r, r, y1 - y0, seg, 1);
  g.translate(x, (y0 + y1) / 2, z);
  return g;
}

function ball(x, y, z, r, seg) {
  const g = new THREE.SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.6)));
  g.translate(x, y, z);
  return g;
}

function spike(x, y0, z, r, h, seg) {
  const g = new THREE.ConeGeometry(r, h, seg);
  g.translate(x, y0 + h / 2, z);
  return g;
}

/** A crisp shape turned by x, then y, then z (radians), then moved to `at` - as place() does for soft ones. */
function turned(geometry, { x = 0, y = 0, z = 0 }, at) {
  return geometry.rotateX(x).rotateY(y).rotateZ(z).translate(...at);
}

/** A shape spun round the vertical axis from [radius, height] points (like a potter's wheel). */
function lathe(profile, seg) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
}

/** How wide a lathe profile is at height y (straight lines between its points). */
function radiusAt(profile, y) {
  for (let i = 1; i < profile.length; i++) {
    const [r0, y0] = profile[i - 1];
    const [r1, y1] = profile[i];
    if (y0 !== y1 && (y - y0) * (y - y1) <= 0) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return 0;
}

/** A band round the head (a crown's ring, the bishop's hat band): `height` tall, rounded out a little. */
function band(y, radius, height, seg) {
  return lathe(
    [
      [radius - 0.012, y],
      [radius, y],
      [radius + 0.005, y + height * 0.5],
      [radius, y + height],
      [radius - 0.012, y + height],
      [radius - 0.012, y],
    ],
    seg * 2,
  );
}

/**
 * A flat blade (spearhead, sword): a 4-sided lathe - a diamond seen from
 * above - squashed thin front to back, with flat facets like ground steel.
 * `profile`: [radius, y] points from the tip to the base.
 */
function blade(profile, { x = 0, z = 0, thin = 0.32 } = {}) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 4).toNonIndexed();
  g.scale(1, 1, thin);
  g.computeVertexNormals(); // (each facet its own normal: crisp edges)
  g.translate(x, 0, z);
  return g;
}

/** A crown: a band round the head with `count` points on its rim, each with a small ball on top. */
function crown({ y, radius, height, count, pointHeight, offset = 0, seg }) {
  const parts = [band(y, radius, height, seg)];
  for (let i = 0; i < count; i++) {
    const a = offset + (i / count) * Math.PI * 2;
    const [px, pz] = [Math.sin(a) * radius, Math.cos(a) * radius];
    parts.push(spike(px, y + height - 0.004, pz, 0.015, pointHeight, Math.max(6, seg / 2)));
    parts.push(ball(px, y + height + pointHeight, pz, 0.012, Math.max(6, seg / 2)));
  }
  return parts;
}

/** A small nose (too small to carve), set on the front of the face at height y, its tip forward and down. */
function nose(shape, y, size, seg) {
  const [x, ny, z] = onSurface(shape, [0, y, -0.5], [0, 0, 1]);
  const g = new THREE.SphereGeometry(size, seg, Math.max(6, Math.round(seg * 0.6)));
  return turned(g.scale(0.7, 1.25, 0.9), { x: 0.3 }, [x, ny, z - size * 0.2]);
}

/** A round shield, lying flat with its front up: a disc, a rim round its edge, a boss in the middle. */
function roundShield(radius, thick, seg) {
  const disc = new THREE.CylinderGeometry(radius, radius, thick, seg * 2, 1);
  const rim = new THREE.TorusGeometry(radius - 0.006, 0.011, 6, seg * 2).rotateX(Math.PI / 2).translate(0, thick / 2, 0);
  const boss = new THREE.SphereGeometry(0.034, seg, Math.max(4, seg / 2), 0, Math.PI * 2, 0, Math.PI / 2).translate(0, thick / 2, 0);
  return [disc, rim, boss];
}

// ------------------------------------------------------------------ the six figures
// Each returns { shape, top, parts(seg), details(seg) }:
//   shape    the SDF of the carved body (cut flat at y = 0)
//   top      the figure's height (for the marble's texture coordinates)
//   parts    crisp shapes in the same stone
//   details  dark shapes (eyes, slits)

/** PAWN - a foot soldier: round helmet with a nose guard, round shield on the left arm, a short spear in the right hand. */
function pawn() {
  const body = smoothUnion(
    0.035,
    plinth(0.28, 0.1),
    folds(roundCone(0, 0.08, 0, 0, 0.36, 0, 0.15, 0.115), { count: 7, depth: 0.007 }), // tunic
    ellipsoid(0, 0.43, 0, 0.125, 0.105, 0.1), // chest
    mirrorX(sphere(0.1, 0.475, 0.005, 0.048)), // shoulders
    roundCone(0, 0.47, 0, 0, 0.56, 0, 0.05, 0.042), // neck
    sphere(0, 0.6, -0.005, 0.072), // head
    limb([[0.105, 0.47, 0], [0.155, 0.39, -0.02], [0.12, 0.355, -0.105]], [0.038, 0.032, 0.03]), // right arm
    sphere(0.12, 0.355, -0.11, 0.036), // right fist (round the spear)
    limb([[-0.105, 0.47, 0], [-0.15, 0.38, -0.02], [-0.1, 0.35, -0.11]], [0.038, 0.032, 0.03]), // left arm, holding the shield
  );
  const helmet = union(
    above(sphere(0, 0.6, 0, 0.085), 0.588), // dome
    torus(0, 0.592, 0, 0.083, 0.016), // brim
    sphere(0, 0.69, 0, 0.022), // knob on top
  );
  const shape = above(smoothUnion(0.012, body, helmet), 0);
  return {
    shape,
    top: 0.72,
    parts: (seg) => {
      // The nose guard: a strip from the helmet's brim down over the nose, lying on the face.
      const [, gy, gz] = onSurface(shape, [0, 0.565, -0.5], [0, 0, 1]);
      const guard = turned(new THREE.BoxGeometry(0.016, 0.05, 0.014), { x: -0.35 }, [0, gy, gz]);
      return [
        rod(0.12, -0.11, 0.1, 0.72, 0.012, seg), // spear shaft
        rod(0.12, -0.11, 0.71, 0.725, 0.018, seg), // collar
        blade([[0, 0.82], [0.028, 0.755], [0.017, 0.722], [0, 0.72]], { x: 0.12, z: -0.11, thin: 0.35 }), // spearhead
        // The shield: made lying flat, stood up to face forward, turned a little to his left.
        ...roundShield(0.13, 0.026, seg).map((g) => turned(g, { x: -Math.PI / 2, y: 0.42 }, [-0.095, 0.33, -0.155])),
        guard,
      ];
    },
    details: (seg) => eyes(shape, { dx: 0.028, y: 0.562, r: 0.0095, seg }),
  };
}

/** ROOK - a walking tower: a stout keep with battlements, arrow-slit eyes, a gate, and stone fists. */
function rook() {
  const keep = intersect(
    smoothUnion(0.06, roundCone(0, 0.05, 0, 0, 0.42, 0, 0.215, 0.185), roundCone(0, 0.42, 0, 0, 0.85, 0, 0.185, 0.205)),
    (x, y) => y - 0.78, // flat on top
  );
  const ledge = torus(0, 0.765, 0, 0.2, 0.03); // the ring of stone under the battlements
  const wall = subtract(cylinder(0, 0, 0.24, 0.76, 0.92, 0.02), cylinder(0, 0, 0.165, 0.84, 1.0, 0.02)); // hollow on top
  const notches = union(
    ...[0, 1, 2, 3, 4, 5].map((i) => rotated(roundBox(0.24, 0.93, 0, 0.1, 0.07, 0.038, 0.01), { y: ((i + 0.5) * Math.PI) / 3 })),
  );
  const arms = mirrorX(
    union(
      limb([[0.17, 0.6, 0], [0.25, 0.48, -0.02], [0.255, 0.36, -0.07]], [0.055, 0.05, 0.048]),
      sphere(0.255, 0.34, -0.08, 0.06), // a stone fist
    ),
  );
  // Where the eyes and the gate go: set into the wall.
  const recesses = union(
    mirrorX(roundBox(0.075, 0.6, -0.2, 0.022, 0.052, 0.04, 0.008)),
    roundBox(0, 0.17, -0.21, 0.062, 0.075, 0.045, 0.02),
  );
  const shape = above(
    smoothSubtract(0.012, smoothUnion(0.03, plinth(0.32, 0.1), keep, ledge, subtract(wall, notches), arms), recesses),
    0,
  );
  return {
    shape,
    top: 0.92,
    parts: () => [],
    details: (seg) => {
      const out = [];
      for (const side of [-1, 1]) {
        const [x, y, z] = onSurface(shape, [side * 0.075, 0.6, -0.5], [0, 0, 1]);
        const slit = new THREE.BoxGeometry(0.02, 0.085, 0.02);
        slit.translate(x, y, z + 0.006);
        out.push(slit);
      }
      // The gate: an arch, filled dark.
      const arch = new THREE.Shape()
        .moveTo(-0.05, 0)
        .lineTo(-0.05, 0.08)
        .absarc(0, 0.08, 0.05, Math.PI, 0, true)
        .lineTo(0.05, 0)
        .closePath();
      const gate = new THREE.ExtrudeGeometry(arch, { depth: 0.012, bevelEnabled: false, curveSegments: Math.max(6, seg / 2) });
      const [, , gz] = onSurface(shape, [0, 0.17, -0.5], [0, 0, 1]);
      gate.translate(0, 0.1, gz - 0.002);
      out.push(gate);
      return out;
    },
  };
}

/** KNIGHT - a warhorse: head and arched neck, a flowing mane, pricked ears and an armoured brow plate. */
function knight() {
  const neck = smoothUnion(
    0.06,
    ellipsoid(0, 0.17, 0.02, 0.17, 0.1, 0.17), // chest, on the plinth
    // The neck is deeper than it is wide, like a real horse's: squashed from side to side.
    squashedX(
      smoothUnion(
        0.06,
        roundCone(0, 0.18, 0.06, 0, 0.7, -0.01, 0.13, 0.09), // the neck rising from the chest...
        roundCone(0, 0.26, 0.14, 0, 0.76, 0.05, 0.085, 0.06), // ...and its arched back, where the mane grows
      ),
      0.78,
    ),
  );
  const head = squashedX(
    smoothUnion(
      0.045,
      sphere(0, 0.82, -0.01, 0.085), // skull, behind the ears
      roundCone(0, 0.81, -0.04, 0, 0.64, -0.27, 0.08, 0.058), // the long face, down to the muzzle
      ellipsoid(0, 0.72, -0.07, 0.075, 0.085, 0.085), // cheeks and jaw
      sphere(0, 0.635, -0.275, 0.062), // muzzle
    ),
    0.9,
  );
  const ears = mirrorX(roundCone(0.04, 0.88, -0.005, 0.05, 0.985, 0.025, 0.028, 0.012));
  // The mane: locks of hair down the back of the neck, leaning back and falling to alternate sides.
  const locks = [];
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const y = 0.88 - 0.56 * t;
    const z = 0.04 + 0.2 * Math.sin((t * Math.PI) / 2) - 0.03 * t;
    locks.push(place(ellipsoid(0, 0, 0, 0.026, 0.07, 0.04), { x: 0.5 + 0.35 * t, z: (i % 2 ? 1 : -1) * 0.25 }, [(i % 2 ? 1 : -1) * 0.012, y, z + 0.035]));
  }
  const forelock = place(ellipsoid(0, 0, 0, 0.024, 0.05, 0.022), { x: -0.7 }, [0, 0.885, -0.065]);
  // The brow plate (armour): a thin plate laid along the face, from the forehead down the nose.
  const faceSlope = 0.93; // the face's angle from upright (radians)
  const outward = [0, Math.sin(faceSlope), -Math.cos(faceSlope)]; // straight out of the front of the face
  const mid = [0, 0.725, -0.155];
  const [px, py, pz] = onSurface(head, mid.map((v, i) => v + outward[i] * 0.5), outward.map((v) => -v));
  const plate = place(roundBox(0, 0, 0, 0.045, 0.11, 0.012, 0.008), { x: faceSlope }, [px, py + outward[1] * 0.006, pz + outward[2] * 0.006]);

  const shape = above(
    smoothUnion(0.015, smoothUnion(0.04, plinth(0.33, 0.1), neck, head, ears, ...locks, forelock), plate),
    0,
  );
  return {
    shape,
    top: 0.99,
    parts: () => [],
    details: (seg) => [
      ...eyes(shape, { dx: 0, y: 0.775, z: -0.1, r: 0.017, dir: [1, 0, 0], seg }), // on the sides of the head
      ...[-1, 1].map((side) => {
        const [x, y, z] = onSurface(shape, [side * 0.028, 0.64, -0.5], [0, 0, 1]); // nostrils
        return ball(x, y, z + 0.004, 0.011, seg);
      }),
    ],
  };
}

// The bishop's hat: a mitre, spun round its axis - widest a little above its band, then up to a point.
const MITRE = [
  [0, 0.866],
  [0.064, 0.866],
  [0.073, 0.905],
  [0.07, 0.95],
  [0.053, 1.0],
  [0.027, 1.045],
  [0.009, 1.07],
  [0, 1.073],
];

/** BISHOP - a bearded seer: long robe with folds, a tall mitre with a slit, and a staff topped with an orb. */
function bishop() {
  const body = smoothUnion(
    0.04,
    plinth(0.32, 0.1),
    folds(roundCone(0, 0.06, 0, 0, 0.66, 0, 0.2, 0.1), { count: 9, depth: 0.009 }), // robe
    roundCone(0, 0.6, 0, 0, 0.74, 0, 0.1, 0.112), // chest
    ellipsoid(0, 0.745, 0, 0.135, 0.06, 0.1), // shoulders
    limb([[0.115, 0.74, 0], [0.16, 0.64, -0.01], [0.165, 0.585, -0.075]], [0.04, 0.042, 0.05]), // right sleeve: holds the staff
    sphere(0.165, 0.575, -0.085, 0.032), // right hand
    limb([[-0.115, 0.74, 0], [-0.15, 0.62, 0], [-0.07, 0.6, -0.095]], [0.04, 0.042, 0.048]), // left sleeve, across the chest
    sphere(-0.06, 0.6, -0.11, 0.03), // left hand
  );
  const head = smoothUnion(
    0.014,
    roundCone(0, 0.74, 0, 0, 0.8, 0, 0.045, 0.04), // neck
    sphere(0, 0.84, -0.005, 0.064), // head
    place(ellipsoid(0, 0, 0, 0.05, 0.085, 0.032), { x: 0.32 }, [0, 0.73, -0.085]), // a long beard, down over the chest
  );
  const shape = above(smoothUnion(0.02, body, head), 0);
  return {
    shape,
    top: 1.11,
    parts: (seg) => [
      band(0.852, 0.065, 0.026, seg), // the hat's band, round the head
      lathe(MITRE, seg * 2), // the mitre
      ball(0, 1.087, 0, 0.018, seg), // its knob
      nose(shape, 0.822, 0.012, seg),
      rod(0.165, -0.085, 0.1, 0.975, 0.012, seg), // staff
      rod(0.165, -0.085, 0.95, 0.965, 0.019, seg), // its collar
      ball(0.165, 1.0, -0.085, 0.036, seg), // the orb
    ],
    details: (seg) => {
      // The mitre's slit (the classic bishop's mark): a dark groove running diagonally across its front.
      const points = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const a = 0.85 - 1.2 * t; // round the hat: from his right (+x) across the front to his left
        const y = 1.035 - 0.11 * t; // and downwards
        const r = radiusAt(MITRE, y);
        points.push(new THREE.Vector3(Math.sin(a) * r, y, -Math.cos(a) * r));
      }
      const slit = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 24, 0.0065, 6, false);
      return [...eyes(shape, { dx: 0.022, y: 0.838, r: 0.0085, seg }), slit];
    },
  };
}

/** QUEEN - a tall figure in a flowing gown, a high fan collar, a crown of points and a sceptre. */
function queen() {
  const body = smoothUnion(
    0.04,
    plinth(0.35, 0.11),
    folds(roundCone(0, 0.07, 0, 0, 0.78, 0, 0.235, 0.085), { count: 11, depth: 0.011 }), // gown
    ellipsoid(0, 0.15, 0.12, 0.17, 0.065, 0.16), // its train, flowing out behind
    roundCone(0, 0.74, 0, 0, 0.98, 0, 0.08, 0.098), // bodice
    ellipsoid(0, 1.0, 0, 0.122, 0.05, 0.085), // shoulders
    limb([[0.11, 0.99, 0], [0.155, 0.86, 0.015], [0.15, 0.79, -0.09]], [0.036, 0.03, 0.028]), // right arm: holds the sceptre
    sphere(0.15, 0.785, -0.1, 0.03), // right hand
    limb([[-0.11, 0.99, 0], [-0.15, 0.86, 0.02], [-0.07, 0.8, -0.085]], [0.036, 0.03, 0.028]), // left arm: hand at the waist
    sphere(-0.065, 0.795, -0.095, 0.028), // left hand
  );
  const head = smoothUnion(
    0.012,
    roundCone(0, 1.0, 0, 0, 1.1, 0, 0.04, 0.035), // neck
    sphere(0, 1.15, -0.005, 0.064), // head
    // Hair: round the back and the sides of the head (not the face), up to the crown...
    intersect(sphere(0, 1.158, 0.01, 0.071), (x, y, z) => Math.max(-0.012 - z, y - 1.19)),
    sphere(0, 1.165, 0.068, 0.04), // ...and gathered in a bun at the back
  );
  // The fan collar: a slice of a hollow ball standing up behind the head.
  const collar = intersect(subtract(sphere(0, 1.06, 0.05, 0.16), sphere(0, 1.06, 0.05, 0.135)), (x, y, z) => Math.max(0.98 - y, 0.035 - z));
  const shape = above(smoothUnion(0.02, body, head, collar), 0);
  return {
    shape,
    top: 1.23,
    parts: (seg) => [
      ...crown({ y: 1.19, radius: 0.07, height: 0.035, count: 6, pointHeight: 0.07, seg }),
      ball(0, 1.21, 0, 0.064, seg), // the cap inside the crown
      nose(shape, 1.14, 0.0115, seg),
      rod(0.15, -0.1, 0.68, 1.13, 0.011, seg), // sceptre
      ball(0.15, 1.15, -0.1, 0.026, seg),
      spike(0.15, 1.168, -0.1, 0.012, 0.05, Math.max(6, seg / 2)),
    ],
    details: (seg) => eyes(shape, { dx: 0.022, y: 1.155, r: 0.008, seg }),
  };
}

/** KING - the tallest: a wide cloak, a full beard, a crown with a cross, and both hands on a sword planted point-down. */
function king() {
  // The cloak: the back half of a wide cone - open at the front, where the robe shows.
  const cloak = intersect(roundCone(0, 0.08, 0.055, 0, 1.02, 0.02, 0.265, 0.15), (x, y, z) => -0.055 - z);
  const body = smoothUnion(
    0.04,
    plinth(0.37, 0.12),
    folds(roundCone(0, 0.07, 0, 0, 0.84, 0, 0.215, 0.11), { count: 10, depth: 0.009 }), // robe
    cloak,
    roundCone(0, 0.8, 0, 0, 1.04, 0, 0.112, 0.128), // chest
    ellipsoid(0, 1.06, 0, 0.165, 0.062, 0.105), // broad shoulders
    torus(0, 1.075, 0.012, 0.115, 0.038), // the cloak's thick collar
    mirrorX(limb([[0.14, 1.04, 0], [0.175, 0.92, -0.05], [0.04, 0.84, -0.185]], [0.042, 0.036, 0.032])), // arms, forward to the sword
    mirrorX(sphere(0.034, 0.835, -0.19, 0.034)), // hands on the hilt
  );
  const head = smoothUnion(
    0.012,
    roundCone(0, 1.06, 0, 0, 1.15, 0, 0.044, 0.04), // neck
    sphere(0, 1.2, -0.005, 0.066), // head
    intersect(sphere(0, 1.205, 0.01, 0.072), (x, y, z) => Math.max(-0.015 - z, y - 1.235)), // hair, round the back and sides
    place(ellipsoid(0, 0, 0, 0.056, 0.078, 0.036), { x: 0.3 }, [0, 1.105, -0.075]), // a full beard, down over the chest
  );
  const shape = above(smoothUnion(0.02, body, head), 0);
  return {
    shape,
    top: 1.27,
    parts: (seg) => {
      // The cross on top (the king's classic mark), standing on a small orb.
      const w = 0.013;
      const crossShape = new THREE.Shape()
        .moveTo(-w, 0).lineTo(w, 0).lineTo(w, 0.085).lineTo(0.055, 0.085).lineTo(0.055, 0.115)
        .lineTo(w, 0.115).lineTo(w, 0.16).lineTo(-w, 0.16).lineTo(-w, 0.115).lineTo(-0.055, 0.115)
        .lineTo(-0.055, 0.085).lineTo(-w, 0.085).closePath();
      const cross = new THREE.ExtrudeGeometry(crossShape, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 1 });
      cross.translate(0, 1.335, -0.011);
      return [
        ...crown({ y: 1.235, radius: 0.07, height: 0.04, count: 4, pointHeight: 0.045, offset: Math.PI / 4, seg }),
        ball(0, 1.27, 0, 0.058, seg), // the cap inside the crown
        ball(0, 1.325, 0, 0.024, seg), // the orb under the cross
        cross,
        nose(shape, 1.197, 0.012, seg),
        // The sword, point down on the plinth, in front of him.
        blade([[0, 0.125], [0.03, 0.2], [0.026, 0.74], [0, 0.74]], { z: -0.2, thin: 0.3 }),
        new THREE.BoxGeometry(0.2, 0.024, 0.034).translate(0, 0.752, -0.2), // crossguard
        ball(-0.1, 0.752, -0.2, 0.02, seg),
        ball(0.1, 0.752, -0.2, 0.02, seg),
        rod(0, -0.2, 0.764, 0.86, 0.015, seg), // grip
        ball(0, 0.885, -0.2, 0.026, seg), // pommel
      ];
    },
    details: (seg) => eyes(shape, { dx: 0.023, y: 1.215, r: 0.0085, seg }),
  };
}

const FIGURES = { p: pawn, r: rook, n: knight, b: bishop, q: queen, k: king };

/**
 * The marble on a crisp part, wrapped exactly as round the carved body (see
 * wrapTexture in surfaceNets.js): u = the angle round the figure's axis,
 * v = height / `height`. Then the veins run on from the body into the spear,
 * the shield and the crown at the same size. A triangle across the join at the
 * back gets u + 1 on its low side (the marble repeats, so that looks the same).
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

/** Glue geometries into one (one draw call). All must have one index: unindexed ones get one. */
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
 * Carve one figure.
 * @param {'p'|'r'|'n'|'b'|'q'|'k'} type
 * @param {object} [o]
 * @param {number} [o.cell]      the carving grid (quality: sculptCell)
 * @param {number} [o.segments]  roundness of the crisp parts (quality: latheSegments)
 * @param {() => Promise<void>} [o.tick]
 * @param {boolean} [o.exact]    carve without skipping the empty air (slower; for the tests)
 * @returns {Promise<{ body: THREE.BufferGeometry, detail: THREE.BufferGeometry | null }>}
 */
export async function buildGuardian(type, { cell = 0.02, segments = 40, tick, exact = false } = {}) {
  const figure = FIGURES[type]();
  const carved = await sculptGeometry(figure.shape, {
    min: [-REACH, -0.04, -REACH],
    max: [REACH, figure.top + 0.06, REACH],
    cell,
    height: figure.top,
    tick,
    exact,
  });
  const seg = Math.max(8, Math.round(segments / 2));
  const parts = figure.parts(seg).map((g) => wrapLikeBody(g, figure.top));
  return { body: mergeParts([carved, ...parts]), detail: mergeParts(figure.details(seg)) };
}
