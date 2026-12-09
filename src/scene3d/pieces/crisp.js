import * as THREE from 'three';

/*
 * CRISP PARTS - built straight from triangles instead of carved from an SDF.
 *
 * The carving (surfaceNets.js) can't make anything much thinner than two grid
 * cells, and its edges are always a little soft. Spear shafts, blades, rims,
 * roof edges, crown points and the planks of a shield are thin and sharp, so
 * they are made of ordinary three.js shapes, which stay sharp at every
 * graphics level. The figure builder (norse.js) gives them the same marble
 * texture coordinates as the carved body and merges everything into one mesh.
 *
 * Every function returns a THREE.BufferGeometry with position and normal (its
 * uv is replaced later). Sizes are in board units: one square = 1.
 */

const UP = new THREE.Vector3(0, 1, 0);

/** A solid of revolution round the y axis: `profile` is [radius, y] points from bottom to top. */
export function lathe(profile, seg) {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    seg,
  );
}

/** Points along a circular arc in the (radius, y) plane, for lathe profiles: centre (cr, cy), from angle a0 to a1. */
export function arc(cr, cy, radius, a0, a1, count = 4) {
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / count;
    return [cr + radius * Math.cos(a), cy + radius * Math.sin(a)];
  });
}

/** A round rod from point a to point b, r0 thick at a and r1 at b, ends closed. */
export function rod(a, b, r0, r1 = r0, seg = 8) {
  const from = new THREE.Vector3(...a);
  const dir = new THREE.Vector3(...b).sub(from);
  const length = dir.length();
  const geo = new THREE.CylinderGeometry(r1, r0, length, seg, 1, false);
  geo.translate(0, length / 2, 0);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  return geo.translate(from.x, from.y, from.z);
}

/**
 * A twisted rope or a plaited braid along a curve through `points`: `strands`
 * thin tubes wound round the curve, `turns` times along its length, each
 * `radius` thick. (loop: the curve closes on itself - a belt.)
 */
export function rope(points, radius, { strands = 3, turns = 6, seg = 4, steps = Math.round(turns * 7), loop = false } = {}) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(...p)),
    loop,
    'centripetal',
  );
  const tangent = curve.getTangent(0);
  const side = new THREE.Vector3(1, 0, 0);
  if (Math.abs(side.dot(tangent)) > 0.9) side.set(0, 1, 0);
  const paths = Array.from({ length: strands }, () => []);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const p = curve.getPoint(t);
    curve.getTangent(t, tangent);
    side.sub(tangent.clone().multiplyScalar(side.dot(tangent))).normalize();
    const other = new THREE.Vector3().crossVectors(tangent, side);
    for (let k = 0; k < strands; k++) {
      const a = turns * t * Math.PI * 2 + (k / strands) * Math.PI * 2;
      const q = p.clone().addScaledVector(side, Math.cos(a) * radius * 0.9).addScaledVector(other, Math.sin(a) * radius * 0.9);
      paths[k].push([q.x, q.y, q.z]);
    }
  }
  return paths.map((path) => sweep(loop ? path.slice(0, -1) : path, path.map(() => radius), { seg, steps, loop }));
}

/** A small ball. */
export function ball(x, y, z, r, seg = 8) {
  return new THREE.SphereGeometry(r, seg, Math.max(4, Math.round(seg * 0.6))).translate(x, y, z);
}

/** A ring lying flat (a doughnut on a table): ring radius R, tube radius r, at height y. */
export function ring(x, y, z, R, r, seg = 24, tubeSeg = 6) {
  return new THREE.TorusGeometry(R, r, tubeSeg, seg).rotateX(Math.PI / 2).translate(x, y, z);
}

/** A geometry turned (x, then y, then z, in radians) and then moved to `at`. */
export function placed(geometry, { x = 0, y = 0, z = 0 } = {}, at = [0, 0, 0]) {
  geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z)));
  return geometry.translate(at[0], at[1], at[2]);
}

