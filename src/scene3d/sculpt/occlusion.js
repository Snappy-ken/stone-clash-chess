import * as THREE from 'three';

/*
 * SHADING THE CREASES ("ambient occlusion"), worked out once, when a figure is carved.
 *
 * Light comes from all round: the lamps, but also the sky and the walls of the
 * hall. A point on an open, rounded surface sees most of that; a point deep in
 * a crease (under a beard, between an arm and the body, at the bottom of a
 * fold) sees much less, so it is darker. Real carvings look just like that -
 * shadow and dust settle in the hollows - and it is what makes them easy to
 * read: the detail is in the darks.
 *
 * Measuring how open a point is would mean sending rays in every direction. An
 * SDF (see sdf.js) gives a much cheaper estimate (Inigo Quilez's trick): step
 * straight out from the surface, along its normal, a few times, and ask the SDF
 * how far each step is from the shape. On an open surface the distance grows
 * exactly as fast as you step: 5 cm out, you are 5 cm from everything. If
 * something looms close by - the other side of a crease - the distance grows
 * more slowly. How far it falls behind is how hidden the point is.
 *
 * One catch: some of our shapes are estimates that grow a little slower than
 * the true distance everywhere (a squashed shape, an egg). Left alone, they
 * would look shaded all over. So each point first measures how fast its own
 * SDF grows right there (the length of its slope, "gradient") and judges the
 * steps by that pace instead of by 1.
 *
 * The answer becomes each point's colour: a grey from 1 (white: open) down to
 * `darkest`. A material multiplies its own colour by that when its
 * `vertexColors` is switched on (the pieceFactory does that for the figures).
 */

/**
 * Give every point of `geometry` a 'color' attribute: its crease shading.
 *
 * @param {THREE.BufferGeometry} geometry  any mesh with position and normal (carved or crisp parts)
 * @param {(x: number, y: number, z: number) => number} sdf  the shapes that cast the shade
 * @param {object} [o]
 * @param {number} [o.reach]     how far out to step (crevices narrower than about this get shaded)
 * @param {number} [o.steps]     how many steps
 * @param {number} [o.strength]  how dark a fully hidden point would get (before `darkest` stops it)
 * @param {number} [o.darkest]   the darkest shade allowed
 * @returns {THREE.BufferGeometry} the same geometry
 */
export function bakeOcclusion(geometry, sdf, { reach = 0.1, steps = 5, strength = 1.4, darkest = 0.35 } = {}) {
  const pos = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const shade = new Float32Array(pos.count * 3);
  const found = new Float64Array(steps + 1); // the SDF at each step out
  // How hidden a point is, from what its steps found, judged at a pace.
  const hiddenAt = (pace) => {
    let hidden = 0;
    let total = 0;
    let weight = 1;
    for (let s = 1; s <= steps; s++) {
      const h = (reach * s) / steps;
      // How far this step falls behind, as a share of the step: 0 = open; 1 = it ran into a surface.
      hidden += (weight * Math.min(Math.max(h - found[s] / pace, 0), h * 1.5)) / h;
      total += weight;
      weight *= 0.7; // the nearer steps count more (what is close casts the darkest shade)
    }
    return hidden / total;
  };
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = normal.getX(i);
    const ny = normal.getY(i);
    const nz = normal.getZ(i);
    for (let s = 1; s <= steps; s++) {
      const h = (reach * s) / steps;
      found[s] = sdf(x + nx * h, y + ny * h, z + nz * h);
    }
    let hidden = hiddenAt(1);
    // Only a point that looks hidden needs its pace: a slower pace can only make it look more open,
    // so a point that is open at full pace stays open (and most points are - this saves time).
    // (1e-6, not 0: rounding leaves a trace of "hidden" on points that are wholly open.)
    if (hidden > 1e-6) hidden = hiddenAt(Math.min(Math.max(slope(sdf, x, y, z, reach / (4 * steps)), 0.4), 1));
    const grey = Math.min(1, Math.max(darkest, 1 - strength * hidden));
    shade[3 * i] = grey;
    shade[3 * i + 1] = grey;
    shade[3 * i + 2] = grey;
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  return geometry;
}

