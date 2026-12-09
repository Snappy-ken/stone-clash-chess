import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { createPieceFactory } from '../src/scene3d/pieceFactory.js';
import { rigOf } from '../src/scene3d/rig.js';

/** A piece's stone body and its dark details (eyes...), by name. */
const bodyOf = (piece) => piece.getObjectByName('body');
const detailOf = (piece) => piece.getObjectByName('detail');
/** Where a point of a piece's own geometry is right now, in the piece's coordinates (its joints turned as they are). */
function whereIs(piece, mesh, [x, y, z]) {
  piece.updateWorldMatrix(true, true);
  const toPiece = piece.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  return new THREE.Vector3(x, y, z).applyMatrix4(toPiece);
}

/** Plain stand-ins for createMaterials(): only what the factory touches (no WebGL needed). */
function fakeMaterials() {
  const stone = (color) => new THREE.MeshStandardMaterial({ color, map: new THREE.Texture() });
  return { piece: { w: stone(0xffffff), b: stone(0x111111) }, detail: new THREE.MeshStandardMaterial({ color: 0x000000 }) };
}

const TYPES = ['p', 'n', 'b', 'r', 'q', 'k'];

describe('pieceFactory: the Norse figures by default, the earlier sets on request', () => {
  let factory;
  let materials;
  let ticks = 0;
  beforeAll(async () => {
    materials = fakeMaterials();
    factory = await createPieceFactory({ materials, segments: 24, cell: 0.03, tick: async () => ticks++ });
  }, 60_000);

  it('carves every figure up front, letting the page breathe while it works', () => {
    expect(ticks).toBeGreaterThan(TYPES.length);
  });

  it('by default the pieces are the carved figures (one smooth indexed mesh, eyes as a dark detail)', () => {
    for (const type of TYPES) {
      const piece = factory.create(type, 'w');
      expect(bodyOf(piece).geometry.index, type).not.toBeNull();
      expect(piece.getObjectsByProperty('material', materials.detail).length, type).toBeGreaterThan(0);
    }
  });

  it('each piece stands on y = 0, is named, and lists its own material (so it can glow alone)', () => {
    const piece = factory.create('k', 'b');
    const body = bodyOf(piece);
    body.geometry.computeBoundingBox();
    expect(body.geometry.boundingBox.min.y).toBeCloseTo(0, 2);
    expect(piece.name).toBe('bk');
    expect(piece.userData).toMatchObject({ type: 'k', color: 'b' });
    expect(piece.userData.ownMaterials).toEqual([body.material]);
    expect(body.castShadow).toBe(true);
  });

  it('the creases are shaded: each piece\'s own material uses the shading carved into its shape', () => {
    for (const type of TYPES) {
      const body = bodyOf(factory.create(type, 'w'));
      expect(body.geometry.attributes.color, type).toBeDefined();
      expect(body.material.vertexColors, type).toBe(true);
    }
  });

  it('...but the shared stone materials are left as they were (the shattered stone uses them, and has no shading)', () => {
    factory.create('k', 'w');
    expect(materials.piece.w.vertexColors).toBe(false);
    expect(materials.piece.b.vertexColors).toBe(false);
  });

  it('pieces of one type share one shape (a promotion needs no carving), but never a material', () => {
    const a = factory.create('q', 'w');
    const b = factory.create('q', 'w');
    expect(bodyOf(a).geometry).toBe(bodyOf(b).geometry);
    expect(bodyOf(a).material).not.toBe(bodyOf(b).material);
  });

  it('dispose() frees the piece\'s own material, not the shared detail one', () => {
    const piece = factory.create('p', 'w');
    const [body, detail] = [bodyOf(piece), detailOf(piece)];
    let freed = false;
    let detailFreed = false;
    body.material.addEventListener('dispose', () => (freed = true));
    detail.material.addEventListener('dispose', () => (detailFreed = true)); // shared by every piece
    factory.dispose(piece);
    expect(freed).toBe(true);
    expect(detailFreed).toBe(false);
  });

  it("set: 'classic' still builds the Staunton pieces of Phases 1-6", async () => {
    const classic = await createPieceFactory({ materials: fakeMaterials(), segments: 24, set: 'classic' });
    const king = classic.create('k', 'w');
    expect(bodyOf(king).geometry.index).toBeNull(); // the classic shapes are merged without an index
    expect(detailOf(king)).toBeUndefined(); // and only the knight and bishop have dark details
    expect(detailOf(classic.create('n', 'w'))).toBeDefined();
    expect(bodyOf(king).material.vertexColors).toBe(false); // no crease shading in those shapes
    expect(rigOf(king).joints).toEqual({}); // and nothing that moves on its own (but a pose, for the idle life)
    expect(rigOf(king).pose.children).toContain(bodyOf(king));
  });

  it("set: 'guardians' still builds the first carved figures of Phase 7", async () => {
    const guardians = await createPieceFactory({ materials: fakeMaterials(), segments: 24, cell: 0.03, set: 'guardians' });
    const king = guardians.create('k', 'w');
    expect(bodyOf(king).geometry.index).not.toBeNull();
    expect(bodyOf(king).material.vertexColors).toBe(false);
  }, 30_000);
});

