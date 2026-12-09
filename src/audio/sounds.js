/*
 * Sound effects, made on the spot with the Web Audio API - no sound files.
 *
 * Web Audio works like a little modular synthesizer: you create "nodes"
 * (an oscillator for a tone, a buffer of random noise, a filter that keeps
 * only some pitches, a gain that sets the volume) and plug them together:
 *
 *     noise -> band-pass filter -> volume envelope -> speakers
 *
 * Every sound below is a short recipe like that, played once and thrown away.
 * Envelopes are volume curves over time (setValueAtTime / ramps), e.g. a
 * "clack" jumps to full volume in 2 ms and dies away in 50 ms.
 *
 * Browsers only allow sound after the user has clicked or pressed a key on
 * the page, so the audio engine starts on the first click / key press.
 * Until then every sound is silently skipped.
 *
 * Sounds: clack, step, whoosh, rumble, impact (crack + rubble, plus the weapon
 * that struck: see WEAPONS), hiss, crumble, gong, victory.
 */

const VOLUME = 0.8;

/** @param {{ enabled?: boolean }} [options]  enabled = the Sound setting */
export function createSounds({ enabled = true } = {}) {
  let audio = null; // the AudioContext, once started
  let master = null; // the master volume (0 when muted)
  let noise = null; // two seconds of white noise, shared by every sound that needs it
  let on = enabled;

  function start() {
    if (audio) {
      if (audio.state === 'suspended') audio.resume();
      return;
    }
    const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContextClass) return; // a very old browser: no sound, everything else still works
    audio = new AudioContextClass();
    // A compressor at the end keeps loud moments (a crash on top of a gong) from distorting.
    const limiter = audio.createDynamicsCompressor();
    limiter.connect(audio.destination);
    master = audio.createGain();
    master.gain.value = on ? VOLUME : 0;
    master.connect(limiter);
    noise = makeNoise(audio, 2);
  }
  // The first click or key press anywhere on the page starts the audio engine.
  window.addEventListener('pointerdown', start, { capture: true });
  window.addEventListener('keydown', start, { capture: true });

  return {
    /** Play a sound by name (see RECIPES), e.g. play('clack', { weight: 0.5 }). */
    play(name, options = {}) {
      if (!on || !audio || audio.state !== 'running') return;
      const recipe = RECIPES[name];
      if (!recipe) return;
      try {
        recipe({ audio, out: master, noise, now: audio.currentTime }, options);
      } catch (err) {
        console.warn(`[sounds] "${name}" failed:`, err); // a broken sound must never break the game
      }
    },

    /** The Sound setting / mute button. */
    setEnabled(value) {
      on = Boolean(value);
      if (master) master.gain.setTargetAtTime(on ? VOLUME : 0, audio.currentTime, 0.02);
    },

    get enabled() {
      return on;
    },
  };
}

// ------------------------------------------------------------------ helpers

