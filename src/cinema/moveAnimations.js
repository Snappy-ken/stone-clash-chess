import { squareToWorld, restingRotation } from '../scene3d/coords.js';
import { linear, easeOutQuad, easeInOutQuad, easeOutCubic, lerp } from './easing.js';
import {
  hop,
  hopAlong,
  land,
  turnTo,
  turnHome,
  headingTo,
  setSquash,
  walk,
  localHeight,
  sound,
  clack,
  directorOf,
} from './motion.js';
import { playCapture } from './battles.js';
import { swing, nod, salute, CHEERS } from './gestures.js';
import { playCheck, playCheckmate, clearCheckGlow } from './checkEffects.js';

/*
 * The choreography of every move.
 *
 * playMove() first updates the PieceSet's books (which piece stands where) in
 * one go, then animates the meshes from where they stand to where the books
 * say they belong. Every step is a tween you can `await`, so each kind of move
 * reads like a little script: turn, hop, hop, land, turn back.
 *
 *   normal moves   hop one square at a time (motion.js: hopAlong)
 *   knights        leap in an arc
 *   captures       a fight - see battles.js
 *   castling       the king walks, he and the rook nod to each other, the rook hops over him
 *   promotion      the spear raised to the sky; glow, spin, flash, new piece - which salutes
 *   afterwards     check / checkmate effects - see checkEffects.js
 *
 * ctx = {
 *   timeline   the Timeline every tween runs on
 *   pieces     the PieceSet
 *   effects    glow, flash, shatter, dust, shake (effects.js)
 *   director   the camera director (optional)
 *   emit       emit(event, data): 'sound', 'captured', 'check', 'checkmate' (optional)
 *   life       the idle life (life.js), told which pieces the fight needs (optional)
 *   state      { checkedKing } - remembered between moves
 * }
 */

const TAU = Math.PI * 2;
const PROMOTION_GOLD = 0xffc46b;

/** Play one move (a MoveInfo from the GameController). Resolves when it has finished. */
export async function playMove(ctx, move) {
  clearCheckGlow(ctx); // whatever was in check, this move has dealt with it
  const director = directorOf(ctx);
  const actors = ctx.pieces.beginMove(move);
  if (!actors.mover) return; // the 3D board was out of step: the safety net rebuilds it afterwards

  // The pieces in this move are the fight's now: the idle life lets them keep still,
  // and the others watch the mover (life.js).
  ctx.life?.beginMove([actors.mover, actors.victim, actors.rook, actors.promoted].filter(Boolean), actors.mover);
  director.beginMove();
  let finished = false;
  try {
    director.frame(move.from, move.to, move.promotion ? { pull: 0.6, zoom: 0.75 } : undefined);
    await playActors(ctx, move, actors);
    if (move.checkmate) await playCheckmate(ctx, move);
    else if (move.check) await playCheck(ctx, move);
    await director.endMove();
    finished = true;
  } finally {
    if (!finished) director.abort(); // an animation failed: give the player their camera back at once
    ctx.life?.endMove();
  }
}

/** The move itself. However it goes (even if Skip cuts it short), everyone ends up exactly in place. */
async function playActors(ctx, move, { mover, victim, rook, promoted }) {
  const { pieces } = ctx;
  const returnCamera = !promoted; // a promotion does its own camera work at the end
  try {
    if (move.castle) {
      await castle(ctx, move, mover, rook);
    } else if (victim) {
      await playCapture(ctx, move, mover, victim, { returnCamera });
    } else if (move.piece === 'n') {
      await leap(ctx, mover, move.from, move.to);
    } else {
      await hopTo(ctx, mover, move.from, move.to, { returnCamera });
    }
    if (promoted) await promote(ctx, mover, promoted, move.to);
  } finally {
    if (victim) pieces.remove(victim);
    if (promoted) {
      pieces.remove(mover);
      pieces.place(promoted, move.to);
    } else {
      pieces.place(mover, move.to);
    }
    if (rook) pieces.place(rook, move.castle.rookTo);
  }
}

