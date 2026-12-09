import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { attachRig, rigOf, jointOf, resetRig } from '../src/scene3d/rig.js';

/** A piece like the factory makes: group > pose > body, and an arm holding a weapon. */
function riggedPiece() {
  const piece = new THREE.Group();
  const pose = new THREE.Group();
  const arm = new THREE.Group();
  const weapon = new THREE.Group();
  arm.name = 'arm';
  weapon.name = 'weapon';
  arm.rotation.order = 'YXZ';
  weapon.rotation.order = 'YXZ';
  arm.position.set(0.2, 1, 0);
  weapon.position.set(0.05, -0.2, -0.05);
  arm.add(weapon);
  pose.add(new THREE.Mesh(new THREE.BoxGeometry()), arm);
  piece.add(pose);
  attachRig(piece, { pose, joints: { arm, weapon }, weaponSide: -1 });
  return { piece, pose, arm, weapon };
}

describe('rig: the joints of a piece', () => {
  it('finds a joint by name', () => {
    const { piece, arm, weapon } = riggedPiece();
    expect(jointOf(piece, 'arm')).toBe(arm);
    expect(jointOf(piece, 'weapon')).toBe(weapon);
    expect(rigOf(piece).weaponSide).toBe(-1);
  });

  it('each joint gets a layer of its own for the idle life, just inside it: what hung from the joint hangs from that now', () => {
    const { piece, arm, weapon } = riggedPiece();
    const { idle } = rigOf(piece);
    expect(Object.keys(idle).sort()).toEqual(['arm', 'weapon']);
    expect(idle.arm.parent).toBe(arm);
    expect(arm.children).toEqual([idle.arm]);
    expect(weapon.parent).toBe(idle.arm); // (the weapon turns with the arm's breathing, too)
    expect(idle.arm.position.toArray()).toEqual([0, 0, 0]); // at the joint's pivot: it turns about the same point
    expect(idle.arm.rotation.order).toBe(arm.rotation.order);
  });

  it('a piece without that joint (a tower; a classic piece; a Blender model without one) gets a stand-in, so a fight can swing it blindly', () => {
    const { piece } = riggedPiece();
    const shield = jointOf(piece, 'shield');
    expect(shield).toBeInstanceOf(THREE.Object3D);
    expect(shield.parent).toBeNull(); // turning it changes nothing you can see
    const plain = new THREE.Mesh(new THREE.BoxGeometry());
    expect(rigOf(plain)).toBeNull();
    expect(jointOf(plain, 'arm').parent).toBeNull();
  });

  it('resetRig() puts every joint and the pose back at rest - wherever a fight or the idle life left them', () => {
    const { piece, pose, arm, weapon } = riggedPiece();
    arm.rotation.set(2.5, 0.1, -0.4);
    weapon.rotation.set(-1, 0, 0);
    weapon.position.set(0, 0, 0);
    pose.rotation.set(0.01, 0.3, -0.02);
    pose.scale.set(0.99, 1.01, 0.99);
    pose.position.y = 0.01;
    rigOf(piece).idle.weapon.rotation.set(0.04, 0.2, 0);
    resetRig(piece);
    expect(rigOf(piece).idle.weapon.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
    expect(arm.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
    expect(weapon.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
    expect(weapon.position.toArray()).toEqual([0.05, -0.2, -0.05]); // where it was when the rig was made
    expect(pose.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
    expect(pose.scale.toArray()).toEqual([1, 1, 1]);
    expect(pose.position.toArray()).toEqual([0, 0, 0]);
    resetRig(new THREE.Mesh()); // (a piece with no rig: nothing to do, no error)
  });
});
