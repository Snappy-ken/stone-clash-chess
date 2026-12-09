import * as THREE from 'three';
import { squareToWorld, restingRotation } from './coords.js';
import { resetRig } from './rig.js';

const SQUARES = [];
for (const f of 'abcdefgh') for (let r = 1; r <= 8; r++) SQUARES.push(f + r);

/**
 * The 3D pieces on the board, and which square each one stands on.
 *
 * It mirrors the GameController in two layers:
 *   - the BOOKS: a map of square -> piece. beginMove(move) updates the books
 *     for a move in one go, and hands back the pieces involved ("actors").
 *   - the MESHES: where the pieces actually stand. The move animations
 *     (src/cinema/moveAnimations.js) walk the actors from their old squares to
 *     where the books say they belong, then place() them exactly.
 * sync(pieceAt) rebuilds both from the real board - used at start, after
 * Undo / New game, and as a safety net.
 *
 * The same Object3D keeps walking around during a game (it is moved, not
 * re-created), so a piece can be animated from square to square.
 */
export class PieceSet {
  #factory;
  #bySquare = new Map(); // 'e4' -> Object3D (the books)

  /**
   * @param {THREE.Object3D} parent  where to add the pieces (the scene)
   * @param {{ create(type, color): THREE.Object3D, dispose(obj): void }} factory
   */
  constructor(parent, factory) {
    this.#factory = factory;
    this.group = new THREE.Group();
    this.group.name = 'pieces';
    parent.add(this.group);
  }

  /** The 3D piece standing on a square (in the books), or undefined. */
  at(square) {
    return this.#bySquare.get(square);
  }

  /** The first piece in the books for which test(piece) is true (e.g. a king), or undefined. */
  find(test) {
    for (const piece of this.#bySquare.values()) {
      if (test(piece)) return piece;
    }
    return undefined;
  }

  /** Make the 3D board match the real board exactly. `pieceAt(square)` -> { type, color } | null */
  sync(pieceAt) {
    for (const square of SQUARES) {
      const want = pieceAt(square);
      const have = this.#bySquare.get(square);
      if (have && want && have.userData.type === want.type && have.userData.color === want.color) {
        this.place(have, square); // right piece already there: just tidy it up
        continue;
      }
      if (have) {
        this.#bySquare.delete(square);
        this.#dispose(have);
      }
      if (want) this.#add(want.type, want.color, square);
    }
    // Anything else still standing around (say, a captured piece whose exit was cut short) goes.
    const booked = new Set(this.#bySquare.values());
    for (const piece of [...this.group.children]) {
      if (!booked.has(piece)) this.#dispose(piece);
    }
  }

  /**
   * Update the books for one move (a MoveInfo from the GameController), WITHOUT
   * moving any mesh. Returns the pieces involved:
   *   mover     the piece that moves (for a promotion: the pawn, which is then replaced)
   *   victim    the captured piece - already out of the books; remove() it once it has left
   *   rook      castling only: the rook, already booked on its new square
   *   promoted  promotion only: the new piece, booked on the target square and
   *             still invisible until the animation reveals it
   */
  beginMove(move) {
    const mover = this.#bySquare.get(move.from) ?? null;
    this.#bySquare.delete(move.from);

    // The captured piece leaves the books. (For en passant it is NOT on the target square.)
    let victim = null;
    if (move.captured) {
      victim = this.#bySquare.get(move.captured.square) ?? null;
      this.#bySquare.delete(move.captured.square);
    }

    let rook = null;
    if (move.castle) {
      rook = this.#bySquare.get(move.castle.rookFrom) ?? null;
      this.#bySquare.delete(move.castle.rookFrom);
      if (rook) this.#bySquare.set(move.castle.rookTo, rook);
    }

    let promoted = null;
    if (move.promotion) {
      promoted = this.#create(move.promotion, move.color);
      this.place(promoted, move.to);
      promoted.visible = false;
      this.#bySquare.set(move.to, promoted);
    } else if (mover) {
      this.#bySquare.set(move.to, mover);
    }
    return { mover, victim, rook, promoted };
  }

  /** The instant version of a move: books and meshes in one go (no animation). */
  applyMove(move) {
    const { mover, victim, rook, promoted } = this.beginMove(move);
    if (victim) this.remove(victim);
    if (rook) this.place(rook, move.castle.rookTo);
    if (promoted) {
      if (mover) this.remove(mover);
      this.place(promoted, move.to);
    } else if (mover) {
      this.place(mover, move.to);
    }
  }

  /** Stand a piece exactly on a square: upright, facing the enemy, normal size, visible, arms at rest. */
  place(piece, square) {
    squareToWorld(square, piece.position);
    piece.rotation.set(0, restingRotation(piece.userData.color), 0);
    piece.scale.setScalar(1);
    piece.visible = true;
    resetRig(piece); // (a swing cut short by Skip or Undo leaves no arm in the air)
  }

  /** Take a piece off the board for good (a captured piece, or a pawn that was promoted). */
  remove(piece) {
    if (!piece?.parent) return; // already gone
    for (const [square, booked] of this.#bySquare) {
      if (booked === piece) this.#bySquare.delete(square);
    }
    this.#dispose(piece);
  }

  /** True if every square holds the same kind of piece as the real board. */
  matches(pieceAt) {
    return SQUARES.every((square) => {
      const want = pieceAt(square);
      const have = this.#bySquare.get(square);
      if (!want || !have) return !want && !have;
      return have.userData.type === want.type && have.userData.color === want.color;
    });
  }

  // ------------------------------------------------------------ helpers

  #create(type, color) {
    const piece = this.#factory.create(type, color);
    // Euler order 'YXZ': rotation.y turns the piece around, then rotation.x
    // leans it forwards/backwards and rotation.z rocks it sideways - always
    // relative to the way it faces. The animations rely on this.
    piece.rotation.order = 'YXZ';
    this.group.add(piece);
    return piece;
  }

  #add(type, color, square) {
    const piece = this.#create(type, color);
    this.#bySquare.set(square, piece);
    this.place(piece, square);
  }

  #dispose(piece) {
    this.group.remove(piece);
    this.#factory.dispose(piece);
  }
}
