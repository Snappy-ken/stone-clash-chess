import * as THREE from 'three';
import { squareToWorld } from '../scene3d/coords.js';
import { MIN_POLAR, MAX_POLAR } from '../scene3d/cameraViews.js';
import { TORCH_SPOTS } from '../scene3d/lights.js';
import { easeInOutCubic, easeOutCubic, linear, lerp, shortestTurn } from './easing.js';
import { localHeight } from './motion.js';

/*
 * THE CAMERA DIRECTOR
 *
 * Between moves the camera belongs to the player (orbit and zoom). When a move
 * plays, the director borrows it (stage.takeCamera) and films the move:
 *
 *   every move   a smooth glide that frames the moving piece and its target
 *   a capture    a CUT to a low, dramatic close-up beside the fight, slow
 *                motion at the moment of impact...
 *   at the end   ...and a glide back to the view the player had before the
 *                move. Then the camera is handed back.
 *
 * Camera moves are tweens on the same timeline as the pieces, so Skip and the
 * speed setting apply to them too. Each new camera move gets a number
 * (#version); an older glide that is still running sees the number has
 * changed and stops moving the camera - the newest move always wins.
 *
 * The close-up never clips through a piece or goes under the board: it is
 * chosen from a set of candidate spots (chooseCloseUp), and spots inside or
 * right next to a piece - or with a piece blocking the view of the action -
 * lose.
 */

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Pick the close-up camera spot for a fight between `attacker` and `victim`
 * (positions on the board).
 *
 * @param {object} o
 * @param {THREE.Vector3} o.attacker
 * @param {THREE.Vector3} o.victim
 * @param {{ x, z, radius, height }[]} o.obstacles  everything else on and around the board
 * @param {THREE.Vector3} [o.from]  where the camera is now (we try to stay on that side)
 * @returns {{ position: THREE.Vector3, target: THREE.Vector3 } | null}  null if no spot is clear
 */
export function chooseCloseUp({ attacker, victim, obstacles, from = null }) {
  const mid = attacker.clone().add(victim).multiplyScalar(0.5).setY(0);
  const axis = victim.clone().sub(attacker).setY(0);
  if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
  axis.normalize();
  const sideways = new THREE.Vector3(-axis.z, 0, axis.x); // at right angles to the line of the fight
  const look = mid.clone().setY(0.55); // about half-way up the fighters
  // What must be in clear view: the middle of the action, and each end of it low down.
  const sights = [look, attacker.clone().setY(0.4), victim.clone().setY(0.4)];
  // Film from the same side of the fight as the camera is now: jumping across
  // the line of action makes it hard to tell which way the pieces are going.
  const preferred = from ? Math.sign(from.clone().sub(mid).dot(sideways)) || 1 : 1;

  let best = null;
  for (const side of [1, -1]) {
    for (const degrees of [0, 25, -25, 50, -50]) {
      for (const distance of [4.2, 3.4, 5]) {
        for (const height of [1.3, 0.95, 1.9]) {
          const dir = sideways.clone().multiplyScalar(side).applyAxisAngle(UP, THREE.MathUtils.degToRad(degrees));
          const position = mid.clone().addScaledVector(dir, distance).setY(height);
          if (Math.abs(position.x) > 8.5 || Math.abs(position.z) > 8.5) continue; // stay well inside the hall

          let score = 0;
          let inside = false;
          for (const o of obstacles) {
            const d = Math.hypot(position.x - o.x, position.z - o.z);
            if (d < o.radius + 0.45 && position.y < o.height + 0.35) {
              inside = true; // in (or touching) a piece: never
              break;
            }
            for (const sight of sights) score += blocking(position, sight, o);
          }
          if (inside) continue;
          if (side !== preferred) score += 3;
          // Small preferences: side-on, middle distance, middle height.
          score += Math.abs(degrees) / 50 + Math.abs(distance - 4.2) * 0.8 + Math.abs(height - 1.3) * 0.6;
          if (!best || score < best.score) best = { score, position, target: look.clone() };
        }
      }
    }
  }
  return best && { position: best.position, target: best.target };
}

/** How badly obstacle `o` blocks the view from `eye` to `look`: 0 = not at all. */
function blocking(eye, look, o) {
  // Seen from above, find the point of the sight line closest to the obstacle.
  const dx = look.x - eye.x;
  const dz = look.z - eye.z;
  const len2 = dx * dx + dz * dz;
  const s = len2 > 0 ? THREE.MathUtils.clamp(((o.x - eye.x) * dx + (o.z - eye.z) * dz) / len2, 0, 1) : 0;
  const d = Math.hypot(o.x - (eye.x + dx * s), o.z - (eye.z + dz * s));
  const lineHeight = eye.y + (look.y - eye.y) * s; // how high the sight line is there
  if (lineHeight > o.height + 0.05) return 0; // the view passes over it
  if (d < o.radius) return 10; // straight through it
  if (d < o.radius + 0.35) return 2; // grazes it
  return 0;
}

/**
 * A view that frames a move from `from` to `to` (board positions): the same
 * viewing angle as `current`, nudged towards the action (`pull`) and a little
 * closer (`zoom`).
 */
export function framingView(current, from, to, { pull = 0.35, zoom = 0.88 } = {}) {
  const action = from.clone().add(to).multiplyScalar(0.5).setY(0.3);
  const target = current.target.clone().lerp(action, pull);
  const offset = new THREE.Spherical().setFromVector3(current.position.clone().sub(current.target));
  offset.radius = THREE.MathUtils.clamp(offset.radius * zoom, 6.5, 18);
  offset.phi = THREE.MathUtils.clamp(offset.phi, MIN_POLAR, MAX_POLAR);
  return { position: new THREE.Vector3().setFromSpherical(offset).add(target), target };
}

