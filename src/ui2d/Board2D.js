import { pieceSvg } from './pieceIcons.js';
import { PromotionPicker } from './PromotionPicker.js';
import { PIECE_NAMES, COLOR_NAMES } from '../game/GameController.js';

const FILES = 'abcdefgh';
const DRAG_THRESHOLD_PX = 5; // move the pointer this far before a press becomes a drag

/**
 * The 2D board - the main way to make moves.
 *
 * Two ways to move a piece:
 *   1. Click a piece, then click one of the highlighted squares.
 *   2. Drag a piece and drop it on a highlighted square.
 * Both end up in #attemptMove(), which calls controller.tryMove().
 *
 * The board never changes the game itself. It redraws whenever the controller
 * emits 'change' - so voice / typed moves show up here automatically.
 */
export class Board2D {
  #el;
  #controller;
  #picker;
  #squares = new Map(); // 'e4' -> the square's <div>
  #drawn = new Map(); // 'e4' -> 'wn' (what is currently drawn there, to skip needless redraws)
  #selected = null; // square of the selected piece, or null
  #targets = new Map(); // legal destination squares of the selected piece -> move
  #drag = null; // info about the current press / drag
  #ghost = null; // the floating piece that follows the pointer while dragging
  #locked = false;
  #mySide; // online play: the side this screen plays ('w' / 'b'), null = watching; undefined = both (local play)

  constructor(el, controller, { flipped = false } = {}) {
    this.#el = el;
    this.#controller = controller;
    this.flipped = flipped;
    this.#picker = new PromotionPicker(el);

    this.#el.classList.add('board2d');
    this.#el.setAttribute('role', 'grid');
    this.#el.setAttribute('aria-label', 'Chess board');
    this.#buildSquares();
    this.#layout();
    this.#bindPointer();

    controller.on('change', () => {
      this.#picker.close();
      this.#clearSelection();
      this.render();
    });
    // While the 3D view plays a move, the controller locks input - so does the board.
    controller.on('lock', ({ locked }) => this.setLocked(locked));
    this.#locked = controller.inputLocked;
    this.render();
  }

  /** Show the board from Black's side (true) or White's side (false). */
  setFlipped(flipped) {
    this.flipped = flipped;
    this.#picker.close();
    this.#layout();
    this.render();
  }

  /**
   * Online play: only let this screen pick up its own pieces, and only on its turn.
   * side = 'w' | 'b', null to only watch, undefined for local play (both sides).
   */
  setMySide(side) {
    this.#mySide = side;
    this.#clearSelection();
    this.render();
  }

