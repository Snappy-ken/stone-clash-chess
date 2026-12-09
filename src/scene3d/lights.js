import * as THREE from 'three';
import { FLOOR_Y } from './board.js';
import { glowCanvas } from './textures.js';

export const TORCH_SPOTS = [
  // Standing braziers at the corners of the step. With 2 torches we use a diagonal pair.
  [-7.2, -7.2],
  [7.2, 7.2],
  [7.2, -7.2],
  [-7.2, 7.2],
];

/**
 * Lighting, film style:
 *   - key light: warm, from the front-left, the only light that casts shadows
 *   - rim light: cool blue from behind, outlines the pieces against the dark
 *   - hemisphere light: a faint fill so shadows are never pitch black
 *   - torches: flickering orange point lights in standing braziers
 *
 * Returns { group, update(dt, time) }. update() makes the torches flicker.
 */
export function createLights(quality) {
  const group = new THREE.Group();
  group.name = 'lights';

  group.add(new THREE.HemisphereLight(0x5b6b8a, 0x2b1d12, 0.35));

  const key = new THREE.DirectionalLight(0xffd4a3, 2.6);
  key.position.set(-6.5, 12, 5.5);
  key.castShadow = true;
  key.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  key.shadow.radius = quality.shadowRadius; // blur = soft shadow edges
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.02;
  // The shadow camera only needs to cover the board (smaller area = sharper shadows).
  Object.assign(key.shadow.camera, { left: -6.3, right: 6.3, top: 6.3, bottom: -6.3, near: 4, far: 28 });
  group.add(key, key.target); // the light shines from its position towards its target (the origin)

  const rim = new THREE.DirectionalLight(0x9db8ff, 1.4);
  rim.position.set(6, 7, -9);
  group.add(rim, rim.target);

  // ---- torches
  const glowTex = new THREE.CanvasTexture(glowCanvas());
  glowTex.colorSpace = THREE.SRGBColorSpace;
  const metal = new THREE.MeshStandardMaterial({ color: 0x3b3129, metalness: 0.85, roughness: 0.45 });
  const coals = new THREE.MeshStandardMaterial({ color: 0x1a0a04, emissive: 0xff5a14, emissiveIntensity: 2.5 });

  const torches = TORCH_SPOTS.slice(0, quality.torches).map(([x, z], i) => {
    const torch = createBrazier(metal, coals, glowTex);
    torch.group.position.set(x, FLOOR_Y, z);
    group.add(torch.group);
    torch.seed = i * 1.7 + 0.3;
    return torch;
  });

  function update(dt, time) {
    for (const t of torches) {
      // Several sine waves at odd speeds add up to an irregular flicker.
      const s = t.seed;
      const f = 0.82 + 0.1 * Math.sin(time * 9.1 + s) + 0.06 * Math.sin(time * 15.7 + s * 2) + 0.04 * Math.sin(time * 27.3 + s * 3);
      t.light.intensity = t.baseIntensity * f;
      t.light.position.x = Math.sin(time * 3.3 + s) * 0.04; // the light wobbles a little, so shadows on the pieces shift
      t.outer.scale.set(0.95 * f, 1.5 * f, 1);
      t.inner.scale.set(0.45 * f, 0.8 * (0.9 + 0.2 * Math.sin(time * 19 + s)), 1);
      t.inner.position.x = Math.sin(time * 7 + s) * 0.03;
    }
  }

  return { group, update, key };
}

function createBrazier(metal, coals, glowTex) {
  const group = new THREE.Group();

  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.35, 10), metal);
  stand.position.y = 0.675;
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.08, 16), metal);
  foot.position.y = 0.04;
  const bowl = new THREE.Mesh(
    new THREE.LatheGeometry([new THREE.Vector2(0.06, 0), new THREE.Vector2(0.22, 0.08), new THREE.Vector2(0.36, 0.24), new THREE.Vector2(0.33, 0.26)], 20),
    metal,
  );
  bowl.position.y = 1.3;
  const embers = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 16), coals);
  embers.position.y = 1.52;
  for (const mesh of [stand, foot, bowl]) mesh.castShadow = false;
  group.add(stand, foot, bowl, embers);

  // Flames: two glowing sprites (always face the camera), added together ("additive")
  // so they look like light rather than paint.
  const makeFlame = (color, opacity) =>
    new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
  const outer = makeFlame(0xff6a1a, 0.85);
  outer.position.y = 1.95;
  const inner = makeFlame(0xffd27a, 0.95);
  inner.position.y = 1.8;
  group.add(outer, inner);

  const light = new THREE.PointLight(0xff8a3d, 40, 0, 2); // (colour, intensity, range 0 = unlimited, decay 2 = realistic)
  light.position.y = 2.0;
  group.add(light);

  return { group, light, outer, inner, baseIntensity: light.intensity };
}
