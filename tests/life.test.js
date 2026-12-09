import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { GameController } from '../src/game/GameController.js';
import { PieceSet } from '../src/scene3d/PieceSet.js';
import { squareToWorld } from '../src/scene3d/coords.js';
import { mulberry32 } from '../src/scene3d/textures.js';
import { rigOf } from '../src/scene3d/rig.js';
import { headingTo } from '../src/cinema/motion.js';
import { createLife } from '../src/cinema/life.js';
import { boxFactory } from './helpers/boxPieces.js';

const FRAME = 1 / 60;

/** A board in the starting position, and its idle life. `random`: fixed numbers, so every run is the same. */
function setup({ random = mulberry32(7), enabled } = {}) {
  const game = new GameController();
  const pieces = new PieceSet(new THREE.Scene(), boxFactory());
  pieces.sync((square) => game.pieceAt(square));
  const life = createLife({ pieces, random, enabled });
  /** Let `seconds` of life go by, one 60 fps frame at a time (onFrame runs after each). */
  const run = (seconds, onFrame) => {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) {
      life.update(FRAME);
      onFrame?.();
    }
  };
  return { pieces, life, run };
}

/** A piece's pose and joints (the fights' and the life's own layers) are exactly as made: upright, normal size, nothing turned. */
function atRest(piece) {
  const { pose, joints, idle } = rigOf(piece);
  const still = (v) => Math.abs(v) < 1e-12;
  return (
    [pose.position.x, pose.position.y, pose.position.z, pose.rotation.x, pose.rotation.y, pose.rotation.z].every(still) &&
    pose.scale.toArray().every((s) => still(s - 1)) &&
    [...Object.values(joints), ...Object.values(idle)].every((j) => [j.rotation.x, j.rotation.y, j.rotation.z].every(still))
  );
}

/** How far apart two angles are, the short way round (radians). */
const angleBetween = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

