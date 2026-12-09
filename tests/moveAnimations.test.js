import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { GameController } from '../src/game/GameController.js';
import { PieceSet } from '../src/scene3d/PieceSet.js';
import { squareToWorld, restingRotation } from '../src/scene3d/coords.js';
import { Timeline } from '../src/cinema/Timeline.js';
import { CameraDirector } from '../src/cinema/cameraDirector.js';
import { CHECK_RED, bowBeaten } from '../src/cinema/checkEffects.js';
import { playMove } from '../src/cinema/moveAnimations.js';
import { headingTo, flatDirection } from '../src/cinema/motion.js';
import { rigOf } from '../src/scene3d/rig.js';
import { HEIGHTS, boxFactory } from './helpers/boxPieces.js';
import { playUntilDone, settle, FRAME } from './helpers/frames.js';

/**
 * Effects that write down what they were asked to do. Like the real ones,
 * shatter() hides the piece at once and its promise resolves once the chunks
 * have faded (1.7 s later); the dust and the shake take time too.
 */
function fakeEffects(timeline) {
  const log = { glow: [], flash: [], shatter: [], puff: 0, shake: 0 };
  return {
    log,
    setGlow: (piece, color, intensity) => log.glow.push({ piece, color, intensity }),
    setFlash: (spot, strength) => log.flash.push(strength),
    shatter(piece, options = {}) {
      log.shatter.push({ piece, ...options, at: piece.position.clone() });
      piece.visible = false;
      return timeline.wait(options.crumble ? 2.4 : 1.7);
    },
    puff() {
      log.puff++;
      return timeline.wait(1.2);
    },
    shake() {
      log.shake++;
      return timeline.wait(0.4);
    },
  };
}

/** A stand-in for Stage3D's camera: takeCamera() lends it out, releaseCamera() hands it back. */
function fakeCamera() {
  const cam = {
    view: { position: new THREE.Vector3(0, 9, 11), target: new THREE.Vector3(0, 0, 0) }, // the player's view
    shot: null,
    takeCamera() {
      cam.shot = { position: cam.view.position.clone(), target: cam.view.target.clone(), active: true };
      return cam.shot;
    },
    releaseCamera(shot) {
      shot.active = false;
      cam.view.position.copy(shot.position);
      cam.view.target.copy(shot.target);
    },
  };
  return cam;
}

/** A game + a 3D PieceSet + a timeline, like the real 3D view but without a browser. */
function stage(fen) {
  const game = new GameController(fen ? { fen } : {});
  const factory = boxFactory();
  const pieces = new PieceSet(new THREE.Scene(), factory);
  const pieceAt = (sq) => game.pieceAt(sq);
  pieces.sync(pieceAt);
  const timeline = new Timeline();
  const cues = []; // everything the animations told the rest of the page: [event, data]
  const ctx = { timeline, pieces, effects: fakeEffects(timeline), emit: (event, data) => cues.push([event, data]), state: {} };
  const sounds = () => cues.filter(([event]) => event === 'sound').map(([, data]) => data.name);

  /** Make a move, then play its animation to the end (onFrame runs after every frame). */
  async function play(input, onFrame) {
    const result = game.tryMove(input);
    expect(result.ok, JSON.stringify(input)).toBe(true);
    const seconds = await playUntilDone(ctx.timeline, playMove(ctx, result.move), { onFrame });
    return { move: result.move, seconds };
  }
  return { game, factory, pieces, pieceAt, ctx, cues, sounds, play };
}

/** Every piece stands exactly on its square - upright, facing the enemy, normal size, arms down - and nothing else is left. */
function expectAllAtRest({ pieces, pieceAt }) {
  expect(pieces.matches(pieceAt)).toBe(true);
  let count = 0;
  for (const file of 'abcdefgh') {
    for (let rank = 1; rank <= 8; rank++) {
      const square = file + rank;
      const piece = pieces.at(square);
      if (!piece) continue;
      count++;
      expect(piece.position.distanceTo(squareToWorld(square)), square).toBeLessThan(1e-9);
      expect(piece.rotation.x, square).toBe(0);
      expect(piece.rotation.z, square).toBe(0);
      expect(piece.rotation.y, square).toBeCloseTo(restingRotation(piece.userData.color));
      expect(piece.scale.toArray(), square).toEqual([1, 1, 1]);
      expect(piece.visible, square).toBe(true);
      const { pose, joints } = rigOf(piece);
      for (const joint of Object.values(joints)) expect(joint.rotation.toArray().slice(0, 3), `${square} ${joint.name}`).toEqual([0, 0, 0]);
      expect(pose.rotation.toArray().slice(0, 3), square).toEqual([0, 0, 0]);
      expect(pose.scale.toArray(), square).toEqual([1, 1, 1]);
    }
  }
  expect(pieces.group.children).toHaveLength(count); // no captured or replaced piece left lying around
}

