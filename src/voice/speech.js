import { Emitter } from '../game/Emitter.js';

/*
 * Voice input: the browser's speech recognition (the Web Speech API).
 *
 * One press = one command: start() listens until you pause, shows the words
 * as they come ('interim'), then hands over what it heard ('final'). The
 * browser gives several guesses at what you said, best first - all of them
 * are passed on, and the parser tries each (see commands.js).
 *
 * Not every browser can do this:
 *   - Firefox and Safari's older versions have no SpeechRecognition at all;
 *   - it only runs on https:// pages or on localhost;
 *   - many Chromium-based browsers HAVE the API but no speech service behind it,
 *     which only shows up as an error when you try ('service-not-allowed').
 * The `supported` / `reason` getters tell the command box whether to show the mic.
 *
 * Events: 'listening' (true/false), 'interim' (text so far), 'final' (guesses, best first),
 *         'error' ({ code, message, fatal }) - fatal means "don't offer voice here again".
 */

const MESSAGES = {
  'no-speech': "I didn't hear anything. Press the mic and try again.",
  'audio-capture': 'No microphone was found.',
  'not-allowed': 'The microphone is blocked. Allow it for this page (the icon in the address bar), then try again.',
  network: 'Speech recognition needs an internet connection (it works best in Chrome or Edge).',
  'service-not-allowed': "This browser can't turn speech into text. Try Chrome or Edge - or type your move.",
  'language-not-supported': "This browser can't recognise English speech. Try Chrome or Edge - or type your move.",
  'start-failed': "The microphone couldn't start. Try again, or type your move.",
};
const FATAL = new Set(['service-not-allowed', 'language-not-supported']);
const GIVE_UP_AFTER_MS = 15000; // a safety net, in case a browser never ends by itself

const browserRecognition = () => globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;

export class SpeechInput extends Emitter {
  #getRecognition;
  #secure;
  #lang;
  #recognition = null; // the recognizer that is listening right now
  #broken = false; // a "this browser can't" error happened
  #timer = 0;

  /**
   * @param {object} [options]
   * @param {() => Function | undefined} [options.getRecognition]  where to find the SpeechRecognition class
   * @param {boolean} [options.secure]  is the page https or localhost? (window.isSecureContext)
   */
  constructor({ getRecognition = browserRecognition, secure = globalThis.isSecureContext ?? true, lang = 'en-US' } = {}) {
    super();
    this.#getRecognition = getRecognition;
    this.#secure = secure;
    this.#lang = lang;
  }

  /** null if voice can be used, else why not: 'unsupported' | 'insecure' | 'unavailable'. */
  get reason() {
    if (!this.#getRecognition()) return 'unsupported';
    if (!this.#secure) return 'insecure';
    if (this.#broken) return 'unavailable';
    return null;
  }

  get supported() {
    return this.reason === null;
  }

  get listening() {
    return this.#recognition !== null;
  }

  /** The mic button and the M key. */
  toggle() {
    if (this.listening) this.stop();
    else this.start();
  }

  start() {
    if (this.#recognition || !this.supported) return;
    let recognition;
    try {
      const Recognition = this.#getRecognition();
      recognition = new Recognition();
      recognition.lang = this.#lang;
      recognition.continuous = false; // one phrase: it stops by itself when you pause
      recognition.interimResults = true; // the words show up while you speak
      recognition.maxAlternatives = 5; // several guesses - the parser tries each
    } catch {
      this.#error('start-failed');
      return;
    }
    recognition.onresult = (event) => this.#onResult(recognition, event);
    recognition.onerror = (event) => this.#onError(recognition, event.error);
    recognition.onend = () => this.#finish(recognition);

    this.#recognition = recognition;
    this.emit('listening', true);
    try {
      recognition.start(); // (the browser asks for the microphone the first time)
    } catch {
      this.#finish(recognition);
      this.#error('start-failed');
      return;
    }
    this.#timer = setTimeout(() => this.stop(), GIVE_UP_AFTER_MS);
  }

  /** Stop listening now - but keep what was heard (it still arrives as 'final'). */
  stop() {
    try {
      this.#recognition?.stop();
    } catch {
      this.#finish(this.#recognition);
    }
  }

  /** Stop listening and throw away whatever was heard (Escape). */
  cancel() {
    const recognition = this.#recognition;
    if (!recognition) return;
    this.#finish(recognition);
    try {
      recognition.abort();
    } catch {
      /* already stopped */
    }
  }

  #onResult(recognition, event) {
    if (recognition !== this.#recognition) return; // an old recognizer, still talking
    let text = '';
    let final = null;
    for (let i = 0; i < event.results.length; i++) {
      const result = event.results[i];
      text += result[0]?.transcript ?? '';
      if (result.isFinal) final = result;
    }
    if (!final) {
      this.emit('interim', text.trim());
      return;
    }
    const guesses = [];
    for (let k = 0; k < final.length; k++) {
      const guess = final[k]?.transcript?.trim();
      if (guess && !guesses.includes(guess)) guesses.push(guess);
    }
    // Done listening - and say so BEFORE handing over the words: the command box
    // tidies up when listening stops, and the words may play a move straight away.
    this.#finish(recognition);
    try {
      recognition.stop(); // let go of the microphone at once
    } catch {
      /* already stopped */
    }
    if (guesses.length) this.emit('final', guesses);
  }

  #onError(recognition, code) {
    if (code === 'aborted' || recognition !== this.#recognition) return; // we stopped it ourselves
    this.#error(code);
    // ('end' follows an error, and does the rest)
  }

  #error(code) {
    const fatal = FATAL.has(code);
    if (fatal) this.#broken = true;
    this.emit('error', { code, fatal, message: MESSAGES[code] ?? "Speech recognition didn't work. Try again, or type your move." });
  }

  #finish(recognition) {
    if (!recognition || recognition !== this.#recognition) return;
    clearTimeout(this.#timer);
    this.#recognition = null;
    this.emit('listening', false);
  }
}
