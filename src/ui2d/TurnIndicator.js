import { COLOR_NAMES } from '../game/GameController.js';

/** Plain-English text for a finished game. */
export function describeResult(result) {
  switch (result?.reason) {
    case 'checkmate':
      return `Checkmate! ${COLOR_NAMES[result.winner]} wins.`;
    case 'stalemate':
      return 'Draw by stalemate.';
    case 'insufficient-material':
      return 'Draw: not enough pieces left to checkmate.';
    case 'threefold-repetition':
      return 'Draw by threefold repetition.';
    case 'fifty-move-rule':
      return 'Draw by the 50-move rule.';
    default:
      return '';
  }
}

/** "White to move" / "Black to move - Check!" / "Checkmate! White wins." / "The computer is thinking..." */
export class TurnIndicator {
  #el;
  #controller;
  #thinking = false;

  constructor(el, controller) {
    this.#el = el;
    this.#controller = controller;
    this.#el.innerHTML = '<span class="turn-dot"></span><span class="turn-text"></span>';
    controller.on('change', () => this.render());
    this.render();
  }

  /** The computer player is thinking (or has stopped). */
  setThinking(on) {
    this.#thinking = Boolean(on);
    this.render();
  }

  render() {
    const s = this.#controller.status();
    const dot = this.#el.querySelector('.turn-dot');
    const text = this.#el.querySelector('.turn-text');

    let dotColor = s.turn;
    let message;
    if (s.over) {
      message = describeResult(s.result);
      dotColor = s.result.winner ?? 'draw';
    } else {
      message = `${COLOR_NAMES[s.turn]} to move${s.inCheck ? ' - Check!' : ''}`;
      if (this.#thinking) message = `The computer is thinking...${s.inCheck ? ' (Check!)' : ''}`;
    }

    dot.className = `turn-dot ${dotColor}`;
    text.textContent = message;
    this.#el.classList.toggle('check', s.inCheck && !s.over);
    this.#el.classList.toggle('over', s.over);
  }
}