describe('the idle life: the pieces are alive while they wait', () => {
  it('a waiting piece breathes: it rises and falls, by less than 1%', () => {
    const { pieces, run } = setup();
    const { pose } = rigOf(pieces.at('e2'));
    const heights = [];
    run(8, () => heights.push(pose.scale.y));
    expect(Math.max(...heights)).toBeGreaterThan(1.002);
    expect(Math.min(...heights)).toBeLessThan(0.998);
    expect(Math.max(...heights.map((h) => Math.abs(h - 1)))).toBeLessThan(0.01);
  });

  it('...and sways a little on its base, shifting its weight', () => {
    const { pieces, run } = setup();
    const { pose } = rigOf(pieces.at('d1'));
    let sway = 0;
    run(12, () => (sway = Math.max(sway, Math.abs(pose.rotation.z), Math.abs(pose.rotation.x))));
    expect(sway).toBeGreaterThan(0.003);
    expect(sway).toBeLessThan(0.03);
  });

  it('no two pieces breathe in step: each has its own rhythm', () => {
    const { pieces, run } = setup();
    const a = rigOf(pieces.at('a2')).pose;
    const b = rigOf(pieces.at('b2')).pose;
    let apart = 0;
    run(6, () => (apart = Math.max(apart, Math.abs(a.scale.y - b.scale.y))));
    expect(apart).toBeGreaterThan(0.002);
  });

  it('now and then a piece glances round, turning on its base - never far - and back', () => {
    const { pieces, run } = setup();
    const figures = pieces.group.children.filter((p) => p.userData.type !== 'n'); // (the dragons look round with their necks)
    const furthest = new Map(figures.map((p) => [p, 0]));
    run(40, () => {
      for (const p of figures) furthest.set(p, Math.max(furthest.get(p), Math.abs(rigOf(p).pose.rotation.y)));
    });
    expect([...furthest.values()].filter((turn) => turn > 0.1).length).toBeGreaterThan(8); // many glanced round...
    expect(Math.max(...furthest.values())).toBeLessThan(0.45); // ...none far
  });

  it("a waiting piece moves its weapon arm a little, and the dragon its neck (in the life's own layer of each joint)", () => {
    const { pieces, run } = setup();
    const arm = rigOf(pieces.at('e1')).idle.arm; // the king's
    const neck = rigOf(pieces.at('g1')).idle.neck;
    let armMoved = 0;
    let neckMoved = 0;
    run(10, () => {
      armMoved = Math.max(armMoved, Math.abs(arm.rotation.x));
      neckMoved = Math.max(neckMoved, Math.abs(neck.rotation.x));
    });
    expect(armMoved).toBeGreaterThan(0.01);
    expect(armMoved).toBeLessThan(0.12);
    expect(neckMoved).toBeGreaterThan(0.01);
    expect(neckMoved).toBeLessThan(0.12);
  });

  it("the pieces in a move are the fight's: they settle back to rest at once, and the life never touches the joints the fights swing", () => {
    const { pieces, life, run } = setup();
    run(3);
    const pawn = pieces.at('e2');
    const { pose, joints } = rigOf(pawn);
    life.beginMove([pawn], pawn);
    run(0.3);
    joints.arm.rotation.x = 2.5; // (a fight swinging it)
    run(1);
    expect(joints.arm.rotation.x).toBe(2.5);
    joints.arm.rotation.x = 0;
    expect(atRest(pawn)).toBe(true);
    expect(pose.scale.y).toBe(1);
  });

  it('the others watch the piece that moves: the ones nearby turn towards it, a moment later - and back once the move is over', () => {
    const { pieces, life, run } = setup({ random: () => 0.999 }); // (0.999: no glances of their own for a good while)
    const mover = pieces.at('e2');
    const near = pieces.at('d2');
    const far = pieces.at('h8');
    run(2); // (fully alive by now)
    life.beginMove([mover], mover);
    mover.position.copy(squareToWorld('e4')); // (where its hop takes it)
    run(0.1);
    expect(Math.abs(rigOf(near).pose.rotation.y)).toBeLessThan(0.02); // not yet: it takes a moment to react
    run(1.4);
    const toward = angleBetween(headingTo(near.position, mover.position), near.rotation.y);
    expect(rigOf(near).pose.rotation.y).toBeCloseTo(toward, 1); // it turned to watch
    expect(Math.abs(rigOf(far).pose.rotation.y)).toBeLessThan(0.02); // too far away to care
    life.endMove();
    run(2);
    expect(Math.abs(rigOf(near).pose.rotation.y)).toBeLessThan(0.03); // and turned back
  });

  it('they never turn further than over their shoulder (0.6 rad), however far round the moving piece is', () => {
    const { pieces, life, run } = setup({ random: () => 0.999 });
    const mover = pieces.at('e2');
    life.beginMove([mover], mover);
    mover.position.copy(squareToWorld('d1')).add(new THREE.Vector3(0, 0, 0.5)); // right behind the d2 pawn
    let furthest = 0;
    run(2, () => (furthest = Math.max(furthest, Math.abs(rigOf(pieces.at('d2')).pose.rotation.y))));
    expect(furthest).toBeGreaterThan(0.5);
    expect(furthest).toBeLessThanOrEqual(0.6 + 1e-9);
  });

  it('the dragon watches with its neck, not its whole body', () => {
    const { pieces, life, run } = setup({ random: () => 0.999 });
    const knight = pieces.at('g1');
    const mover = pieces.at('f2');
    life.beginMove([mover], mover);
    mover.position.copy(squareToWorld('f4'));
    run(1.5);
    expect(Math.abs(rigOf(knight).idle.neck.rotation.y)).toBeGreaterThan(0.2);
    expect(rigOf(knight).pose.rotation.y).toBe(0);
  });

  it('check: the king is involved - it keeps still, and the others look at it - until the move is over', () => {
    const { pieces, life, run } = setup({ random: () => 0.999 });
    run(2);
    const queen = pieces.at('d1');
    const king = pieces.at('e8');
    life.beginMove([queen], queen);
    life.involve(king);
    run(1.5);
    expect(atRest(king)).toBe(true);
    const watcher = pieces.at('d8'); // (right beside it: it turns as far as it can, over its shoulder)
    const toward = angleBetween(headingTo(watcher.position, king.position), watcher.rotation.y);
    expect(rigOf(watcher).pose.rotation.y).toBeCloseTo(Math.sign(toward) * Math.min(Math.abs(toward), 0.6), 1);
    life.endMove();
    run(3);
    expect(atRest(king)).toBe(false); // breathing again
  });

  it('pieces that are not on the board (captured, or the beaten king) are left alone', () => {
    const { pieces, run } = setup();
    const king = pieces.at('e8');
    king.visible = false;
    run(5);
    expect(atRest(king)).toBe(true);
  });

  it('a piece that is put back on its square (Undo, New game) just carries on breathing', () => {
    const { pieces, run } = setup();
    run(3);
    pieces.sync(() => null); // everything taken off...
    const game = new GameController();
    pieces.sync((square) => game.pieceAt(square)); // ...and a fresh board
    expect(() => run(3)).not.toThrow();
    expect(atRest(pieces.at('e2'))).toBe(false);
  });

  it('turned off (the player asked their computer for less motion): everything settles back to rest and keeps still', () => {
    const { pieces, life, run } = setup();
    run(3);
    expect(life.active).toBe(true);
    life.setEnabled(false);
    run(0.5);
    for (const piece of pieces.group.children) expect(atRest(piece), piece.name).toBe(true);
    expect(life.active).toBe(false); // (nothing moves: no need to redraw the shadows)
    run(5);
    for (const piece of pieces.group.children) expect(atRest(piece), piece.name).toBe(true);
  });

  it('...and off from the start, nothing ever moves', () => {
    const { pieces, life, run } = setup({ enabled: false });
    run(5);
    expect(life.active).toBe(false);
    for (const piece of pieces.group.children) expect(atRest(piece), piece.name).toBe(true);
  });
});
