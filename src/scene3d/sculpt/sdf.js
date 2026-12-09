import * as THREE from 'three';

/*
 * SIGNED DISTANCE FUNCTIONS (SDFs) - shapes written as formulas.
 *
 * An SDF is a function f(x, y, z) that answers: "how far is this point from
 * the shape's surface?" The answer is
 *     negative  inside the shape,
 *     0         exactly on the surface,
 *     positive  outside.
 * For a ball of radius r around the origin that is simply  length(p) - r.
 *
 * The magic is in combining them, like modelling in clay:
 *     union(a, b)            min(a, b)    - both shapes
 *     subtract(a, b)         max(a, -b)   - carve b out of a
 *     intersect(a, b)        max(a, b)    - only where both are
 *     smoothUnion(k, a, b)   like min(), but within k of each other the two
 *                            surfaces melt together with a rounded fillet -
 *                            an arm grows out of a body, instead of being
 *                            stuck onto it.
 * Moving a shape means moving the POINT the other way before asking the shape:
 * translated(f, 1, 0, 0) answers for point p what f answers for p - (1, 0, 0).
 *
 * Nothing here draws anything: surfaceNets.js turns an SDF into a mesh.
 * (The formulas for the round cone and the ellipsoid are Inigo Quilez's,
 * the classic reference for SDFs: iquilezles.org/articles/distfunctions)
 *
 * Every function returns a closure f(x, y, z) -> number. Plain numbers, no
 * vectors: these run hundreds of thousands of times while a figure is built.
 */

const { sqrt, abs, max, min, sign, sin, atan2 } = Math;
const len3 = (x, y, z) => sqrt(x * x + y * y + z * z);

// ------------------------------------------------------------------ primitives

/** A ball: centre (cx, cy, cz), radius r. */
export function sphere(cx, cy, cz, r) {
  return (x, y, z) => len3(x - cx, y - cy, z - cz) - r;
}

/**
 * A "round cone": a capsule from point a to point b whose radius goes from r1
 * (at a) to r2 (at b). With r1 = r2 it is a plain capsule (a sausage). The
 * body of almost every limb, neck and robe in the figures is one of these.
 */
