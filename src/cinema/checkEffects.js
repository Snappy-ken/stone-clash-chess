import * as THREE from 'three';
import { PLAY_SIZE, FRAME_OUTER } from '../scene3d/coords.js';
import { linear, easeOutQuad } from './easing.js';
import { flatDirection, localHeight, sound, directorOf } from './motion.js';
import { restingPose, pointsOf } from './restingPose.js';
import { cheer, bow, bowNow, crowdDelay } from './gestures.js';

/*
 * Check and checkmate, played after the move that gave them.
 *
 *   check      the king shakes and flares red, a "Check!" banner, a gong.
 *              A soft red glow stays on the king until the next move.
 *   checkmate  the king trembles, topples over in slow motion, crumbles to
 *              rubble; the winners cheer, the losers bow - then the victory screen.
 *
 * The banner and the victory screen are HTML (src/ui2d/overlays.js): the 3D
 * view only says when, through ctx.emit('check' / 'checkmate').
 */

export const CHECK_RED = 0xff2a14;
const CHECK_GLOW = 0.55; // the soft glow that stays while the king is in check

const ROOM = 0.7; // how far other pieces must be from the line the king falls along
const SQUARES_EDGE = PLAY_SIZE / 2; // past this, the crown lands on the carved frame: fine, but the squares are better
const FRAME_EDGE = FRAME_OUTER / 2 - 0.15; // past this, it would hang over the edge of the board: never

const enemyOf = (color) => (color === 'w' ? 'b' : 'w');
const kingOf = (ctx, color) => ctx.pieces.find((p) => p.userData.type === 'k' && p.userData.color === color);

/** Keep a king glowing softly red (it is in check). */
export function showCheckGlow(ctx, king) {
  if (!king) return;
  ctx.effects.setGlow(king, CHECK_RED, CHECK_GLOW);
  (ctx.state ??= {}).checkedKing = king;
}

/** The check is over (a move was made, or Undo): stop the glow. */
export function clearCheckGlow(ctx) {
  const king = ctx.state?.checkedKing;
  if (!king) return;
  ctx.effects.setGlow(king, CHECK_RED, 0);
  ctx.state.checkedKing = null;
}

/**
 * A game that ended in checkmate, shown again from scratch (the page was
 * reloaded, or the 3D view was rebuilt for new graphics): the beaten king
 * crumbled to rubble, so it stays gone. Like at the end of playCheckmate, it
 * is only hidden - still in the books - so the 3D board still "matches" the
 * real one, and Undo simply stands it up again (PieceSet.place shows it).
 *
 * @param {import('../scene3d/PieceSet.js').PieceSet} pieces
 * @param {object} status  controller.status()
 */
export function hideBeatenKing(pieces, status) {
  if (!status.over || status.result?.reason !== 'checkmate') return;
  const king = pieces.at(status.checkSquare); // (in checkmate, the beaten king is the one in check)
  if (king) king.visible = false;
}

/** Check: the king shakes and flares red - then keeps a soft glow. */
export async function playCheck(ctx, move) {
  const king = kingOf(ctx, enemyOf(move.color));
  if (!king) return;
  ctx.life?.involve(king); // (it keeps still while it trembles, and the others turn to look)
  sound(ctx, 'gong', { important: true });
  ctx.emit?.('check', { color: king.userData.color });
  const x = king.position.x;
  try {
    await ctx.timeline.tween(0.9, (k, t) => {
      const fade = (1 - t) ** 1.5;
      king.rotation.z = 0.08 * Math.sin(t * 46) * fade; // a fast tremble that dies away
      king.position.x = x + 0.03 * Math.sin(t * 61) * fade;
      ctx.effects.setGlow(king, CHECK_RED, CHECK_GLOW + 1.7 * Math.sin(Math.PI * Math.min(1, t * 1.4)));
    }, linear);
  } finally {
    king.rotation.z = 0;
    king.position.x = x;
  }
  showCheckGlow(ctx, king);
}

