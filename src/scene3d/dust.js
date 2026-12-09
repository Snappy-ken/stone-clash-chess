import * as THREE from 'three';
import { mulberry32 } from './textures.js';

/**
 * Dust floating in the torch light.
 *
 * The dust is one THREE.Points object (each particle is drawn as a small
 * square that always faces the camera). Each particle never moves on the CPU:
 * the vertex shader below adds slow sine-wave drifting based on the time, so
 * hundreds of particles cost almost nothing.
 */
export function createDust(count) {
  const rand = mulberry32(5);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rand() - 0.5) * 13;
    positions[i * 3 + 1] = 0.2 + rand() * 4.5;
    positions[i * 3 + 2] = (rand() - 0.5) * 13;
    seeds[i] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: 0.035 }, // world-space size of a mote
      uScale: { value: 500 }, // pixels per world unit at distance 1 (set from the viewport height)
      uColor: { value: new THREE.Color(1.0, 0.82, 0.6) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uSize;
      uniform float uScale;
      attribute float aSeed;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        float t = uTime * 0.08 + aSeed * 40.0;
        p.x += sin(t * 1.3 + aSeed * 6.0) * 0.5;
        p.y += sin(t * 0.7 + aSeed * 9.0) * 0.35;
        p.z += cos(t * 1.1 + aSeed * 4.0) * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * uScale / -mv.z;   // farther away = smaller
        // Twinkle: each mote slowly fades in and out on its own rhythm.
        vAlpha = 0.25 + 0.75 * (0.5 + 0.5 * sin(uTime * (0.4 + aSeed) + aSeed * 30.0));
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);       // 0 at the centre of the square, 0.5 at the edge
        float a = smoothstep(0.5, 0.0, d) * vAlpha * 0.55;
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'dust';
  points.frustumCulled = false; // positions move in the shader, so the bounding box isn't exact

  return {
    object: points,
    update(dt, time) {
      material.uniforms.uTime.value = time;
    },
    /** Keep motes the same size on screen whatever the canvas size / pixel ratio. */
    setViewport(heightPx, fovDeg) {
      material.uniforms.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
    },
  };
}
