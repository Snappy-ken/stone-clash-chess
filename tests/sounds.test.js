import { describe, it, expect, vi, afterEach } from 'vitest';
import { createSounds } from '../src/audio/sounds.js';

/**
 * A pretend Web Audio engine: every node it makes is written down, so a test
 * can see what a sound is made of - without a speaker (or a browser).
 */
function fakeAudio() {
  const made = [];
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  });
  const node = (kind, extra = {}) => {
    const n = { kind, connect: (to) => to ?? n, start: vi.fn(), stop: vi.fn(), ...extra };
    made.push(n);
    return n;
  };
  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    sampleRate = 8000;
    destination = node('destination');
    createGain = () => node('gain', { gain: param() });
    createOscillator = () => node('oscillator', { frequency: param(), type: 'sine' });
    createBiquadFilter = () => node('filter', { frequency: param(), Q: param(), type: 'lowpass' });
    createBufferSource = () => node('noise', { buffer: null, loop: false });
    createDynamicsCompressor = () => node('compressor');
    createBuffer = (channels, length) => ({ getChannelData: () => new Float32Array(length) });
    resume() {}
  }
  const listeners = {};
  vi.stubGlobal('window', {
    AudioContext: FakeAudioContext,
    addEventListener: (type, fn) => (listeners[type] = fn),
  });
  return {
    made,
    /** The player clicks the page: that is what starts the audio engine. */
    click: () => listeners.pointerdown(),
    /** How many oscillators and noise sources (the things that actually sound) were started since `from`. */
    voices: (from = 0) => made.slice(from).filter((n) => n.kind === 'oscillator' || n.kind === 'noise').length,
  };
}

afterEach(() => vi.unstubAllGlobals());

const WEAPONS = ['spear', 'blade', 'axe', 'jaws', 'staff', 'ram'];

describe('sound effects', () => {
  it('every sound and every weapon plays without an error', () => {
    const audio = fakeAudio();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sounds = createSounds();
    audio.click();
    for (const name of ['clack', 'step', 'whoosh', 'rumble', 'impact', 'crumble', 'gong', 'victory', 'hiss']) {
      const before = audio.made.length;
      sounds.play(name);
      expect(audio.voices(before), name).toBeGreaterThan(0);
    }
    for (const weapon of WEAPONS) sounds.play('impact', { weapon, heavy: true, slow: true });
    sounds.play('whoosh', { pitch: 0.6 });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a weapon's blow adds its own sound on top of the stone cracking", () => {
    const audio = fakeAudio();
    const sounds = createSounds();
    audio.click();
    let before = audio.made.length;
    sounds.play('impact');
    const plain = audio.voices(before);
    for (const weapon of WEAPONS) {
      before = audio.made.length;
      sounds.play('impact', { weapon });
      expect(audio.voices(before), weapon).toBeGreaterThan(plain);
    }
  });

  it('the whoosh of a heavy weapon is lower', () => {
    const audio = fakeAudio();
    const sounds = createSounds();
    audio.click();
    const sweepOf = (options) => {
      const before = audio.made.length;
      sounds.play('whoosh', options);
      const filter = audio.made.slice(before).find((n) => n.kind === 'filter');
      return filter.frequency.exponentialRampToValueAtTime.mock.calls[0][0]; // the top of the sweep
    };
    expect(sweepOf({ pitch: 0.6 })).toBeLessThan(sweepOf({}));
  });

  it('with Sound off, or before the first click, nothing plays', () => {
    const audio = fakeAudio();
    const sounds = createSounds();
    sounds.play('impact', { weapon: 'axe' }); // no click yet: the browser would not allow it
    expect(audio.voices()).toBe(0);
    audio.click();
    sounds.setEnabled(false);
    const before = audio.made.length;
    sounds.play('hiss');
    sounds.play('impact', { weapon: 'blade' });
    expect(audio.voices(before)).toBe(0);
  });
});