describe('pieceFactory: the moving parts hang on joints (for the fights and the idle life)', () => {
  let factory;
  beforeAll(async () => {
    factory = await createPieceFactory({ materials: fakeMaterials(), segments: 24, cell: 0.03 });
  }, 60_000);

  it('everything a piece is made of hangs from its pose, the one thing the idle life moves', () => {
    const piece = factory.create('k', 'w');
    const { pose } = rigOf(piece);
    expect(piece.children).toEqual([pose]);
    expect(pose.children).toContain(bodyOf(piece));
  });

  it('each figure has its named joints, standing at their pivots and not turned at rest', () => {
    const NAMES = { p: ['arm', 'shield', 'weapon'], n: ['neck'], b: ['arm', 'weapon'], r: [], q: ['arm', 'weapon'], k: ['arm', 'weapon'] };
    for (const type of TYPES) {
      const { joints } = rigOf(factory.create(type, 'w'));
      expect(Object.keys(joints).sort(), type).toEqual(NAMES[type]);
      for (const joint of Object.values(joints)) {
        expect(joint.rotation.toArray().slice(0, 3), `${type} ${joint.name}`).toEqual([0, 0, 0]);
        // x raises an arm forwards, z out to the side, and y - applied last - swings it round, level:
        expect(joint.rotation.order, `${type} ${joint.name}`).toBe('YXZ');
      }
    }
    const king = factory.create('k', 'w');
    const { arm, weapon } = rigOf(king).joints;
    king.updateWorldMatrix(true, true);
    expect(arm.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3))).toEqual([0.185, 1.05, 0.01]); // the shoulder
    expect(weapon.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3))).toEqual([0.255, 0.835, -0.05]); // the fist
  });

  it('the parts are carved where they rest, so the figure looks just the same until a joint turns', () => {
    const pawn = factory.create('p', 'w');
    const spear = pawn.getObjectByName('weapon:body');
    const tip = [0.146, 0.815, -0.074]; // the spear's point, in the figure's own coordinates
    expect(whereIs(pawn, spear, tip).distanceTo(new THREE.Vector3(...tip))).toBeLessThan(1e-9);
  });

  it('turning a joint swings what it carries: the pawn raises its arm, then turns the spear in its fist', () => {
    const pawn = factory.create('p', 'w');
    const spear = pawn.getObjectByName('weapon:body');
    const tip = [0.146, 0.815, -0.074];
    const { arm, weapon } = rigOf(pawn).joints;
    arm.rotation.x = Math.PI / 2; // the arm straight out in front: the spear, still upright in the fist, now lies back over the shoulder
    let moved = whereIs(pawn, spear, tip);
    expect(moved.z).toBeGreaterThan(0.25);
    expect(moved.y).toBeLessThan(0.6);
    weapon.rotation.x = -Math.PI; // turned in the fist: now it points forwards
    moved = whereIs(pawn, spear, tip);
    expect(moved.z).toBeLessThan(-0.45);
  });

  it('every bit of stone in a piece shares its one material, so the whole figure glows; the dark details share the detail material', () => {
    for (const type of TYPES) {
      const piece = factory.create(type, 'b');
      const [own] = piece.userData.ownMaterials;
      piece.traverse((obj) => {
        if (!obj.isMesh) return;
        if (obj.name.endsWith('detail')) expect(obj.material, `${type} ${obj.name}`).not.toBe(own);
        else expect(obj.material, `${type} ${obj.name}`).toBe(own);
      });
    }
  });

  it('a right arm or a left one: the queen fights with her left', () => {
    expect(rigOf(factory.create('q', 'w')).weaponSide).toBe(-1);
    expect(rigOf(factory.create('k', 'w')).weaponSide).toBe(1);
  });
});
