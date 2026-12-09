import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { GameController } from '../src/game/GameController.js';
import { PieceSet } from '../src/scene3d/PieceSet.js';
import { squareToWorld } from '../src/scene3d/coords.js';
import { attachRig, rigOf } from '../src/scene3d/rig.js';

/** Stand-in for pieceFactory: plain Object3Ds, no WebGL or textures needed. */
function fakeFactory() {
  const factory = {
    created: 0,
    disposed: 0,
    create(type, color) {
      factory.created++;
      const obj = new THREE.Object3D();
      obj.userData = { type, color };
      return obj;
    },
    dispose() {
      factory.disposed++;
    },
  };
  return factory;
}

/** Wire a PieceSet to a controller the same way src/scene3d/index.js does. */
function setup(options) {
  const game = new GameController(options);
  const factory = fakeFactory();
  const scene = new THREE.Scene();
  const pieces = new PieceSet(scene, factory);
  const pieceAt = (sq) => game.pieceAt(sq);
  pieces.sync(pieceAt);
  game.on('move', (m) => pieces.applyMove(m));
  game.on('undo', () => pieces.sync(pieceAt));
  game.on('reset', () => pieces.sync(pieceAt));
  return { game, pieces, factory, pieceAt, scene };
}

function play(game, ...sans) {
  for (const san of sans) expect(game.tryMove(san).ok, san).toBe(true);
}

describe('PieceSet follows the game', () => {
  let ctx;
  beforeEach(() => {
    ctx = setup();
  });

  it('starts with 32 pieces on the right squares', () => {
    expect(ctx.pieces.group.children).toHaveLength(32);
    expect(ctx.pieces.matches(ctx.pieceAt)).toBe(true);
    const king = ctx.pieces.at('e1');
    expect(king.userData).toEqual({ type: 'k', color: 'w' });
    expect(king.position.toArray()).toEqual(squareToWorld('e1').toArray());
  });

  it('moves the SAME object (pieces walk, they are not re-created)', () => {
    const knight = ctx.pieces.at('g1');
    play(ctx.game, 'Nf3');
    expect(ctx.pieces.at('f3')).toBe(knight);
    expect(ctx.pieces.at('g1')).toBeUndefined();
    expect(knight.position.toArray()).toEqual(squareToWorld('f3').toArray());
  });

  it('turns Black pieces to face White', () => {
    expect(ctx.pieces.at('e8').rotation.y).toBeCloseTo(Math.PI);
    expect(ctx.pieces.at('e1').rotation.y).toBe(0);
  });

  it('removes captured pieces', () => {
    play(ctx.game, 'e4', 'd5', 'exd5');
    expect(ctx.pieces.group.children).toHaveLength(31);
    expect(ctx.factory.disposed).toBe(1);
    expect(ctx.pieces.matches(ctx.pieceAt)).toBe(true);
  });

  it('castles: king and rook both move', () => {
    play(ctx.game, 'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O');
    expect(ctx.pieces.at('g1').userData.type).toBe('k');
    expect(ctx.pieces.at('f1').userData.type).toBe('r');
    expect(ctx.pieces.at('h1')).toBeUndefined();
    expect(ctx.pieces.matches(ctx.pieceAt)).toBe(true);
  });

  it('en passant removes the pawn beside the attacker', () => {
    play(ctx.game, 'e4', 'a6', 'e5', 'd5', 'exd6');
    expect(ctx.pieces.at('d5')).toBeUndefined();
    expect(ctx.pieces.at('d6').userData).toEqual({ type: 'p', color: 'w' });
    expect(ctx.pieces.matches(ctx.pieceAt)).toBe(true);
  });

  it('promotion swaps the pawn for the new piece', () => {
    const { game, pieces, pieceAt } = setup({ fen: 'k7/4P3/8/8/8/8/8/7K w - - 0 1' });
    game.tryMove({ from: 'e7', to: 'e8', promotion: 'n' });
    expect(pieces.at('e8').userData).toEqual({ type: 'n', color: 'w' });
    expect(pieces.group.children).toHaveLength(3);
    expect(pieces.matches(pieceAt)).toBe(true);
  });

  it("place() also puts a piece's arms and pose back at rest (a fight cut short by Skip or Undo)", () => {
    const { pieces } = setup();
    const piece = pieces.at('e2');
    const pose = new THREE.Group();
    const arm = new THREE.Group();
    pose.add(arm);
    piece.add(pose);
    attachRig(piece, { pose, joints: { arm } });
    arm.rotation.x = 2.4;
    pose.rotation.y = 0.3;
    pieces.place(piece, 'e2');
    expect(rigOf(piece).joints.arm.rotation.x).toBe(0);
    expect(rigOf(piece).pose.rotation.y).toBe(0);
  });

  it('undo and new game rebuild the 3D board', () => {
    play(ctx.game, 'e4', 'd5', 'exd5');
    ctx.game.undo();
    expect(ctx.pieces.matches(ctx.pieceAt)).toBe(true);
    expect(ctx.pieces.at('d5').userData).toEqual({ type: 'p', color: 'b' });
    ctx.game.newGame();
    expect(ctx.pieces.matches(ctx.pieceAt)).toBe(true);
    expect(ctx.pieces.group.children).toHaveLength(32);
  });

  it('matches() notices when the 3D board is out of date', () => {
    ctx.game.tryMove('e4'); // nobody told the PieceSet...
    const stale = new PieceSet(new THREE.Scene(), fakeFactory());
    stale.sync(() => null);
    expect(stale.matches(ctx.pieceAt)).toBe(false);
  });
});

