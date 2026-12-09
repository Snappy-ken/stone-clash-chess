import * as THREE from 'three';
import { squareToWorld, restingRotation } from '../scene3d/coords.js';
import { easeInQuad, easeOutQuad, easeInOutQuad, easeInOutSine, easeOutCubic, linear, lerp } from './easing.js';
import {
  hop,
  hopAlong,
  glide,
  land,
  turnTo,
  turnHome,
  headingTo,
  flatDirection,
  towards,
  leanToward,
  setSquash,
  sound,
  clack,
  directorOf,
} from './motion.js';
import { rigOf } from '../scene3d/rig.js';
import { swing, relax } from './gestures.js';

/*
 * BATTLES - every capture is a fight.
 *
 * The attacker comes up to its target and attacks in its own style, with
 * its own weapon. The victim sees it coming: it turns to face the attacker and
 * raises its guard, then flinches; the blow lands (strike: it shatters, dust, a
 * camera shake, a crack), and only then does the attacker take the square.
 *
 *   pawn    raises its spear, leaps at the victim and smashes the spear down
 *   knight  a high leap that lands in front - the dragon rears back and bites
 *   bishop  glides in, winds up, and sweeps his staff round into the victim
 *   rook    rumbles straight in and rams (a tower has no arms)
 *   queen   holds her sword out level and whirls in: a spinning cut
 *   king    one heavy step, heaves his great axe up high - and chops
 *
 * Each style returns the promise of the victim's chunks, which are still
 * flying when the attacker arrives; playCapture waits for both.
 *
 * HOW THE ARMS SWING
 * The pieces have joints (../scene3d/rig.js): 'arm' at the shoulder, 'weapon'
 * in the fist, the pawn's 'shield' arm, the dragon's 'neck'. swing() turns
 * them, in radians, about the joint's own axes (the figure faces -z):
 *   x  raises an arm forwards: a hanging arm at x = PI/2 points straight ahead.
 *      On a weapon in the fist, + tips its top backwards and - forwards; on the
 *      neck, + rears the head back and - lunges it forwards and down.
 *   z  lifts an arm out to the side.
 *   y  swings a raised arm round, level (applied last: the joints turn 'YXZ').
 * A weapon turns in the fist ON TOP of the arm's turn, so where the spear
 * points is the two added up. The pawn's wind-up: arm 2.5 + spear -1.7 = 0.8,
 * the point up and a little back. Its blow: arm 0.6 + spear -1.75 = -1.15,
 * the point out in front, coming down.
 * Poses are written for a right arm; the queen fights with her left, so for
 * her the sideways angles (y and z) are mirrored. At the end of every fight
 * relax() puts all the joints back - and PieceSet.place() resets them anyway,
 * if Skip or Undo cuts a swing short.
 */

const STYLES = { p: pawnAttack, n: knightAttack, b: bishopAttack, r: rookAttack, q: queenAttack, k: kingAttack };

/**
 * Play a capture. `returnCamera`: start the camera's glide back as the attacker
 * settles (false when a promotion follows - that has its own camera work).
 */
export async function playCapture(ctx, move, attacker, victim, { returnCamera = true } = {}) {
  const fight = {
    to: squareToWorld(move.to),
    victimAt: victim.position.clone(), // (en passant: NOT the target square - the pawn beside it)
  };
  const attack = STYLES[move.piece] ?? pawnAttack;
  const shards = await attack(ctx, attacker, victim, fight);
  if (returnCamera) directorOf(ctx).returnToWide();
  await Promise.all([land(ctx, attacker), turnHome(ctx, attacker), shards]);
}

// ------------------------------------------------------------------ the moment of impact

/**
 * The blow lands. The victim shatters (it is hidden; playMove removes it once
 * the move is over), dust puffs up, the camera shakes, and the captured row
 * is told it can show the new piece. `push`: the way the blow travels - the
 * chunks fly that way. `weapon`: what struck, for the sound ('spear', 'blade',
 * 'axe', 'jaws', 'staff', 'ram' - see sounds.js). Resolves when the chunks and
 * dust have gone.
 */
function strike(ctx, victim, push, { heavy = false, weapon } = {}) {
  const { effects } = ctx;
  const director = directorOf(ctx);
  director.impact(); // slow motion (cinematic camera only)
  sound(ctx, 'impact', { heavy, slow: director.active, weapon });
  const spot = victim.position.clone().setY(0);
  const all = Promise.all([
    effects.shatter(victim, { push }),
    effects.puff(spot, victim.userData.color, heavy ? 1.3 : 1),
    effects.shake(heavy ? 0.16 : 0.1),
  ]);
  all.catch(() => {}); // (awaited later; this just stops an "unhandled rejection" warning meanwhile)
  ctx.emit?.('captured', { type: victim.userData.type, color: victim.userData.color });
  return all;
}