/** A buffer of white noise (random samples): the raw material for clicks, cracks, whooshes and rumbles. */
function makeNoise(audio, seconds) {
  const buffer = audio.createBuffer(1, Math.round(audio.sampleRate * seconds), audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

const rand = (min, max) => min + Math.random() * (max - min);

/** A volume envelope: silent -> `peak` in `attack` s -> fades out over `decay` s. Returns the gain node. */
function envelope(audio, out, when, peak, attack, decay) {
  const gain = audio.createGain();
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(peak, when + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + attack + decay);
  gain.connect(out);
  return gain;
}

/** A short burst of filtered noise: the building block of clicks, cracks and pebbles. */
function noiseBurst({ audio, out, noise }, when, { type = 'bandpass', freq, q = 1, peak, attack = 0.002, decay }) {
  const src = audio.createBufferSource();
  src.buffer = noise;
  const filter = audio.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  src.connect(filter).connect(envelope(audio, out, when, peak, attack, decay));
  // Start at a random point in the 2 s of noise, so no two bursts sound the same.
  // (Every burst is shorter than 0.8 s, so it never runs off the end.)
  src.start(when, rand(0, 1.2), attack + decay + 0.05);
}

/** A short tone that slides in pitch: the "body" of a knock or a thump. */
function tone({ audio, out }, when, { type = 'sine', from, to, peak, attack = 0.003, decay }) {
  const osc = audio.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, when);
  osc.frequency.exponentialRampToValueAtTime(to, when + attack + decay);
  osc.connect(envelope(audio, out, when, peak, attack, decay));
  osc.start(when);
  osc.stop(when + attack + decay + 0.05);
}

/**
 * Struck metal: a few sine waves at once whose pitches are NOT neat multiples
 * of the lowest (the same trick as the gong, short and higher) - the higher
 * ones die away sooner. A sword rings high; an axe head, thicker, lower.
 */
function ring({ audio, out }, when, { base, peak, seconds }) {
  const partials = [
    [1, 1, 1],
    [2.76, 0.5, 0.6],
    [5.4, 0.3, 0.35],
    [8.93, 0.15, 0.2],
  ]; // [pitch ratio, volume, share of the length]
  for (const [ratio, volume, share] of partials) {
    const osc = audio.createOscillator();
    osc.frequency.value = base * ratio * rand(0.99, 1.01);
    osc.connect(envelope(audio, out, when, peak * volume, 0.002, seconds * share));
    osc.start(when);
    osc.stop(when + seconds * share + 0.05);
  }
}

/** Little stones bouncing and settling: many tiny clicks, thinning out over `seconds`. */
function rubble(s, when, { seconds, count, volume }) {
  for (let i = 0; i < count; i++) {
    const t = when + Math.random() ** 1.6 * seconds; // bunched up at the start, sparse at the end
    const fade = 1 - (t - when) / seconds;
    noiseBurst(s, t, { freq: rand(1500, 4200), q: 2.5, peak: volume * (0.3 + 0.7 * fade) * rand(0.5, 1), decay: rand(0.015, 0.035) });
  }
}

// ------------------------------------------------------------------ the recipes

const RECIPES = {
  /** A stone piece landing on the marble board. Heavier pieces (weight 0..1) sound lower. */
  clack(s, { weight = 0.5 } = {}) {
    const pitch = 1 - 0.35 * weight;
    noiseBurst(s, s.now, { freq: 2600 * pitch * rand(0.9, 1.1), q: 1.4, peak: 0.5, decay: 0.05 });
    tone(s, s.now, { type: 'triangle', from: 420 * pitch, to: 220 * pitch, peak: 0.35 + 0.2 * weight, decay: 0.09 });
  },

  /** A softer footstep (the king walking). */
  step(s, { weight = 0.5 } = {}) {
    const pitch = 1 - 0.3 * weight;
    noiseBurst(s, s.now, { type: 'lowpass', freq: 900 * pitch, q: 0.7, peak: 0.35, decay: 0.07 });
    tone(s, s.now, { from: 180 * pitch, to: 90 * pitch, peak: 0.3, decay: 0.08 });
  },

  /** Air rushing past: noise through a filter whose pitch sweeps up and back down. */
  whoosh({ audio, out, noise, now }, { strength = 1, duration = 0.45, pitch = 1 } = {}) {
    // (pitch: a heavy axe swings through the air lower than a light sword)
    const src = audio.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(350 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(1600 * pitch, now + duration * 0.45);
    filter.frequency.exponentialRampToValueAtTime(500 * pitch, now + duration);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    // (Exponential ramps can't reach 0 - hence the tiny minimum.)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.3 * strength), now + duration * 0.4);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter).connect(gain).connect(out);
    src.start(now, rand(0, 1));
    src.stop(now + duration + 0.05);
  },

  /** A heavy slide: deep noise, trembling (the rook rumbling in). */
  rumble({ audio, out, noise, now }, { duration = 0.8 } = {}) {
    const src = audio.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 160;
    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.9, now + 0.08);
    gain.gain.setValueAtTime(0.9, now + Math.max(0.09, duration - 0.15));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    // Tremolo, like wheels on cobbles: a second volume knob, after the envelope,
    // that a slow oscillator turns up and down between 0.3 and 1. (The wobble
    // is ADDED to the knob's own value of 0.65.) Being after the envelope, it
    // stays silent whenever the envelope is.
    const tremolo = audio.createGain();
    tremolo.gain.value = 0.65;
    const wobble = audio.createOscillator();
    wobble.frequency.value = 13;
    const depth = audio.createGain();
    depth.gain.value = 0.35;
    wobble.connect(depth).connect(tremolo.gain);
    src.connect(filter).connect(gain).connect(tremolo).connect(out);
    src.start(now, rand(0, 1));
    src.stop(now + duration + 0.05);
    wobble.start(now);
    wobble.stop(now + duration + 0.05);
  },

  /**
   * The blow lands: a sharp crack, a deep thump, then rubble - and on top, the
   * weapon that struck (`weapon`: a key of WEAPONS). In slow motion everything
   * is lower and longer.
   */
  impact(s, { heavy = false, slow = false, weapon } = {}) {
    const rate = slow ? 0.7 : 1;
    WEAPONS[weapon]?.(s, s.now, rate);
    noiseBurst(s, s.now, { type: 'highpass', freq: 1200 * rate, q: 0.7, peak: heavy ? 0.9 : 0.75, attack: 0.001, decay: 0.12 / rate });
    noiseBurst(s, s.now, { freq: 700 * rate, q: 1.2, peak: 0.6, attack: 0.001, decay: 0.2 / rate });
    tone(s, s.now, { from: (heavy ? 95 : 120) * rate, to: 40 * rate, peak: heavy ? 0.9 : 0.7, decay: 0.3 / rate });
    rubble(s, s.now + 0.05, { seconds: 0.9 / rate, count: heavy ? 18 : 14, volume: 0.35 });
  },

  /** The dragon rears back: a breathy hiss, high noise that swells and dies away. */
  hiss({ audio, out, noise, now }) {
    const src = audio.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = 'highpass';
    filter.Q.value = 0.7;
    filter.frequency.setValueAtTime(5200, now);
    filter.frequency.exponentialRampToValueAtTime(2800, now + 0.5); // the breath runs out, a little lower
    src.connect(filter).connect(envelope(audio, out, now, 0.22, 0.1, 0.45));
    src.start(now, rand(0, 1));
    src.stop(now + 0.6);
  },

  /** A king falling apart: a low crunch and a long trickle of stones. */
  crumble(s) {
    noiseBurst(s, s.now, { type: 'lowpass', freq: 600, q: 0.8, peak: 0.8, attack: 0.01, decay: 0.5 });
    tone(s, s.now, { from: 80, to: 35, peak: 0.7, decay: 0.6 });
    rubble(s, s.now + 0.05, { seconds: 1.8, count: 30, volume: 0.3 });
  },

  /**
   * The check gong: a bell-like sound is many sine waves at once ("partials")
   * whose pitches are NOT neat multiples of the lowest one - that is what
   * makes metal sound like metal. Higher partials die away sooner.
   */
  gong({ audio, out, now }) {
    const base = 98; // Hz
    const partials = [
      [1, 0.5, 3.2],
      [2.02, 0.25, 2.4],
      [2.74, 0.22, 2.0],
      [3.4, 0.15, 1.6],
      [4.18, 0.11, 1.2],
      [5.43, 0.07, 0.9],
      [6.8, 0.04, 0.7],
    ]; // [pitch ratio, volume, seconds]
    for (const [ratio, volume, seconds] of partials) {
      const osc = audio.createOscillator();
      const f = base * ratio;
      osc.frequency.setValueAtTime(f * 1.004, now);
      osc.frequency.exponentialRampToValueAtTime(f, now + 0.6); // the pitch settles slightly, like a struck metal plate
      osc.connect(envelope(audio, out, now, volume, 0.008, seconds));
      osc.start(now);
      osc.stop(now + seconds + 0.1);
    }
  },

  /** Victory: a bright rising arpeggio, then a held chord. */
  victory({ audio, out, now }) {
    const brass = (freq, when, peak, seconds) => {
      const osc = audio.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      const filter = audio.createBiquadFilter(); // a sawtooth is harsh: a closing filter makes it brassy
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(400, when);
      filter.frequency.exponentialRampToValueAtTime(2400, when + 0.05);
      filter.frequency.exponentialRampToValueAtTime(900, when + seconds);
      osc.connect(filter).connect(envelope(audio, out, when, peak, 0.03, seconds));
      osc.start(when);
      osc.stop(when + seconds + 0.1);
    };
    [262, 330, 392, 523].forEach((f, i) => brass(f, now + i * 0.14, 0.34, 0.35)); // C E G C, up
    for (const f of [523, 659, 784]) brass(f, now + 0.6, 0.2, 1.6); // and a held C major chord
  },
};

/**
 * What each weapon adds to the blow (see impact). `rate` < 1 in slow motion:
 * lower and longer. Each recipe is made of the helpers above.
 */
const WEAPONS = {
  /** The pawn's spear: a sharp, dry crack of wood on stone. */
  spear(s, when, rate) {
    noiseBurst(s, when, { type: 'highpass', freq: 3000 * rate, q: 0.8, peak: 0.7, attack: 0.001, decay: 0.04 / rate });
    tone(s, when, { type: 'triangle', from: 900 * rate, to: 400 * rate, peak: 0.35, decay: 0.06 / rate });
  },
  /** The queen's sword: a high ringing clang, and the scrape of the edge. */
  blade(s, when, rate) {
    ring(s, when, { base: 640 * rate, peak: 0.28, seconds: 0.9 / rate });
    noiseBurst(s, when, { freq: 5000 * rate, q: 2, peak: 0.3, attack: 0.001, decay: 0.12 / rate });
  },
  /** The king's axe: a deeper, heavier clang with a thud behind it. */
  axe(s, when, rate) {
    ring(s, when, { base: 330 * rate, peak: 0.36, seconds: 0.7 / rate });
    tone(s, when, { from: 140 * rate, to: 50 * rate, peak: 0.6, decay: 0.25 / rate });
  },
  /** The dragon's bite: two quick clacks of the teeth and a crunch. */
  jaws(s, when, rate) {
    for (const dt of [0, 0.07]) noiseBurst(s, when + dt / rate, { freq: 1800 * rate, q: 3, peak: 0.6, attack: 0.001, decay: 0.03 });
    noiseBurst(s, when + 0.07 / rate, { type: 'lowpass', freq: 500 * rate, q: 0.7, peak: 0.5, decay: 0.15 / rate });
  },
  /** The seer's staff: a hollow wooden thwack. */
  staff(s, when, rate) {
    tone(s, when, { type: 'triangle', from: 320 * rate, to: 170 * rate, peak: 0.6, decay: 0.12 / rate });
    noiseBurst(s, when, { freq: 900 * rate, q: 2, peak: 0.5, attack: 0.001, decay: 0.06 / rate });
  },
  /** The tower ramming: a deep boom. */
  ram(s, when, rate) {
    tone(s, when, { from: 70 * rate, to: 28 * rate, peak: 0.9, attack: 0.005, decay: 0.7 / rate });
    noiseBurst(s, when, { type: 'lowpass', freq: 220 * rate, q: 0.7, peak: 0.6, attack: 0.005, decay: 0.5 / rate });
  },
};
