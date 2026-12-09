import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { KNIGHT_OUTLINE } from '../../ui2d/pieceIcons.js';

/*
 * THE CLASSIC SET - the Staunton-style pieces of Phases 1 to 6, kept here so
 * they can still be used: createPieceFactory({ set: 'classic' }). The game
 * uses the stone guardians (guardians.js).
 *
 * HOW THE SHAPES ARE MADE
 * LatheGeometry spins a 2D outline (a "profile") around the vertical axis,
 * like clay on a potter's wheel. A profile is a list of (radius, height)
 * points from the bottom centre (0, 0) up to the top centre (0, top).
 * The Profile helper below builds those lists with straight lines, curves
 * and balls. The knight can't be spun, so its head is the 2D horse outline
 * pushed out into 3D (ExtrudeGeometry) with bevelled edges.
 */

class Profile {
  constructor() {
    this.points = [new THREE.Vector2(0, 0)];
  }

  get last() {
    return this.points[this.points.length - 1];
  }

  /** Straight line to (r, y). */
  to(r, y) {
    this.points.push(new THREE.Vector2(r, y));
    return this;
  }

  /** Smooth curve to (r, y), bending towards the control point (cr, cy). (A quadratic Bezier.) */
  curve(cr, cy, r, y, steps = 6) {
    const p0 = this.last.clone();
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const a = (1 - t) * (1 - t);
      const b = 2 * (1 - t) * t;
      const c = t * t;
      this.points.push(new THREE.Vector2(a * p0.x + b * cr + c * r, a * p0.y + b * cy + c * y));
    }
    return this;
  }

  /** A ball sitting on the axis, centred at height cy, drawn from angle `fromDeg` up to the very top. */
  ball(cy, radius, fromDeg = -60, steps = 10) {
    for (let i = 0; i <= steps; i++) {
      const a = THREE.MathUtils.degToRad(fromDeg + ((90 - fromDeg) * i) / steps);
      this.points.push(new THREE.Vector2(Math.max(0, radius * Math.cos(a)), cy + radius * Math.sin(a)));
    }
    return this;
  }

  /** The classic Staunton foot: a rounded rim, a bead, then a sweep up into the stem. Radius R, height H. */
  base(R, H) {
    return this.to(R * 0.96, 0)
      .curve(R, 0, R, H * 0.14, 3) // rounded bottom edge
      .to(R, H * 0.3)
      .curve(R, H * 0.45, R * 0.9, H * 0.48, 4) // rounded top of the rim
      .to(R * 0.86, H * 0.5)
      .curve(R * 0.93, H * 0.6, R * 0.84, H * 0.68, 4) // the bead
      .to(R * 0.76, H * 0.7)
      .curve(R * 0.6, H * 0.74, R * 0.56, H, 5); // sweep up into the stem
  }

  build(segments) {
    return new THREE.LatheGeometry(this.points, segments);
  }
}

// ------------------------------------------------------------------ the six shapes
// Each returns { body: [geometries], detail: [geometries] }.

function pawn(seg) {
  const p = new Profile().base(0.3, 0.16);
  p.curve(0.11, 0.26, 0.095, 0.4); // stem narrowing upwards
  p.to(0.15, 0.415).curve(0.175, 0.43, 0.15, 0.455, 4).to(0.09, 0.47); // collar
  p.ball(0.585, 0.13, -50, 12); // head
  return { body: [p.build(seg)], detail: [] };
}