export function roundCone(ax, ay, az, bx, by, bz, r1, r2) {
  // Everything that only depends on the shape is worked out once, here...
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  // ...and the rest for each point. Three cases: the point is nearest the
  // sphere at b, the sphere at a, or the cone's side in between.
  return (x, y, z) => {
    const pax = x - ax;
    const pay = y - ay;
    const paz = z - az;
    const along = pax * bax + pay * bay + paz * baz; // how far along a -> b (times |ab|)
    const beyond = along - l2;
    const qx = pax * l2 - bax * along;
    const qy = pay * l2 - bay * along;
    const qz = paz * l2 - baz * along;
    const x2 = qx * qx + qy * qy + qz * qz; // (distance from the axis, scaled)^2
    const y2 = along * along * l2;
    const z2 = beyond * beyond * l2;
    const k = sign(rr) * rr * rr * x2;
    if (sign(beyond) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
    if (sign(along) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
    return (sqrt(x2 * a2 * il2) + along * rr) * il2 - r1;
  };
}

/** An ellipsoid (a squashed ball) with radii rx, ry, rz. (A close estimate - exact is costly.) */
export function ellipsoid(cx, cy, cz, rx, ry, rz) {
  return (x, y, z) => {
    const px = x - cx;
    const py = y - cy;
    const pz = z - cz;
    const k0 = len3(px / rx, py / ry, pz / rz);
    const k1 = len3(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
    return k1 === 0 ? -min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  };
}

/** A box with half-sizes hx, hy, hz and edges rounded by r. */
export function roundBox(cx, cy, cz, hx, hy, hz, r = 0) {
  return (x, y, z) => {
    const qx = abs(x - cx) - hx + r;
    const qy = abs(y - cy) - hy + r;
    const qz = abs(z - cz) - hz + r;
    return len3(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r;
  };
}

/** An upright cylinder round (cx, cz), from height y0 to y1, its rims rounded by `round`. */
export function cylinder(cx, cz, radius, y0, y1, round = 0) {
  const cy = (y0 + y1) / 2;
  const h = (y1 - y0) / 2;
  return (x, y, z) => {
    const dx = sqrt((x - cx) ** 2 + (z - cz) ** 2) - radius + round;
    const dy = abs(y - cy) - h + round;
    return min(max(dx, dy), 0) + sqrt(max(dx, 0) ** 2 + max(dy, 0) ** 2) - round;
  };
}

/** A ring lying flat (like a doughnut on a table): ring radius R, tube radius r. */
export function torus(cx, cy, cz, R, r) {
  return (x, y, z) => {
    const q = sqrt((x - cx) ** 2 + (z - cz) ** 2) - R;
    return sqrt(q * q + (y - cy) ** 2) - r;
  };
}

// ------------------------------------------------------------------ combining shapes

/** All the shapes (a hard join). */
export function union(...shapes) {
  return (x, y, z) => {
    let d = Infinity;
    for (let i = 0; i < shapes.length; i++) d = min(d, shapes[i](x, y, z)); // (a plain loop: these run millions of times)
    return d;
  };
}

/**
 * The "smooth minimum": like min(a, b), but where a and b are within k of each
 * other it dips a little below both - which fills in the corner where two
 * surfaces meet with a rounded fillet of about size k.
 */
export function smin(a, b, k) {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
}

/** All the shapes, melted together where they meet (k = how wide the fillets are). */
export function smoothUnion(k, ...shapes) {
  return (x, y, z) => {
    let d = shapes[0](x, y, z);
    for (let i = 1; i < shapes.length; i++) d = smin(d, shapes[i](x, y, z), k);
    return d;
  };
}

/** Shape a with shape b carved out of it. */
export function subtract(a, b) {
  return (x, y, z) => max(a(x, y, z), -b(x, y, z));
}

/** Shape a with b carved out, the cut's edges rounded off by about k. */
export function smoothSubtract(k, a, b) {
  return (x, y, z) => -smin(-a(x, y, z), b(x, y, z), k);
}

/** Only where both shapes are. */
export function intersect(a, b) {
  return (x, y, z) => max(a(x, y, z), b(x, y, z));
}

/** The shape, cut off flat below height y0 (every figure is cut at y = 0, so it stands on the board). */
export function above(shape, y0) {
  return (x, y, z) => max(shape(x, y, z), y0 - y);
}

// ------------------------------------------------------------------ moving and copying shapes

/** The shape moved by (dx, dy, dz). */
export function translated(shape, dx, dy, dz) {
  return (x, y, z) => shape(x - dx, y - dy, z - dz);
}

/**
 * The shape turned by the angles { x, y, z } (radians, applied in that order),
 * round the point `pivot`. To ask a turned shape about a point, turn the
 * point BACK and ask the unturned shape - so the inverse rotation is worked out
 * once, here, as 9 numbers.
 */
export function rotated(shape, { x: ax = 0, y: ay = 0, z: az = 0 } = {}, pivot = [0, 0, 0]) {
  if (ax === 0 && ay === 0 && az === 0) return shape; // not turned at all
  const [m0, m1, m2, , m4, m5, m6, , m8, m9, m10] = new THREE.Matrix4()
    .makeRotationFromEuler(new THREE.Euler(ax, ay, az))
    .invert().elements;
  const [px, py, pz] = pivot;
  return (x, y, z) => {
    const dx = x - px;
    const dy = y - py;
    const dz = z - pz;
    return shape(
      m0 * dx + m4 * dy + m8 * dz + px,
      m1 * dx + m5 * dy + m9 * dz + py,
      m2 * dx + m6 * dy + m10 * dz + pz,
    );
  };
}

/** The shape (built on the +x side) copied to the -x side as well: two arms, two ears, two eyes. */
export function mirrorX(shape) {
  return (x, y, z) => shape(abs(x), y, z);
}

/**
 * The shape squashed from side to side: `s` times as wide along x (s < 1:
 * narrower) - like a horse's neck, deeper than it is wide. Squashing makes
 * distances along x come in faster, so the answer is scaled by s as well:
 * then it never overstates how far the surface is (it may understate it a
 * little front-to-back, which is harmless).
 */
export function squashedX(shape, s) {
  const k = Math.min(s, 1);
  return (x, y, z) => shape(x / s, y, z) * k;
}

/**
 * Folds in cloth: the surface is pushed in and out `count` times round the
 * vertical axis, by up to `depth`. (Adding a small wave to a distance keeps it
 * a good-enough distance, as long as the wave is gentle.)
 */
export function folds(shape, { count, depth, phase = 0 }) {
  return (x, y, z) => shape(x, y, z) + depth * sin(count * atan2(z, x) + phase);
}

// ------------------------------------------------------------------ patterns and speed-ups

/**
 * The deepest ripple displaced() allows. The carving shortcut (surfaceNets.js)
 * leaves room for a surface that wobbles this far in AND this far out. (So don't
 * put two ripples on the same spot: together they would go deeper.)
 */
export const MAX_RIPPLE = 0.015;

/**
 * `count` copies of a shape, spaced evenly all the way round the upright (y)
 * axis: crown points, locks of fur round a collar, shingles round a roof.
 * Build the first copy on the +x side; copy k is turned k * 360 / count
 * degrees from there (from +x towards +z).
 *
 * The trick that makes 24 copies cost the same as 3: work out which slice of
 * the circle the point is in, turn the point back by that many slices, and ask
 * the FIRST copy. (Turning the point one way = turning the shape the other.)
 * The copies in the two neighbouring slices are asked too, so a copy may poke
 * out of its own slice a little without being cut off.
 */
export function around(shape, count) {
  const step = (2 * Math.PI) / count;
  const half = Math.ceil(count / 2) + 1; // slices go from -half to +half
  const cosOf = [];
  const sinOf = [];
  for (let k = -half; k <= half; k++) {
    cosOf.push(Math.cos(k * step));
    sinOf.push(Math.sin(k * step));
  }
  return (x, y, z) => {
    const slice = Math.round(atan2(z, x) / step);
    let best = Infinity;
    for (let k = slice - 1; k <= slice + 1; k++) {
      const c = cosOf[k + half];
      const s = sinOf[k + half];
      const d = shape(x * c + z * s, y, z * c - x * s);
      if (d < best) best = d;
    }
    return best;
  };
}

/**
 * The shape with its surface pushed in and out by up to `amplitude`, following
 * `wave` (any function of the point that stays between -1 and 1): fur, beard
 * strands, wood grain. At most MAX_RIPPLE deep - deeper would break the carving
 * shortcut, so it is refused.
 */
export function displaced(shape, wave, amplitude) {
  if (abs(amplitude) > MAX_RIPPLE + 1e-12) {
    throw new RangeError(`displaced(): ${amplitude} is deeper than ${MAX_RIPPLE}, which the carving shortcut allows for`);
  }
  return (x, y, z) => shape(x, y, z) + amplitude * wave(x, y, z);
}

/**
 * A speed-up for small, busy parts (a face, a hand, a raven). The part must fit
 * inside the box from `lo` to `hi` ([x, y, z] corners). Further than `margin`
 * from that box, the answer is simply the distance to the box: always a bit
 * LESS than the distance to the part inside it - and out there "outside, at
 * least this far" is all anyone needs to know - without working the part out
 * at all. Within `margin` of the box the part itself answers, so near its
 * surface nothing changes. (`margin` must stay bigger than the steps the
 * carving and the crease shading take away from a surface.)
 */
export function bounded(shape, [x0, y0, z0], [x1, y1, z1], margin = 0.12) {
  return (x, y, z) => {
    const dx = max(x0 - x, 0, x - x1);
    const dy = max(y0 - y, 0, y - y1);
    const dz = max(z0 - z, 0, z - z1);
    const d = len3(dx, dy, dz);
    return d > margin ? d : shape(x, y, z);
  };
}

/** Round cones joined end to end through `points` ([x, y, z] each), radii[i] thick at point i: a neck, a braid, a tail. */
export function chain(points, radii) {
  const links = [];
  for (let i = 1; i < points.length; i++) links.push(roundCone(...points[i - 1], ...points[i], radii[i - 1], radii[i]));
  return union(...links);
}
