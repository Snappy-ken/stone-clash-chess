import { jointOf, rigOf } from '../scene3d/rig.js';
import { easeInOutQuad, easeOutQuad, lerp } from './easing.js';

/*
 * GESTURES - the pieces' body language outside a fight: cheering, bowing,
 * nodding, saluting. Like the fights (battles.js), they swing the joints of
 * the rig (../scene3d/rig.js) and move the piece itself; the idle life keeps
 * its own layers, so a piece still breathes while it cheers.
 *
 * Poses are written for a RIGHT arm, in radians about the joint's own axes
 * (see "HOW THE ARMS SWING" in battles.js): x raises an arm forwards (about
 * PI points it at the sky), and on a weapon in the fist, - tips its top
 * forwards. So "arm 2.8, spear -2.6" holds the spear up high, still upright:
 * 2.8 - 2.6 = 0.2, nearly straight. The queen fights with her left arm:
 * swing() mirrors the sideways angles for her.
 *
 * Who owns what: these write the joints and the piece (its height, its tilt),
 * the same layers as the move animations - never the idle life's. That is
 * also why a bow needs no clean-up of its own: PieceSet.place(), which Undo
 * and New game call for every piece, stands the piece up and rests its joints.
 */

/** The joints whose sideways angles are mirrored for a piece that fights with its left arm. */
const SIDED = new Set(['arm', 'weapon']);

/**
 * Swing a piece's joints into a pose over `duration` seconds, e.g.
 *   swing(ctx, pawn, { arm: { x: 2.5 }, weapon: { x: -1.7 } }, 0.3)
 * Each joint turns from wherever it is now; the axes left out stay as they
 * are. A joint the piece doesn't have (a tower's arm; the older sets) is a
 * stand-in from jointOf(): swinging it changes nothing on screen.
 */
export function swing(ctx, piece, pose, duration, ease = easeInOutQuad) {
  const turns = jointTurns(piece, pose);
  return ctx.timeline.tween(duration, (k) => {
    for (const t of turns) t.joint.rotation[t.axis] = lerp(t.from, t.to, k);
  }, ease);
}

/** Every joint of a piece back to rest: arms down, weapon as carried, head up. */
export function relax(ctx, piece, duration, ease = easeInOutQuad) {
  const rest = {};
  for (const name of Object.keys(rigOf(piece)?.joints ?? {})) rest[name] = { x: 0, y: 0, z: 0 };
  return swing(ctx, piece, rest, duration, ease);
}

/** The same as swing(), at once. */
function setJoints(piece, pose) {
  for (const t of jointTurns(piece, pose)) t.joint.rotation[t.axis] = t.to;
}

function jointTurns(piece, pose) {
  const side = rigOf(piece)?.weaponSide ?? 1;
  const turns = [];
  for (const [name, angles] of Object.entries(pose)) {
    const joint = jointOf(piece, name);
    const mirror = SIDED.has(name) ? side : 1;
    for (const [axis, angle] of Object.entries(angles)) {
      turns.push({ joint, axis, from: joint.rotation[axis], to: axis === 'x' ? angle : angle * mirror });
    }
  }
  return turns;
}

/** Each pose times `amount` (0.75: three quarters of the way there). */
function scaled(pose, amount) {
  return Object.fromEntries(
    Object.entries(pose).map(([name, angles]) => [name, Object.fromEntries(Object.entries(angles).map(([axis, a]) => [axis, a * amount]))]),
  );
}

// ------------------------------------------------------------------ the poses

/**
 * Weapons to the sky. The queen's sword hangs point down from her fist, so
 * lifting her arm alone turns its point to the sky; the dragon rears its
 * head; the tower has nothing to raise (it just jumps).
 */
export const CHEERS = {
  p: { arm: { x: 2.8 }, weapon: { x: -2.6 }, shield: { x: 0.5 } },
  n: { neck: { x: 0.5 } },
  b: { arm: { x: 2.7 }, weapon: { x: -2.5 } },
  r: {},
  q: { arm: { x: 2.8 } },
  k: { arm: { x: 2.8 }, weapon: { x: -2.6 } },
};

