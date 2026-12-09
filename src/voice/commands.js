import { Emitter } from '../game/Emitter.js';
import { parseCommand, pickOption, questionFor } from './parser.js';

const IDLE = Object.freeze({ kind: 'idle' });
const ORDER = ['move', 'choose', 'cant', 'unknown']; // with several guesses, the best kind of answer wins

/**
 * What happens to a typed or spoken command: the part of the command box that
 * has nothing to do with the page (so the tests can run it without a browser).
 *
 *   submit('knight to d2')      -> plays the move, asks "Which knight?", or says why not
 *   submit('f3')  or  choose(1) -> answers the question
 *
 * Feedback - returned, and sent out as a 'feedback' event for the command box to show:
 *   { kind: 'idle' }
 *   { kind: 'played',   text: 'Played Nf3.', heard }
 *   { kind: 'question', text: 'Which knight?', options: ['Knight on b1', 'Knight on f3'], heard }
 *   { kind: 'problem',  text: 'No queen can go to e4 right now.', heard }
 * `heard` is the text that was used (with voice: which of the guesses).
 *
 * Like every other input, it only ever moves through controller.tryMove().
 */
export class Commands extends Emitter {
  #controller;
  #question = null; // { options: [{ label, moves }] } while we wait for an answer
  #feedback = IDLE;
  #playing = false; // true while OUR move goes through the controller

  constructor(controller) {
    super();
    this.#controller = controller;
    // The game moved on without us (the 2D board, Undo, New game): an open
    // question - or an old "Played e4." - doesn't fit any more.
    controller.on('change', () => {
      if (this.#playing) return;
      this.#question = null;
      if (this.#feedback.kind !== 'idle') this.#show(IDLE);
    });
  }

  get feedback() {
    return this.#feedback;
  }

  /**
   * @param {string | string[]} input  typed text, or what speech recognition heard (its guesses, best first)
   * @returns the feedback, or null for an empty command (nothing happens)
   */
  submit(input) {
    const texts = (Array.isArray(input) ? input : [input]).map((t) => String(t ?? '').trim()).filter(Boolean);
    if (!texts.length) return null;

    // 1. An answer to our question? ("b1", "the one on f3", "queen")
    if (this.#question) {
      for (const text of texts) {
        const option = pickOption(text, this.#question.options);
        if (option) return this.#resolve(option.moves, text);
      }
      this.#question = null; // not an answer: treat it as a new command
    }

    // 2. Can the game take a move at all?
    const game = this.#controller;
    if (game.isGameOver()) return this.#problem('The game is over. Start a new game to play again.', texts[0]);
    if (game.inputLocked) return this.#problem('Wait for the move to finish (or press Skip).', texts[0]);
    const blocked = game.moveBlocked(); // online: not this player's turn
    if (blocked) return this.#problem(blocked, texts[0]);

    // 3. Read every guess. A clear move beats a question, which beats "can't", which beats "didn't understand".
    const context = {
      moves: game.legalMoves(),
      turn: game.turn,
      pieceAt: (square) => game.pieceAt(square),
      inCheck: game.status().inCheck,
    };
    const answers = texts.map((text) => ({ text, result: parseCommand(text, context) }));
    const { text, result } = ORDER.map((type) => answers.find((a) => a.result.type === type)).find(Boolean);
    if (result.type === 'move') return this.#play(result.move, text);
    if (result.type === 'choose') return this.#ask(result, text);
    return this.#problem(result.message, text);
  }

  /** A click on one of the question's buttons. */
  choose(index) {
    const option = this.#question?.options[index];
    if (!option) return this.#feedback; // a stale button: the question is gone
    return this.#resolve(option.moves, option.label);
  }

  /** Forget the question and the last message (Escape in the box). */
  clear() {
    this.#question = null;
    return this.#show(IDLE);
  }

  /** An option was picked: play it - or, if it still holds several moves, ask the next question. */
  #resolve(moves, heard) {
    this.#question = null;
    if (moves.length === 1) return this.#play(moves[0], heard);
    const next = questionFor(moves); // e.g. this pawn - now which piece should it become?
    return next.type === 'choose' ? this.#ask(next, heard) : this.#problem(next.message, heard);
  }

  #play(move, heard) {
    this.#question = null;
    this.#playing = true;
    let result;
    try {
      result = this.#controller.tryMove({ from: move.from, to: move.to, promotion: move.promotion });
    } finally {
      this.#playing = false;
    }
    if (!result.ok) return this.#problem(result.message, heard);
    return this.#show({ kind: 'played', text: `Played ${result.move.san}.`, heard });
  }

  #ask({ question, options }, heard) {
    this.#question = { options };
    return this.#show({ kind: 'question', text: question, options: options.map((o) => o.label), heard });
  }

  #problem(text, heard) {
    return this.#show({ kind: 'problem', text, heard });
  }

  #show(feedback) {
    this.#feedback = feedback;
    this.emit('feedback', feedback);
    return feedback;
  }
}
