import * as THREE from 'three';
import { mulberry32 } from './textures.js';
import { buildNorse } from './pieces/norse.js';
import { buildGuardian } from './pieces/guardians.js';
import { buildClassic } from './pieces/classic.js';
import { attachRig } from './rig.js';

/**
 * pieceFactory - builds the 3D chess pieces in code.
 *
 * THE CONTRACT (keep it, and Blender .glb models can replace these later):
 *   const factory = await createPieceFactory({ materials, ... })
 *   factory.create(type, color) -> THREE.Object3D
 *     - origin at the centre of the base, standing on y = 0
 *     - facing -z (the PieceSet turns Black's pieces around)
 *     - roughly 0.75 (pawn) to 1.5 (king) units tall; one square = 1 unit
 *     - its own material copy, so one piece can glow without the others,
 *       listed in object.userData.ownMaterials (the effects make those glow)
 *     - a rig (see rig.js): everything hangs from a 'pose' object (the idle
 *       life moves it), and the moving parts from named joints at their pivots:
 *       'arm' (the weapon arm, at the shoulder) > 'weapon' (at the fist),
 *       'shield', 'neck'. A Blender model brings the same: empty nodes with
 *       those names, their origins at the pivots, the parts as their children.
 *   factory.dispose(object) frees that piece's material.
 *
 * THE SETS
 *   'norse' (the game's): Norse figures carved in code, their creases shaded - pieces/norse.js
 *   'guardians': the first carved figures of Phase 7 (the stone guardians) - pieces/guardians.js
 *   'classic':  the Staunton-style pieces of Phases 1 to 6 - pieces/classic.js
 *
 * Every type's shape is made once, up front, and shared by all pieces of that
 * type. Carving the figures takes a moment, so it is done in small slices that
 * let the page breathe (`tick`) - and once it's done, a pawn promoted in the
 * middle of a game gets its queen at once.
 */

const TYPES = ['p', 'n', 'b', 'r', 'q', 'k'];

/**
 * @param {object} opts
 * @param {object} opts.materials   from createMaterials(): uses .piece.w, .piece.b, .detail
 * @param {number} [opts.segments]  how round the round parts are (quality: latheSegments)
 * @param {number} [opts.cell]      how finely the figures are carved (quality: sculptCell)
 * @param {'norse' | 'guardians' | 'classic'} [opts.set]
 * @param {() => Promise<void>} [opts.tick]  called now and then while carving, to let the page breathe
 * @returns {Promise<{ create(type: string, color: string): THREE.Group, dispose(piece: THREE.Object3D): void }>}
 */
export async function createPieceFactory({ materials, segments = 40, cell = 0.02, set = 'norse', tick } = {}) {
  const shapes = new Map(); // type -> { body, detail } geometries, shared by all pieces of that type
  for (const type of TYPES) {
    if (set === 'classic') shapes.set(type, buildClassic(type, { segments }));
    else if (set === 'guardians') shapes.set(type, await buildGuardian(type, { cell, segments, tick }));
    else shapes.set(type, await buildNorse(type, { cell, segments, tick }));
  }
  const rand = mulberry32(99);

  return {
    create(type, color) {
      const geo = shapes.get(type);
      // Own material copy (so this piece can glow on its own) with the marble
      // shifted a little, so no two pieces have exactly the same veins.
      const material = materials.piece[color].clone();
      material.map = materials.piece[color].map.clone();
      material.map.offset.set(rand(), rand());
      // The crease shading carved into the shape (its 'color'): darker in the hollows.
      // Only on this piece's own copy - the shared material is also used for the
      // shattered stone, whose chunks have no shading and would come out black.
      material.vertexColors = Boolean(geo.body.attributes.color);

      const group = new THREE.Group();
      group.name = `${color}${type}`;
      group.userData = { type, color, ownMaterials: [material] };

      // The rig (rig.js): piece > pose > body, details and the moving parts on their joints.
      const pose = new THREE.Group();
      pose.name = 'pose';
      group.add(pose);
      const stone = (geometry, name) => {
        const mesh = new THREE.Mesh(geometry, material); // (one material for all of it: the whole figure glows)
        mesh.name = name;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      };
      const dark = (geometry, name) => {
        const mesh = new THREE.Mesh(geometry, materials.detail);
        mesh.name = name;
        mesh.castShadow = false;
        return mesh;
      };
      pose.add(stone(geo.body, 'body'));
      if (geo.detail) pose.add(dark(geo.detail, 'detail'));

      // Each part hangs from a joint standing at its pivot. The part's shape was
      // carved in the figure's own coordinates, so the mesh is shifted back by the
      // pivot: at rest it is exactly where it was carved.
      const joints = {};
      const hang = (parent, parentPivot, part) => {
        const joint = new THREE.Group();
        joint.name = part.name;
        joint.rotation.order = 'YXZ'; // (x raises an arm, z lifts it sideways, y - applied last - swings it round, level)
        joint.position.set(part.pivot[0] - parentPivot[0], part.pivot[1] - parentPivot[1], part.pivot[2] - parentPivot[2]);
        const meshes = [stone(part.body, `${part.name}:body`)];
        if (part.detail) meshes.push(dark(part.detail, `${part.name}:detail`));
        for (const mesh of meshes) joint.add(mesh.translateX(-part.pivot[0]).translateY(-part.pivot[1]).translateZ(-part.pivot[2]));
        parent.add(joint);
        joints[part.name] = joint;
        for (const child of part.parts ?? []) hang(joint, part.pivot, child);
      };
      for (const part of geo.parts ?? []) hang(pose, [0, 0, 0], part);
      attachRig(group, { pose, joints, weaponSide: geo.parts?.find((part) => part.name === 'arm')?.side ?? 1 });
      return group;
    },

    dispose(piece) {
      for (const material of piece.userData.ownMaterials ?? []) {
        material.map?.dispose();
        material.dispose();
      }
    },
  };
}