function rook(seg) {
  const p = new Profile().base(0.33, 0.16);
  p.curve(0.17, 0.4, 0.2, 0.6); // body, slightly waisted
  p.to(0.215, 0.62).curve(0.235, 0.635, 0.215, 0.655, 3); // ring
  p.curve(0.24, 0.68, 0.265, 0.71, 4); // flare out to the turret
  p.to(0.265, 0.8); // turret wall
  p.to(0.185, 0.8).to(0.185, 0.77).to(0, 0.77); // hollow top

  // Battlements: 6 blocks around the rim. Each is a ring-slice shape extruded upwards.
  const shapes = [];
  const count = 6;
  const slot = (Math.PI * 2) / count;
  for (let i = 0; i < count; i++) {
    const a0 = i * slot + slot * 0.2;
    const a1 = a0 + slot * 0.6;
    const s = new THREE.Shape();
    s.absarc(0, 0, 0.265, a0, a1, false); // outer arc
    s.absarc(0, 0, 0.185, a1, a0, true); // inner arc, back again
    s.closePath();
    shapes.push(s);
  }
  const bt = 0.012;
  const battlements = new THREE.ExtrudeGeometry(shapes, {
    depth: 0.08 - 2 * bt,
    bevelEnabled: true,
    bevelThickness: bt,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 5,
  });
  battlements.rotateX(-Math.PI / 2); // extrude upwards
  battlements.translate(0, 0.8 + bt, 0);
  return { body: [p.build(seg), battlements], detail: [] };
}

function bishop(seg) {
  const p = new Profile().base(0.32, 0.16);
  p.curve(0.115, 0.36, 0.095, 0.58); // slender stem
  p.to(0.16, 0.6).curve(0.185, 0.62, 0.16, 0.645, 4).to(0.1, 0.655); // collar
  p.curve(0.125, 0.67, 0.095, 0.685, 3); // small bead
  p.curve(0.2, 0.75, 0.15, 0.86); // the mitre swells out...
  p.curve(0.11, 0.94, 0.035, 0.975, 5); // ...and narrows to a point
  p.ball(1.015, 0.045, -40, 8); // finial

  // The mitre's diagonal slit: a thin dark bar barely poking out of the surface.
  const slit = new THREE.BoxGeometry(0.018, 0.16, 0.05);
  slit.rotateZ(0.6);
  slit.translate(0, 0.85, -0.128);
  return { body: [p.build(seg)], detail: [slit] };
}

function queen(seg) {
  const p = new Profile().base(0.36, 0.17);
  p.curve(0.13, 0.45, 0.11, 0.74, 7); // stem
  p.to(0.185, 0.76).curve(0.21, 0.785, 0.185, 0.81, 4).to(0.12, 0.82); // collar
  p.curve(0.13, 0.95, 0.2, 1.06); // flaring cup
  p.to(0.215, 1.08).to(0.18, 1.095); // rim
  p.curve(0.13, 1.1, 0.11, 1.14, 4); // dome inside the crown
  p.curve(0.08, 1.18, 0.045, 1.19, 3);
  p.ball(1.24, 0.06, -55, 10); // top ball

  // The coronet: 8 small balls standing on the rim.
  const balls = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const ball = new THREE.SphereGeometry(0.034, 12, 8);
    ball.translate(Math.cos(a) * 0.2, 1.11, Math.sin(a) * 0.2);
    balls.push(ball);
  }
  return { body: [p.build(seg), ...balls], detail: [] };
}

