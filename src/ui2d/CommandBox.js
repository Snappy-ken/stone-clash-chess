import { isTyping } from './keys.js';

/** The line under the box when there is nothing else to say. */
const TIPS = {
  ready: 'Type a move, or press M (or the mic) and say it.',
  unsupported: 'Voice moves need Chrome or Edge. You can type your moves here.',
  insecure: 'Voice moves need a secure page (https or localhost). You can type your moves here.',
  unavailable: "Voice isn't available in this browser - try Chrome or Edge. You can type your moves here.",
};
const LISTENING = 'Listening... say a move, like "knight to f3".';

/**
 * The command box under the board: a text box, the mic button, and a line for
 * messages and questions ("Which knight?" + a button per choice).
 *
 * This class only connects things to the page. What a command MEANS is decided
 * in voice/commands.js (and the parser); listening is voice/speech.js.
 * Typed and spoken commands take the same road: words -> commands.submit().
 */
export class CommandBox {
  #input;
  #micBtn;
  #message;
  #options;
  #commands;
  #speech;
  #fromVoice = false; // the feedback being shown came from speech
  #voiceSaidSomething = false; // this listening session ended in words or an error (not in silence)

  /**
   * @param {{ form: HTMLFormElement, input: HTMLInputElement, micBtn: HTMLButtonElement,
   *           message: HTMLElement, options: HTMLElement }} elements
   * @param {{ commands: import('../voice/commands.js').Commands, speech: import('../voice/speech.js').SpeechInput }} parts
   */
  constructor({ form, input, micBtn, message, options }, { commands, speech }) {
    this.#input = input;
    this.#micBtn = micBtn;
    this.#message = message;
    this.#options = options;
    this.#commands = commands;
    this.#speech = speech;

    // Typing: Enter sends the command.
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.#submit(input.value, false);
    });
    input.addEventListener('input', () => input.classList.remove('hearing'));

    // Voice: the mic button, or M anywhere on the page (except while typing).
    micBtn.addEventListener('click', () => speech.toggle());
    window.addEventListener('keydown', (e) => this.#onKey(e));
    speech.on('listening', (on) => this.#onListening(on));
    speech.on('interim', (text) => {
      input.value = text; // the live transcript, while you speak
      input.classList.add('hearing');
    });
    speech.on('final', (guesses) => {
      this.#voiceSaidSomething = true;
      input.value = guesses[0];
      this.#submit(guesses, true);
    });
    speech.on('error', ({ message: text, fatal }) => {
      this.#voiceSaidSomething = true;
      this.#setMessage(text, 'problem');
      if (fatal) this.#updateMic();
    });

    commands.on('feedback', (feedback) => this.#render(feedback));
    this.#updateMic();
    this.#render(commands.feedback);
  }

  #submit(text, fromVoice) {
    this.#fromVoice = fromVoice;
    const feedback = this.#commands.submit(text);
    this.#fromVoice = false;
    // Played, or a question to answer: an empty box for what comes next.
    // A problem: keep the words, so they can be fixed.
    if (feedback && feedback.kind !== 'problem') this.#input.value = '';
  }

  #onKey(e) {
    if (e.key === 'Escape') {
      if (this.#speech.listening) {
        this.#speech.cancel();
        e.preventDefault();
      } else if (e.target === this.#input) {
        this.#input.value = '';
        this.#commands.clear();
      }
      return;
    }
    if (e.key !== 'm' && e.key !== 'M') return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTyping(e.target) || !this.#speech.supported) return;
    e.preventDefault();
    this.#speech.toggle();
  }

  #onListening(on) {
    this.#micBtn.setAttribute('aria-pressed', String(on));
    this.#micBtn.title = on ? 'Stop listening (M)' : 'Say a move (M)';
    if (on) {
      this.#voiceSaidSomething = false;
      this.#setMessage(LISTENING, 'listening'); // (a question's buttons stay: you can say the answer)
      return;
    }
    // Stopped. Throw away half-heard words; if nothing came of it, show what was there before.
    if (this.#input.classList.contains('hearing')) {
      this.#input.value = '';
      this.#input.classList.remove('hearing');
    }
    if (!this.#voiceSaidSomething) this.#render(this.#commands.feedback);
  }

  /** Show the mic only where voice can work; otherwise the tip says why. */
  #updateMic() {
    this.#micBtn.hidden = !this.#speech.supported;
    if (this.#commands.feedback.kind === 'idle') this.#render(this.#commands.feedback);
  }

  #render(feedback) {
    const { kind, text, options = [], heard } = feedback;
    if (kind === 'idle') {
      this.#setMessage(TIPS[this.#speech.reason ?? 'ready'] ?? TIPS.ready, 'idle');
    } else if (kind === 'played' && this.#fromVoice) {
      this.#setMessage(`Heard "${heard}": ${text.charAt(0).toLowerCase()}${text.slice(1)}`, kind);
    } else {
      this.#setMessage(text, kind);
    }
    this.#options.replaceChildren(
      ...options.map((label, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', () => {
          this.#commands.choose(i);
          this.#input.focus(); // (the button itself is about to disappear)
        });
        return button;
      }),
    );
  }

  #setMessage(text, kind) {
    this.#message.textContent = text;
    this.#message.dataset.kind = kind;
  }
}
