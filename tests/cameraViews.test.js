import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { defaultView, swingView, MIN_POLAR, MAX_POLAR } from '../src/scene3d/cameraViews.js';
import { easeInOutCubic, shortestTurn } from '../src/cinema/easing.js';

const deg = (d) => (d * Math.PI) / 180;
/** Gap between two angles, ignoring whole turns (365 degrees and 5 degrees count as the same). */
const angleGap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('camera views', () => {
  it("Black's default view is White's turned half-way round", () => {
    const w = defaultView('w');
    const b = defaultView('b');
    expect(b.radius).toBe(w.radius);
    expect(b.phi).toBe(w.phi);
    expect(angleGap(b.theta, w.theta + Math.PI)).toBeLessThan(1e-9);
  });

  it('easing starts at 0, passes the middle at the middle, and ends at 1', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
  });

  it('turns the short way round', () => {
    expect(shortestTurn(deg(350), deg(20))).toBeCloseTo(deg(30));
    expect(shortestTurn(deg(20), deg(350))).toBeCloseTo(deg(-30));
    expect(shortestTurn(deg(25), deg(25))).toBeCloseTo(0);
  });

  it('always turns the same way when the two sides are exactly opposite', () => {
    expect(shortestTurn(deg(25), deg(205))).toBeCloseTo(Math.PI);
    expect(shortestTurn(deg(205), deg(25))).toBeCloseTo(Math.PI);
    expect(shortestTurn(deg(-155), deg(25))).toBeCloseTo(Math.PI); // -155 is the same angle as 205
  });

  it('a swing starts exactly at "from" and ends exactly at "to"', () => {
    const from = defaultView('w');
    const to = defaultView('b');
    const start = swingView(from, to, 0);
    const end = swingView(from, to, 1);
    expect(start.radius).toBeCloseTo(from.radius);
    expect(start.phi).toBeCloseTo(from.phi);
    expect(angleGap(start.theta, from.theta)).toBeLessThan(1e-9);
    expect(end.radius).toBeCloseTo(to.radius);
    expect(end.phi).toBeCloseTo(to.phi);
    expect(angleGap(end.theta, to.theta)).toBeLessThan(1e-9);
  });

  it('a flip is side-on to the board half-way through, and a little higher up', () => {
    const from = defaultView('w');
    const middle = swingView(from, defaultView('b'), 0.5);
    expect(angleGap(middle.theta, from.theta + Math.PI / 2)).toBeLessThan(1e-9);
    expect(middle.phi).toBeLessThan(from.phi); // smaller phi = higher camera
  });

  it('a short swing hardly rises at all', () => {
    const from = defaultView('w');
    const to = new THREE.Spherical(from.radius, from.phi, from.theta + deg(10));
    expect(from.phi - swingView(from, to, 0.5).phi).toBeLessThan(0.01);
  });

  it('never goes past the camera limits, even starting from straight above', () => {
    const from = new THREE.Spherical(10, MIN_POLAR, 0);
    for (let i = 0; i <= 20; i++) {
      const { phi } = swingView(from, defaultView('b'), i / 20);
      expect(phi).toBeGreaterThanOrEqual(MIN_POLAR);
      expect(phi).toBeLessThanOrEqual(MAX_POLAR);
    }
  });
});