/** How fast the SDF grows at a point: the length of its gradient, from 4 samples round it (a tiny tetrahedron). */
function slope(sdf, x, y, z, h) {
  const a = sdf(x + h, y - h, z - h);
  const b = sdf(x - h, y - h, z + h);
  const c = sdf(x - h, y + h, z - h);
  const d = sdf(x + h, y + h, z + h);
  return Math.hypot(a - b - c + d, -a - b + c + d, -a + b - c + d) / (4 * h);
}

/*
 * SHARP EDGES ("curvature" shading), the small-scale partner of the crease shading.
 *
 * A carving looks sharp when its edges catch the light and its fine grooves
 * stay dark - think of an old bronze, rubbed bright on every ridge with dark
 * patina in the hollows. The crease shading above sees hollows about 10 cm
 * across; this sees the small stuff: the ridge of a nose, a fold's edge, the
 * strands of a beard.
 *
 * How sharply the surface bends at a point can be read off its normals. Walk
 * from a point to a neighbour: on a bulge (a ridge) the normals spread apart as
 * you go, in a dip (a groove) they close in. For neighbours i and j,
 *
 *   bend = (n_i - n_j) . (p_i - p_j) / |p_i - p_j|^2
 *
 * is 1/R on a ball of radius R (plus on bulges, minus in dips, 0 when flat).
 * Each point averages it over the edges to its neighbours; `size` turns it into
 * a share (a bend as tight as a ball of radius `size` counts fully).
 */

/**
 * Brighten the ridges and darken the narrow grooves of `geometry`, multiplying
 * into its 'color' (the crease shading, if it has one; otherwise from white).
 *
 * @param {THREE.BufferGeometry} geometry  a mesh with position and normal, indexed or not
 * @param {object} [o]
 * @param {number} [o.size]  bends this tight (a ball of this radius) count fully
 * @param {number} [o.lift]  how much brighter a full ridge gets (0.25 = a quarter)
 * @param {number} [o.sink] how much darker a full groove gets
 * @returns {THREE.BufferGeometry} the same geometry
 */
export function bakeEdges(geometry, { size = 0.012, lift = 0.25, sink = 0.35 } = {}) {
  const p = geometry.attributes.position.array;
  const n = geometry.attributes.normal.array;
  const count = geometry.attributes.position.count;
  const bendSum = new Float64Array(count);
  const edges = new Uint32Array(count);
  const add = (a, b) => {
    const dx = p[3 * a] - p[3 * b];
    const dy = p[3 * a + 1] - p[3 * b + 1];
    const dz = p[3 * a + 2] - p[3 * b + 2];
    const length2 = dx * dx + dy * dy + dz * dz;
    if (length2 < 1e-14) return; // (two points in the same place)
    const bend = ((n[3 * a] - n[3 * b]) * dx + (n[3 * a + 1] - n[3 * b + 1]) * dy + (n[3 * a + 2] - n[3 * b + 2]) * dz) / length2;
    bendSum[a] += bend;
    bendSum[b] += bend;
    edges[a]++;
    edges[b]++;
  };
  const index = geometry.index ? geometry.index.array : null;
  const corners = index ? index.length : count;
  for (let t = 0; t + 2 < corners; t += 3) {
    const a = index ? index[t] : t;
    const b = index ? index[t + 1] : t + 1;
    const c = index ? index[t + 2] : t + 2;
    add(a, b); // (an edge shared by two triangles is counted twice - for both of its points alike)
    add(b, c);
    add(c, a);
  }
  if (!geometry.attributes.color) {
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  }
  const color = geometry.attributes.color;
  for (let i = 0; i < count; i++) {
    const share = edges[i] ? Math.min(Math.max((bendSum[i] / edges[i]) * size, -1), 1) : 0;
    const factor = share > 0 ? 1 + lift * share : 1 + sink * share;
    color.setXYZ(i, color.getX(i) * factor, color.getY(i) * factor, color.getZ(i) * factor);
  }
  color.needsUpdate = true;
  return geometry;
}
