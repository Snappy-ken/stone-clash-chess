import { rigOf } from '../scene3d/rig.js';
import { headingTo } from './motion.js';

/*
 * THE IDLE LIFE - the pieces are alive while they wait.
 *
 * Every piece on the board, every frame, a little:
 *   breathes   it rises and falls (under 1%), each piece in its own rhythm
 *   sways      a slow shift of weight on its base (about a hundredth of a radian)
 *   shifts     its weapon arm moves a little - the weapon stays upright in its
 *              fist - and the dragon's head bobs with its breath
 *   glances    now and then it turns to look round, and back
 *   watches    while a move is played, the pieces near the moving one turn to
 *              watch it - a moment later (they react) and no further than over
 *              their shoulder. The dragons watch with their necks.
 *
 * WHO OWNS WHAT (see ../scene3d/rig.js)
 * The life only ever moves its own layers: a piece's POSE, and the "life"
 * layer inside each joint. The fights swing the joints themselves, and the
 * move animations the piece, so none of them ever overwrites another. The
 * pieces in a move (the mover, its victim, a castling rook, a promoted piece -
 * and a king in check: involve()) fade back to rest in a quarter of a second,
 * so they fight, fall and land exactly as the animations say. Once the move
 * is over, their life fades back in.
 *
 * THE MATHS
 * Each movement is a sine wave - a smooth swing back and forth:
 *   amount * sin(2*PI * time / period + phase)
 * Every piece gets its own periods and phases (from `random`), so no two
 * pieces move in step: a whole board breathing as one would look fake.
 * Everything is multiplied by the piece's WEIGHT (0 = still, 1 = fully alive),
 * which is what fades a piece in and out smoothly.
 * Looking round is not a sine: the piece eases towards where it wants to
 * look - each frame it turns part of the way that is left (see `follow`).
 */

const TAU = Math.PI * 2;
const FADE_OUT = 4; // weight lost per second when the fight needs the piece (still in a quarter of a second)
const FADE_IN = 0.7; // weight gained per second once it is free again (about 1.4 s)
const BREATH = 0.007; // how much taller it gets breathing in (0.7%); wider by a little over half that
const SWAY = 0.012; // radians, side to side (back and forth: a little less)
const ARM = 0.05; // radians
const NECK = 0.04; // radians
const SHIELD = 0.04; // radians
const GLANCE = 0.32; // radians: the furthest a glance of its own goes
const WATCH_LIMIT = 0.6; // radians: over its shoulder, and no further
const WATCH_NEAR = 3; // squares: closer than this to the moving piece, it watches...
const WATCH_FAR = 4.5; // ...further than this, it doesn't care (in between: a little)
const TURN_TIME = 0.25; // seconds: how quickly it turns to look (see `follow`)

/**
 * @param {object} o
 * @param {{ group: THREE.Group }} o.pieces   the PieceSet: its pieces are o.pieces.group.children
 * @param {() => number} [o.random]           0 <= x < 1 (tests pass fixed numbers)
 * @param {boolean} [o.enabled]               false: everyone keeps still (the player asked
 *                                            their computer for less motion)
 */