// ------------------------------------------------------------------ the moves

/** Most moves: turn, hop there one square at a time, land, turn back. */
async function hopTo(ctx, piece, from, to, { returnCamera = true } = {}) {
  const a = squareToWorld(from);
  const b = squareToWorld(to);
  await turnTo(ctx, piece, headingTo(a, b));
  await hopAlong(ctx, piece, a, b);
  if (returnCamera) directorOf(ctx).returnToWide(); // the camera heads back while the piece settles
  await Promise.all([land(ctx, piece), turnHome(ctx, piece)]);
}

/** Knights leap: crouch, one high arc over anything in the way, a heavy landing. */
async function leap(ctx, knight, from, to) {
  const { timeline } = ctx;
  const a = squareToWorld(from);
  const b = squareToWorld(to);
  await turnTo(ctx, knight, headingTo(a, b));

  // Crouch and rear up, ready to spring.
  await timeline.tween(0.16, (k) => {
    setSquash(knight, 0.1 * k);
    knight.rotation.x = 0.3 * k;
  }, easeOutQuad);

  // The arc: up fast, a moment of hang time, down fast. Its flat top keeps the
  // knight high above every square it passes over - it clears even a king.
  const HEIGHT = 1.8;
  sound(ctx, 'whoosh', { strength: 0.7, duration: 0.6 });
  await timeline.tween(0.62, (k, t) => {
    knight.position.set(lerp(a.x, b.x, t), HEIGHT * (1 - Math.abs(2 * t - 1) ** 4), lerp(a.z, b.z, t));
    knight.rotation.x = 0.3 * (1 - 2 * t) ** 3; // nose up going up, level at the top, nose down coming down
    setSquash(knight, 0.1 * Math.max(0, 1 - 6 * t)); // stretch out of the crouch as it springs
  }, linear);
  clack(ctx, knight, 0.8);
  directorOf(ctx).returnToWide();
  await Promise.all([land(ctx, knight, { amount: 0.12, pitch: -0.3 }), turnHome(ctx, knight)]);
}

/**
 * Castling: the king walks two squares; the rook comes up to him, they turn to
 * face each other and nod (the king's thanks, the rook's respect) - then the
 * rook hops right over him as he turns back to face the enemy.
 */
async function castle(ctx, move, king, rook) {
  await walk(ctx, king, squareToWorld(move.from), squareToWorld(move.to));
  if (!rook) return turnHome(ctx, king);
  let kingHome = null;
  const greet = async () => {
    await turnTo(ctx, king, headingTo(king.position, rook.position)); // (the rook already faces him: it is heading his way)
    await Promise.all([nod(ctx, king), nod(ctx, rook, { delay: 0.12, depth: 0.12 })]);
    kingHome = turnHome(ctx, king);
  };
  await hopOver(ctx, rook, move.castle.rookFrom, move.castle.rookTo, move.to, localHeight(king), { beforeJump: greet });
  await kingHome;
}

/**
 * Castling's rook: up to the king, then one big hop right over it.
 * The rook always lands on the square just past the king, so the big hop starts
 * on the square just before it: 2 squares long, with the king in the middle.
 */
