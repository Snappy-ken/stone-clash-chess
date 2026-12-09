import * as THREE from 'three';

/**
 * Reflections. Polished stone needs something to reflect, so we build a tiny
 * fake "room" - a dark box with a few glowing panels where the torches and
 * lights are - and let PMREMGenerator turn it into an environment map.
 * Every MeshStandard/PhysicalMaterial then picks up warm and cool highlights
 * that match the lighting. (No image files needed.)
 */
export function applyEnvironment(renderer, scene, intensity = 0.7) {
  const room = new THREE.Scene();

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(20, 12, 20),
    new THREE.MeshBasicMaterial({ color: 0x0b0907, side: THREE.BackSide }),
  );
  room.add(box);

  // Glowing panels. Colours above 1.0 are "brighter than white" (HDR) on purpose.
  const panel = (w, h, color, strength, position) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength), side: THREE.DoubleSide }),
    );
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
  };
  panel(6, 4, 0xffd4a3, 6, [-6, 5, 5]); // key light (warm, front-left, high)
  panel(5, 3, 0x9db8ff, 4, [6, 3, -8]); // rim light (cool, behind)
  for (const [x, z] of [[-8, -8], [8, 8], [8, -8], [-8, 8]]) {
    panel(1.2, 1.6, 0xff7a2a, 10, [x, 0.5, z]); // torches
  }
  panel(16, 2, 0x2a2018, 1, [0, -5.5, 0]); // dim warm floor bounce

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(room, 0.04).texture;
  pmrem.dispose();
  room.traverse((obj) => {
    if (obj.isMesh) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
  });

  scene.environment = envMap;
  scene.environmentIntensity = intensity;
  return envMap;
}