describe('PieceSet.beginMove - the books change first, the animation moves the meshes after', () => {
  /** A PieceSet NOT wired to the game, so each test calls beginMove itself. */
  function manual(options) {
    const game = new GameController(options);
    const factory = fakeFactory();
    const pieces = new PieceSet(new THREE.Scene(), factory);
    const pieceAt = (sq) => game.pieceAt(sq);
    pieces.sync(pieceAt);
    const move = (san) => {
      const result = game.tryMove(san);
      expect(result.ok, san).toBe(true);
      return result.move;
    };
    return { game, factory, pieces, pieceAt, move };
  }

  it('books the move but leaves the mesh where it stood', () => {
    const { pieces, pieceAt, move } = manual();
    const knight = pieces.at('g1');
    const actors = pieces.beginMove(move('Nf3'));
    expect(actors).toEqual({ mover: knight, victim: null, rook: null, promoted: null });
    expect(pieces.at('f3')).toBe(knight);
    expect(pieces.matches(pieceAt)).toBe(true);
    expect(knight.position.toArray()).toEqual(squareToWorld('g1').toArray()); // not moved yet
  });

  it('hands back the captured piece, still in the scene until it is removed', () => {
    const { pieces, factory, move } = manual();
    pieces.applyMove(move('e4'));
    pieces.applyMove(move('d5'));
    const victim = pieces.at('d5');
    const actors = pieces.beginMove(move('exd5'));
    expect(actors.victim).toBe(victim);
    expect(pieces.at('d5')).toBe(actors.mover);
    expect(victim.parent).toBe(pieces.group); // still on stage for its exit
    pieces.remove(victim);
    expect(victim.parent).toBeNull();
    expect(factory.disposed).toBe(1);
  });

  it('castling hands back the rook, already booked on its new square', () => {
    const { pieces, move } = manual({ fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1' });
    const rook = pieces.at('a1');
    const actors = pieces.beginMove(move('O-O-O'));
    expect(actors.rook).toBe(rook);
    expect(pieces.at('d1')).toBe(rook);
    expect(pieces.at('c1')).toBe(actors.mover);
  });

  it('promotion books a new, still invisible piece; the pawn is handed back to be replaced', () => {
    const { pieces, pieceAt, move } = manual({ fen: 'k7/4P3/8/8/8/8/8/7K w - - 0 1' });
    const pawn = pieces.at('e7');
    const actors = pieces.beginMove(move('e8=Q'));
    expect(actors.mover).toBe(pawn);
    expect(actors.promoted.userData).toEqual({ type: 'q', color: 'w' });
    expect(actors.promoted.visible).toBe(false);
    expect(pieces.at('e8')).toBe(actors.promoted);
    expect(pieces.matches(pieceAt)).toBe(true);
  });

  it('sync() also clears away pieces left over from an interrupted animation', () => {
    const { pieces, pieceAt, move } = manual();
    pieces.applyMove(move('e4'));
    pieces.applyMove(move('d5'));
    pieces.beginMove(move('exd5')); // the captured pawn is never removed...
    expect(pieces.group.children).toHaveLength(32);
    pieces.sync(pieceAt); // ...until the safety net tidies up
    expect(pieces.group.children).toHaveLength(31);
    expect(pieces.matches(pieceAt)).toBe(true);
  });
});