/** A geometry turned so that its +z side faces `dir` ([x, y, z]), then moved to `at`. */
export function facing(geometry, dir, at = [0, 0, 0]) {
  const to = new THREE.Vector3(...dir).normalize();
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), to));
  return geometry.translate(at[0], at[1], at[2]);
}

/**
 * A tube along a smooth curve through `points` ([x, y, z] each), radii[i]
 * thick at point i - 0 makes a sharp tip: horns, braids, a drinking horn, the
 * curl of a dragon's neck. Both ends are closed.
 *
 * The tube is a chain of rings, one every `steps`th of the way along. Each
 * ring needs two directions square to the curve to be drawn in; those are
 * carried along from ring to ring, turned only as much as the curve turns
 * ("parallel transport"), so the tube never twists like a wrung-out cloth.
 */
export function sweep(points, radii, { seg = 8, steps = 16, loop = false } = {}) {
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(...p)),
    loop,
    'centripetal',
  );
  const last = points.length - 1;
  const radiusAt = (t) => {
    if (loop) return radii[0];
    const f = t * last;
    const i = Math.min(Math.floor(f), last - 1);
    return radii[i] + (radii[i + 1] - radii[i]) * (f - i);
  };
  const positions = [];
  const normals = [];
  const indices = [];

  // A first "side" direction: anything square to the first tangent.
  const tangent = curve.getTangent(0);
  const side = new THREE.Vector3(1, 0, 0);
  if (Math.abs(side.dot(tangent)) > 0.9) side.set(0, 1, 0);
  side.sub(tangent.clone().multiplyScalar(side.dot(tangent))).normalize();

  const centres = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const p = curve.getPoint(t);
    curve.getTangent(t, tangent);
    side.sub(tangent.clone().multiplyScalar(side.dot(tangent))).normalize(); // carry it along
    const other = new THREE.Vector3().crossVectors(tangent, side);
    const r = radiusAt(t);
    centres.push({ p, tangent: tangent.clone(), r });
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a));
      positions.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      normals.push(n.x, n.y, n.z);
    }
  }
  const rings = loop ? steps : steps + 1; // (a loop's last ring is its first)
  for (let s = 0; s < steps; s++) {
    const next = (s + 1) % rings;
    for (let k = 0; k < seg; k++) {
      const a = s * seg + k;
      const b = s * seg + ((k + 1) % seg);
      const c = next * seg + ((k + 1) % seg);
      const d = next * seg + k;
      indices.push(a, b, c, a, c, d);
    }
  }
  // Close the ends that aren't already a point: a fan round a middle point.
  const cap = (ring, { p, tangent: tan, r }, outwards) => {
    if (r < 1e-6) return;
    const middle = positions.length / 3;
    const n = tan.clone().multiplyScalar(outwards);
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
    for (let k = 0; k < seg; k++) {
      const i = middle + 1 + k;
      positions.push(...positions.slice(3 * (ring * seg + k), 3 * (ring * seg + k) + 3));
      normals.push(n.x, n.y, n.z);
      const j = middle + 1 + ((k + 1) % seg);
      if (outwards < 0) indices.push(middle, j, i);
      else indices.push(middle, i, j);
    }
  };
  if (!loop) {
    cap(0, centres[0], -1);
    cap(steps, centres[steps], 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * A flat outline ([x, y] points, going anticlockwise) cut out of a slab
 * `depth` thick, centred on z = 0, its edges rounded off by `bevel`: blades,
 * spearheads, crown points, a door. (The bevel makes it `bevel` bigger all
 * round, so it is taken off the outline's size first - roughly.)
 */
export function slab(outline, depth, bevel = 0) {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const core = Math.max(depth - 2 * bevel, 1e-4);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geo.deleteAttribute('uv');
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
  return geo.translate(0, 0, -core / 2);
}

/**
 * A blade or a point: a 4-sided lathe of `profile` ([half-width, y] points from
 * the bottom up), flattened front to back to `thin` of its width - a diamond
 * cross-section with crisp edges, like a forged spearhead.
 */
export function blade(profile, thin = 0.3) {
  const geo = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    4,
  ).toNonIndexed();
  geo.scale(1, 1, thin);
  geo.computeVertexNormals(); // (non-indexed: each facet its own normal - crisp edges)
  return geo;
}

/** A flat-sided upright prism or frustum: `sides` faces, corner radius r0 at y0 and r1 at y1, one face looking at -z. */
export function prism(sides, r0, r1, y0, y1) {
  const geo = new THREE.CylinderGeometry(r1, r0, y1 - y0, sides, 1, false, Math.PI / sides);
  geo.translate(0, (y0 + y1) / 2, 0);
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals(); // (non-indexed: each face gets its own normal - flat, sharp-edged sides)
  return flat;
}

/**
 * A round wooden shield, facing +z (turn it with facing()): `planks` boards
 * with small grooves between them, a rim, a domed boss in the middle and rivets
 * round the edge. Its back is flat, at z = 0.
 */
export function plankShield(radius, thick, { planks = 5, seg = 24 } = {}) {
  const parts = [];
  const back = thick * 0.45;
  // The backing disc (keeps the grooves from being holes).
  parts.push(new THREE.CylinderGeometry(radius * 0.98, radius * 0.98, back, seg, 1, false).rotateX(Math.PI / 2).translate(0, 0, back / 2));
  // The boards: strips of the circle, a little apart.
  const gap = radius * 0.035;
  const width = (2 * radius) / planks;
  for (let i = 0; i < planks; i++) {
    const x0 = -radius + i * width + gap / 2;
    const x1 = -radius + (i + 1) * width - gap / 2;
    const outline = [];
    const edge = (x) => Math.sqrt(Math.max(radius * radius * 0.94 - x * x, 0));
    const n = 6;
    for (let k = 0; k <= n; k++) {
      const x = x0 + ((x1 - x0) * k) / n;
      outline.push([x, -edge(x)]);
    }
    for (let k = n; k >= 0; k--) {
      const x = x0 + ((x1 - x0) * k) / n;
      outline.push([x, edge(x)]);
    }
    parts.push(slab(outline, thick - back, (thick - back) * 0.3).translate(0, 0, back + (thick - back) / 2));
  }
  // Rim, boss (a dome on a flat ring) and rivets.
  parts.push(new THREE.TorusGeometry(radius * 0.97, thick * 0.55, 5, seg).translate(0, 0, thick * 0.6));
  const boss = radius * 0.26;
  const round = Math.max(8, Math.round(seg / 2));
  parts.push(new THREE.CylinderGeometry(boss * 1.35, boss * 1.4, thick * 0.4, round, 1, false).rotateX(Math.PI / 2).translate(0, 0, thick + thick * 0.2));
  parts.push(new THREE.SphereGeometry(boss, round, Math.round(round / 2)).scale(1, 1, 0.8).translate(0, 0, thick * 1.35)); // (half sunk in its flange)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    parts.push(ball(Math.cos(a) * radius * 0.86, Math.sin(a) * radius * 0.86, thick * 1.02, thick * 0.32, 5));
  }
  return parts;
}

/**
 * A shingled roof round the y axis: `sides` faces, from the eaves (radius
 * rEaves at height y0) up to rTop at y1, in `rows` rows. Each row's lower edge
 * sticks out over the row below, like the wooden shingles of an old stave
 * building. Returns a list of geometries.
 */
export function shingledRoof(sides, rEaves, rTop, y0, y1, rows) {
  const parts = [];
  const radiusAt = (y) => rEaves + ((rTop - rEaves) * (y - y0)) / (y1 - y0);
  const lip = (rEaves - rTop) * 0.06 + 0.004;
  for (let k = 0; k < rows; k++) {
    const a = y0 + ((y1 - y0) * k) / rows;
    const b = y0 + ((y1 - y0) * (k + 1)) / rows;
    parts.push(prism(sides, radiusAt(a) + lip, radiusAt(b), a, b + (y1 - y0) * 0.02));
  }
  return parts;
}