  /** May this screen move right now (as far as whose turn it is)? */
  #myTurn() {
    return this.#mySide === undefined || this.#mySide === this.#controller.turn;
  }

  /** While locked (a move is playing in 3D), the board ignores input. */
  setLocked(locked) {
    this.#locked = locked;
    if (locked) {
      this.#cancelDrag();
      this.#clearSelection();
    }
    this.render();
  }

  // ---------------------------------------------------------------- drawing

  #buildSquares() {
    for (let rank = 8; rank >= 1; rank--) {
      for (const file of FILES) {
        const name = file + rank;
        const el = document.createElement('div');
        // a1 is dark, h1 is light ("light on the right").
        const isLight = (FILES.indexOf(file) + rank) % 2 === 0;
        el.className = `sq ${isLight ? 'light' : 'dark'}`;
        el.dataset.square = name;
        el.setAttribute('role', 'gridcell');
        el.innerHTML = '<span class="coord rank"></span><span class="coord file"></span><div class="piece"></div>';
        this.#squares.set(name, el);
      }
    }
  }

  /** Put the 64 squares in screen order (depends on flipped) and set the a-h / 1-8 labels. */
  #layout() {
    let i = 0;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++, i++) {
        const file = this.flipped ? FILES[7 - col] : FILES[col];
        const rank = this.flipped ? row + 1 : 8 - row;
        const el = this.#squares.get(file + rank);
        el.querySelector('.coord.rank').textContent = col === 0 ? String(rank) : '';
        el.querySelector('.coord.file').textContent = row === 7 ? file : '';
        this.#el.appendChild(el); // appending an existing node MOVES it - so this reorders the grid
      }
    }
  }

  render() {
    const status = this.#controller.status();
    const last = status.lastMove;
    const canMove = !status.over && !this.#locked && this.#myTurn();

    for (const [sq, el] of this.#squares) {
      const piece = this.#controller.pieceAt(sq);
      const key = piece ? piece.color + piece.type : '';
      if (this.#drawn.get(sq) !== key) {
        el.querySelector('.piece').innerHTML = piece ? pieceSvg(piece.color, piece.type) : '';
        el.setAttribute('aria-label', piece ? `${sq}, ${COLOR_NAMES[piece.color]} ${PIECE_NAMES[piece.type]}` : sq);
        this.#drawn.set(sq, key);
      }
      const target = this.#targets.get(sq);
      el.classList.toggle('last-move', !!last && (sq === last.from || sq === last.to));
      el.classList.toggle('in-check', sq === status.checkSquare);
      el.classList.toggle('selected', sq === this.#selected);
      el.classList.toggle('target', !!target);
      el.classList.toggle('capture', !!target?.isCapture);
      el.classList.toggle('movable', canMove && piece?.color === status.turn);
    }
    this.#el.classList.toggle('locked', !canMove);
  }

  // ---------------------------------------------------------------- selecting & moving

  #select(square) {
    this.#selected = square;
    // A promotion has 4 legal moves to the same square (=Q, =R, =B, =N); the Map keeps one per square.
    this.#targets = new Map(this.#controller.legalMovesFrom(square).map((m) => [m.to, m]));
    this.render();
  }

  #clearSelection() {
    this.#selected = null;
    this.#targets = new Map();
  }

  #attemptMove(from, to) {
    if (this.#controller.needsPromotion(from, to)) {
      const color = this.#controller.pieceAt(from).color;
      this.#picker.open({
        color,
        square: to,
        flipped: this.flipped,
        onPick: (piece) => {
          if (piece) this.#controller.tryMove({ from, to, promotion: piece });
          this.#clearSelection();
          this.render();
        },
      });
      return;
    }
    const result = this.#controller.tryMove({ from, to });
    if (!result.ok) {
      // Shouldn't happen (we only allow highlighted squares), but stay safe.
      this.#clearSelection();
      this.render();
    }
  }

  // ---------------------------------------------------------------- pointer input (mouse, pen, touch)

  #squareAt(x, y) {
    return document.elementFromPoint(x, y)?.closest('[data-square]')?.dataset.square ?? null;
  }

  #bindPointer() {
    const el = this.#el;

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.#locked || this.#picker.isOpen) return;
      if (this.#controller.isGameOver()) return;
      const sq = e.target.closest('[data-square]')?.dataset.square;
      if (!sq) return;

      // Clicking a highlighted square while a piece is selected = make the move.
      if (this.#selected && this.#targets.has(sq)) {
        e.preventDefault();
        this.#attemptMove(this.#selected, sq);
        return;
      }

      const piece = this.#controller.pieceAt(sq);
      if (piece && piece.color === this.#controller.turn && this.#myTurn()) {
        e.preventDefault();
        const wasSelected = this.#selected === sq;
        this.#select(sq);
        this.#drag = { from: sq, x: e.clientX, y: e.clientY, active: false, wasSelected, pointerId: e.pointerId };
        el.setPointerCapture(e.pointerId); // keep getting pointer events even outside the board
      } else {
        this.#clearSelection();
        this.render();
      }
    });

    el.addEventListener('pointermove', (e) => {
      const drag = this.#drag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_THRESHOLD_PX) return;
        drag.active = true;
        this.#startGhost(drag.from);
      }
      this.#moveGhost(e.clientX, e.clientY);
      const over = this.#squareAt(e.clientX, e.clientY);
      for (const [sq, sqEl] of this.#squares) sqEl.classList.toggle('drag-over', sq === over && this.#targets.has(sq));
    });

    el.addEventListener('pointerup', (e) => {
      const drag = this.#drag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      this.#cancelDrag();
      if (drag.active) {
        const to = this.#squareAt(e.clientX, e.clientY);
        if (to && to !== drag.from && this.#targets.has(to)) {
          this.#attemptMove(drag.from, to);
        } else if (to !== drag.from) {
          this.#clearSelection(); // dropped somewhere illegal: the piece snaps back
          this.render();
        }
      } else if (drag.wasSelected) {
        this.#clearSelection(); // clicking the selected piece again un-selects it
        this.render();
      }
    });

    el.addEventListener('pointercancel', () => this.#cancelDrag());
  }

  #startGhost(square) {
    const sqEl = this.#squares.get(square);
    const size = sqEl.getBoundingClientRect().width;
    this.#ghost = document.createElement('div');
    this.#ghost.className = 'drag-ghost';
    this.#ghost.style.width = this.#ghost.style.height = `${size}px`;
    this.#ghost.innerHTML = sqEl.querySelector('.piece').innerHTML;
    document.body.appendChild(this.#ghost);
    sqEl.classList.add('drag-from');
  }

  #moveGhost(x, y) {
    if (this.#ghost) this.#ghost.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(1.12)`;
  }

  #cancelDrag() {
    if (this.#drag && this.#el.hasPointerCapture?.(this.#drag.pointerId)) {
      this.#el.releasePointerCapture(this.#drag.pointerId);
    }
    this.#drag = null;
    this.#ghost?.remove();
    this.#ghost = null;
    for (const sqEl of this.#squares.values()) sqEl.classList.remove('drag-from', 'drag-over');
  }
}