/** How far apart two angles are (radians, 0 ... PI), however many turns apart they are written. */
const angleBetween = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const highest = (frames) => Math.max(...frames.map((f) => f.p.y));
/** The frame where `of(frame)` is largest. */
const peak = (frames, of) => frames.reduce((best, f) => (of(f) > of(best) ? f : best));
/** Which way a joint's `local` direction points right now, in the world (the spear's point, say). */
function aimOf(joint, local) {
  return new THREE.Vector3(...local).applyQuaternion(joint.getWorldQuaternion(new THREE.Quaternion()));
}

/**
 * One capture for each kind of attacker (White to move), and what makes its
 * attack its own - checked frame by frame from the attacker's position and
 * rotation, its joints, and where its weapon points. `business`: the end of the
 * weapon that hits, as the piece carries it (the spear's point is up, the
 * sword hangs point down). `blow`: the attacker the moment the blow lands.
 */
const BATTLES = [
  {
    piece: 'pawn',
    weapon: 'spear', // (the sound of its blow)
    setup: ['e4', 'd5'],
    san: 'exd5',
    from: 'e4',
    target: 'd5',
    heavy: false,
    business: [0, 1, 0], // the spear's point
    style: ({ frames, before, impact, toVictim }) => {
      expect(highest(frames)).toBeGreaterThan(0.3); // it leaps at the victim...
      const raised = peak(before, (f) => f.joints.arm.x);
      expect(raised.joints.arm.x).toBeGreaterThan(2); // ...its spear arm raised high...
      expect(raised.aim.y).toBeGreaterThan(0.4); // ...the point up...
      expect(impact.blow.aim.dot(toVictim)).toBeGreaterThan(0.7); // ...and smashes it down into the victim
    },
  },
  {
    piece: 'knight',
    weapon: 'jaws', // (the sound of its blow)
    fen: '7k/8/8/3p4/8/4N3/8/K7 w - - 0 1',
    san: 'Nxd5',
    from: 'e3',
    target: 'd5',
    heavy: true,
    style: ({ frames, before, impact }) => {
      expect(highest(frames)).toBeGreaterThan(HEIGHTS.p + 0.5); // a high leap...
      expect(impact.at.y).toBeLessThan(0.15); // ...that lands in front of the victim, not on it
      expect(peak(before, (f) => f.joints.neck.x).joints.neck.x).toBeGreaterThan(0.25); // it rears its head back...
      expect(impact.blow.joints.neck.x).toBeLessThan(-0.4); // ...and bites
    },
  },
  {
    piece: 'bishop',
    weapon: 'staff', // (the sound of its blow)
    fen: '7k/8/8/3p4/8/8/8/K6B w - - 0 1',
    san: 'Bxd5',
    from: 'h1',
    target: 'd5',
    heavy: false,
    business: [0, -1, 0], // the long end of the staff, below its hand
    style: ({ frames, heading, impact, toVictim }) => {
      expect(highest(frames)).toBeLessThan(0.1); // glides, never hops
      // Winds up for the swing, turning 1.1 rad away. (Just turning to face the target and back is 0.79.)
      expect(Math.max(...frames.map((f) => angleBetween(f.r.y, heading)))).toBeGreaterThan(1);
      expect(impact.blow.aim.dot(toVictim)).toBeGreaterThan(0.7); // the staff sweeps round into the victim
    },
  },
  {
    piece: 'rook',
    weapon: 'ram', // (the sound of its blow)
    fen: '7k/8/8/3p4/8/8/8/K2R4 w - - 0 1',
    san: 'Rxd5',
    from: 'd1',
    target: 'd5',
    heavy: true,
    style: ({ frames, victimAt }) => {
      expect(highest(frames)).toBeLessThan(0.05); // rumbles along the ground
      const gap = frames.filter((f) => !f.struck).map((f) => flatDistance(f.p, victimAt));
      expect(gap.some((d, i) => i > 0 && d > gap[i - 1] + 0.005)).toBe(true); // backs up before it rams
    },
  },
  {
    piece: 'queen',
    weapon: 'blade', // (the sound of its blow)
    fen: '7k/8/8/3p4/8/8/8/K2Q4 w - - 0 1',
    san: 'Qxd5',
    from: 'd1',
    target: 'd5',
    heavy: false,
    business: [0, -1, 0], // the blade: she holds the sword by its pommel, point down
    style: ({ frames, impact, toVictim }) => {
      let spun = 0;
      for (let i = 1; i < frames.length; i++) spun += angleBetween(frames[i].r.y, frames[i - 1].r.y);
      expect(spun).toBeGreaterThan(3 * Math.PI); // the spin attack...
      expect(impact.blow.aim.dot(toVictim)).toBeGreaterThan(0.7); // ...her sword held out, cutting into the victim
    },
  },
  {
    piece: 'king',
    weapon: 'axe', // (the sound of its blow)
    fen: '7k/p7/8/8/8/8/3n4/4K3 w - - 0 1', // (the a7 pawn: king + knight alone would already be a draw)
    san: 'Kxd2',
    from: 'e1',
    target: 'd2',
    heavy: true,
    business: [0, 1, 0], // the axe head, above its hand
    style: ({ before, impact, toVictim }) => {
      const raised = peak(before, (f) => f.joints.arm.x);
      expect(raised.joints.arm.x).toBeGreaterThan(2.2); // raises the great axe high...
      expect(raised.aim.y).toBeGreaterThan(0.7); // ...head up...
      expect(raised.r.x).toBeGreaterThan(0.1); // ...leaning back...
      expect(impact.blow.aim.dot(toVictim)).toBeGreaterThan(0.5); // ...and chops it down into the victim
      expect(impact.blow.aim.y).toBeLessThan(-0.3);
      expect(impact.blow.r.x).toBeLessThan(-0.15); // with his whole weight behind it
    },
  },
];

