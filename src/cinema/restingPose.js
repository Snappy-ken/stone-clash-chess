import * as THREE from 'three';

/*
 * HOW A TOPPLED PIECE COMES TO REST - worked out from its own shape.
 *
 * Picture the piece from the side, falling to the right. It first tips over
 * the right edge of its base (the PIVOT). As it turns, it rolls from one
 * "corner" of its outline to the next - like a box tipped over its edge - and
 * stops on the first side of its outline that has its weight (its centre of
 * mass) above it. Then it lies still.
 *
 * "Its outline" here is the convex hull of its side view: the shape a rubber
 * band would make if you stretched it round the piece's silhouette. Only that
 * outline can touch the board. We walk it with "gift wrapping": from the
 * pivot, the next corner is the point that leaves every other point on the
 * left of the line - so we go up the right side of the silhouette, one edge at
 * a time.
 *
 * For each edge, the angle that lays it flat on the board is the angle of the
 * edge itself (an upright edge: 90 degrees; an edge leaning in, because the
 * piece is narrower at the top: a bit more). The first edge whose span has the
 * centre of mass over it is where the piece comes to rest.
 *
 * The old king was round, so two numbers measured by hand did the job. The
 * figures are not: the king's sword sticks out in front and his cloak behind,
 * so how far he tips depends on which way he falls.
 */

/**
 * @param {ArrayLike<number>} points  the piece's points [x, y, z, ...], relative to the centre of its
 *   base, turned the way the piece stands (see pointsOf)
 * @param {{ x: number, z: number }} away  which way it falls (a flat unit vector)
 * @returns {{ pivot: number, tilt: number, lift: number, liftAt: (angle: number) => number }}
 *   pivot:  how far out along `away` the edge it first tips over is;
 *   tilt:   how far it turns (radians) to lie at rest;
 *   lift:   how much to raise it at that angle so its lowest point just touches the board;
 *   liftAt: the same for any angle on the way down (0 while it only tips over its pivot)
 */
export function restingPose(points, away) {
  // 1. The side view: d = how far out along the fall, y = height.
  const n = Math.floor(points.length / 3);
  const ds = new Float64Array(n);
  const ys = new Float64Array(n);
  let comD = 0;
  let comY = 0;
  let lowest = Infinity;
  for (let i = 0; i < n; i++) {
    ds[i] = points[3 * i] * away.x + points[3 * i + 2] * away.z;
    ys[i] = points[3 * i + 1];
    comD += ds[i];
    comY += ys[i];
    lowest = Math.min(lowest, ys[i]);
  }
  comD /= n; // the centre of mass, roughly: the average point
  comY /= n;

  // 2. The pivot: the outermost point at the very bottom.
  let pivot = -1;
  for (let i = 0; i < n; i++) {
    if (ys[i] <= lowest + 1e-3 && (pivot < 0 || ds[i] > ds[pivot])) pivot = i;
  }

  // 3. Roll up the outline until an edge has the centre of mass over it.
  let current = pivot;
  let tilt = Math.PI / 2;
  for (let step = 0; step < 200; step++) {
    let next = -1;
    for (let i = 0; i < n; i++) {
      if (i === current) continue;
      if (next < 0) {
        next = i;
        continue;
      }
      const ax = ds[next] - ds[current];
      const ay = ys[next] - ys[current];
      const bx = ds[i] - ds[current];
      const by = ys[i] - ys[current];
      const cross = ax * by - ay * bx; // < 0: point i is right of the line current -> next
      if (cross < 0 || (cross === 0 && bx * bx + by * by > ax * ax + ay * ay)) next = i;
    }
    const ed = ds[next] - ds[current];
    const ey = ys[next] - ys[current];
    if (ey <= 0) break; // over the top: the rest of the outline is the other side
    tilt = Math.atan2(ey, ed); // the angle that lays this edge flat
    // Is the centre of mass over this edge? (Where it falls along the edge: 0 = one end, 1 = the other.)
    const along = ((comD - ds[current]) * ed + (comY - ys[current]) * ey) / (ed * ed + ey * ey);
    if (along >= 0 && along <= 1) break;
    current = next;
  }

  // 4. Turned by `angle` round the pivot, how far below the board would its lowest point go?
  //    Raising it by that much is what rolling on from the pivot onto the next corner does.
  const p0 = pivot;
  const liftAt = (angle) => {
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    let deepest = 0;
    for (let i = 0; i < n; i++) {
      deepest = Math.min(deepest, -(ds[i] - ds[p0]) * sin + (ys[i] - ys[p0]) * cos);
    }
    return deepest < 0 ? -deepest : 0; // (not -0)
  };
  return { pivot: ds[pivot], tilt, lift: liftAt(tilt), liftAt };
}

/**
 * Every point of a piece's meshes, relative to the centre of its base and
 * turned the way the piece stands right now (Black's pieces face the other
 * way) - ready for restingPose().
 */
export function pointsOf(piece) {
  piece.updateWorldMatrix(true, true);
  const toPiece = new THREE.Matrix4().copy(piece.matrixWorld).invert();
  const turn = new THREE.Matrix4().makeRotationFromQuaternion(piece.quaternion);
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const out = [];
  piece.traverse((obj) => {
    if (!obj.isMesh) return;
    m.multiplyMatrices(toPiece, obj.matrixWorld).premultiply(turn);
    const pos = obj.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      out.push(v.x, v.y, v.z);
    }
  });
  return out;
}