/** The victim sees the blow coming: it leans away from it and shrinks a little. */
function flinch(ctx, victim, push, duration) {
  return ctx.timeline.tween(duration, (k) => {
    leanToward(victim, push, 0.22 * k);
    setSquash(victim, 0.06 * k);
  }, easeOutQuad);
}

/**
 * How each kind of piece braces for a blow (written for a right arm, like all
 * poses): the pawn lifts its shield, the dragon pulls its head back, the others
 * bring their weapon up across the body. (The tower has nothing to lift.)
 */
const GUARDS = {
  p: { shield: { x: 0.9, y: -0.5 }, arm: { x: 0.35 } },
  n: { neck: { x: 0.35 } },
  b: { arm: { x: 1, y: 0.4 }, weapon: { z: 1.3 } },
  r: {},
  q: { arm: { x: 1, y: 0.4 }, weapon: { z: -1.3 } }, // (her sword hangs point down: tipped the other way to cross her)
  k: { arm: { x: 1, y: 0.4 }, weapon: { z: 1.2 } },
};

/**
 * The victim sees it coming: it turns to face its attacker, raises its guard,
 * and leans away from the blow. Takes `duration` seconds - the attacker waits
 * for it before the blow lands, so make it a little shorter than the wind-up.
 */
function brace(ctx, attacker, victim, push, duration) {
  return Promise.all([
    turnTo(ctx, victim, headingTo(victim.position, attacker.position)),
    swing(ctx, victim, GUARDS[victim.userData.type] ?? {}, Math.min(0.3, duration), easeOutQuad),
    flinch(ctx, victim, push, duration),
  ]);
}

// (swing() and relax() - turning the joints into a pose - are in gestures.js: the cheers and bows use them too.)

/** Cut to the close-up of this fight (if the cinematic camera is on). */
function closeUp(ctx, attacker, victim) {
  directorOf(ctx).closeUp(attacker.position, victim.position, [attacker, victim]);
}

// ------------------------------------------------------------------ the six styles

/** Pawn: crouches, its spear raised - then leaps at the victim and smashes the spear down into it. (En passant: the pawn beside it.) */
async function pawnAttack(ctx, pawn, victim, fight) {
  const { timeline } = ctx;
  const target = fight.victimAt;
  const push = flatDirection(pawn.position, target);
  await turnTo(ctx, pawn, headingTo(pawn.position, target));
  closeUp(ctx, pawn, victim);
  const bracing = brace(ctx, pawn, victim, push, 0.65);

  // Wind up: crouch and lean back, the spear raised high, point to the sky (the shield comes up too)...
  await Promise.all([
    swing(ctx, pawn, { arm: { x: 2.5 }, weapon: { x: -1.7 }, shield: { x: 0.5 } }, 0.3, easeOutQuad),
    timeline.tween(0.3, (k) => {
      setSquash(pawn, 0.12 * k);
      pawn.rotation.x = 0.15 * k;
    }, easeOutQuad),
  ]);

  // ...then LEAP at it. Over the top of the leap the spear comes down, and the
  // blow lands as the pawn does, the point driving into the victim.
  const start = pawn.position.clone();
  const contact = towards(target, start, 0.62);
  sound(ctx, 'whoosh', { strength: 0.6, duration: 0.3, pitch: 1.1 });
  const leap = timeline.tween(0.4, (k, t) => {
    pawn.position.set(lerp(start.x, contact.x, k), 0.42 * Math.sin(Math.PI * t), lerp(start.z, contact.z, k));
    pawn.rotation.x = lerp(0.15, -0.2, t);
    setSquash(pawn, 0.12 * Math.max(0, 1 - 4 * t));
  }, easeInOutSine);
  await timeline.wait(0.22);
  const smash = swing(ctx, pawn, { arm: { x: 0.6 }, weapon: { x: -1.75 } }, 0.18, easeInQuad);
  await Promise.all([leap, smash, bracing]);
  const shards = strike(ctx, victim, push, { weapon: 'spear' });

  // Follow through, straighten up, lower the spear and shield - then hop onto the square
  // (for en passant: turn to it first).
  await swing(ctx, pawn, { weapon: { x: -2 } }, 0.08, easeOutQuad);
  await Promise.all([
    relax(ctx, pawn, 0.3),
    timeline.tween(0.3, (k) => {
      pawn.rotation.x = -0.2 * (1 - k);
    }, easeOutQuad),
  ]);
  if (fight.to.distanceTo(target) > 0.01) await turnTo(ctx, pawn, headingTo(pawn.position, fight.to));
  await hop(ctx, pawn, pawn.position.clone(), fight.to, { height: 0.22, duration: 0.26 });
  clack(ctx, pawn);
  return shards;
}

