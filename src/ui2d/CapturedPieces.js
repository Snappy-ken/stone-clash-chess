import { pieceSvg } from './pieceIcons.js';
import { PIECE_NAMES } from '../game/GameController.js';

const ORDER = { q: 0, r: 1, b: 2, n: 3, p: 4 }; // show the most valuable pieces first

/**
 * Two rows of small icons: the pieces White has taken, and the pieces Black has taken.
 *
 * Holding: while the 3D view is running, a captured piece's icon waits until
 * the piece has actually shattered on screen (the 3D view calls reveal() at
 * that moment) - otherwise the icon would give the fight away before it starts.
 * Without the 3D view, icons appear at once.
 */
export class CapturedPieces {
  #rows;
  #controller;
  #holding = false;
  #pending = []; // captured pieces still waiting for their reveal: [{ type, color }]
  #fresh = null; // the piece just revealed - its icon pops in

  /** @param {{ w: HTMLElement, b: HTMLElement }} rows  w = row for pieces taken BY White */
  constructor(rows, controller) {
    this.#rows = rows;
    this.#controller = controller;
    controller.on('capture', ({ captured }) => {
      if (this.#holding) this.#pending.push({ type: captured.type, color: captured.color });
    });
    // Undo / New game: the board is what it is now - nothing is waiting any more.
    controller.on('undo', () => (this.#pending = []));
    controller.on('reset', () => (this.#pending = []));
    controller.on('change', () => this.render());
    this.render();
  }

  /** Hold new icons back until reveal() (true while the 3D view is running). */
  setHolding(holding) {
    this.#holding = Boolean(holding);
    if (!this.#holding) this.revealAll();
  }

  /** The 3D view: this piece has just shattered - show its icon. */
  reveal({ type, color }) {
    const i = this.#pending.findIndex((p) => p.type === type && p.color === color);
    if (i < 0) return; // nothing waiting (say, the capture was undone meanwhile)
    this.#pending.splice(i, 1);
    this.#fresh = { type, color };
    this.render();
    this.#fresh = null;
  }

  /** Show everything still waiting (the animation was cut short, or has finished). */
  revealAll() {
    if (!this.#pending.length) return;
    this.#pending = [];
    this.render();
  }

  render() {
    const captured = this.#controller.capturedPieces();
    for (const taker of ['w', 'b']) {
      const victimColor = taker === 'w' ? 'b' : 'w';
      const types = [...captured[taker]];
      // Leave out the pieces still waiting for their reveal.
      for (const p of this.#pending) {
        if (p.color !== victimColor) continue;
        const i = types.indexOf(p.type);
        if (i >= 0) types.splice(i, 1);
      }
      types.sort((a, b) => ORDER[a] - ORDER[b]);
      // The icon to pop in: the last one of the fresh piece's type.
      const pop = this.#fresh?.color === victimColor ? types.lastIndexOf(this.#fresh.type) : -1;
      this.#rows[taker].innerHTML = types.length
        ? types
            .map((t, i) => {
              const cls = i === pop ? 'cap-piece pop' : 'cap-piece';
              return `<span class="${cls}" title="${PIECE_NAMES[t]}">${pieceSvg(victimColor, t)}</span>`;
            })
            .join('')
        : '<span class="cap-none">none yet</span>';
    }
  }
}
