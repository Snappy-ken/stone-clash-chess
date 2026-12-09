/**
 * Graphics quality: Low / Medium / High.
 *
 *   QUALITY_PRESETS     what each level changes (the 3D view is built from one of these)
 *   pickQuality()       a level for this device, on the first visit
 *   shouldPickQuality() whether to pick one now (first visit, or the automatic rules changed)
 *   FrameRateWatcher    says when to drop a level because the frame rate stays low
 *   lowerQuality()      the level below
 *   detectDevice()      what the browser tells us about the device (for pickQuality)
 *
 * No level is blurry. A lower level saves work with fewer torches, smaller
 * shadow maps and less dust - not by drawing fewer pixels and stretching them
 * to fit the screen (that is what made Low look blurry at first).
 *
 * This file doesn't import three.js, so the page can use it before the 3D view loads.
 */
export const QUALITY_PRESETS = {
  low: {
    name: 'low',
    // Pixel ratio = screen pixels per CSS pixel. Most laptops are at 1.25 or 1.5 (Windows'
    // "125%" or "150%" scaling): up to 1.5 means the picture is drawn at the screen's own
    // resolution there. (Drawing it at 1 and letting the browser stretch it is what looked
    // blurry.) Phones have 2-3: 1.5 keeps them fast, and still sharp enough.
    maxPixelRatio: 1.5,
    antialias: true, // smooth edges
    bloom: false,
    shadowMapSize: 1024,
    shadowRadius: 2,
    torches: 2,
    dust: 120,
    boardTexture: 2048, // the camera films battles close up: smaller textures look blurry there
    pieceTexture: 512,
    frameTexture: 1024,
    latheSegments: 28,
    // The figure pieces are carved from a 3D grid this fine (board units; a square is 1):
    // smaller = more detail, and more triangles to draw. See pieces/guardians.js.
    sculptCell: 0.028,
    anisotropy: 8, // keeps the far side of the board sharp (it is seen at a low angle)
    // While the pieces wait, they breathe and look round (cinema/life.js): their shadows
    // are redrawn this many times a second to follow. (Every frame while a move plays.)
    lifeShadowRate: 5,
  },
  medium: {
    name: 'medium',
    maxPixelRatio: 1.5,
    antialias: true,
    bloom: false, // bloom costs the most: Medium has to stay smooth on integrated graphics
    shadowMapSize: 2048,
    shadowRadius: 4,
    torches: 4,
    dust: 300,
    boardTexture: 2048,
    pieceTexture: 512,
    frameTexture: 1024,
    latheSegments: 40,
    sculptCell: 0.02,
    anisotropy: 8,
    lifeShadowRate: 15,
  },
  high: {
    name: 'high',
    maxPixelRatio: 2,
    antialias: true,
    bloom: true, // a soft glow around the flames, the red check glow and the promotion flash
    shadowMapSize: 4096,
    shadowRadius: 5,
    torches: 4,
    dust: 550,
    boardTexture: 2048,
    pieceTexture: 1024,
    frameTexture: 2048,
    latheSegments: 64,
    sculptCell: 0.015,
    anisotropy: 16,
    lifeShadowRate: 30,
  },
};

export const QUALITY_LEVELS = ['low', 'medium', 'high'];

/**
 * The version of the automatic rules: pickQuality(), the presets and the drop
 * line. Bump it when they change: a level the game picked by itself under older
 * rules is then picked afresh, once. (A level picked by hand always stays.)
 *   1  Phase 6: Low drawn at 1 pixel per CSS pixel (blurry on most laptops); drop under 45 fps
 *   2  every level draws at the screen's own resolution; drop under 25 fps
 */
export const QUALITY_VERSION = 2;

/**
 * Should the game pick a level for this device now (with pickQuality)? Yes on
 * the first visit, and when the saved level was picked by the game itself under
 * older rules (see QUALITY_VERSION). No when the player picked it by hand.
 *
 * @param {object} prefs  the saved settings: { quality, qualityBy, qualityVersion }
 */
export function shouldPickQuality({ quality, qualityBy, qualityVersion } = {}) {
  if (!QUALITY_LEVELS.includes(quality)) return true;
  return qualityBy !== 'user' && qualityVersion !== QUALITY_VERSION;
}

/** The level below `level`, or null below Low. */
export function lowerQuality(level) {
  const i = QUALITY_LEVELS.indexOf(level);
  return i > 0 ? QUALITY_LEVELS[i - 1] : null;
}

// ---------------------------------------------------------------- picking a level

// Names of graphics chips, as the browser reports them (see the tests for real examples).
const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i; // drawing with the CPU: very slow
const SEPARATE_CARD = /nvidia|geforce|quadro|\brtx\b|\bgtx\b|radeon\s*(rx|pro|r9|r7)\b|arc\(tm\)\s*a\d|\barc\s+a\d/i;
const APPLE_M_CHIP = /apple m\d/i;

