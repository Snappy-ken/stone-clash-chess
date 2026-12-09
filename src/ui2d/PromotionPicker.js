import { pieceSvg } from './pieceIcons.js';
import { PIECE_NAMES, PROMOTION_CHOICES } from '../game/GameController.js';

/**
 * The Q / R / B / N chooser that pops up on the 2D board when a pawn reaches
 * the last rank. It shows a column of 4 pieces on top of the promotion square
 * (queen closest to the square). Clicking outside or pressing Escape cancels.
 */
export class PromotionPicker {
  #boardEl;
  #overlay = null;
  #onKey = null;

  constructor(boardEl) {
    this.#boardEl = boardEl;
  }

  get isOpen() {
    return this.#overlay !== null;
  }

  /**
   * @param {object} opts
   * @param {'w'|'b'} opts.color   colour of the promoting pawn
   * @param {string} opts.square   the promotion square, e.g. 'e8'
   * @param {boolean} opts.flipped is the board shown from Black's side?
   * @param {(piece: 'q'|'r'|'b'|'n'|null) => void} opts.onPick  null = cancelled
   */
  open({ color, square, flipped, onPick }) {
    this.close();

    const fileIndex = 'abcdefgh'.indexOf(square[0]);
    const rank = Number(square[1]);
    const col = flipped ? 7 - fileIndex : fileIndex;
    const row = flipped ? rank - 1 : 8 - rank; // 0 = top row on screen

    const overlay = document.createElement('div');
    overlay.className = 'promo-overlay';

    const strip = document.createElement('div');
    strip.className = 'promo-strip';
    strip.style.left = `${col * 12.5}%`;
    if (row === 0) strip.style.top = '0';
    else {
      strip.style.bottom = '0';
      strip.classList.add('upward'); // queen at the bottom, next to the square
    }

    const finish = (choice) => {
      this.close();
      onPick(choice);
    };

    for (const piece of PROMOTION_CHOICES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-choice';
      btn.title = `Promote to ${PIECE_NAMES[piece]}`;
      btn.setAttribute('aria-label', btn.title);
      btn.innerHTML = pieceSvg(color, piece);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        finish(piece);
      });
      strip.appendChild(btn);
    }

    overlay.appendChild(strip);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(null);
    });
    this.#onKey = (e) => {
      if (e.key === 'Escape') finish(null);
    };
    document.addEventListener('keydown', this.#onKey);

    this.#boardEl.appendChild(overlay);
    this.#overlay = overlay;
    strip.querySelector('button').focus();
  }

  close() {
    if (!this.#overlay) return;
    this.#overlay.remove();
    this.#overlay = null;
    document.removeEventListener('keydown', this.#onKey);
  }
}