function king(seg) {
  const p = new Profile().base(0.37, 0.18);
  p.curve(0.135, 0.5, 0.115, 0.82, 7); // stem
  p.to(0.195, 0.84).curve(0.22, 0.865, 0.195, 0.89, 4).to(0.125, 0.9); // collar
  p.curve(0.14, 1.04, 0.2, 1.13); // flaring cup
  p.to(0.21, 1.15); // rim
  p.curve(0.215, 1.19, 0.15, 1.21, 4); // rounded cap
  p.curve(0.08, 1.23, 0.06, 1.26, 3);
  p.to(0.045, 1.27).to(0, 1.27);

  // The cross on top: a flat cross shape extruded a little, with rounded edges.
  const w = 0.03; // half the bar width
  const cross = new THREE.Shape()
    .moveTo(-w, 0).lineTo(w, 0).lineTo(w, 0.13).lineTo(0.085, 0.13).lineTo(0.085, 0.19)
    .lineTo(w, 0.19).lineTo(w, 0.25).lineTo(-w, 0.25).lineTo(-w, 0.19).lineTo(-0.085, 0.19)
    .lineTo(-0.085, 0.13).lineTo(-w, 0.13).closePath();
  const crossGeo = new THREE.ExtrudeGeometry(cross, {
    depth: 0.035,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  crossGeo.translate(0, 1.245, -0.0175); // centre it on the axis, sitting in the cap
  return { body: [p.build(seg), crossGeo], detail: [] };
}

function knight(seg) {
  // Pedestal: the usual foot with a short collar on top.
  const p = new Profile().base(0.34, 0.16);
  p.curve(0.2, 0.2, 0.19, 0.24, 3).to(0.17, 0.25).to(0, 0.25);

  // Head: the SAME outline as the 2D icon (45 x 45 box, y pointing down),
  // turned into board units: x is centred on the neck, y flipped to point up.
  const s = 0.0275; // 45-box units -> board units
  const lift = 0.2; // the neck starts a little inside the pedestal
  const X = (x) => (x - 23.5) * s;
  const Y = (y) => (35.5 - y) * s + lift;
  const shape = new THREE.Shape();
  for (const [cmd, ...n] of KNIGHT_OUTLINE) {
    if (cmd === 'M') shape.moveTo(X(n[0]), Y(n[1]));
    else if (cmd === 'L') shape.lineTo(X(n[0]), Y(n[1]));
    else shape.bezierCurveTo(X(n[0]), Y(n[1]), X(n[2]), Y(n[3]), X(n[4]), Y(n[5]));
  }
  shape.closePath();

  const depth = 0.2;
  const bt = 0.06;
  const head = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bt, // rounds the head's front/back faces...
    bevelSize: 0.035, // ...and its outline
    bevelSegments: 4,
    curveSegments: 10,
  });
  head.translate(0, 0, -depth / 2); // centre the thickness on the axis

  // A plain extrusion is equally thick everywhere - from behind it looks like a
  // tombstone. "Carve" it: squeeze the thickness (z) towards the ears and the
  // muzzle, like a hand-carved knight.
  const earY = Y(5.5);
  const muzzleX = X(9);
  const taper = (x, y) => {
    const up = THREE.MathUtils.clamp((y - lift) / (earY - lift), 0, 1); // 0 at the neck, 1 at the ears
    const forward = THREE.MathUtils.clamp(x / muzzleX, 0, 1); // 0 at the neck, 1 at the muzzle
    return 1 - 0.4 * up * up - 0.3 * forward;
  };
  const pos = head.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setZ(i, pos.getZ(i) * taper(pos.getX(i), pos.getY(i)));
  }
  head.computeVertexNormals(); // the surface changed shape, so its lighting directions must be redone

  // Eyes: two small dark beads, one on each side of the head.
  const eyeX = X(18.3);
  const eyeY = Y(15.6);
  const eyes = [-1, 1].map((side) => {
    const eye = new THREE.SphereGeometry(0.024, 10, 8);
    eye.translate(eyeX, eyeY, side * ((depth / 2 + bt) * taper(eyeX, eyeY) - 0.01));
    return eye;
  });

  // The outline's horse faces -x; turn it so the muzzle points forward (-z).
  for (const g of [head, ...eyes]) g.rotateY(-Math.PI / 2);
  return { body: [p.build(seg), head], detail: eyes };
}

const BUILDERS = { p: pawn, r: rook, n: knight, b: bishop, q: queen, k: king };

/** Glue several geometries into one (one draw call per piece instead of several). */
function merge(geometries) {
  if (geometries.length === 0) return null;
  const parts = geometries.map((g) => {
    const flat = g.index ? g.toNonIndexed() : g; // all parts must be the same kind to merge
    flat.clearGroups();
    return flat;
  });
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Build one classic piece.
 * @param {'p'|'r'|'n'|'b'|'q'|'k'} type
 * @param {{ segments?: number }} [o]  how round the lathe shapes are (quality: latheSegments)
 * @returns {{ body: THREE.BufferGeometry, detail: THREE.BufferGeometry | null }}
 */
export function buildClassic(type, { segments = 40 } = {}) {
  const parts = BUILDERS[type](segments);
  return { body: merge(parts.body), detail: merge(parts.detail) };
}
