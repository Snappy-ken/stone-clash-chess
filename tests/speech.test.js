import { describe, it, expect } from 'vitest';
import { SpeechInput } from '../src/voice/speech.js';

/**
 * A stand-in for the browser's SpeechRecognition (Chrome: webkitSpeechRecognition),
 * which Node doesn't have. Same properties, methods and events; plus hear(),
 * hearFinal() and fail() to play the part of the browser hearing something.
 */
function fakeBrowser({ startThrows = false } = {}) {
  const made = [];
  class FakeRecognition {
    constructor() {
      made.push(this);
      Object.assign(this, { lang: '', continuous: true, interimResults: false, maxAlternatives: 1 });
      Object.assign(this, { onstart: null, onresult: null, onerror: null, onend: null });
      Object.assign(this, { started: false, stopped: false, aborted: false, ended: false });
    }
    start() {
      if (startThrows || this.started) throw new Error('InvalidStateError');
      this.started = true;
      this.onstart?.({});
    }
    stop() {
      this.stopped = true;
      this.end();
    }
    abort() {
      this.aborted = true;
      this.onerror?.({ error: 'aborted', message: '' });
      this.end();
    }
    end() {
      if (this.ended) return;
      this.ended = true;
      this.onend?.({});
    }
    // ---- the "browser" hearing things
    hear(text) {
      this.onresult?.(resultEvent([text], false));
    }
    hearFinal(guesses) {
      this.onresult?.(resultEvent(guesses, true));
      this.end(); // one phrase heard: recognition ends by itself
    }
    fail(code) {
      this.onerror?.({ error: code, message: '' });
      this.end();
    }
  }
  return { FakeRecognition, made };
}

/** A SpeechRecognitionEvent with one result, holding `guesses` (best first). */
function resultEvent(guesses, isFinal) {
  const result = Object.assign(
    guesses.map((transcript) => ({ transcript, confidence: 0.8 })),
    { isFinal },
  );
  return { resultIndex: 0, results: [result] };
}

function setup(options = {}) {
  const { FakeRecognition, made } = fakeBrowser(options);
  const speech = new SpeechInput({ getRecognition: () => FakeRecognition, secure: true });
  const log = [];
  for (const event of ['listening', 'interim', 'final', 'error']) speech.on(event, (data) => log.push([event, data]));
  const current = () => made[made.length - 1];
  return { speech, made, log, current };
}

describe('SpeechInput: can this browser listen?', () => {
  it('no speech recognition at all (Firefox): not supported', () => {
    const speech = new SpeechInput({ getRecognition: () => undefined, secure: true });
    expect(speech.supported).toBe(false);
    expect(speech.reason).toBe('unsupported');
  });

  it('a page that is not https or localhost: not supported', () => {
    const { FakeRecognition } = fakeBrowser();
    const speech = new SpeechInput({ getRecognition: () => FakeRecognition, secure: false });
    expect(speech.supported).toBe(false);
    expect(speech.reason).toBe('insecure');
  });
});

describe('SpeechInput: listening', () => {
  it('listens in English for one phrase, shows the words as they come, then hands over every guess', () => {
    const { speech, log, current } = setup();
    speech.start();
    const recognition = current();
    expect(recognition.started).toBe(true);
    expect(recognition.lang).toBe('en-US');
    expect(recognition.continuous).toBe(false);
    expect(recognition.interimResults).toBe(true);
    expect(recognition.maxAlternatives).toBeGreaterThanOrEqual(3);

    recognition.hear('knight to');
    recognition.hearFinal(['knight to f3', 'night to f3']);
    expect(log).toEqual([
      ['listening', true],
      ['interim', 'knight to'],
      ['listening', false], // before the guesses: the move they make may follow at once
      ['final', ['knight to f3', 'night to f3']],
    ]);
    expect(speech.listening).toBe(false);
  });

  it('pressing the mic again stops listening', () => {
    const { speech, current } = setup();
    speech.toggle();
    expect(speech.listening).toBe(true);
    speech.toggle();
    expect(current().stopped).toBe(true);
    expect(speech.listening).toBe(false);
  });

  it('cancel throws away what was heard, without an error message', () => {
    const { speech, log, current } = setup();
    speech.start();
    current().hear('queen to');
    speech.cancel();
    expect(current().aborted).toBe(true);
    expect(log.map(([event]) => event)).toEqual(['listening', 'interim', 'listening']);
  });

  it('starting twice does not make a second recognizer', () => {
    const { speech, made } = setup();
    speech.start();
    speech.start();
    expect(made).toHaveLength(1);
    speech.cancel();
  });
});

describe('SpeechInput: when things go wrong', () => {
  it('errors become friendly messages', () => {
    const { speech, log, current } = setup();
    speech.start();
    current().fail('not-allowed');
    const [, error] = log.find(([event]) => event === 'error');
    expect(error.code).toBe('not-allowed');
    expect(error.message).toMatch(/microphone/i);
    expect(error.fatal).toBe(false);
    expect(speech.listening).toBe(false);
    expect(speech.supported).toBe(true); // you can allow the mic and try again
  });

  it('a browser that has the API but no speech service (many Chromium builds) gives up on voice', () => {
    const { speech, log, current } = setup();
    speech.start();
    current().fail('service-not-allowed');
    const [, error] = log.find(([event]) => event === 'error');
    expect(error.fatal).toBe(true);
    expect(error.message).toMatch(/Chrome or Edge/);
    expect(speech.supported).toBe(false);
  });

  it('a recognizer that refuses to start: an error, and not stuck "listening"', () => {
    const { speech, log } = setup({ startThrows: true });
    speech.start();
    expect(speech.listening).toBe(false);
    expect(log.map(([event]) => event)).toEqual(['listening', 'listening', 'error']);
  });
});
