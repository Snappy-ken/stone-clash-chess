import { describe, it, expect } from 'vitest';
import { QUALITY_PRESETS, QUALITY_VERSION, pickQuality, shouldPickQuality, lowerQuality, FrameRateWatcher } from '../src/scene3d/quality.js';

// Graphics chip names, as browsers really report them.
const INTEL_UHD = 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)';
const INTEL_IRIS = 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
const INTEL_ARC_IGPU = 'ANGLE (Intel, Intel(R) Arc(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
const INTEL_ARC_A770 = 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
const NVIDIA = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)';
const AMD_APU = 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
const AMD_RX = 'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)';
const APPLE_M2 = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)';
const SAFARI = 'Apple GPU';
const SWIFTSHADER = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';
const LLVMPIPE = 'llvmpipe (LLVM 15.0.7, 256 bits)';
const BASIC = 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)';
const ADRENO = 'Adreno (TM) 640';

const laptop = (gpu, extra = {}) => ({ gpu, phone: false, tablet: false, cores: 8, memoryGb: 8, ...extra });

describe('the quality presets', () => {
  it('Low / Medium / High set the shadow size, the torches and bloom', () => {
    const { low, medium, high } = QUALITY_PRESETS;
    expect([low.shadowMapSize, medium.shadowMapSize, high.shadowMapSize]).toEqual([1024, 2048, 4096]);
    expect(low.torches).toBeLessThan(medium.torches);
    expect([low.bloom, medium.bloom, high.bloom]).toEqual([false, false, true]);
  });

  it("the pieces' idle life redraws their shadows a few times a second: more often on the higher levels", () => {
    const { low, medium, high } = QUALITY_PRESETS;
    expect([low.lifeShadowRate, medium.lifeShadowRate, high.lifeShadowRate]).toEqual([5, 15, 30]);
  });

  it("no level looks blurry: on ordinary screens (up to 150% scaling) every level draws at the screen's own resolution, with smooth edges and textures sharp enough for close-ups", () => {
    for (const preset of Object.values(QUALITY_PRESETS)) {
      expect(preset.maxPixelRatio, preset.name).toBeGreaterThanOrEqual(1.5);
      expect(preset.antialias, preset.name).toBe(true);
      expect(preset.pieceTexture, preset.name).toBeGreaterThanOrEqual(512);
      expect(preset.boardTexture, preset.name).toBeGreaterThanOrEqual(2048);
      expect(preset.anisotropy, preset.name).toBeGreaterThanOrEqual(8);
    }
  });

  it('the figure pieces are carved in finer detail from Low to High (sculptCell: the grid size)', () => {
    const { low, medium, high } = QUALITY_PRESETS;
    expect(low.sculptCell).toBeGreaterThan(medium.sculptCell);
    expect(medium.sculptCell).toBeGreaterThan(high.sculptCell);
  });

  it('High is sharper still on very fine screens (phones, 4K laptops)', () => {
    expect(QUALITY_PRESETS.high.maxPixelRatio).toBeGreaterThan(QUALITY_PRESETS.medium.maxPixelRatio);
  });

  it('lowerQuality: one level down, and nothing below Low', () => {
    expect(lowerQuality('high')).toBe('medium');
    expect(lowerQuality('medium')).toBe('low');
    expect(lowerQuality('low')).toBeNull();
  });
});

describe('pickQuality: a level for this device', () => {
  it('laptops with integrated graphics get Medium (the spec: smooth on Medium)', () => {
    expect(pickQuality(laptop(INTEL_UHD))).toBe('medium');
    expect(pickQuality(laptop(INTEL_IRIS))).toBe('medium');
    expect(pickQuality(laptop(INTEL_ARC_IGPU))).toBe('medium');
    expect(pickQuality(laptop(AMD_APU))).toBe('medium');
  });

  it('a separate graphics card or an Apple M-chip gets High', () => {
    expect(pickQuality(laptop(NVIDIA))).toBe('high');
    expect(pickQuality(laptop(AMD_RX))).toBe('high');
    expect(pickQuality(laptop(INTEL_ARC_A770))).toBe('high');
    expect(pickQuality(laptop(APPLE_M2))).toBe('high');
  });

  it('software rendering (no real graphics chip) gets Low', () => {
    expect(pickQuality(laptop(SWIFTSHADER))).toBe('low');
    expect(pickQuality(laptop(LLVMPIPE))).toBe('low');
    expect(pickQuality(laptop(BASIC))).toBe('low');
  });

  it('phones get Low; tablets get Medium', () => {
    expect(pickQuality({ gpu: ADRENO, phone: true, tablet: false })).toBe('low');
    expect(pickQuality({ gpu: SAFARI, phone: false, tablet: true })).toBe('medium');
  });

  it('weak devices get Low, and 4 GB of memory is never High', () => {
    expect(pickQuality(laptop(INTEL_UHD, { cores: 2 }))).toBe('low');
    expect(pickQuality(laptop(INTEL_UHD, { memoryGb: 2 }))).toBe('low');
    expect(pickQuality(laptop(NVIDIA, { memoryGb: 4 }))).toBe('medium');
  });

  it('anything unknown gets Medium', () => {
    expect(pickQuality(laptop(''))).toBe('medium');
    expect(pickQuality(laptop(SAFARI))).toBe('medium'); // Safari on a Mac hides the chip's name
    expect(pickQuality({})).toBe('medium');
  });
});

