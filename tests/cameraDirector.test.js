import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { chooseCloseUp, framingView, glideView, CameraDirector } from '../src/cinema/cameraDirector.js';
import { MIN_POLAR, MAX_POLAR } from '../src/scene3d/cameraViews.js';
import { TORCH_SPOTS } from '../src/scene3d/lights.js';
import { squareToWorld } from '../src/scene3d/coords.js';
import { Timeline } from '../src/cinema/Timeline.js';
import { playFor } from './helpers/frames.js';

/** The start position's pieces as round obstacles (the way the director sees them), minus `except`. */
function startPieces(except = []) {
  const list = [];
  for (const file of 'abcdefgh') {
    for (const rank of [1, 2, 7, 8]) {
      if (except.includes(file + rank)) continue;
      const p = squareToWorld(file + rank);
      list.push({ x: p.x, z: p.z, radius: 0.38, height: 1.5 });
    }
  }
  return list;
}
const torches = TORCH_SPOTS.map(([x, z]) => ({ x, z, radius: 0.55, height: 1.3 }));

describe('chooseCloseUp (where the camera goes for a fight)', () => {
  it('picks a low spot beside the fight, clear of every piece and brazier, looking at the fight', () => {
    const attacker = squareToWorld('e4');
    const victim = squareToWorld('d5');
    const obstacles = [...startPieces(['e2', 'd7']), ...torches];
    const view = chooseCloseUp({ attacker, victim, obstacles, from: new THREE.Vector3(0, 9, 11) });
    expect(view.position.y).toBeGreaterThan(0.8);
    expect(view.position.y).toBeLessThan(2);
    for (const o of obstacles) {
      if (view.position.y > o.height + 0.35) continue; // well above it
      expect(Math.hypot(view.position.x - o.x, view.position.z - o.z)).toBeGreaterThan(o.radius + 0.45);
    }
    const middle = attacker.clone().add(victim).multiplyScalar(0.5);
    expect(view.target.x).toBeCloseTo(middle.x);
    expect(view.target.z).toBeCloseTo(middle.z);
  });

  it('films from the same side of the fight as the camera was', () => {
    const fight = { attacker: squareToWorld('e4'), victim: squareToWorld('e5'), obstacles: [] }; // along the e-file
    const middleX = squareToWorld('e4').x;
    expect(chooseCloseUp({ ...fight, from: new THREE.Vector3(10, 5, 0) }).position.x).toBeGreaterThan(middleX);
    expect(chooseCloseUp({ ...fight, from: new THREE.Vector3(-10, 5, 0) }).position.x).toBeLessThan(middleX);
  });

  it('gives up (null) when there is nowhere clear to put the camera', () => {
    const forest = [];
    for (let x = -9; x <= 9; x += 0.5) {
      for (let z = -9; z <= 9; z += 0.5) forest.push({ x, z, radius: 0.38, height: 3 });
    }
    expect(chooseCloseUp({ attacker: squareToWorld('e4'), victim: squareToWorld('d5'), obstacles: forest })).toBeNull();
  });
});

describe('framingView and glideView (camera moves)', () => {
  const wide = { position: new THREE.Vector3(0, 9, 11), target: new THREE.Vector3(0, 0, 0) };
  const spherical = (view) => new THREE.Spherical().setFromVector3(view.position.clone().sub(view.target));

  it('framingView: the same viewing angle, nudged towards the move and a little closer', () => {
    const view = framingView(wide, squareToWorld('e2'), squareToWorld('e4'));
    const before = spherical(wide);
    const after = spherical(view);
    expect(after.radius).toBeCloseTo(before.radius * 0.88);
    expect(after.theta).toBeCloseTo(before.theta);
    expect(after.phi).toBeCloseTo(THREE.MathUtils.clamp(before.phi, MIN_POLAR, MAX_POLAR));
    const action = squareToWorld('e2').add(squareToWorld('e4')).multiplyScalar(0.5).setY(0.3);
    expect(view.target.distanceTo(wide.target.clone().lerp(action, 0.35))).toBeLessThan(1e-9);
  });

  it('framingView never comes closer than 6.5 or goes further than 18', () => {
    const near = { position: new THREE.Vector3(0, 5, 5), target: new THREE.Vector3() };
    expect(spherical(framingView(near, squareToWorld('e2'), squareToWorld('e4'))).radius).toBeCloseTo(6.5);
    const far = { position: new THREE.Vector3(0, 30, 30), target: new THREE.Vector3() };
    expect(spherical(framingView(far, squareToWorld('e2'), squareToWorld('e4'), { zoom: 1 })).radius).toBeCloseTo(18);
  });

  it('glideView: starts at one view, ends at the other - and with riseFirst, climbs before it turns', () => {
    const low = { position: new THREE.Vector3(3, 1.2, 1), target: new THREE.Vector3(0.5, 0.55, 0) }; // a close-up
    expect(glideView(low, wide, 0).position.distanceTo(low.position)).toBeLessThan(1e-9);
    expect(glideView(low, wide, 1).position.distanceTo(wide.position)).toBeLessThan(1e-9);
    expect(glideView(low, wide, 1, { riseFirst: true }).position.distanceTo(wide.position)).toBeLessThan(1e-9);
    const plain = glideView(low, wide, 0.3);
    const rising = glideView(low, wide, 0.3, { riseFirst: true });
    expect(rising.position.y).toBeGreaterThan(plain.position.y + 0.8);
  });
});