/** Knight: a crouch, a high leap that lands right in front of the victim - the dragon rears its head back, and BITES. */
async function knightAttack(ctx, knight, victim, fight) {
  const { timeline } = ctx;
  const a = knight.position.clone();
  const target = fight.victimAt;
  const push = flatDirection(a, target);
  const spot = towards(target, a, 0.72); // where it lands
  await turnTo(ctx, knight, headingTo(a, target));

  await timeline.tween(0.18, (k) => {
    setSquash(knight, 0.12 * k);
    knight.rotation.x = 0.3 * k;
  }, easeOutQuad);

  // The leap: a parabola, up to PEAK halfway (high over anything in the way) and down to the board.
  const PEAK = 2.6;
  sound(ctx, 'whoosh', { strength: 0.9, duration: 0.6 });
  await timeline.tween(0.62, (k, t) => {
    knight.position.set(lerp(a.x, spot.x, t), 4 * PEAK * t * (1 - t), lerp(a.z, spot.z, t));
    knight.rotation.x = 0.3 * (1 - 2 * t); // nose up going up, nose down coming down
    setSquash(knight, 0.12 * Math.max(0, 1 - 5 * t));
  }, linear);
  clack(ctx, knight, 1);
  await land(ctx, knight, { amount: 0.12, pitch: -0.3 });

  // It rears up, drawing its head back to strike, as the victim cowers...
  closeUp(ctx, knight, victim);
  sound(ctx, 'hiss');
  const bracing = brace(ctx, knight, victim, push, 0.4);
  await Promise.all([
    swing(ctx, knight, { neck: { x: 0.4 } }, 0.3, easeOutQuad),
    timeline.tween(0.3, (k) => {
      knight.rotation.x = 0.12 * k;
    }, easeOutQuad),
  ]);

  // ...and BITES: the head lunges forwards and down, the whole dragon lunging with it.
  const lunge = towards(target, spot, 0.6);
  sound(ctx, 'whoosh', { strength: 0.6, duration: 0.15 });
  await Promise.all([
    swing(ctx, knight, { neck: { x: -0.6 } }, 0.13, easeInQuad),
    timeline.tween(0.13, (k) => {
      knight.position.lerpVectors(spot, lunge, k);
      knight.rotation.x = lerp(0.12, -0.15, k);
    }, easeInQuad),
    bracing,
  ]);
  const shards = strike(ctx, victim, push, { heavy: true, weapon: 'jaws' });

  // Head up, and a hop onto the square.
  await Promise.all([
    relax(ctx, knight, 0.3),
    timeline.tween(0.3, (k) => {
      knight.rotation.x = -0.15 * (1 - k);
    }, easeOutQuad),
  ]);
  await hop(ctx, knight, knight.position.clone(), fight.to, { height: 0.3, duration: 0.3 });
  clack(ctx, knight, 1);
  return shards;
}

/** Bishop: glides up, swings his staff out level and turns away - then whips round, sweeping it into the victim. */
async function bishopAttack(ctx, bishop, victim, fight) {
  const { timeline } = ctx;
  const target = fight.victimAt;
  const push = flatDirection(bishop.position, target);
  const heading = headingTo(bishop.position, target);
  await turnTo(ctx, bishop, heading);
  await glide(ctx, bishop, bishop.position.clone(), towards(target, bishop.position, 0.8));
  closeUp(ctx, bishop, victim);
  const bracing = brace(ctx, bishop, victim, push, 0.4);

  // Wind up: the staff comes up level, its long end forwards, swung out to his right;
  // he turns away to the right, leaning back the other way...
  await Promise.all([
    swing(ctx, bishop, { arm: { x: 0.8, y: -0.7 }, weapon: { x: 0.6 } }, 0.3, easeOutQuad),
    timeline.tween(0.3, (k) => {
      bishop.rotation.y = heading - 1.1 * k;
      bishop.rotation.z = 0.25 * k;
    }, easeOutQuad),
  ]);
  // ...and whips round: the staff sweeps right round into the victim.
  sound(ctx, 'whoosh', { strength: 0.8, duration: 0.3, pitch: 0.9 });
  await Promise.all([
    swing(ctx, bishop, { arm: { y: 0 } }, 0.12, easeInQuad),
    timeline.tween(0.12, (k) => {
      bishop.rotation.y = heading - 1.1 * (1 - k);
      bishop.rotation.z = 0.25 - 0.5 * k;
    }, easeInQuad),
    bracing,
  ]);
  // The staff sweeps right to left (anticlockwise seen from above), so the chunks fly forwards AND to his left.
  const sweep = new THREE.Vector3(-Math.cos(heading), 0, Math.sin(heading));
  const shards = strike(ctx, victim, push.clone().multiplyScalar(0.6).addScaledVector(sweep, 0.8).normalize(), { weapon: 'staff' });

  // Follow through, straighten up and lower the staff, and glide onto the square.
  await Promise.all([
    swing(ctx, bishop, { arm: { y: 0.5 } }, 0.16, easeOutQuad),
    timeline.tween(0.16, (k) => {
      bishop.rotation.y = heading + 0.5 * k;
      bishop.rotation.z = -0.25 * (1 - k);
    }, easeOutQuad),
  ]);
  await Promise.all([relax(ctx, bishop, 0.3), turnTo(ctx, bishop, heading)]);
  await glide(ctx, bishop, bishop.position.clone(), fight.to);
  return shards;
}