/**
 * A quality level for this device (the first visit; later the saved one is used).
 * Integrated graphics - most laptops - get Medium: the spec's target is 60 fps there.
 *
 * @param {object} device  from detectDevice()
 * @param {string} [device.gpu]       the graphics chip's name ('' if the browser won't say)
 * @param {boolean} [device.phone]
 * @param {boolean} [device.tablet]
 * @param {number} [device.cores]     CPU cores
 * @param {number} [device.memoryGb]  memory (Chrome only, and never more than 8)
 * @returns {'low' | 'medium' | 'high'}
 */
export function pickQuality({ gpu = '', phone = false, tablet = false, cores, memoryGb } = {}) {
  const fewCores = cores !== undefined && cores <= 2;
  const littleMemory = memoryGb !== undefined && memoryGb <= 2;
  if (SOFTWARE.test(gpu) || phone || fewCores || littleMemory) return 'low';
  if (tablet) return 'medium';
  const strongChip = SEPARATE_CARD.test(gpu) || APPLE_M_CHIP.test(gpu);
  const someMemory = memoryGb !== undefined && memoryGb <= 4;
  return strongChip && !someMemory ? 'high' : 'medium';
}

/** What the browser tells us about this device, for pickQuality(). (Browser only.) */
export function detectDevice() {
  const nav = globalThis.navigator ?? {};
  const media = (query) => globalThis.matchMedia?.(query).matches ?? false;
  // A touch screen is the main way in, and there is no mouse or touchpad.
  const touchFirst = (media('(pointer: coarse)') && !media('(any-pointer: fine)')) || nav.userAgentData?.mobile === true;
  const shortSide = Math.min(globalThis.screen?.width ?? 0, globalThis.screen?.height ?? 0);
  return {
    gpu: graphicsChipName(),
    phone: touchFirst && shortSide > 0 && shortSide < 600,
    tablet: touchFirst && shortSide >= 600,
    cores: nav.hardwareConcurrency,
    memoryGb: nav.deviceMemory,
  };
}

/** The graphics chip's name, from a throwaway WebGL context ('' if the browser won't say). */
function graphicsChipName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return '';
    let name = String(gl.getParameter(gl.RENDERER) ?? '');
    // Chrome answers just "WebKit WebGL" here; the real name is behind an extension.
    // (Firefox answers with the real name - and complains if you ask the extension.)
    if (/^(webkit webgl|mozilla)?$/i.test(name.trim())) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (info) name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? name);
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // done with it: give the context back
    return name;
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------- dropping a level

/**
 * Watches how long frames take, and says when the quality should drop a level
 * because the frame rate stays low.
 *
 * Feed it every frame's length with add(seconds). It ignores the first few
 * seconds (loading hiccups), then measures windows of a few seconds; a window
 * that averages under `minFps` means "drop".
 *
 * The line is 25 fps: below that, movement looks choppy. 30 fps is smooth
 * enough for this game - and it is where a laptop's battery saver often holds
 * every page, which is no reason to make the game look worse.
 *
 * Two things that are NOT a slow computer, so they never cause a drop:
 *   - very long frames (over `maxFrameSeconds`): a hidden or background window,
 *     which the browser only draws a few times a second;
 *   - a frame rate that didn't get better after the last drop (by `mustImprove`):
 *     something else is holding it down (say, another program using the whole
 *     computer). Then it stops dropping for good.
 */
export class FrameRateWatcher {
  #options;
  #settle = 0; // seconds of frames still to ignore
  #time = 0; // seconds of frames in this window
  #frames = 0;
  #fpsAtLastDrop = null;
  #gaveUp = false;

  constructor({ minFps = 25, windowSeconds = 6, settleSeconds = 4, maxFrameSeconds = 0.15, mustImprove = 1.15 } = {}) {
    this.#options = { minFps, windowSeconds, settleSeconds, maxFrameSeconds, mustImprove };
    this.reset();
  }

  /** Start measuring afresh: after the 3D view was (re)built. */
  reset() {
    this.#settle = this.#options.settleSeconds;
    this.#time = 0;
    this.#frames = 0;
  }

  /**
   * One frame took `seconds`.
   * @returns {'drop' | null} 'drop' when the quality should go down a level
   */
  add(seconds) {
    const o = this.#options;
    if (this.#gaveUp || !(seconds > 0) || seconds > o.maxFrameSeconds) return null;
    if (this.#settle > 0) {
      this.#settle -= seconds;
      return null;
    }
    this.#time += seconds;
    this.#frames += 1;
    if (this.#time < o.windowSeconds) return null;

    const fps = this.#frames / this.#time;
    this.#time = 0;
    this.#frames = 0;
    if (fps >= o.minFps) return null;
    if (this.#fpsAtLastDrop !== null && fps < this.#fpsAtLastDrop * o.mustImprove) {
      this.#gaveUp = true; // the last drop didn't help: the quality isn't what's slow
      return null;
    }
    this.#fpsAtLastDrop = fps;
    this.reset(); // the new level gets time to settle before it is judged
    return 'drop';
  }
}
