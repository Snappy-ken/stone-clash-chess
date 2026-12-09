import * as THREE from 'three';
import { MAX_RIPPLE } from './sdf.js';

/*
 * FROM A FORMULA TO A MESH - "naive surface nets".
 *
 * An SDF (see sdf.js) only answers "how far is this point from the surface?".
 * To draw the shape we need triangles. This file finds them in four steps:
 *
 * 1. SAMPLE. Lay a 3D grid of points over the shape (like graph paper, but in
 *    3D) and ask the SDF about every grid point: inside (negative) or outside?
 *    (Most of the box is empty air, so most of it is skipped - see "the
 *    shortcut" below.)
 *
 * 2. ONE VERTEX PER CELL THE SURFACE PASSES THROUGH. A grid cell is a little
 *    cube with 8 corners. If some corners are inside and some outside, the
 *    surface goes through that cell. Along each cube edge whose two ends
 *    disagree, the surface crosses at the point where the distance reaches 0
 *    (found by linear interpolation). The cell gets ONE vertex: the average of
 *    those crossings. Then we pull that vertex exactly onto the surface: an
 *    SDF's gradient (the slope: the direction in which the distance grows
 *    fastest) points straight out of the surface, so stepping back along it by
 *    the distance lands on the surface (a Newton step).
 *
 * 3. ONE SQUARE PER GRID EDGE THE SURFACE CROSSES. Each edge of the grid is
 *    shared by 4 cells. If the surface crosses that edge, the 4 cells' vertices
 *    make a little square (two triangles) - a patch of the surface. Which way
 *    round we list the 4 corners decides which side is the front: three.js
 *    draws a triangle's front when its corners go anticlockwise, so we put the
 *    front on the outside.
 *
 * 4. FINISHING. Normals (for smooth lighting) come from the SDF's gradient.
 *    Texture coordinates wrap round the vertical axis like a label round a
 *    bottle; triangles that straddle the label's join (the "seam") get copies
 *    of their vertices with the coordinate continued, so the marble has no
 *    visible break. Triangles lying flat on the bottom (y = 0) are dropped:
 *    a piece always stands on the board, so nobody ever sees them.
 *
 * The finer the grid (`cell`), the more detail - and the more triangles.
 */

const noTick = async () => {};

// A cell's 8 corners as (dx, dy, dz) steps from its lowest corner, and its 12 edges.
const CORNERS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];
const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7], // along x
  [0, 2], [1, 3], [4, 6], [5, 7], // along y
  [0, 4], [1, 5], [2, 6], [3, 7], // along z
];

/*
 * THE SHORTCUT: SKIPPING THE EMPTY AIR.
 * Only the grid points next to the surface matter, and most of the box is air
 * far from the figure. So the grid is asked about in blocks: first just the
 * block's centre. A distance can't change faster than you move (walk 1 cm
 * and you are at most 1 cm nearer anything) - so if the centre is far enough
 * OUTSIDE, every point of the block is outside too, and so is every point one
 * cell round them: no surface anywhere near. The whole block then simply gets
 * the centre's distance (all that matters there is "outside"). If not, the
 * block is split into 8 smaller blocks, which are asked the same way, down to
 * single points. A block of 8 x 8 x 8 = 512 points far out in the air costs one
 * question instead of 512.
 *
 * "Far enough" has spare room built in, because not all our distances are
 * exact: the egg shape (ellipsoid) is an estimate that can change up to about
 * 1.5 times faster than you move (STEEPEST), and ripples (folds, fur, beard
 * strands - see displaced() in sdf.js) add a wave on top that can go up to
 * MAX_RIPPLE in and as far out again (RIPPLE). Only
 * OUTSIDE is skipped: deep inside an egg the estimate can overstate the
 * distance - and the insides are small anyway.
 * The tests check that the shortcut changes nothing: the same mesh, point for point.
 */
const TOP_BLOCK = 8; // the first blocks: 8 x 8 x 8 points
const STEEPEST = 1.5;
const RIPPLE = 2 * MAX_RIPPLE;