/** Rook: rumbles straight in like a cart on cobbles, backs up a little - and rams. */
async function rookAttack(ctx, rook, victim, fight) {
  const { timeline } = ctx;
  const target = fight.victimAt;
  const push = flatDirection(rook.position, target);
  await turnTo(ctx, rook, headingTo(rook.position, target));

  const start = rook.position.clone();
  const ready = towards(target, start, 0.95);
  await rumble(ctx, rook, start, ready);
  closeUp(ctx, rook, victim);

  // Back up, leaning back...
  const bracing = brace(ctx, rook, victim, push, 0.32);
  const back = towards(target, ready, ready.distanceTo(target) + 0.25);
  await timeline.tween(0.22, (k) => {
    rook.position.lerpVectors(ready, back, k);
    rook.rotation.x = 0.14 * k;
  }, easeOutQuad);
  // ...and RAM.
  const hit = towards(target, ready, 0.58);
  sound(ctx, 'whoosh', { strength: 0.5, duration: 0.18 });
  await timeline.tween(0.12, (k) => {
    rook.position.lerpVectors(back, hit, k);
    rook.rotation.x = lerp(0.14, -0.16, k);
  }, easeInQuad);
  await bracing;
  const shards = strike(ctx, victim, push, { heavy: true, weapon: 'ram' });

  await timeline.tween(0.16, (k) => {
    rook.rotation.x = -0.16 * (1 - k);
  }, easeOutQuad);
  await rumble(ctx, rook, rook.position.clone(), fight.to);
  return shards;
}

/** The rook's way of moving up: a heavy slide, shaking as it goes. */
async function rumble(ctx, rook, a, b) {
  const distance = a.distanceTo(b);
  if (distance < 0.02) return;
  const duration = 0.25 + distance / 2.4;
  sound(ctx, 'rumble', { duration });
  await ctx.timeline.tween(duration, (k, t) => {
    const shake = Math.sin(Math.PI * t); // strongest in the middle
    rook.position.set(lerp(a.x, b.x, k), 0.012 * Math.abs(Math.sin(t * 90)) * shake, lerp(a.z, b.z, k));
    rook.rotation.z = 0.03 * Math.sin(t * 70) * shake;
    rook.rotation.x = -0.06 * shake;
  }, easeInOutQuad);
  rook.rotation.z = 0;
}