describe('shouldPickQuality: pick a level for this device now?', () => {
  it('yes on the first visit (no level saved yet)', () => {
    expect(shouldPickQuality({ quality: null, qualityBy: 'auto' })).toBe(true);
    expect(shouldPickQuality({})).toBe(true);
  });

  it('no if the player picked the level by hand - not even after the rules change', () => {
    expect(shouldPickQuality({ quality: 'low', qualityBy: 'user' })).toBe(false);
    expect(shouldPickQuality({ quality: 'high', qualityBy: 'user', qualityVersion: QUALITY_VERSION })).toBe(false);
  });

  it('no if the game picked it by itself under the current rules (say, it dropped a level)', () => {
    expect(shouldPickQuality({ quality: 'low', qualityBy: 'auto', qualityVersion: QUALITY_VERSION })).toBe(false);
  });

  it('yes if the game picked it by itself under older rules (saved before QUALITY_VERSION existed)', () => {
    expect(shouldPickQuality({ quality: 'low', qualityBy: 'auto' })).toBe(true);
    expect(shouldPickQuality({ quality: 'low', qualityBy: 'auto', qualityVersion: QUALITY_VERSION - 1 })).toBe(true);
  });
});

/** Feed `seconds` of frames, each `frame` seconds long. Returns how many seconds in the first 'drop' came (or null). */
function run(watcher, frame, seconds) {
  for (let t = 0; t < seconds; t += frame) {
    if (watcher.add(frame) === 'drop') return t + frame;
  }
  return null;
}

describe('FrameRateWatcher: drop a level if the frame rate stays low', () => {
  it('a steady 60 fps never drops', () => {
    expect(run(new FrameRateWatcher(), 1 / 60, 60)).toBeNull();
  });

  it('a steady 20 fps drops once it has settled (4 s) and measured a full window (6 s)', () => {
    const when = run(new FrameRateWatcher(), 1 / 20, 60);
    expect(when).toBeGreaterThan(9.9);
    expect(when).toBeLessThan(10.2);
  });

  it("the line is 25 fps (choppy). 30 fps (a battery saver's limit) and 35 fps are smooth enough to keep", () => {
    expect(run(new FrameRateWatcher(), 1 / 24, 30)).not.toBeNull();
    expect(run(new FrameRateWatcher(), 1 / 26, 30)).toBeNull();
    expect(run(new FrameRateWatcher(), 1 / 30, 60)).toBeNull();
    expect(run(new FrameRateWatcher(), 1 / 35, 60)).toBeNull();
  });

  it('a few hiccups in a smooth game are not "slow"', () => {
    const watcher = new FrameRateWatcher();
    let dropped = false;
    for (let i = 0; i < 60 * 40; i++) {
      if (watcher.add(i % 120 === 0 ? 0.1 : 1 / 60) === 'drop') dropped = true; // a 100 ms hiccup every 2 s
    }
    expect(dropped).toBe(false);
  });

  it('a hidden window (a few frames a second) is not a slow computer', () => {
    expect(run(new FrameRateWatcher(), 0.25, 120)).toBeNull();
  });

  it('after a drop it settles and measures again - and drops again if that helped but was not enough', () => {
    const watcher = new FrameRateWatcher();
    expect(run(watcher, 1 / 15, 20)).not.toBeNull(); // 15 fps: drop (High -> Medium)
    watcher.reset(); // the rebuilt 3D view
    expect(run(watcher, 1 / 20, 20)).not.toBeNull(); // 20 fps: better, still too slow: drop again
  });

  it('if a drop did not help (something else holds the game at 20 fps), it stops dropping', () => {
    const watcher = new FrameRateWatcher();
    expect(run(watcher, 1 / 20, 20)).not.toBeNull();
    watcher.reset();
    expect(run(watcher, 1 / 20, 60)).toBeNull();
  });
});