/** Checkmate: the beaten king trembles, topples over in slow motion and crumbles. Then: victory. */
export async function playCheckmate(ctx, move) {
  const { timeline, effects } = ctx;
  const king = kingOf(ctx, enemyOf(move.color));
  if (!king) return;
  ctx.life?.involve(king); // it falls exactly as worked out below: no breathing - and everyone watches it fall
  const director = directorOf(ctx);
  const mover = ctx.pieces.at(move.to);

  // Which way it will fall: away from the piece that beat it - if there is room.
  const base = king.position.clone().setY(0);
  const length = reachOf(king) + localHeight(king); // lying down, its crown reaches about this far from where it stood
  const away = chooseFall({
    base,
    length,
    preferred: mover ? flatDirection(mover.position, base) : new THREE.Vector3(0, 0, king.userData.color === 'w' ? 1 : -1),
    obstacles: ctx.pieces.group.children.filter((p) => p !== king && p.visible).map((p) => ({ x: p.position.x, z: p.position.z })),
  });
  // Film the fall from the side: frame the king and the spot where its crown will land.
  director.closeUp(base, base.clone().addScaledVector(away, length * 0.9), [king]);
  sound(ctx, 'gong'); // (dropped when skipped: the victory sound plays at once instead)

  // 1. It trembles, flaring red...
  await timeline.tween(0.7, (k, t) => {
    king.rotation.z = 0.06 * Math.sin(t * 50) * (1 - t);
    effects.setGlow(king, CHECK_RED, 0.5 + 1.5 * Math.sin(Math.PI * t));
  }, linear);
  king.rotation.z = 0;

  // 2. ...and topples over.
  await topple(ctx, king, away);
  sound(ctx, 'clack', { weight: 1 });
  effects.shake(0.12);
  const head = king.position.clone().addScaledVector(away, 0.9).setY(0);
  const dust = effects.puff(head, king.userData.color, 0.8);
  await timeline.wait(0.35);

  // 3. It crumbles to rubble.
  effects.setGlow(king, CHECK_RED, 0);
  sound(ctx, 'crumble');
  const rubble = effects.shatter(king, { crumble: true }); // (hidden, but still in the books - so the
  // 3D board still "matches" the real one, and Undo simply stands it up again)
  const moreDust = effects.puff(king.position.clone().setY(0), king.userData.color, 1.2);
  await timeline.wait(0.9);

  // 4. Back to the wide view: the fanfare, the winners cheer and the losers bow...
  director.returnToWide(1.2);
  sound(ctx, 'victory', { important: true });
  await Promise.all([rubble, dust, moreDust, playVictory(ctx, move.color)]);

  // 5. ...and then the victory screen.
  ctx.emit?.('checkmate', { winner: move.color });
}

/**
 * The end of the game: every winner raises its weapon and cheers, every loser
 * bows its head - each starting a moment apart (crowdDelay), like a crowd. The
 * winners end at rest; the losers stay bowed until Undo or New game.
 */
function playVictory(ctx, winner) {
  const standing = ctx.pieces.group.children.filter((p) => p.visible);
  return Promise.all(
    standing.map((p) => (p.userData.color === winner ? cheer(ctx, p, crowdDelay(p)) : bow(ctx, p, crowdDelay(p) / 2))),
  );
}

/**
 * A game that ended in checkmate, shown again from scratch (like
 * hideBeatenKing below): the losers are bowed at once, as they were left.
 *
 * @param {import('../scene3d/PieceSet.js').PieceSet} pieces
 * @param {object} status  controller.status()
 */
export function bowBeaten(pieces, status) {
  if (!status.over || status.result?.reason !== 'checkmate') return;
  const loser = status.result.winner === 'w' ? 'b' : 'w';
  for (const p of pieces.group.children) {
    if (p.userData.color === loser && p.userData.type !== 'k') bowNow(p);
  }
}

