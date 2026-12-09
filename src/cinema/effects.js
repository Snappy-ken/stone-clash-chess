import * as THREE from 'three';
import { glowCanvas } from '../scene3d/textures.js';
import { linear } from './easing.js';
import { createShatter } from './shatter.js';
import { createPuffs } from './particles.js';

/**
 * Visual effects shared by the animations:
 *   setGlow(piece, color, intensity)  make a piece glow (its own material only)
 *   setFlash(spot, strength)          a burst of light above a board position;
 *                                     strength 0 = off, 1 = full flash
 *   shatter(piece, { push, crumble }) break a piece into stone chunks (resolves when they have faded)
 *   puff(spot, color, strength)       a puff of stone dust on the board
 *   shake(strength)                   a short camera shake
 *
 * Everything is created ONCE, at load time, and reused. The flash light is
 * never removed, only dimmed to 0: adding or removing a light while the game
 * runs makes three.js rebuild every lit shader - a visible stutter. For the
 * same reason the chunks and the dust are drawn once at load (warmUp).
 *
 * @param {THREE.Scene} scene
 * @param {object} o
 * @param {import('./Timeline.js').Timeline} o.timeline
 * @param {{ setShake(offset, roll): void }} o.stage
 * @param {object} o.materials  from createMaterials()
 * @param {object} o.quality    a preset from quality.js
 */
export function createEffects(scene, { timeline, stage, materials, quality }) {
  const glow = new THREE.CanvasTexture(glowCanvas());
  glow.colorSpace = THREE.SRGBColorSpace;
  // Same settings as the torch flames, so three.js can reuse their (already compiled) shader.
  const flash = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glow,
      color: 0xffe2a6,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  flash.name = 'fx-flash';
  scene.add(flash);

  const light = new THREE.PointLight(0xffc77a, 0, 0, 2);
  light.name = 'fx-light';
  scene.add(light);

  const low = quality.name === 'low';
  const chunks = createShatter(scene, { materials, timeline, castShadow: !low, amount: low ? 0.75 : 1 });
  const puffs = createPuffs(scene, { timeline });
  const noShake = new THREE.Vector3();

  function setFlash(spot, strength) {
    const s = Math.max(0, strength);
    flash.visible = s > 0.002;
    flash.position.set(spot.x, spot.y + 0.75, spot.z);
    flash.scale.setScalar(0.6 + 2.8 * s);
    flash.material.opacity = Math.min(1, s);
    light.position.set(spot.x, spot.y + 1.1, spot.z);
    light.intensity = 45 * s;
  }

  return {
    setGlow(piece, color, intensity) {
      // The piece factory lists each piece's own materials (see pieceFactory.js),
      // so the shared ones (the knight's eyes, the bishop's slit) never glow.
      for (const material of piece.userData.ownMaterials ?? []) {
        material.emissive.setHex(color);
        material.emissiveIntensity = intensity;
      }
    },

    setFlash,

    shatter: (piece, options) => chunks.burst(piece, options),

    puff: (spot, color, strength) => puffs.puff(spot, color, strength),

    /**
     * A short camera shake: a jitter made of a few fast sine waves, dying away.
     * It runs on the timeline, so slow motion slows it down too, and Skip ends it.
     */
    shake(strength = 0.1, duration = 0.4) {
      const offset = new THREE.Vector3();
      const seed = Math.random() * 10;
      return timeline.tween(duration, (k, t) => {
        const a = strength * (1 - t) ** 2;
        offset.set(Math.sin(t * 71 + seed) * a, Math.sin(t * 89 + seed * 2) * a * 0.7, Math.sin(t * 63 + seed * 3) * a);
        stage.setShake(offset, Math.sin(t * 53 + seed) * a * 0.12);
      }, linear);
    },

    /** Keep the dust blobs the right size on screen. */
    setViewport: (heightPx, fovDeg) => puffs.setViewport(heightPx, fovDeg),

    /** Draw the chunks and dust once (hidden in the plinth) so their shaders compile at load time. */
    warmUp(on) {
      chunks.warmUp(on);
      puffs.warmUp(on);
    },

    /** Stop everything at once (Undo / New game). */
    clear() {
      chunks.clear();
      puffs.clear();
      setFlash(flash.position, 0);
      stage.setShake(noShake, 0);
    },
  };
}