/**
 * Turn an SDF into an indexed BufferGeometry with position, normal and uv.
 *
 * @param {(x: number, y: number, z: number) => number} sdf
 * @param {object} o
 * @param {number[]} o.min     [x, y, z] corner of the box to search - the shape must fit inside, with room to spare
 * @param {number[]} o.max     the opposite corner
 * @param {number} o.cell      grid spacing (smaller = more detail)
 * @param {number} o.height    the texture's v runs from 0 (y = 0) to 1 (y = height)
 * @param {() => Promise<void>} [o.tick]  called now and then, to let the browser breathe
 * @param {boolean} [o.exact]  ask about every grid point (no shortcut): slower - the tests use it
 * @returns {Promise<THREE.BufferGeometry>}
 */
export async function sculptGeometry(sdf, { min, max, cell, height, tick = noTick, exact = false }) {
  const grid = await sampleGrid(sdf, min, max, cell, tick, exact);
  const mesh = await surfaceNets(grid, sdf, tick);
  dropBottom(mesh, cell);
  wrapTexture(mesh, height);
  return toGeometry(mesh);
}

// ------------------------------------------------------------------ 1. sample

async function sampleGrid(sdf, min, max, cell, tick, exact) {
  const [nx, ny, nz] = [0, 1, 2].map((a) => Math.ceil((max[a] - min[a]) / cell) + 1);
  const values = new Float32Array(nx * ny * nz); // point (i, j, k) is at index i + nx * (j + ny * k)

  // Every point of the block that starts at (i0, j0, k0), `size` points along each side
  // (cut off at the grid's edge), gets `value` - or, with no value, the SDF's answer.
  const fill = (i0, j0, k0, size, value) => {
    const [i1, j1, k1] = [Math.min(i0 + size, nx), Math.min(j0 + size, ny), Math.min(k0 + size, nz)];
    for (let k = k0; k < k1; k++) {
      for (let j = j0; j < j1; j++) {
        let n = i0 + nx * (j + ny * k);
        for (let i = i0; i < i1; i++) {
          values[n++] = value ?? sdf(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
        }
      }
    }
  };

  // The shortcut (see the top of the file): ask the centre; far outside? Then the whole block is air.
  const block = (i0, j0, k0, size) => {
    if (i0 >= nx || j0 >= ny || k0 >= nz) return; // (a corner block hanging over the grid's edge)
    if (exact || size === 1) return fill(i0, j0, k0, size);
    const middle = (size - 1) / 2;
    const d = sdf(min[0] + (i0 + middle) * cell, min[1] + (j0 + middle) * cell, min[2] + (k0 + middle) * cell);
    // From the centre: to the block's furthest corner, plus one more cell (corner to corner).
    const reach = Math.sqrt(3) * (middle + 1) * cell;
    if (d > STEEPEST * reach + RIPPLE) return fill(i0, j0, k0, size, d);
    const half = size / 2;
    for (const [di, dj, dk] of CORNERS) block(i0 + di * half, j0 + dj * half, k0 + dk * half, half);
  };

  for (let k0 = 0; k0 < nz; k0 += TOP_BLOCK) {
    for (let j0 = 0; j0 < ny; j0 += TOP_BLOCK) {
      for (let i0 = 0; i0 < nx; i0 += TOP_BLOCK) block(i0, j0, k0, TOP_BLOCK);
    }
    await tick(); // one layer of blocks at a time
  }
  return { values, nx, ny, nz, min, cell };
}

// ------------------------------------------------------------------ 2 + 3. vertices and faces

/**
 * The gradient of the SDF at a point, estimated from 4 samples at the corners
 * of a tiny tetrahedron round it (cheaper than 6 samples along the axes).
 * Writes the (unnormalised) result into `out`.
 */
function gradient(sdf, x, y, z, h, out) {
  const a = sdf(x + h, y - h, z - h);
  const b = sdf(x - h, y - h, z + h);
  const c = sdf(x - h, y + h, z - h);
  const d = sdf(x + h, y + h, z + h);
  out[0] = (a - b - c + d) / (4 * h);
  out[1] = (-a - b + c + d) / (4 * h);
  out[2] = (-a + b - c + d) / (4 * h);
  return out;
}

async function surfaceNets({ values, nx, ny, nz, min, cell }, sdf, tick) {
  const positions = [];
  const normals = [];
  const indices = [];
  // Grid point (i, j, k) is values[i + nx * (j + ny * k)]: one step along x is +1 in that list,
  // one step along y is +nx, one along z is +nx * ny. Walking the list by those steps is much
  // quicker than working out each index from (i, j, k) again.
  const STEP = [1, nx, nx * ny];
  const OFFSET = CORNERS.map(([dx, dy, dz]) => dx * STEP[0] + dy * STEP[1] + dz * STEP[2]); // corner c of a cell
  const vertexOf = new Int32Array(nx * ny * nz).fill(-1); // cell (by its lowest corner's index) -> its vertex
  const corner = new Float64Array(8);
  const g = [0, 0, 0];
  const h = cell * 0.05; // step for the gradient

  // ---- 2. one vertex in each cell the surface passes through
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      let n = STEP[1] * j + STEP[2] * k; // the cell's lowest corner (i = 0)
      for (let i = 0; i < nx - 1; i++, n++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          corner[c] = values[n + OFFSET[c]];
          if (corner[c] < 0) inside++;
        }
        if (inside === 0 || inside === 8) continue; // all in or all out: the surface isn't here

        // The average of the points where the surface crosses this cell's edges...
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let crossings = 0;
        for (const [a, b] of EDGES) {
          const va = corner[a];
          const vb = corner[b];
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb); // where along the edge the distance is 0
          const A = CORNERS[a];
          const B = CORNERS[b];
          sx += A[0] + t * (B[0] - A[0]);
          sy += A[1] + t * (B[1] - A[1]);
          sz += A[2] + t * (B[2] - A[2]);
          crossings++;
        }
        let x = min[0] + (i + sx / crossings) * cell;
        let y = min[1] + (j + sy / crossings) * cell;
        let z = min[2] + (k + sz / crossings) * cell;

        // ...pulled onto the surface: Newton steps back along the slope, by the distance still
        // to go. The first two use the cell's own slope, worked out from its 8 corners (so they
        // cost one question each); the last uses the true slope at that spot (4 more questions),
        // which is also the normal. Where the cell's slope can't be trusted - a part thinner than
        // a cell, with "outside" on both sides, has almost none - every step uses the true slope.
        const sx0 = (corner[1] - corner[0] + corner[3] - corner[2] + corner[5] - corner[4] + corner[7] - corner[6]) / (4 * cell);
        const sy0 = (corner[2] - corner[0] + corner[3] - corner[1] + corner[6] - corner[4] + corner[7] - corner[5]) / (4 * cell);
        const sz0 = (corner[4] - corner[0] + corner[5] - corner[1] + corner[6] - corner[2] + corner[7] - corner[3]) / (4 * cell);
        const trustCell = sx0 * sx0 + sy0 * sy0 + sz0 * sz0 > 0.25; // (an SDF's slope is about 1)
        for (let step = 0; step < 3; step++) {
          const d = sdf(x, y, z);
          if (step === 2 || !trustCell) gradient(sdf, x, y, z, h, g);
          else [g[0], g[1], g[2]] = [sx0, sy0, sz0];
          const g2 = g[0] * g[0] + g[1] * g[1] + g[2] * g[2] || 1;
          x -= (d * g[0]) / g2;
          y -= (d * g[1]) / g2;
          z -= (d * g[2]) / g2;
        }
        // Never further than half a cell outside its own cell (keeps thin parts from folding over).
        const lo = (n, o) => min[o] + (n - 0.5) * cell;
        const hi = (n, o) => min[o] + (n + 1.5) * cell;
        x = Math.min(Math.max(x, lo(i, 0)), hi(i, 0));
        y = Math.min(Math.max(y, lo(j, 1)), hi(j, 1));
        z = Math.min(Math.max(z, lo(k, 2)), hi(k, 2));

        // The normal: the direction of the last step's true slope.
        const gl = Math.hypot(g[0], g[1], g[2]) || 1;
        vertexOf[n] = positions.length / 3;
        positions.push(x, y, z);
        normals.push(g[0] / gl, g[1] / gl, g[2] / gl);
      }
    }
    if (k % 8 === 0) await tick();
  }

  // ---- 3. a square (two triangles) for each grid edge the surface crosses
  const dist2 = (a, b) =>
    (positions[3 * a] - positions[3 * b]) ** 2 +
    (positions[3 * a + 1] - positions[3 * b + 1]) ** 2 +
    (positions[3 * a + 2] - positions[3 * b + 2]) ** 2;
  // Corners a, b, c, d go anticlockwise seen from the front. Split along the shorter diagonal.
  const square = (a, b, c, d) => {
    if (dist2(a, c) <= dist2(b, d)) indices.push(a, b, c, a, c, d);
    else indices.push(a, b, d, b, c, d);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      let n = 1 + STEP[1] * j + STEP[2] * k; // the point (1, j, k)
      for (let i = 1; i < nx - 1; i++, n++) {
        const here = values[n];
        for (let a = 0; a < 3; a++) {
          if (here < 0 === values[n + STEP[a]] < 0) continue; // the surface doesn't cross this edge (along axis a)
          // The 4 cells round this edge: here, one step back along each of the other two axes, and both.
          const b = STEP[(a + 1) % 3];
          const c = STEP[(a + 2) % 3];
          const q0 = vertexOf[n];
          const q1 = vertexOf[n - b];
          const q2 = vertexOf[n - b - c];
          const q3 = vertexOf[n - c];
          if (q0 < 0 || q1 < 0 || q2 < 0 || q3 < 0) continue; // (only at the box's edge - the shape never gets there)
          // In this order the square faces +axis. That is the front if the inside is at this end of the edge.
          if (here < 0) square(q0, q1, q2, q3);
          else square(q0, q3, q2, q1);
        }
      }
    }
    if (k % 8 === 0) await tick();
  }
  return { positions, normals, indices, uvs: null };
}