/** Queen: hops up to a square away, holds her sword out level - and whirls into the victim, spinning faster and faster. */
async function queenAttack(ctx, queen, victim, fight) {
  const { timeline } = ctx;
  const target = fight.victimAt;
  const push = flatDirection(queen.position, target);
  const heading = headingTo(queen.position, target);
  await turnTo(ctx, queen, heading);
  const spot = towards(target, queen.position, 1);
  if (queen.position.distanceTo(spot) > 0.5) await hopAlong(ctx, queen, queen.position.clone(), spot);
  closeUp(ctx, queen, victim);
  const bracing = brace(ctx, queen, victim, push, 0.75);

  // Her sword arm swings up and out to her side, the blade held out level...
  sound(ctx, 'whoosh', { strength: 0.35, duration: 0.2, pitch: 1.3 });
  await swing(ctx, queen, { arm: { x: 0.15, z: 1.45 } }, 0.25, easeOutQuad);

  // ...and the spin attack: rise a little and whirl in (the angle grows with t squared: faster
  // and faster). Two whole turns and a quarter more (or less), so the spin ends with her
  // sword side to the victim: the blade cuts into it.
  const side = rigOf(queen)?.weaponSide ?? 1;
  const spin = 4 * Math.PI + (side * Math.PI) / 2;
  const start = queen.position.clone();
  const hit = towards(target, start, 0.6);
  sound(ctx, 'whoosh', { strength: 1, duration: 0.6, pitch: 1.3 });
  await Promise.all([
    timeline.tween(0.55, (k, t) => {
      const e = easeInQuad(t);
      queen.position.set(lerp(start.x, hit.x, e), 0.14 * easeOutQuad(t), lerp(start.z, hit.z, e));
      queen.rotation.y = heading + spin * t * t;
      queen.rotation.x = -0.12 * t;
    }, linear),
    bracing,
  ]);
  // The blade sweeps round anticlockwise (seen from above): the chunks fly forwards AND that way.
  const cut = new THREE.Vector3(push.z, 0, -push.x);
  const shards = strike(ctx, victim, push.clone().multiplyScalar(0.6).addScaledVector(cut, 0.8).normalize(), { weapon: 'blade' });

  // Spin down onto the square, lowering the sword, stopping face-on to the enemy.
  const yaw = queen.rotation.y;
  const rest = restingRotation(queen.userData.color);
  const TAU = Math.PI * 2;
  const turn = ((((rest - yaw) % TAU) + TAU) % TAU) + TAU; // the rest of this turn, plus one more
  const from = queen.position.clone();
  const lowering = relax(ctx, queen, 0.5);
  await timeline.tween(0.6, (k, t) => {
    const e = easeOutQuad(t);
    queen.position.set(lerp(from.x, fight.to.x, e), 0.14 * (1 - easeInQuad(t)), lerp(from.z, fight.to.z, e));
    queen.rotation.y = yaw + turn * easeOutCubic(t);
    queen.rotation.x = -0.12 * (1 - t);
  }, linear);
  await lowering;
  clack(ctx, queen);
  return shards;
}

/** King: one slow, heavy step - then he heaves his great axe up overhead, rearing back, and brings it down in a mighty chop. */
async function kingAttack(ctx, king, victim, fight) {
  const { timeline } = ctx;
  const target = fight.victimAt;
  const push = flatDirection(king.position, target);
  await turnTo(ctx, king, headingTo(king.position, target));

  const start = king.position.clone();
  const spot = towards(target, start, 0.78);
  await timeline.tween(0.6, (k, t) => {
    const lift = Math.sin(Math.PI * t);
    king.position.set(lerp(start.x, spot.x, k), 0.05 * lift, lerp(start.z, spot.z, k));
    king.rotation.z = 0.07 * lift;
  }, easeInOutSine);
  sound(ctx, 'step', { weight: 1 });
  closeUp(ctx, king, victim);
  const bracing = brace(ctx, king, victim, push, 0.7);

  // Heave the axe up high, its head to the sky, rearing back on his heels...
  await Promise.all([
    swing(ctx, king, { arm: { x: 2.7 }, weapon: { x: -2.3 } }, 0.45, easeOutQuad),
    timeline.tween(0.45, (k) => {
      king.position.y = 0.1 * k;
      king.rotation.x = 0.18 * k;
      king.rotation.z = 0;
    }, easeOutQuad),
  ]);
  await timeline.wait(0.12);
  // ...and CHOP: the axe comes down in a great arc, his whole weight behind it.
  sound(ctx, 'whoosh', { strength: 0.8, duration: 0.2, pitch: 0.65 });
  await Promise.all([
    swing(ctx, king, { arm: { x: 0.5 }, weapon: { x: -2.45 } }, 0.16, easeInQuad),
    timeline.tween(0.16, (k) => {
      king.position.y = 0.1 * (1 - k);
      king.rotation.x = lerp(0.18, -0.3, k);
    }, easeInQuad),
    bracing,
  ]);
  const shards = strike(ctx, victim, push, { heavy: true, weapon: 'axe' });

  // Straighten up, the axe back at his side, and step onto the square.
  await Promise.all([
    relax(ctx, king, 0.45),
    timeline.tween(0.35, (k) => {
      king.rotation.x = -0.3 * (1 - k);
    }, easeOutQuad),
  ]);
  const from = king.position.clone();
  await timeline.tween(0.4, (k, t) => {
    const lift = Math.sin(Math.PI * t);
    king.position.set(lerp(from.x, fight.to.x, k), 0.05 * lift, lerp(from.z, fight.to.z, k));
    king.rotation.z = -0.07 * lift;
  }, easeInOutSine);
  sound(ctx, 'step', { weight: 1 });
  return shards;
}
