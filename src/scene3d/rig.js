import * as THREE from 'three';

/*
 * THE RIG - the bones of a piece, so it can move like something alive.
 *
 * A piece is a little tree of 3D objects:
 *
 *   piece              where it stands on the board and which way it faces. The
 *                      PieceSet and the move animations move this (hop, lean, squash).
 *     pose             the idle life's: breathing, swaying, glancing round.
 *                      Everything the piece is made of hangs from it.
 *       body, detail
 *       joint "arm"        at the shoulder: the fights swing it
 *         "arm:life"       the idle life's layer of the same joint: a small shift
 *           arm
 *           joint "weapon"     at the fist
 *             "weapon:life"
 *               weapon
 *
 * Why the layers? Each layer has ONE owner. A turn of the piece (the move
 * animations), a breath (the idle life) and a swing of the arm (the fights)
 * all happen at once without overwriting each other: three.js simply stacks
 * them, each layer's turn applied inside the one above. (If the life and a
 * fight both set the same arm's angle, whichever ran last in a frame would
 * win, and the arm would jitter between the two.)
 *
 * A joint is an empty object standing at its PIVOT (the shoulder, the fist),
 * and the part hanging from it is shifted back by the same amount - so at rest
 * everything is exactly where it was carved, and turning the joint turns the
 * part about its pivot. At rest a joint has no turn: rotation (0, 0, 0).
 *
 * Figures without moving parts (the tower; the older sets; a Blender model
 * without joints) still get a pose, so they breathe too - and jointOf() hands
 * the fights a stand-in for any joint a piece lacks, so they can swing it
 * blindly: the piece just keeps its arms still.
 */

/**
 * Give a piece its rig (the pieceFactory does this when it makes a piece).
 *
 * @param {THREE.Object3D} piece
 * @param {object} rig
 * @param {THREE.Object3D} rig.pose  the layer everything else hangs from
 * @param {Record<string, THREE.Object3D>} [rig.joints]  by name: 'arm', 'weapon', 'shield', 'neck'
 *   (each gets a layer for the idle life put inside it: rigOf(piece).idle[name])
 * @param {1 | -1} [rig.weaponSide]  +1: it fights with its right arm, -1: its left
 */
export function attachRig(piece, { pose, joints = {}, weaponSide = 1 }) {
  const idle = {};
  for (const [name, joint] of Object.entries(joints)) {
    joint.userData.restPosition = joint.position.clone();
    // The idle life's layer, just inside the joint: everything that hung from the joint
    // hangs from it now. It stands right at the joint's pivot, so it turns about it too.
    const layer = new THREE.Group();
    layer.name = `${name}:life`;
    layer.rotation.order = joint.rotation.order;
    while (joint.children.length > 0) layer.add(joint.children[0]); // (add() takes it off the joint)
    joint.add(layer);
    idle[name] = layer;
  }
  piece.userData.rig = { pose, joints, idle, weaponSide };
}

/** A piece's rig ({ pose, joints, idle, weaponSide }), or null if it has none (a plain mesh). */
export function rigOf(piece) {
  return piece?.userData?.rig ?? null;
}

/**
 * The joint called `name` - or, if the piece has no such joint, a stand-in
 * that belongs to nothing: turning it changes nothing on screen.
 */
export function jointOf(piece, name) {
  return rigOf(piece)?.joints[name] ?? new THREE.Object3D();
}

/** Every joint and the pose back at rest (after a fight was cut short, say). */
export function resetRig(piece) {
  const rig = rigOf(piece);
  if (!rig) return;
  for (const joint of Object.values(rig.joints)) {
    joint.rotation.set(0, 0, 0);
    if (joint.userData.restPosition) joint.position.copy(joint.userData.restPosition);
  }
  for (const layer of Object.values(rig.idle ?? {})) layer.rotation.set(0, 0, 0);
  rig.pose.position.set(0, 0, 0);
  rig.pose.rotation.set(0, 0, 0);
  rig.pose.scale.set(1, 1, 1);
}
