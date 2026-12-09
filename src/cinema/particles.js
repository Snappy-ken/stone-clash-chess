import * as THREE from 'three';
import { linear } from './easing.js';

/*
 * Dust puffs: a soft cloud of stone dust rolling out along the board when a
 * piece shatters (or a king falls).
 *
 * One THREE.Points object holds the dust of a few puffs at once. Each
 * particle is a soft round blob that always faces the camera. Unlike the
 * floating dust in the air (scene3d/dust.js, which moves in its shader),
 * these few dozen particles are moved on the CPU every frame - simple, and
 * cheap at this size.
 */

const PER_PUFF = 36;
const SLOTS = 3;
const LIFE = 1.2; // seconds
const DUST_COLOR = { w: new THREE.Color(0.8, 0.76, 0.7), b: new THREE.Color(0.45, 0.42, 0.4) };

export function createPuffs(scene, { timeline }) {
  const count = PER_PUFF * SLOTS;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const alphas = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uScale: { value: 500 }, // pixels per world unit at distance 1 (set from the viewport, see setViewport)
    },
    vertexShader: /* glsl */ `
      uniform float uScale;
      attribute float aSize;
      attribute float aAlpha;
      attribute vec3 aColor;
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uScale / -mv.z; // world-size blobs: farther away = smaller
        vAlpha = aAlpha;
        vColor = aColor;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5); // 0 at the blob's centre, 0.5 at its edge
        float a = smoothstep(0.5, 0.05, d) * vAlpha;
        if (a < 0.003) discard;
        gl_FragColor = vec4(vColor, a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false, // soft dust must not hide what is behind it
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'fx-dust-puffs';
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);

  const slots = Array.from({ length: SLOTS }, (_, i) => ({ first: i * PER_PUFF, busy: false, particles: [] }));
  const anyBusy = () => slots.some((s) => s.busy);

  function upload() {
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aSize.needsUpdate = true;
    geometry.attributes.aAlpha.needsUpdate = true;
    geometry.attributes.aColor.needsUpdate = true;
  }

  function release(slot) {
    slot.busy = false;
    for (let i = 0; i < PER_PUFF; i++) alphas[slot.first + i] = 0;
    upload();
    points.visible = anyBusy();
  }

  return {
    object: points,

    /** A puff of dust at `spot` (on the board). color: 'w' or 'b' (light or dark stone dust). */
    puff(spot, color = 'w', strength = 1) {
      const slot = slots.find((s) => !s.busy) ?? slots[0];
      slot.busy = true;
      const tint = DUST_COLOR[color] ?? DUST_COLOR.w;
      slot.particles = Array.from({ length: PER_PUFF }, (_, i) => {
        const angle = (i / PER_PUFF) * Math.PI * 2 + Math.random() * 0.3;
        const r = 0.12 + 0.25 * Math.random();
        const speed = (0.6 + 1.2 * Math.random()) * strength;
        return {
          x: spot.x + Math.cos(angle) * r,
          y: 0.05 + 0.2 * Math.random(),
          z: spot.z + Math.sin(angle) * r,
          vx: Math.cos(angle) * speed,
          vy: 0.15 + 0.6 * Math.random(),
          vz: Math.sin(angle) * speed,
          size: 0.18 + 0.15 * Math.random(),
          grow: 0.5 + 0.5 * Math.random(),
          alpha: 0.35 + 0.25 * Math.random(),
        };
      });
      slot.particles.forEach((p, i) => tint.toArray(colors, (slot.first + i) * 3));
      points.visible = true;

      return timeline.tween(LIFE, (k, t) => {
        if (t >= 1) return release(slot);
        const age = t * LIFE;
        const drift = (1 - Math.exp(-2.5 * age)) / 2.5; // air drag: fast at first, then it hangs
        slot.particles.forEach((p, i) => {
          const j = slot.first + i;
          positions[j * 3] = p.x + p.vx * drift;
          positions[j * 3 + 1] = Math.max(0.02, p.y + p.vy * drift - 0.05 * age * age);
          positions[j * 3 + 2] = p.z + p.vz * drift;
          sizes[j] = p.size + p.grow * (1 - Math.exp(-2 * age));
          alphas[j] = p.alpha * (1 - t) ** 1.6 * Math.min(1, age / 0.05); // quick fade-in, slow fade-out
        });
        upload();
      }, linear);
    },

    /** Put all the dust away at once (Undo / New game). */
    clear() {
      slots.forEach(release);
    },

    /** Keep blobs the same size on screen whatever the canvas size (like the floating dust). */
    setViewport(heightPx, fovDeg) {
      material.uniforms.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
    },

    /** For the warm-up frame: one faint blob inside the plinth, so the shader gets compiled. */
    warmUp(on) {
      positions.set([0, -0.55, 0], 0);
      sizes[0] = 0.1;
      alphas[0] = on ? 0.01 : 0;
      upload();
      points.visible = on;
    },
  };
}