// ------------------------------------------------------------------ 4. finishing

/** Drop the triangles lying flat on y = 0 and facing down: the underside, which stands on the board. */
function dropBottom(mesh, cell) {
  const { positions, indices } = mesh;
  const flat = cell * 0.25;
  const p = (v, axis) => positions[3 * v + axis];
  const kept = [];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    const onFloor = [a, b, c].every((v) => Math.abs(p(v, 1)) < flat);
    // Which way it faces: the y part of the cross product of two of its sides (its normal).
    const ux = p(b, 0) - p(a, 0);
    const uz = p(b, 2) - p(a, 2);
    const wx = p(c, 0) - p(a, 0);
    const wz = p(c, 2) - p(a, 2);
    const facingDown = uz * wx - ux * wz < 0;
    if (!(onFloor && facingDown)) kept.push(a, b, c);
  }
  mesh.indices = kept;
}

/**
 * Texture coordinates: u = the angle round the vertical axis (0 .. 1, the
 * join at the back), v = height / `height`. A triangle that straddles the join
 * would otherwise stretch the whole texture across itself; it gets copies of
 * its low-u vertices with u + 1 instead (the marble repeats every 0.5 in u, so
 * u + 1 looks exactly the same - just without the jump).
 */
function wrapTexture(mesh, height) {
  const { positions, normals, indices } = mesh;
  const uvs = [];
  const count = positions.length / 3;
  for (let v = 0; v < count; v++) {
    const x = positions[3 * v];
    const z = positions[3 * v + 2];
    uvs.push(Math.atan2(-x, -z) / (2 * Math.PI) + 0.5, positions[3 * v + 1] / height);
  }
  const twinOf = new Map(); // vertex -> its copy with u + 1
  const twin = (v) => {
    if (!twinOf.has(v)) {
      twinOf.set(v, positions.length / 3);
      positions.push(positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]);
      normals.push(normals[3 * v], normals[3 * v + 1], normals[3 * v + 2]);
      uvs.push(uvs[2 * v] + 1, uvs[2 * v + 1]);
    }
    return twinOf.get(v);
  };
  for (let t = 0; t < indices.length; t += 3) {
    const top = Math.max(uvs[2 * indices[t]], uvs[2 * indices[t + 1]], uvs[2 * indices[t + 2]]);
    for (let c = 0; c < 3; c++) {
      if (top - uvs[2 * indices[t + c]] > 0.5) indices[t + c] = twin(indices[t + c]);
    }
  }
  mesh.uvs = uvs;
}

function toGeometry({ positions, normals, uvs, indices }) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
