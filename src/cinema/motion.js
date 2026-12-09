import { restingRotation } from '../scene3d/coords.js';
import { easeInOutQuad, easeOutQuad, easeInOutSine, lerp, shortestTurn } from './easing.js';

/*
 * The building blocks every move is made of: hop, glide, turn, land...
 * Each returns a promise (a tween on the timeline), so a move reads like a
 * script: `await turnTo(...); await hop(...); await land(...)`.
 *
 * Rotations (the PieceSet sets their order to 'YXZ'):
 *   rotation.y  which way the piece faces (0 = towards -z, i.e. Black's side)
 *   rotation.x  leaning: negative = forwards, positive = rearing back
 *   rotation.z  rocking from side to side
 *
 * ctx = { timeline, pieces, effects, director, emit, state } - see moveAnimations.js
 */

/** How heavy each piece sounds when it lands: 0 = light ... 1 = heavy. */
export const WEIGHT = { p: 0.2, n: 0.45, b: 0.4, r: 0.7, q: 0.8, k: 1 };

/** A camera director that does nothing: used when there is none (in the tests). */
export const NO_DIRECTOR = {
  active: false,
  beginMove() {},
  frame: () => Promise.resolve(),
  closeUp: () => false,
  impact() {},
  returnToWide: () => Promise.resolve(),
  endMove: () => Promise.resolve(),
  abort() {},
};

/** The camera director, or the do-nothing one. */
export const directorOf = (ctx) => ctx.director ?? NO_DIRECTOR;

/**
 * Ask for a sound. While skipping, every remaining step of the animation runs
 * in the same instant - all their sounds at once would be a din - so sounds
 * are dropped then, unless they are `important` (the check gong, the victory).
 */
export function sound(ctx, name, options = {}) {
  if (ctx.timeline.skipping && !options.important) return;
  ctx.emit?.('sound', { name, ...options });
}

/** The stone "clack" of a piece landing. */
export function clack(ctx, piece, weight = WEIGHT[piece.userData.type] ?? 0.5) {
  sound(ctx, 'clack', { weight });
}

/** One hop from a to b (positions on the board), leaning into the jump - and rocking to one side if `waddle`. */
export function hop(ctx, piece, a, b, { height, duration, lean = 0.22, waddle = 0 }) {
  return ctx.timeline.tween(duration, (k, t) => {
    const arc = Math.sin(Math.PI * t); // 0 -> 1 -> 0
    piece.position.set(lerp(a.x, b.x, k), height * arc, lerp(a.z, b.z, k));
    piece.rotation.x = -lean * arc; // lean forwards; upright again on landing
    piece.rotation.z = waddle * arc;
  }, easeInOutSine);
}

/**
 * Hop from a to b ONE SQUARE AT A TIME, waddling left-right-left, with a clack
 * on every landing. Long moves hop a little faster, so crossing the board
 * doesn't take forever.
 */
export async function hopAlong(ctx, piece, a, b) {
  const dx = Math.abs(b.x - a.x);
  const dz = Math.abs(b.z - a.z);
  const hops = Math.max(1, Math.round(Math.max(dx, dz)));
  const diagonal = dx > 0.01 && dz > 0.01;
  const duration = Math.max(0.2, 0.29 - 0.012 * hops) * (diagonal ? 1.08 : 1);
  for (let i = 1; i <= hops; i++) {
    const p0 = a.clone().lerp(b, (i - 1) / hops);
    const p1 = a.clone().lerp(b, i / hops);
    await hop(ctx, piece, p0, p1, { height: diagonal ? 0.28 : 0.24, duration, waddle: i % 2 ? 0.07 : -0.07 });
    clack(ctx, piece);
  }
}

/** Slide smoothly from a to b, floating just above the board (the bishop's way of moving). */
export function glide(ctx, piece, a, b, { speed = 2.6, hover = 0.05, lean = 0.12 } = {}) {
  const distance = a.distanceTo(b);
  if (distance < 0.01) return Promise.resolve();
  const duration = 0.2 + distance / speed;
  sound(ctx, 'whoosh', { strength: 0.3, duration });
  return ctx.timeline.tween(duration, (k, t) => {
    const arc = Math.sin(Math.PI * t);
    piece.position.set(lerp(a.x, b.x, k), hover * arc, lerp(a.z, b.z, k));
    piece.rotation.x = -lean * arc;
  }, easeInOutSine);
}