describe('move animations', () => {
  it('a pawn hops to its square, leaning into the jump, and ends exactly in place', async () => {
    const s = stage();
    const pawn = s.pieces.at('e2');
    let highest = 0;
    let lean = 0;
    const { seconds } = await s.play('e4', () => {
      highest = Math.max(highest, pawn.position.y);
      lean = Math.max(lean, -pawn.rotation.x);
    });
    expect(highest).toBeGreaterThan(0.2);
    expect(lean).toBeGreaterThan(0.1);
    expect(seconds).toBeGreaterThan(0.3);
    expect(seconds).toBeLessThan(1.5);
    expectAllAtRest(s);

    await s.play('e5'); // and a Black one, which must end up facing White again
    expectAllAtRest(s);
  });

  it('long moves hop one square at a time, with a clack on every landing, facing the way the piece travels', async () => {
    const s = stage('k7/8/8/8/8/8/8/R6K w - - 0 1');
    const rook = s.pieces.at('a1');
    let landings = 0;
    let airborne = false;
    let facedRight = false;
    await s.play('Rg1', () => {
      if (rook.position.y > 0.05) airborne = true;
      if (airborne && rook.position.y < 0.005) {
        landings++;
        airborne = false;
      }
      if (Math.abs(rook.rotation.y - -Math.PI / 2) < 0.01) facedRight = true; // towards h-file = +x
    });
    expect(landings).toBe(6); // 6 squares -> 6 hops
    expect(s.sounds().filter((name) => name === 'clack')).toHaveLength(6);
    expect(facedRight).toBe(true);
    expectAllAtRest(s);
  });

  it('a knight leaps high enough to clear a king on the squares it passes', async () => {
    const s = stage();
    const knight = s.pieces.at('g1');
    const start = squareToWorld('g1');
    const end = squareToWorld('f3');
    let lowestInTheMiddle = Infinity;
    await s.play('Nf3', () => {
      const flat = knight.position.clone().setY(0);
      if (flat.distanceTo(start) > 0.6 && flat.distanceTo(end) > 0.6) {
        lowestInTheMiddle = Math.min(lowestInTheMiddle, knight.position.y);
      }
    });
    expect(lowestInTheMiddle).toBeGreaterThan(HEIGHTS.k);
    expectAllAtRest(s);
  });

  it('en passant: the pawn beside the attacker is the one that shatters', async () => {
    const s = stage();
    for (const san of ['e4', 'a6', 'e5', 'd5']) await s.play(san);
    const victim = s.pieces.at('d5');
    await s.play('exd6');
    expect(s.ctx.effects.log.shatter.map((x) => x.piece)).toEqual([victim]);
    expect(victim.parent).toBeNull();
    expect(s.pieces.at('d6').userData).toMatchObject({ type: 'p', color: 'w' });
    expectAllAtRest(s);
  });

  it('castling: the king walks, then the rook hops over it on both sides', async () => {
    const s = stage('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    for (const [san, kingSq, rookSq] of [['O-O', 'e1', 'h1'], ['O-O-O', 'e8', 'a8']]) {
      const king = s.pieces.at(kingSq);
      const rook = s.pieces.at(rookSq);
      let kingHighest = 0;
      let rookLowestAboveKing = Infinity;
      await s.play(san, () => {
        kingHighest = Math.max(kingHighest, king.position.y);
        const apart = Math.hypot(rook.position.x - king.position.x, rook.position.z - king.position.z);
        if (apart < 0.6) rookLowestAboveKing = Math.min(rookLowestAboveKing, rook.position.y);
      });
      expect(kingHighest, san).toBeLessThan(0.1); // walks, doesn't hop
      expect(rookLowestAboveKing, san).toBeGreaterThan(HEIGHTS.k); // flew right over the crown
      expectAllAtRest(s);
    }
  });

  it('castling: before the rook hops over, king and rook turn to face each other and nod', async () => {
    const s = stage('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    for (const [san, kingSq, rookSq] of [['O-O', 'e1', 'h1'], ['O-O-O', 'e8', 'a8']]) {
      const king = s.pieces.at(kingSq);
      const rook = s.pieces.at(rookSq);
      let over = false; // has the rook taken off for the big hop yet?
      let kingNod = null; // the king at its deepest nod (before that)
      let rookNod = 0;
      await s.play(san, () => {
        if (rook.position.y > HEIGHTS.k) over = true;
        if (over || king.position.y > 0.001 || rook.position.y > 0.001) return;
        if (!kingNod || king.rotation.x < kingNod.tilt) {
          kingNod = {
            tilt: king.rotation.x,
            facesRook: angleBetween(king.rotation.y, headingTo(king.position, rook.position)),
            rookFacesKing: angleBetween(rook.rotation.y, headingTo(rook.position, king.position)),
          };
        }
        rookNod = Math.min(rookNod, rook.rotation.x);
      });
      expect(over, san).toBe(true);
      expect(kingNod.tilt, san).toBeLessThan(-0.1); // the king nods (its top tips forwards)...
      expect(kingNod.facesRook, san).toBeLessThan(0.3); // ...facing the rook...
      expect(kingNod.rookFacesKing, san).toBeLessThan(0.3); // ...which faces him...
      expect(rookNod, san).toBeLessThan(-0.05); // ...and nods back.
      expectAllAtRest(s);
    }
  });

  it('promotion: the pawn raises its spear to the sky before it rises, and the new piece salutes once it has landed', async () => {
    const s = stage('k7/4P3/8/8/8/8/8/7K w - - 0 1');
    const pawn = s.pieces.at('e7');
    const pawnArm = rigOf(pawn).joints.arm;
    let spearUp = 0; // the pawn's arm, while it still stands on the board
    let queen = null;
    let salute = 0; // the new queen's arm, once it has landed
    await s.play({ from: 'e7', to: 'e8', promotion: 'q' }, () => {
      if (pawn.parent && pawn.position.y < 0.001) spearUp = Math.max(spearUp, pawnArm.rotation.x);
      queen ??= s.pieces.group.children.find((p) => p.userData.type === 'q' && p.visible) ?? null;
      if (queen && queen.position.y < 0.001) salute = Math.max(salute, rigOf(queen).joints.arm.rotation.x);
    });
    expect(spearUp).toBeGreaterThan(2.5);
    expect(salute).toBeGreaterThan(2);
    expectAllAtRest(s);
  });

  it('promotion: the pawn glows, the flash goes off, and the new piece takes its place', async () => {
    const s = stage('k7/4P3/8/8/8/8/8/7K w - - 0 1');
    const pawn = s.pieces.at('e7');
    await s.play({ from: 'e7', to: 'e8', promotion: 'q' });
    const queen = s.pieces.at('e8');
    expect(queen.userData.type).toBe('q');
    expect(pawn.parent).toBeNull();

    const { glow, flash } = s.ctx.effects.log;
    expect(Math.max(...glow.filter((g) => g.piece === pawn).map((g) => g.intensity))).toBeGreaterThan(1.5);
    expect(glow.filter((g) => g.piece === queen).at(-1).intensity).toBe(0); // stops glowing at the end
    // (The new queen gives check - so the black king glows red afterwards.)
    expect(Math.max(...flash)).toBeCloseTo(1); // a full flash...
    expect(flash.at(-1)).toBe(0); // ...that goes out again
    expectAllAtRest(s);
  });

  it('the idle life hands the pieces in a move over to the fight - the king in check too - and gets them back once it is over', async () => {
    const s = stage();
    const calls = [];
    s.ctx.life = {
      beginMove: (actors, focus) => calls.push(['begin', actors, focus]),
      involve: (piece) => calls.push(['involve', piece]),
      endMove: () => calls.push(['end']),
    };
    await s.play('e4');
    const pawn = s.pieces.at('e4');
    expect(calls).toEqual([['begin', [pawn], pawn], ['end']]);

    calls.length = 0;
    await s.play('d5');
    calls.length = 0;
    const victim = s.pieces.at('d5');
    await s.play('exd5');
    expect(calls).toEqual([['begin', [pawn, victim], pawn], ['end']]);

    calls.length = 0;
    await s.play('e5'); // (Black)
    calls.length = 0;
    const bishop = s.pieces.at('f1');
    await s.play('Bb5+');
    expect(calls).toEqual([['begin', [bishop], bishop], ['involve', s.pieces.at('e8')], ['end']]);
  });

  it('Skip in the middle of a move puts everything in place at once', async () => {
    const s = stage();
    await s.play('e4');
    await s.play('d5');
    const animation = playMove(s.ctx, s.game.tryMove('exd5').move);
    for (let i = 0; i < 10; i++) {
      s.ctx.timeline.update(FRAME);
      await settle();
    }
    s.ctx.timeline.skip();
    await animation;
    expectAllAtRest(s);
  });

  it('does nothing (and does not crash) if the 3D board is out of step', async () => {
    const s = stage();
    const { move } = s.game.tryMove('e4');
    s.pieces.sync(() => null); // an empty 3D board: there is no pawn on e2 to animate
    await expect(playMove(s.ctx, move)).resolves.toBeUndefined();
  });

  it('the dragon hisses as it rears back - before the bite', async () => {
    const s = stage();
    for (const san of ['Nc3', 'd5']) await s.play(san);
    s.cues.length = 0;
    await s.play('Nxd5');
    const heard = s.sounds();
    expect(heard).toContain('hiss');
    expect(heard.indexOf('hiss')).toBeLessThan(heard.indexOf('impact'));
  });

  it.each(BATTLES)('$piece captures in its own style: it comes up to the victim, strikes, and the victim shatters', async (battle) => {
    const s = stage(battle.fen);
    for (const san of battle.setup ?? []) await s.play(san);
    const attacker = s.pieces.at(battle.from);
    const victim = s.pieces.at(battle.target);
    const victimAt = squareToWorld(battle.target);
    const { log } = s.ctx.effects;
    const { joints } = rigOf(attacker);
    const guards = Object.values(rigOf(victim).joints);
    const frames = []; // the attacker (and how the victim stands), every frame
    let impact = null; // when the victim shattered, and where the attacker was then
    const { seconds } = await s.play(battle.san, () => {
      const struck = log.shatter.length > 0;
      frames.push({
        p: attacker.position.clone(),
        r: attacker.rotation.clone(),
        joints: Object.fromEntries(Object.entries(joints).map(([name, joint]) => [name, joint.rotation.clone()])),
        aim: battle.business && aimOf(joints.weapon, battle.business),
        guard: Math.max(0, ...guards.map((j) => Math.abs(j.rotation.x) + Math.abs(j.rotation.y) + Math.abs(j.rotation.z))),
        victimFaces: victim.rotation.y,
        struck,
      });
      // (The blow lands as a swing ends, so the frame before the first one with chunks shows it.)
      if (struck && !impact) impact = { time: frames.length * FRAME, at: attacker.position.clone(), blow: frames[frames.length - 2] };
    });
    const before = frames.filter((f) => !f.struck);

    // Its own style of attack:
    const toVictim = flatDirection(impact.blow.p, victimAt);
    battle.style({ frames, before, impact, victimAt, toVictim, heading: headingTo(squareToWorld(battle.from), victimAt) });
    // It was right next to the victim when the blow landed:
    expect(flatDistance(impact.at, victimAt)).toBeLessThan(1);
    // The victim saw it coming: it turned to face the attacker and raised its guard:
    expect(angleBetween(impact.blow.victimFaces, headingTo(victimAt, impact.blow.p))).toBeLessThan(0.5);
    expect(Math.max(...before.map((f) => f.guard))).toBeGreaterThan(0.3);
    // The victim (and only the victim) shattered, with dust, a camera shake and a crack:
    expect(log.shatter.map((x) => x.piece)).toEqual([victim]);
    expect(log.shatter[0].crumble).toBeFalsy();
    expect(log.puff).toBeGreaterThan(0);
    expect(log.shake).toBe(1);
    const impacts = s.cues.filter(([event, data]) => event === 'sound' && data.name === 'impact');
    expect(impacts.map(([, data]) => data.heavy)).toEqual([battle.heavy]);
    expect(impacts.map(([, data]) => data.weapon)).toEqual([battle.weapon]); // the crack of a spear, the clang of a sword...
    // The captured row was told when to show it:
    expect(s.cues.filter(([event]) => event === 'captured')).toEqual([['captured', { type: victim.userData.type, color: 'b' }]]);
    // The move only ends once the chunks have faded (so the next move waits for them):
    expect(seconds - impact.time).toBeGreaterThan(1.6);
    // And the attacker stands on the square, exactly in place:
    expect(victim.parent).toBeNull();
    expect(s.pieces.at(battle.target)).toBe(attacker);
    expectAllAtRest(s);
  });

  it('check: the king trembles and flares red, a gong sounds, and a soft glow stays until the next move', async () => {
    const s = stage('k7/8/8/8/8/8/8/K6R w - - 0 1');
    const king = s.pieces.at('a8');
    let trembled = false;
    await s.play('Rh8+', () => {
      if (Math.abs(king.rotation.z) > 0.02) trembled = true;
    });
    expect(trembled).toBe(true);
    expect(s.cues).toContainEqual(['check', { color: 'b' }]);
    expect(s.sounds()).toContain('gong');
    const kingGlow = () => s.ctx.effects.log.glow.filter((g) => g.piece === king);
    expect(Math.max(...kingGlow().map((g) => g.intensity))).toBeGreaterThan(1.5); // the flare
    expect(kingGlow().at(-1)).toMatchObject({ color: CHECK_RED, intensity: 0.55 }); // the glow that stays
    expectAllAtRest(s);

    await s.play('Kb7'); // out of check: the glow goes
    expect(kingGlow().at(-1).intensity).toBe(0);
    expect(s.ctx.state.checkedKing).toBeNull();
    expectAllAtRest(s);
  });

  it('checkmate: the beaten king topples over slowly and crumbles - then the victory', async () => {
    const s = stage();
    for (const san of ['f3', 'e5', 'g4']) await s.play(san);
    const king = s.pieces.at('e1');
    const UP = new THREE.Vector3(0, 1, 0);
    let tilt = 0;
    const { seconds } = await s.play('Qh4#', () => {
      tilt = Math.max(tilt, UP.clone().applyQuaternion(king.quaternion).angleTo(UP));
    });
    expect(THREE.MathUtils.radToDeg(tilt)).toBeGreaterThan(80); // it fell all the way over
    expect(seconds).toBeGreaterThan(4); // slowly
    const crumble = s.ctx.effects.log.shatter.find((x) => x.piece === king);
    expect(crumble.crumble).toBe(true);
    expect(king.visible).toBe(false); // only rubble is left...
    expect(s.pieces.at('e1')).toBe(king); // ...but it is still in the books, so Undo just stands it up again
    expect(s.pieces.matches(s.pieceAt)).toBe(true);
    expect(s.sounds()).toContain('victory');
    expect(s.cues.at(-1)).toEqual(['checkmate', { winner: 'b' }]); // the very last thing: the victory screen
  });

  it('checkmate: the winners raise their weapons and cheer - not all at once - and the losers bow; then the victory screen', async () => {
    const s = stage();
    for (const san of ['f3', 'e5', 'g4']) await s.play(san);
    const all = [...s.pieces.group.children];
    const winners = all.filter((p) => p.userData.color === 'b');
    const losers = all.filter((p) => p.userData.color === 'w' && p.userData.type !== 'k');
    const pawns = winners.filter((p) => p.userData.type === 'p');
    const raisedAt = new Map(); // the frame each winner first raised its weapon high (the dragons: reared their heads)
    let pawnHop = 0;
    let frame = 0;
    let screenAt = null;
    await s.play('Qh4#', () => {
      frame++;
      for (const p of winners) {
        const { arm, neck } = rigOf(p).joints;
        const up = (arm && arm.rotation.x > 2) || (neck && neck.rotation.x > 0.3);
        if (up && !raisedAt.has(p) && s.ctx.effects.log.shatter.length > 0) raisedAt.set(p, frame);
      }
      for (const p of pawns) pawnHop = Math.max(pawnHop, p.position.y);
      if (screenAt === null && s.cues.some(([event]) => event === 'checkmate')) screenAt = frame;
    });
    screenAt ??= frame + 1; // (the victory screen came as the last frame ended)
    // Every winner with an arm or a neck raised it, after the king crumbled...
    for (const p of winners.filter((w) => w.userData.type !== 'r')) expect(raisedAt.has(p), p.userData.type).toBe(true);
    expect(pawnHop).toBeGreaterThan(0.05); // ...with a little jump for joy...
    expect(new Set(pawns.map((p) => raisedAt.get(p))).size).toBeGreaterThan(2); // ...not all at the same moment...
    expect(Math.max(...raisedAt.values())).toBeLessThan(screenAt); // ...and all before the victory screen.
    expect(s.cues.at(-1)).toEqual(['checkmate', { winner: 'b' }]);
    expect(s.sounds()).toContain('victory');
    // Then the winners stand at rest again, and the losers stay bowed:
    for (const p of winners) {
      expect(p.rotation.x).toBe(0);
      expect(p.position.y).toBe(0);
      for (const joint of Object.values(rigOf(p).joints)) expect(joint.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
    }
    for (const p of losers) expect(p.rotation.x, p.userData.type).toBeLessThan(-0.1); // (negative x: the top tips forwards)
    expect(rigOf(s.pieces.at('a2')).joints.weapon.rotation.x).toBeLessThan(-0.2); // the pawns' spears lowered
  });

  it('checkmate: Skip during the victory scene ends it at once - winners at rest, losers bowed, the victory screen shown', async () => {
    const s = stage();
    for (const san of ['f3', 'e5', 'g4']) await s.play(san);
    const animation = playMove(s.ctx, s.game.tryMove('Qh4#').move);
    for (let i = 0; i < 600 && !s.ctx.effects.log.shatter.length; i++) {
      s.ctx.timeline.update(FRAME);
      await settle();
    }
    for (let i = 0; i < 200; i++) { // (into the cheering)
      s.ctx.timeline.update(FRAME);
      await settle();
    }
    s.ctx.timeline.skip();
    await animation;
    for (const p of s.pieces.group.children.filter((x) => x.userData.color === 'b')) {
      expect(p.rotation.x).toBe(0);
      for (const joint of Object.values(rigOf(p).joints)) expect(joint.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0]);
    }
    for (const p of s.pieces.group.children.filter((x) => x.userData.color === 'w' && x.userData.type !== 'k')) {
      expect(p.rotation.x).toBeLessThan(-0.1);
    }
    expect(s.cues.at(-1)).toEqual(['checkmate', { winner: 'b' }]);
  });

  it('checkmate: Undo (or New game) stands the bowed pieces up again', async () => {
    const s = stage();
    for (const san of ['f3', 'e5', 'g4', 'Qh4#']) await s.play(san);
    s.game.undo();
    s.pieces.sync(s.pieceAt); // (what the 3D view does on Undo and New game)
    expectAllAtRest(s);
  });

  it('a game that ended in checkmate, shown again (a reload): the losers are bowed, the winners stand', () => {
    const s = stage('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'); // after 1.f3 e5 2.g4 Qh4#
    bowBeaten(s.pieces, s.game.status());
    for (const p of s.pieces.group.children) {
      if (p.userData.color === 'b') expect(p.rotation.x).toBe(0);
      else if (p.userData.type !== 'k') expect(p.rotation.x).toBeLessThan(-0.1);
    }
    const running = stage(); // a game still going: nobody bows
    bowBeaten(running.pieces, running.game.status());
    expectAllAtRest(running);
  });

  it('checkmate: the toppling king never sinks into the board, and comes to rest lying on it (not floating)', async () => {
    const s = stage();
    for (const san of ['f3', 'e5', 'g4']) await s.play(san);
    const king = s.pieces.at('e1');
    const UP = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    let deepest = Infinity;
    let restingLow = null; // its lowest point once it lies on its side
    await s.play('Qh4#', () => {
      const tilt = UP.clone().applyQuaternion(king.quaternion).angleTo(UP);
      if (!king.visible || tilt < 0.2) return; // (only once the fall is under way - not the tremble before it)
      const body = king.getObjectByName('body');
      body.updateWorldMatrix(true, false);
      const pos = body.geometry.attributes.position;
      let low = Infinity;
      for (let i = 0; i < pos.count; i++) low = Math.min(low, v.fromBufferAttribute(pos, i).applyMatrix4(body.matrixWorld).y);
      deepest = Math.min(deepest, low);
      if (tilt > THREE.MathUtils.degToRad(85)) restingLow = low;
    });
    expect(deepest).toBeGreaterThan(-0.005); // never into the board
    expect(restingLow).not.toBeNull();
    expect(Math.abs(restingLow)).toBeLessThan(0.005); // lying on it
  });

  it('Skip drops the remaining sounds - all but the important ones, like the check gong', async () => {
    const s = stage('k7/8/8/8/8/8/8/K6R w - - 0 1');
    const animation = playMove(s.ctx, s.game.tryMove('Rh8+').move);
    s.ctx.timeline.skip();
    await animation;
    s.ctx.timeline.endSkip();
    expect(s.sounds()).toEqual(['gong']);
    expect(s.cues).toContainEqual(['check', { color: 'b' }]); // the banner still shows
    expectAllAtRest(s);
  });

  it('cinematic camera: a capture cuts to a low close-up that never dips under the board or into a piece, then glides back', async () => {
    const s = stage();
    const cam = fakeCamera();
    s.ctx.director = new CameraDirector({ stage: cam, timeline: s.ctx.timeline, pieces: s.pieces });
    await s.play('e4');
    await s.play('d5');
    const before = cam.view.position.clone();
    let lowest = Infinity;
    let nearest = Infinity; // how close the camera came to a piece (one it wasn't above)
    let slowest = 1;
    await s.play('exd5', () => {
      slowest = Math.min(slowest, s.ctx.timeline.timeScale);
      if (!cam.shot?.active) return;
      const eye = cam.shot.position;
      lowest = Math.min(lowest, eye.y);
      for (const piece of s.pieces.group.children) {
        if (!piece.visible || eye.y > piece.position.y + HEIGHTS[piece.userData.type] + 0.2) continue;
        nearest = Math.min(nearest, flatDistance(eye, piece.position));
      }
    });
    expect(lowest).toBeLessThan(2); // it went down low for the fight...
    expect(lowest).toBeGreaterThan(0.8); // ...but never under the board
    expect(nearest).toBeGreaterThan(0.6); // ...or into a piece
    expect(slowest).toBeLessThan(0.5); // slow motion on impact
    expect(cam.shot.active).toBe(false); // then the player got the camera back...
    expect(cam.view.position.distanceTo(before)).toBeLessThan(1e-6); // ...right where they had it
  });

  it('cinematic checkmate: the fall is filmed with the king in the frame and nothing in front of it', async () => {
    const s = stage();
    const cam = fakeCamera();
    s.ctx.director = new CameraDirector({ stage: cam, timeline: s.ctx.timeline, pieces: s.pieces });
    for (const san of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6']) await s.play(san);
    const king = s.pieces.at('e8');
    const lens = new THREE.PerspectiveCamera(38, 1.3, 0.1, 120); // the real lens, at the narrowest window shape
    /** Does `piece` stand between the eye and the point? */
    const inTheWay = (eye, point, piece) => {
      const dx = point.x - eye.x;
      const dz = point.z - eye.z;
      const s = THREE.MathUtils.clamp(((piece.position.x - eye.x) * dx + (piece.position.z - eye.z) * dz) / (dx * dx + dz * dz), 0, 1);
      if (s > 0.95) return false; // (right at the king itself)
      const height = eye.y + (point.y - eye.y) * s; // how high the line of sight is there
      return flatDistance({ x: eye.x + dx * s, z: eye.z + dz * s }, piece.position) < 0.3 && height < HEIGHTS[piece.userData.type];
    };
    let frames = 0;
    let edge = 0; // how far out towards the edge of the picture the king got (1 = the edge)
    const blocked = new Set();
    await s.play('Qxf7#', () => {
      const heard = s.sounds();
      if (!heard.includes('gong') || heard.includes('crumble') || !cam.shot?.active) return; // only while it falls
      frames++;
      lens.position.copy(cam.shot.position);
      lens.lookAt(cam.shot.target);
      lens.updateMatrixWorld();
      king.updateMatrixWorld(true);
      for (const y of [0.4, 1.3]) {
        const point = new THREE.Vector3(0, y, 0).applyMatrix4(king.matrixWorld); // its middle, its crown
        const ndc = point.clone().project(lens);
        edge = Math.max(edge, Math.abs(ndc.x), Math.abs(ndc.y));
        for (const other of s.pieces.group.children) {
          if (other !== king && other.visible && inTheWay(lens.position, point, other)) blocked.add(other.userData.type);
        }
      }
    });
    expect(frames).toBeGreaterThan(100);
    expect(edge).toBeLessThan(0.85);
    expect([...blocked]).toEqual([]);
  });

  it('cinematic camera off: the camera is left alone, and there is no slow motion (the shake stays)', async () => {
    const s = stage();
    const cam = fakeCamera();
    const director = new CameraDirector({ stage: cam, timeline: s.ctx.timeline, pieces: s.pieces });
    director.enabled = false;
    s.ctx.director = director;
    await s.play('e4');
    await s.play('d5');
    let slowest = 1;
    await s.play('exd5', () => (slowest = Math.min(slowest, s.ctx.timeline.timeScale)));
    expect(cam.shot).toBeNull(); // never even borrowed
    expect(slowest).toBe(1);
    expect(s.ctx.effects.log.shake).toBe(1);
  });

  it('if an animation crashes, every piece is put in place and the player gets the camera back at once', async () => {
    const s = stage();
    const cam = fakeCamera();
    s.ctx.director = new CameraDirector({ stage: cam, timeline: s.ctx.timeline, pieces: s.pieces });
    await s.play('e4');
    await s.play('d5');
    const before = cam.view.position.clone();
    s.ctx.effects.shatter = () => {
      throw new Error('boom');
    };
    const { move } = s.game.tryMove('exd5');
    await expect(playUntilDone(s.ctx.timeline, playMove(s.ctx, move))).rejects.toThrow('boom');
    expect(cam.shot.active).toBe(false);
    expect(cam.view.position.distanceTo(before)).toBeLessThan(1e-6);
    expectAllAtRest(s);
  });
});