export function createLife({ pieces, random = Math.random, enabled = true }) {
  const states = new WeakMap(); // piece -> its rhythm and what it is doing (see stateOf)
  let time = 0; // seconds of life so far
  let busy = new Set(); // the fight's pieces: they keep still
  let focus = null; // the piece everyone watches (the one moving; a king in check)
  let focusSince = 0;
  let on = enabled;
  let moving = on; // anything still moving? (see `active`)

  const between = (a, b) => a + (b - a) * random();

  /** A piece's own rhythm (made the first time the life sees it), and what it is doing now. */
  function stateOf(piece) {
    let s = states.get(piece);
    if (!s) {
      s = {
        weight: 0, // a new piece fades in
        breath: [between(3.2, 4.6), between(0, TAU)], // [period, phase]
        sway: [between(5, 8), between(0, TAU), between(0, TAU)],
        arm: [between(4.5, 7), between(0, TAU)],
        react: between(0.15, 0.5), // how long it takes to notice a move
        look: 0, // where it looks now (radians from straight ahead; + is to its left)
        glance: 0, // where its own glance wants to look
        nextGlance: time + between(2, 9),
        glanceEnds: 0,
      };
      states.set(piece, s);
    }
    return s;
  }

  /** amount * sin(2*PI * time / period + phase): a smooth swing back and forth. */
  const wave = (amount, period, phase) => amount * Math.sin((TAU * time) / period + phase);

  /** Where a piece wants to look: at the focus if it is near, or wherever its own glance says. */
  function lookTarget(piece, s) {
    if (time >= s.nextGlance) {
      s.glance = (random() < 0.5 ? -1 : 1) * between(0.12, GLANCE);
      s.glanceEnds = time + between(1.2, 2.8);
      s.nextGlance = s.glanceEnds + between(4, 11);
    }
    if (time >= s.glanceEnds) s.glance = 0;
    if (!focus?.visible || focus === piece || time - focusSince < s.react) return s.glance;
    const distance = Math.hypot(focus.position.x - piece.position.x, focus.position.z - piece.position.z);
    const interest = Math.min(1, Math.max(0, (WATCH_FAR - distance) / (WATCH_FAR - WATCH_NEAR)));
    if (interest === 0 || distance < 0.3) return s.glance;
    // The angle from straight ahead to the focus, the short way round (-PI ... PI)...
    const turn = headingTo(piece.position, focus.position) - piece.rotation.y;
    const toward = Math.atan2(Math.sin(turn), Math.cos(turn));
    // ...but no further than over its shoulder.
    return interest * Math.max(-WATCH_LIMIT, Math.min(WATCH_LIMIT, toward));
  }

  /**
   * Ease `from` towards `to`: each frame, turn the same share of the way that is
   * left. That share, 1 - e^(-dt / TURN_TIME), is what makes it smooth whatever
   * the frame rate: after TURN_TIME seconds, about 63% of the turn is done; after
   * three times that, 95%. It starts briskly and slows down as it arrives.
   */
  const follow = (from, to, dt) => from + (to - from) * (1 - Math.exp(-dt / TURN_TIME));

  function animate(piece, dt) {
    const rig = rigOf(piece);
    if (!rig) return; // (a plain mesh: nothing to move)
    const s = stateOf(piece);
    const wanted = on && !busy.has(piece) ? 1 : 0;
    s.weight = wanted > s.weight ? Math.min(wanted, s.weight + FADE_IN * dt) : Math.max(wanted, s.weight - FADE_OUT * dt);
    s.look = follow(s.look, busy.has(piece) ? 0 : lookTarget(piece, s), dt);
    if (s.weight > 0) moving = true;
    const w = s.weight;
    const { pose, idle } = rig;

    // Breathing: taller and a little wider breathing in.
    const breath = wave(BREATH, s.breath[0], s.breath[1]) * w;
    pose.scale.set(1 + breath * 0.55, 1 + breath, 1 + breath * 0.55);
    // Swaying on its base - and turning to look, unless it has a neck to look with.
    pose.rotation.z = wave(SWAY, s.sway[0], s.sway[1]) * w;
    pose.rotation.x = wave(SWAY * 0.6, s.sway[0] * 1.37, s.sway[2]) * w;
    pose.rotation.y = idle.neck ? 0 : s.look * w;

    // The joints' life layers.
    if (idle.arm) idle.arm.rotation.x = wave(ARM, s.arm[0], s.arm[1]) * w;
    if (idle.weapon) idle.weapon.rotation.x = -0.8 * (idle.arm?.rotation.x ?? 0); // (keeps the weapon upright)
    if (idle.shield) idle.shield.rotation.x = wave(SHIELD, s.arm[0] * 1.21, s.arm[1] + 2) * w;
    if (idle.neck) {
      idle.neck.rotation.x = wave(NECK, s.breath[0], s.breath[1] + 0.6) * w; // the head bobs as it breathes
      idle.neck.rotation.y = s.look * w;
    }
  }

  return {
    /** Every frame. */
    update(dt) {
      dt = Math.min(dt, 0.1); // (after a pause - a hidden tab - carry on gently, don't leap)
      time += dt;
      moving = on;
      for (const piece of pieces.group.children) if (piece.visible) animate(piece, dt);
    },

    /** A move begins: `actors` are the fight's from now on; everyone else watches `focus` (the mover). */
    beginMove(actors, focusOn) {
      busy = new Set(actors.filter(Boolean));
      focus = focusOn ?? null;
      focusSince = time;
    },

    /** One more piece is the centre of attention (the king in check): it keeps still, and the others look at it. */
    involve(piece) {
      if (!piece) return;
      busy.add(piece);
      focus = piece;
      focusSince = time;
    },

    /** The move is over: everyone is free again. */
    endMove() {
      busy = new Set();
      focus = null;
    },

    /** Off: everyone settles back to rest and keeps still. (On: they come back to life.) */
    setEnabled(value) {
      on = Boolean(value);
      if (on) moving = true;
    },

    /** Is anything moving? (If not, the shadows needn't be redrawn.) */
    get active() {
      return moving;
    },
  };
}