async function hopOver(ctx, rook, from, to, kingSquare, clearance, { beforeJump } = {}) {
  const a = squareToWorld(from);
  const b = squareToWorld(to);
  const king = squareToWorld(kingSquare);
  const takeoff = king.clone().addScaledVector(b.clone().sub(a).normalize(), -1);
  await turnTo(ctx, rook, headingTo(a, b));
  // Queen's side: the rook starts 2 squares away from the king - first a small hop up to it.
  if (a.distanceTo(takeoff) > 0.01) {
    await hop(ctx, rook, a, takeoff, { height: 0.32, duration: 0.32 });
    clack(ctx, rook);
  }
  await beforeJump?.(); // (castling: the nod)

  // How high? Closer than NEAR (centre to centre), the rook's base is above part
  // of the king - from `edge` (20%) to 80% of the way along the hop. The arc is
  // lowest at those two edges, so that is where it must clear the king's crown.
  const NEAR = 0.6;
  const edge = 0.5 - NEAR / takeoff.distanceTo(b);
  const tEdge = Math.acos(1 - 2 * edge) / Math.PI; // undo the easeInOutSine: WHEN the hop is that far along
  const height = (clearance + 0.15) / Math.sin(Math.PI * tEdge); // so the arc is high enough at that moment
  sound(ctx, 'whoosh', { strength: 0.8, duration: 0.7 });
  await hop(ctx, rook, takeoff, b, { height, duration: 0.7, lean: 0.25 });
  clack(ctx, rook, 0.9);
  directorOf(ctx).returnToWide();
  await Promise.all([land(ctx, rook, { amount: 0.1 }), turnHome(ctx, rook)]);
}

/**
 * Promotion: the pawn rises, glowing and spinning faster and faster - FLASH -
 * and the new piece spins down in its place. The swap happens at the brightest
 * moment of the flash, so you never see one piece pop into another.
 */
async function promote(ctx, pawn, promoted, square) {
  const { timeline, effects, pieces } = ctx;
  const director = directorOf(ctx);
  const spot = squareToWorld(square);
  const RISE = 0.35;
  const SPIN_UP = 0.8; // seconds
  const FLASH = 0.12; // seconds
  const spinRate = (6 * Math.PI) / SPIN_UP; // radians per second at the end of the spin-up
  const yaw0 = pawn.rotation.y;
  director.frame(square, square, { pull: 0.7, zoom: 0.72, duration: 0.6 }); // move in close
  try {
    // 0. The pawn raises its spear to the sky...
    await swing(ctx, pawn, CHEERS.p, 0.3, easeOutQuad);
    await timeline.wait(0.15);

    // 1. ...rises, glows, and spins faster and faster (angle grows with t squared).
    sound(ctx, 'whoosh', { strength: 0.6, duration: SPIN_UP + 0.2 });
    await timeline.tween(SPIN_UP, (k, t) => {
      pawn.position.y = RISE * easeOutQuad(t);
      pawn.rotation.y = yaw0 + 3 * Math.PI * t * t;
      effects.setGlow(pawn, PROMOTION_GOLD, 2.2 * t);
      effects.setFlash(spot, 0.2 * t); // the light gathers
    }, linear);

    // 2. The flash - still spinning at full speed.
    const yaw1 = pawn.rotation.y;
    await timeline.tween(FLASH, (k, t) => {
      pawn.rotation.y = yaw1 + spinRate * FLASH * t;
      effects.setFlash(spot, 0.2 + 0.8 * k);
    }, easeOutQuad);

    // 3. At the brightest moment: swap the pawn for the new piece.
    promoted.position.copy(pawn.position);
    promoted.rotation.set(0, pawn.rotation.y, 0);
    promoted.visible = true;
    effects.setGlow(promoted, PROMOTION_GOLD, 2.2);
    pieces.remove(pawn);

    // 4. The new piece spins down and stops facing the enemy, as the light fades.
    const yaw2 = promoted.rotation.y;
    const rest = restingRotation(promoted.userData.color);
    const turn = ((((rest - yaw2) % TAU) + TAU) % TAU) + TAU; // the rest of this turn, plus one more
    director.returnToWide(1.1);
    await timeline.tween(1.0, (k, t) => {
      promoted.rotation.y = yaw2 + turn * easeOutCubic(t);
      promoted.position.y = RISE * (1 - easeInOutQuad(t));
      effects.setGlow(promoted, PROMOTION_GOLD, 2.2 * (1 - t));
      effects.setFlash(spot, (1 - t) ** 2);
    }, linear);
    clack(ctx, promoted);

    // 5. The new piece greets the board: its weapon raised once, high.
    await salute(ctx, promoted);
  } finally {
    effects.setGlow(promoted, PROMOTION_GOLD, 0);
    effects.setFlash(spot, 0);
  }
}
