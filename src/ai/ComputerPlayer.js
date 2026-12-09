import { Chess } from 'chess.js';
import { Emitter } from '../game/Emitter.js';
import { START_FEN } from '../game/GameController.js';

const MIN_THINK_MS = 500; // a reply in an instant feels like a machine; half a second feels like a player

/**
 * ComputerPlayer - plays one side of the game against you.
 *
 * It is just another player: it makes its moves through controller.tryMove(),
 * like your clicks, typing and voice, so the 3D view acts them out the same
 * way. It watches the game and, whenever it is its colour's turn, asks the
 * brain (engine.js, in a background worker - see brain.js) for a move.
 *
 * The tricky part is TIME. Thinking takes a while, and meanwhile you may press
 * Undo or New game, change the settings, or your own move may still be playing
 * out in 3D. So:
 * - Every question to the brain gets a ticket number (#ticket). Anything that
 *   makes the question out of date (Undo, New game, settings) takes a new
 *   ticket - and an answer that comes back with an old ticket is thrown away.
 * - It starts thinking as soon as it is its turn - even while your move is
 *   still being shown (the input lock) - but it only moves once the lock is
 *   off. So the thinking hides behind your move's animation.
 * - It also checks the position is still the one it thought about.
 *
 * It owns the controller's move gate while it is on: on its turn, your moves
 * are turned away with "It's the computer's turn." (Online play uses the same
 * gate for its own rule; a page in an online room has no computer player.)
 *
 * Events: 'thinking' (true / false).
 */
export class ComputerPlayer extends Emitter {
  #controller;
  #brain;
  #wait;
  #settings = { on: false, color: 'b', level: 'medium' };
  #ticket = 0;
  #thinking = false;
  #ready = null; // a move that is ready, waiting for the input lock to come off: { ticket, fen, move }
  #takingBack = false;

  /**
   * @param {object} o
   * @param {import('../game/GameController.js').GameController} o.controller
   * @param {{ think(request): Promise<object|null>, cancel(): void }} o.brain
   * @param {(ms: number) => Promise<void>} [o.wait]  (tests pass one that doesn't really wait)
   */
  constructor({ controller, brain, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    super();
    this.#controller = controller;
    this.#brain = brain;
    this.#wait = wait;
    controller.on('change', () => {
      if (!this.#takingBack) this.#consider();
    });
    controller.on('lock', ({ locked }) => {
      if (!locked) this.#playReady();
    });
    controller.on('reset', () => this.#cancel());
    controller.on('undo', () => {
      if (!this.#takingBack) this.#cancel();
    });
  }

  /** The Settings: on/off, the computer's colour ('w' / 'b'), and the level. Takes effect at once. */
  configure({ on, color, level }) {
    const changed = on !== this.#settings.on || color !== this.#settings.color || level !== this.#settings.level;
    this.#settings = { on: Boolean(on), color, level };
    this.#controller.setMoveGate(this.#settings.on ? (turn) => (turn === this.#settings.color ? "It's the computer's turn." : null) : null);
    if (changed) this.#cancel();
    this.#consider();
  }

  get thinking() {
    return this.#thinking;
  }

  get settings() {
    return { ...this.#settings };
  }

  /**
   * The Undo button, against the computer: take back its move AND yours, so it
   * is your turn again (while it thinks: just yours). If the only move is its
   * opening move as White, there is nothing of yours to take back.
   */
  takeBack() {
    const controller = this.#controller;
    if (!this.#settings.on) return controller.undo();
    this.#cancel();
    const you = this.#settings.color === 'w' ? 'b' : 'w';
    const moves = controller.history().length;
    // How many half-moves back to your last turn: 1 if it is its turn now (it is
    // thinking about your move), 2 if it is yours (its reply, then your move).
    const back = controller.turn === you ? 2 : 1;
    if (back > moves) return null; // (its opening move as White is all there is)
    this.#takingBack = true;
    let last = null;
    try {
      for (let i = 0; i < back; i++) last = controller.undo() ?? last;
    } finally {
      this.#takingBack = false;
    }
    this.#consider();
    return last;
  }

  // ------------------------------------------------------------------ inside

  /** Is it the computer's turn, and is there no question to the brain already? Then think. */
  #consider() {
    const controller = this.#controller;
    const { on, color, level } = this.#settings;
    if (!on || this.#thinking || this.#ready || controller.isGameOver() || controller.turn !== color) return;
    const ticket = ++this.#ticket;
    const fen = controller.fen();
    this.#setThinking(true);
    const asking = this.#brain.think({ fen, level, history: this.#history() });
    Promise.all([asking, this.#wait(MIN_THINK_MS)]).then(([move]) => {
      if (ticket !== this.#ticket) return; // out of date: Undo, New game or new settings came first
      if (!move || controller.fen() !== fen) {
        this.#setThinking(false);
        return this.#consider();
      }
      // (Still "thinking" on screen until the move is played: it may wait for your move's animation.)
      this.#ready = { ticket, fen, move };
      this.#playReady();
    }, (err) => {
      if (ticket !== this.#ticket) return;
      console.error('The computer player could not think:', err);
      this.#setThinking(false);
    });
  }

  /** Play the move that is ready - once nothing is being shown any more. */
  #playReady() {
    const ready = this.#ready;
    if (!ready || this.#controller.inputLocked) return;
    this.#ready = null;
    this.#setThinking(false);
    if (ready.ticket !== this.#ticket || this.#controller.fen() !== ready.fen) return this.#consider();
    const { from, to, promotion } = ready.move;
    // (remote: true - the move doesn't come from the person at this screen, so the gate lets it through)
    const result = this.#controller.tryMove({ from, to, promotion: promotion ?? undefined }, { remote: true });
    if (!result.ok) console.error('The computer chose a move the game refused:', ready.move, result.message);
  }

  /** Forget any question to the brain (and any move waiting to be played). */
  #cancel() {
    this.#ticket++;
    this.#ready = null;
    if (this.#thinking) {
      this.#brain.cancel(); // (harmless if it had already answered)
      this.#setThinking(false);
    }
  }

  #setThinking(value) {
    if (this.#thinking === value) return;
    this.#thinking = value;
    this.emit('thinking', value);
  }

  /** The FEN of every position of the game so far (the brain avoids repeating them). */
  #history() {
    const fens = [];
    try {
      const chess = new Chess(START_FEN);
      fens.push(chess.fen());
      for (const lan of this.#controller.moves()) {
        chess.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] });
        fens.push(chess.fen());
      }
      fens.pop(); // (the last one is the position now - not a repeat of itself)
    } catch {
      return []; // a game that didn't start from the usual position: no history, no harm
    }
    return fens;
  }
}