/**
 * Which way should a beaten king fall? Ideally straight away from the piece
 * that beat it (`preferred`) - but not onto another piece, and not off the
 * board. Like the camera's close-up spots, each of 16 directions (plus the
 * preferred one) gets a score - lower is better - and the best one wins.
 *
 * @param {object} o
 * @param {THREE.Vector3} o.base       where the king stands
 * @param {number} o.length            how far from `base` its crown will land
 * @param {THREE.Vector3} o.preferred  flat unit vector: away from the attacker
 * @param {{ x: number, z: number }[]} o.obstacles  the other pieces
 * @returns {THREE.Vector3} a flat unit vector
 */
export function chooseFall({ base, length, preferred, obstacles }) {
  const candidates = [preferred.clone()];
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    candidates.push(new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)));
  }
  let best = null;
  for (const dir of candidates) {
    let score = 1 - dir.dot(preferred); // 0 = straight away from the attacker ... 2 = towards it
    for (const o of obstacles) {
      // How close is this piece to the line the king's body will lie along?
      const rel = new THREE.Vector3(o.x - base.x, 0, o.z - base.z);
      const along = THREE.MathUtils.clamp(rel.dot(dir), 0.3, length);
      const gap = rel.addScaledVector(dir, -along).length();
      if (gap < ROOM) score += 5 + 10 * (ROOM - gap); // it would fall onto that piece
    }
    const crown = base.clone().addScaledVector(dir, length);
    const reach = Math.max(Math.abs(crown.x), Math.abs(crown.z)); // how far out the crown lands
    if (reach > SQUARES_EDGE) score += reach - SQUARES_EDGE; // on the frame
    if (reach > FRAME_EDGE) score += 5 + 20 * (reach - FRAME_EDGE); // off the board altogether
    if (!best || score < best.score) best = { score, dir };
  }
  return best.dir;
}

/** How far a piece reaches out from its centre, seen from above (its widest part - usually its plinth). */
function reachOf(piece) {
  const points = pointsOf(piece);
  let reach = 0;
  for (let i = 0; i < points.length; i += 3) reach = Math.max(reach, Math.hypot(points[i], points[i + 2]));
  return reach;
}

/**
 * Tip a piece over, falling towards `away` (flat unit vector) - slowly, like
 * slow motion, speeding up as it goes. How it falls is worked out from its own
 * shape (see restingPose.js): the edge it tips over, how far it turns before it
 * lies still, and how high to hold it at each moment so that it rolls onto
 * its side touching the board - never sinking into it, never floating above.
 */
async function topple(ctx, piece, away) {
  const base = piece.position.clone();
  const pose = restingPose(pointsOf(piece), away);
  const pivot = base.clone().addScaledVector(away, pose.pivot); // the edge it tips over
  // The axis to turn around: lying flat, at right angles to the fall. (up x away:
  // turning around it tips the top of the piece towards `away`.)
  const axis = new THREE.Vector3(0, 1, 0).cross(away).normalize();
  const start = piece.quaternion.clone();
  const turn = new THREE.Quaternion();
  const FLAT = pose.tilt;
  const lean = (angle) => {
    turn.setFromAxisAngle(axis, angle);
    piece.quaternion.copy(turn).multiply(start);
    piece.position.copy(base).sub(pivot).applyQuaternion(turn).add(pivot); // swing round the pivot...
    piece.position.y += pose.liftAt(angle); // ...and roll on over the next edge once it gets there
  };
  sound(ctx, 'whoosh', { strength: 0.35, duration: 1.4 });
  await ctx.timeline.tween(1.9, (k, t) => lean(FLAT * t ** 2.4), linear);
  // A small bounce as it hits the board.
  await ctx.timeline.tween(0.22, (k, t) => lean(FLAT - 0.06 * Math.sin(Math.PI * t)), easeOutQuad);
}