/** Beaten: weapons lowered, the dragon's head down. (The whole piece tips forwards too: BOW_TILT.) */
export const BOWS = {
  p: { arm: { x: 0.2 }, weapon: { x: -0.45 }, shield: { x: 0.1 } },
  n: { neck: { x: -0.5 } },
  b: { weapon: { x: -0.4 } },
  r: {},
  q: { arm: { x: 0.1 } },
  k: { weapon: { x: -0.35 } },
};
/** How far forwards a bowing piece tips (radians; negative x tips the top forwards). A tower leans less: it is all one block. */
const BOW_TILT = { p: -0.22, n: -0.2, b: -0.22, r: -0.12, q: -0.2, k: -0.2 };

/**
 * When each piece of a crowd starts: worked out from its square, so the
 * pieces don't all move as one (a crowd doing exactly the same thing at
 * exactly the same moment looks like a drill) - yet it is the same every
 * time, which keeps it testable. 0 ... 0.4 s.
 */
export function crowdDelay(piece) {
  const file = Math.round(piece.position.x + 3.5);
  const rank = Math.round(piece.position.z + 3.5);
  return ((file * 7 + rank * 3) % 6) * 0.08;
}

// ------------------------------------------------------------------ the gestures

/** A little jump on the spot: up and down in `duration` seconds, `height` at the top. */
async function jump(ctx, piece, height, duration) {
  await ctx.timeline.tween(duration, (k, t) => {
    piece.position.y = height * Math.sin(Math.PI * t);
  }, easeInOutQuad);
  piece.position.y = 0; // (exactly - sin(PI) is not quite 0)
}

/**
 * A winner cheers: after `delay`, weapon up with a jump for joy - down a
 * little - up again with another jump - a moment held high - and back to rest.
 * About 1.6 s.
 */
export async function cheer(ctx, piece, delay = 0) {
  const { timeline } = ctx;
  const up = CHEERS[piece.userData.type] ?? {};
  if (delay > 0) await timeline.wait(delay);
  await Promise.all([swing(ctx, piece, up, 0.25, easeOutQuad), jump(ctx, piece, 0.15, 0.35)]);
  await swing(ctx, piece, scaled(up, 0.75), 0.15);
  await Promise.all([swing(ctx, piece, up, 0.15, easeOutQuad), jump(ctx, piece, 0.12, 0.35)]);
  await timeline.wait(0.35);
  await relax(ctx, piece, 0.4);
}

/** A loser bows its head - and stays bowed (until PieceSet.place() stands it up). */
export async function bow(ctx, piece, delay = 0) {
  const { timeline } = ctx;
  if (delay > 0) await timeline.wait(delay);
  const from = piece.rotation.x;
  const to = BOW_TILT[piece.userData.type] ?? -0.2;
  await Promise.all([
    swing(ctx, piece, BOWS[piece.userData.type] ?? {}, 0.9),
    timeline.tween(0.9, (k) => {
      piece.rotation.x = lerp(from, to, k);
    }, easeInOutQuad),
  ]);
}

/** The same bow, at once (a finished game shown again after a reload). */
export function bowNow(piece) {
  setJoints(piece, BOWS[piece.userData.type] ?? {});
  piece.rotation.x = BOW_TILT[piece.userData.type] ?? -0.2;
}

/** A nod: the piece tips forwards and back up, after `delay` seconds. (A tower nods less: depth.) */
export async function nod(ctx, piece, { delay = 0, depth = 0.22, duration = 0.55 } = {}) {
  if (delay > 0) await ctx.timeline.wait(delay);
  await ctx.timeline.tween(duration, (k, t) => {
    piece.rotation.x = -depth * Math.sin(Math.PI * t);
  }, easeInOutQuad);
  piece.rotation.x = 0;
}

/** Weapon raised once, high, and lowered: a newly made piece greeting the board. (A tower jumps instead.) */
export async function salute(ctx, piece) {
  await Promise.all([
    swing(ctx, piece, CHEERS[piece.userData.type] ?? {}, 0.3, easeOutQuad),
    piece.userData.type === 'r' ? jump(ctx, piece, 0.12, 0.35) : null,
  ]);
  await ctx.timeline.wait(0.3);
  await relax(ctx, piece, 0.35);
}