/** A slow, stately walk from a to b: small steps, rocking from side to side. Ends facing the way it walked. */
export async function walk(ctx, piece, a, b, { stepTime = 0.36 } = {}) {
  const steps = Math.max(1, Math.round(a.distanceTo(b)));
  await turnTo(ctx, piece, headingTo(a, b));
  for (let i = 1; i <= steps; i++) {
    const p0 = a.clone().lerp(b, (i - 1) / steps);
    const p1 = a.clone().lerp(b, i / steps);
    const side = i % 2 === 0 ? -1 : 1;
    await ctx.timeline.tween(stepTime, (k, t) => {
      const lift = Math.sin(Math.PI * t);
      piece.position.set(lerp(p0.x, p1.x, k), 0.06 * lift, lerp(p0.z, p1.z, k));
      piece.rotation.z = 0.08 * side * lift; // rock onto one side, then the other
    }, easeInOutSine);
    sound(ctx, 'step', { weight: WEIGHT[piece.userData.type] ?? 0.5 });
  }
}

/** A heavy stone landing: a quick squash, and back upright from any lean. */
export function land(ctx, piece, { amount = 0.07, pitch = 0 } = {}) {
  return ctx.timeline.tween(0.16, (k, t) => {
    setSquash(piece, amount * Math.sin(Math.PI * t));
    piece.rotation.x = pitch * (1 - k);
    piece.rotation.z = 0;
  }, easeOutQuad);
}

/** Turn on the spot to face `heading`, the short way round. */
export function turnTo(ctx, piece, heading) {
  const start = piece.rotation.y;
  const turn = shortestTurn(start, heading);
  if (Math.abs(turn) < 0.01) return Promise.resolve();
  const duration = 0.12 + 0.2 * (Math.abs(turn) / Math.PI); // a half-turn takes 0.32 s
  return ctx.timeline.tween(duration, (k) => {
    piece.rotation.y = start + turn * k;
  }, easeInOutQuad);
}

/** Turn back to face the enemy, the way pieces stand when they are still. */
export function turnHome(ctx, piece) {
  return turnTo(ctx, piece, restingRotation(piece.userData.color));
}

/** Which way to face to travel from a to b. (A piece at rotation.y = 0 faces -z.) */
export function headingTo(a, b) {
  return Math.atan2(-(b.x - a.x), -(b.z - a.z));
}

/** The flat (y = 0) unit vector pointing from a to b. */
export function flatDirection(a, b) {
  const d = b.clone().sub(a).setY(0);
  return d.lengthSq() > 1e-9 ? d.normalize() : d.set(0, 0, -1);
}

/** The point `distance` away from `target`, on the side towards `from` (where an attacker stops). */
export function towards(target, from, distance) {
  return target.clone().addScaledVector(flatDirection(target, from), distance).setY(0);
}

/**
 * Lean a piece so its top tips towards the world direction `dir` by `amount`
 * radians. Leaning is relative to the way the piece faces, so `dir` is first
 * turned into the piece's own frame (undo its rotation.y).
 */
export function leanToward(piece, dir, amount) {
  const yaw = piece.rotation.y;
  const localX = dir.x * Math.cos(yaw) - dir.z * Math.sin(yaw);
  const localZ = dir.x * Math.sin(yaw) + dir.z * Math.cos(yaw);
  piece.rotation.x = amount * localZ; // top towards local -z (forwards) = negative x rotation
  piece.rotation.z = -amount * localX; // top towards local +x = negative z rotation
}

/** Squash a piece by `amount` (0.1 = 10% shorter, a bit wider): the cartoon trick that makes landings feel heavy. */
export function setSquash(piece, amount) {
  piece.scale.set(1 + amount / 2, 1 - amount, 1 + amount / 2);
}

/**
 * How tall a piece is, from its own shape (not from where it stands), so it
 * also works while the piece is tilted. Works for Blender models too.
 */
export function localHeight(piece) {
  let top = 0;
  piece.traverse((obj) => {
    if (!obj.isMesh) return;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    top = Math.max(top, obj.geometry.boundingBox.max.y);
  });
  return top || 1.5;
}
