import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { chooseFall, hideBeatenKing } from '../src/cinema/checkEffects.js';
import { squareToWorld } from '../src/scene3d/coords.js';
import { GameController } from '../src/game/GameController.js';
import { PieceSet } from '../src/scene3d/PieceSet.js';

/** A 3D board showing `game`, with plain Object3Ds for pieces (no WebGL needed). */
function boardFor(game) {
  const factory = {
    create(type, color) {
      const piece = new THREE.Object3D();
      piece.userData = { type, color };
      return piece;
    },
    dispose() {},
  };
  const pieces = new PieceSet(new THREE.Scene(), factory);
  const pieceAt = (square) => game.pieceAt(square);
  pieces.sync(pieceAt);
  return { pieces, pieceAt };
}

function play(game, ...sans) {
  for (const san of sans) expect(game.tryMove(san).ok, san).toBe(true);
}

describe('hideBeatenKing (a game that ended in checkmate, shown again after a reload or new graphics)', () => {
  it('the beaten king stays gone (it crumbled), but is still on its square in the books', () => {
    const game = new GameController();
    play(game, 'f3', 'e5', 'g4', 'Qh4'); // checkmate: White's king on e1 is beaten
    const { pieces, pieceAt } = boardFor(game);
    hideBeatenKing(pieces, game.status());
    expect(pieces.at('e1').visible).toBe(false);
    expect(pieces.at('e8').visible).toBe(true);
    expect(pieces.matches(pieceAt)).toBe(true); // so the 3D board isn't "out of step" with the real one
  });

  it('kings stay standing when the game is not over by checkmate: in check, and after a draw', () => {
    const inCheck = new GameController();
    play(inCheck, 'e4', 'f5', 'Qh5');
    const a = boardFor(inCheck);
    hideBeatenKing(a.pieces, inCheck.status());
    expect(a.pieces.at('e8').visible).toBe(true);

    const stalemate = new GameController({ fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1' });
    const b = boardFor(stalemate);
    hideBeatenKing(b.pieces, stalemate.status());
    expect(b.pieces.at('h8').visible).toBe(true);
  });

  it('Undo after the mate stands the king up again', () => {
    const game = new GameController();
    play(game, 'f3', 'e5', 'g4', 'Qh4');
    const { pieces, pieceAt } = boardFor(game);
    hideBeatenKing(pieces, game.status());
    game.undo();
    pieces.sync(pieceAt);
    hideBeatenKing(pieces, game.status());
    expect(pieces.at('e1').visible).toBe(true);
  });
});

const at = (square) => {
  const p = squareToWorld(square);
  return { x: p.x, z: p.z };
};
const KING_HEIGHT = 1.5;

describe('chooseFall (which way a beaten king falls)', () => {
  it('falls straight away from the attacker when there is room', () => {
    const preferred = new THREE.Vector3(1, 0, 0);
    const dir = chooseFall({ base: squareToWorld('d4'), length: KING_HEIGHT, preferred, obstacles: [] });
    expect(dir.distanceTo(preferred)).toBeLessThan(1e-9);
  });

  it('never falls onto another piece', () => {
    const base = squareToWorld('d4');
    const preferred = new THREE.Vector3(1, 0, 0);
    const obstacles = [at('e4'), at('f4'), at('e5')]; // in the way, and next to the way
    const dir = chooseFall({ base, length: KING_HEIGHT, preferred, obstacles });
    for (const o of obstacles) {
      const rel = new THREE.Vector3(o.x - base.x, 0, o.z - base.z);
      const along = THREE.MathUtils.clamp(rel.dot(dir), 0, KING_HEIGHT);
      expect(rel.addScaledVector(dir, -along).length()).toBeGreaterThanOrEqual(0.7);
    }
    expect(dir.dot(preferred)).toBeGreaterThan(-0.1); // and still not back towards the attacker
  });

  it('on the back rank it never falls off the board (its crown may land on the frame)', () => {
    const base = squareToWorld('e1');
    const preferred = new THREE.Vector3(0, 0, 1); // the attacker is in front: "away" is straight off the board
    const dir = chooseFall({ base, length: KING_HEIGHT, preferred, obstacles: [] });
    const crown = base.clone().addScaledVector(dir, KING_HEIGHT);
    expect(Math.abs(crown.z)).toBeLessThan(4.55); // the frame ends at 4.7
    expect(dir.dot(preferred)).toBeGreaterThan(0.3); // ...but still falling away from the attacker
  });
});