/**
 * Part-way (t = 0 ... 1) along a glide from view `a` to view `b`. The camera
 * moves around its (moving) target in spherical coordinates, so it swings
 * round smoothly instead of cutting straight through the scene.
 * `riseFirst`: climb early and turn late - used when leaving a low close-up,
 * so the camera rises clear of the pieces before it sweeps round.
 */
export function glideView(a, b, t, { riseFirst = false } = {}) {
  const e = easeInOutCubic(t);
  const target = a.target.clone().lerp(b.target, e);
  const sa = new THREE.Spherical().setFromVector3(a.position.clone().sub(a.target));
  const sb = new THREE.Spherical().setFromVector3(b.position.clone().sub(b.target));
  const ePhi = riseFirst ? easeOutCubic(Math.min(1, t * 1.6)) : e;
  const eTurn = riseFirst ? easeInOutCubic(Math.max(0, (t - 0.2) / 0.8)) : e;
  const s = new THREE.Spherical(
    lerp(sa.radius, sb.radius, e),
    lerp(sa.phi, sb.phi, ePhi),
    sa.theta + shortestTurn(sa.theta, sb.theta) * eTurn,
  );
  return { position: new THREE.Vector3().setFromSpherical(s).add(target), target };
}

export class CameraDirector {
  /** The "Cinematic camera" setting. Off: the camera stays with the player. */
  enabled = true;

  #stage;
  #timeline;
  #pieces;
  #shot = null; // the stage's shot while this move has the camera
  #saved = null; // the player's view from before the move: { position, target }
  #version = 0; // bumped by every camera move; older glides stop writing
  #returning = null; // the glide back, once it has started

  /**
   * @param {object} o
   * @param {import('../scene3d/Stage3D.js').Stage3D} o.stage
   * @param {import('./Timeline.js').Timeline} o.timeline
   * @param {import('../scene3d/PieceSet.js').PieceSet} o.pieces  (to keep the close-ups clear of them)
   */
  constructor({ stage, timeline, pieces }) {
    this.#stage = stage;
    this.#timeline = timeline;
    this.#pieces = pieces;
  }

  /** True while the director is filming (it has the camera). */
  get active() {
    return Boolean(this.#shot?.active);
  }

  /** A move starts: borrow the camera (if the cinematic camera is on and the camera is free). */
  beginMove() {
    this.#returning = null;
    if (!this.enabled || this.active) return;
    this.#shot = this.#stage.takeCamera();
    if (this.#shot) this.#saved = this.#view();
  }

  /** Glide to frame a move from one square to another. */
  frame(from, to, options = {}) {
    if (!this.active) return Promise.resolve();
    const view = framingView(this.#view(), squareToWorld(from), squareToWorld(to), options);
    return this.#glide(view, options.duration ?? 0.7);
  }

  /** CUT to a low close-up beside a fight. `exclude`: the fighters (they may stand close to the camera's line). */
  closeUp(attackerPos, victimPos, exclude = []) {
    if (!this.active) return false;
    const view = chooseCloseUp({
      attacker: attackerPos.clone().setY(0),
      victim: victimPos.clone().setY(0),
      obstacles: this.#obstacles(exclude),
      from: this.#shot.position,
    });
    if (!view) return false; // nowhere clear to put the camera: keep the current view
    this.#version++; // stops any glide in progress
    this.#set(view);
    return true;
  }

  /** The blow lands: a moment of slow motion. */
  impact() {
    if (this.active) this.#timeline.slowMotion(0.28, 0.6);
  }

  /** Glide back to the view the player had before the move. */
  returnToWide(duration = 0.9) {
    if (!this.active) return Promise.resolve();
    this.#returning = this.#glide(this.#saved, duration, { riseFirst: true });
    return this.#returning;
  }

  /** The move is over: finish gliding back, then hand the camera back to the player. */
  async endMove() {
    if (this.active) await (this.#returning ?? this.returnToWide());
    this.#release();
  }

  /** Something went wrong mid-move: put the player's view back at once. */
  abort() {
    if (this.active && this.#saved) {
      this.#version++;
      this.#set(this.#saved);
    }
    this.#release();
  }

  #glide(to, duration, options) {
    const from = this.#view();
    const version = ++this.#version;
    const glide = this.#timeline.tween(duration, (k, t) => {
      if (version !== this.#version || !this.active) return; // a newer camera move took over
      this.#set(glideView(from, to, t, options));
    }, linear);
    return glide.catch(() => {}); // a camera glide must never break the move
  }

  #view() {
    return { position: this.#shot.position.clone(), target: this.#shot.target.clone() };
  }

  #set(view) {
    this.#shot.position.copy(view.position);
    this.#shot.target.copy(view.target);
  }

  #release() {
    if (this.#shot) this.#stage.releaseCamera(this.#shot);
    this.#shot = null;
    this.#saved = null;
    this.#returning = null;
  }

  /** Every visible piece (except the fighters) and the braziers, as round obstacles. */
  #obstacles(exclude) {
    const list = [];
    for (const piece of this.#pieces.group.children) {
      if (!piece.visible || exclude.includes(piece)) continue;
      list.push({ x: piece.position.x, z: piece.position.z, radius: 0.38, height: piece.position.y + localHeight(piece) });
    }
    for (const [x, z] of TORCH_SPOTS) list.push({ x, z, radius: 0.55, height: 1.3 });
    return list;
  }
}
