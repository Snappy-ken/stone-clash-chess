import * as THREE from 'three';
import { attachRig } from '../../src/scene3d/rig.js';

/**
 * Box-shaped stand-ins for the real pieces, with realistic heights (no WebGL
 * needed) - and rigged like the carved figures (see rig.js): a pose, and the
 * joints the fights swing, standing where the figures' shoulders, fists and
 * necks are. The queen fights with her left arm.
 */
export const HEIGHTS = { p: 0.75, n: 1.0, b: 1.05, r: 0.9, q: 1.3, k: 1.5 };
export const JOINTS = {
  p: { arm: [0.11, 0.5, 0], weapon: [0.15, 0.38, -0.07], shield: [-0.11, 0.5, 0] },
  n: { neck: [0, 0.18, 0.15] },
  b: { arm: [0.14, 0.87, 0], weapon: [0.17, 0.67, -0.08] },
  r: {},
  q: { arm: [-0.15, 0.94, 0], weapon: [-0.15, 0.67, -0.1] },
  k: { arm: [0.19, 1.05, 0], weapon: [0.26, 0.84, -0.05] },
};
export function boxFactory() {
  const factory = {
    disposed: 0,
    create(type, color) {
      const geometry = new THREE.BoxGeometry(0.6, HEIGHTS[type], 0.6).translate(0, HEIGHTS[type] / 2, 0);
      const piece = new THREE.Group();
      const pose = new THREE.Group();
      const body = new THREE.Mesh(geometry);
      body.name = 'body';
      pose.add(body);
      piece.add(pose);
      const joints = {};
      for (const [name, at] of Object.entries(JOINTS[type])) {
        const joint = new THREE.Group();
        joint.name = name;
        joint.rotation.order = 'YXZ';
        const parent = name === 'weapon' ? joints.arm : pose;
        const from = name === 'weapon' ? JOINTS[type].arm : [0, 0, 0];
        joint.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
        parent.add(joint);
        joints[name] = joint;
      }
      piece.userData = { type, color };
      attachRig(piece, { pose, joints, weaponSide: type === 'q' ? -1 : 1 });
      return piece;
    },
    dispose() {
      factory.disposed++;
    },
  };
  return factory;
}