describe('CameraDirector', () => {
  /** A stand-in for Stage3D's camera (takeCamera / releaseCamera), and a director that films with it. */
  function setup() {
    const timeline = new Timeline();
    const cam = {
      view: { position: new THREE.Vector3(0, 9, 11), target: new THREE.Vector3() }, // the player's view
      shot: null,
      takeCamera() {
        cam.shot = { position: cam.view.position.clone(), target: cam.view.target.clone(), active: true };
        return cam.shot;
      },
      releaseCamera(shot) {
        if (!shot.active) return; // already over (Flip board cancelled it)
        shot.active = false;
        cam.view.position.copy(shot.position);
        cam.view.target.copy(shot.target);
      },
    };
    const director = new CameraDirector({ stage: cam, timeline, pieces: { group: { children: [] } } });
    return { timeline, cam, director };
  }

  it('borrows the camera for a move, frames it, and hands it back where the player had it', async () => {
    const { timeline, cam, director } = setup();
    director.beginMove();
    expect(cam.shot.active).toBe(true);
    director.frame('e2', 'e4');
    await playFor(timeline, 0.8);
    expect(cam.shot.position.distanceTo(cam.view.position)).toBeGreaterThan(0.5); // it moved
    const ending = director.endMove();
    await playFor(timeline, 1);
    await ending;
    expect(cam.shot.active).toBe(false);
    expect(cam.view.position.distanceTo(new THREE.Vector3(0, 9, 11))).toBeLessThan(1e-6);
  });

  it('a close-up is a cut (instant), and slow motion comes with the impact', () => {
    const { timeline, cam, director } = setup();
    director.beginMove();
    const before = cam.shot.position.clone();
    expect(director.closeUp(squareToWorld('e4'), squareToWorld('d5'))).toBe(true);
    expect(cam.shot.position.distanceTo(before)).toBeGreaterThan(3);
    expect(cam.shot.position.y).toBeLessThan(2);
    director.impact();
    timeline.update(0.3);
    expect(timeline.timeScale).toBeLessThan(0.5);
  });

  it('the newest camera move wins: a cut stops the glide in progress', async () => {
    const { timeline, cam, director } = setup();
    director.beginMove();
    director.frame('a1', 'h8', { duration: 2 });
    await playFor(timeline, 0.5);
    director.closeUp(squareToWorld('e4'), squareToWorld('d5'));
    const cut = cam.shot.position.clone();
    await playFor(timeline, 0.5);
    expect(cam.shot.position.distanceTo(cut)).toBeLessThan(1e-9);
  });

  it('keeps its hands off once the stage takes the camera back (Flip board)', async () => {
    const { timeline, cam, director } = setup();
    director.beginMove();
    director.frame('e2', 'e4');
    await playFor(timeline, 0.2);
    cam.shot.active = false; // the stage cancelled the shot
    const where = cam.shot.position.clone();
    await playFor(timeline, 0.6);
    expect(cam.shot.position.distanceTo(where)).toBeLessThan(1e-9);
    expect(director.active).toBe(false);
    await director.endMove();
  });

  it('turned off (Settings): never takes the camera, no close-ups, no slow motion', async () => {
    const { timeline, cam, director } = setup();
    director.enabled = false;
    director.beginMove();
    expect(cam.shot).toBeNull();
    expect(director.closeUp(squareToWorld('e4'), squareToWorld('d5'))).toBe(false);
    director.impact();
    timeline.update(0.3);
    expect(timeline.timeScale).toBe(1);
    await director.endMove(); // (resolves at once)
  });
});
