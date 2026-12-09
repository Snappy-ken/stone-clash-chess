import { describe, it, expect } from 'vitest';
import { restingPose } from '../src/cinema/restingPose.js';

/** Points round a horizontal circle: [x, y, z, x, y, z, ...]. */
function ring(radius, y, count = 48) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    out.push(Math.cos(a) * radius, y, Math.sin(a) * radius);
  }
  return out;
}

const FORWARD = { x: 0, z: -1 }; // towards -z: the way the pieces face
const BACKWARD = { x: 0, z: 1 };
const RIGHT = { x: 1, z: 0 };

/** Where the points are once the piece lies at `pose` (falling along `away`): their heights. */
function heightsLyingDown(points, away, pose) {
  const heights = [];
  for (let i = 0; i < points.length; i += 3) {
    const d = points[i] * away.x + points[i + 2] * away.z - pose.pivot; // along the fall, from the pivot
    const y = points[i + 1];
    heights.push(-d * Math.sin(pose.tilt) + y * Math.cos(pose.tilt) + pose.lift);
  }
  return heights;
}

describe('restingPose: how a toppled piece comes to rest, worked out from its shape', () => {
  it('an upright cylinder rolls over the edge of its base and lies flat: 90 degrees', () => {
    const cylinder = [0.3, 0.6, 0.9, 1.2].reduce((pts, y) => pts.concat(ring(0.3, y)), ring(0.3, 0));
    const pose = restingPose(cylinder, RIGHT);
    expect(pose.pivot).toBeCloseTo(0.3, 3);
    expect(pose.tilt).toBeCloseTo(Math.PI / 2, 5);
    expect(pose.lift).toBeCloseTo(0, 5);
  });

  it('a piece narrower at the top lies with its top down: tilted past 90 degrees', () => {
    const frustum = [...ring(0.37, 0), ...ring(0.15, 1.5)];
    const pose = restingPose(frustum, RIGHT);
    expect(pose.tilt).toBeCloseTo(Math.atan2(1.5, 0.15 - 0.37), 4); // about 98.3 degrees
  });

  it('a piece with a wide plinth rolls on over the plinth and rests on its body: lift puts it on the board', () => {
    const piece = [...ring(0.37, 0), ...ring(0.37, 0.1), ...ring(0.2, 0.1), ...ring(0.2, 1.2)];
    const pose = restingPose(piece, RIGHT);
    expect(pose.tilt).toBeCloseTo(Math.atan2(1.1, 0.2 - 0.37), 4); // the edge from the plinth's top rim to the top
    const heights = heightsLyingDown(piece, RIGHT, pose);
    expect(Math.min(...heights)).toBeCloseTo(0, 6); // touching the board...
    expect(pose.lift).toBeGreaterThan(0); // ...after being raised a little (the plinth's rim is above the pivot)
  });

  it('a hilt sticking out in front: falling forward it comes to rest on the hilt; falling backward, flat', () => {
    const body = [0.6, 1.2].reduce((pts, y) => pts.concat(ring(0.3, y)), ring(0.3, 0));
    const withHilt = [...body, 0, 0.8, -0.45];
    const forward = restingPose(withHilt, FORWARD);
    const backward = restingPose(withHilt, BACKWARD);
    expect(forward.tilt).toBeCloseTo(Math.atan2(0.8, 0.45 - 0.3), 4); // propped up on the hilt: less than 90
    expect(backward.tilt).toBeCloseTo(Math.PI / 2, 4);
    expect(Math.min(...heightsLyingDown(withHilt, FORWARD, forward))).toBeCloseTo(0, 6);
  });

  it('liftAt(angle): all through the fall the piece stays on the board - never below it, always touching', () => {
    const piece = [...ring(0.37, 0), ...ring(0.37, 0.1), ...ring(0.2, 0.1), ...ring(0.2, 1.2)];
    const pose = restingPose(piece, RIGHT);
    expect(pose.liftAt(0)).toBe(0); // standing: nothing to lift
    expect(pose.liftAt(Math.PI / 4)).toBe(0); // tipping over its pivot: still nothing
    for (let i = 0; i <= 24; i++) {
      const angle = (pose.tilt * i) / 24;
      const heights = heightsLyingDown(piece, RIGHT, { ...pose, tilt: angle, lift: pose.liftAt(angle) });
      expect(Math.min(...heights), `at ${angle}`).toBeCloseTo(0, 9); // touching: on its pivot, or on the plinth's rim
    }
    expect(pose.liftAt(pose.tilt)).toBeCloseTo(pose.lift, 12);
  });

  it('works on a Float32Array straight from a geometry', () => {
    const pose = restingPose(new Float32Array([...ring(0.37, 0), ...ring(0.15, 1.5)]), RIGHT);
    expect(pose.tilt).toBeCloseTo(Math.atan2(1.5, -0.22), 4);
  });
});
