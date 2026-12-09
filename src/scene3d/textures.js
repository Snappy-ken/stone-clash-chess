/**
 * Procedural textures, painted on <canvas> in code (no image files).
 *
 * The key ingredient is a NOISE FIELD: a grid of smooth random values. Marble
 * is then just a sine wave whose stripes are bent by the noise:
 *
 *     t    = u * kx + v * ky + noise(u, v) * turbulence
 *     vein = 1 - |sin(PI * t)|      -> 1 exactly on the stripe lines, 0 between them
 *     vein = vein ^ sharpness       -> a high power keeps only thin lines
 *
 * Everything uses a seeded random generator, so the "random" stone looks the
 * same every time the page loads.
 *
 * TIME-SLICING: painting millions of pixels takes about a second. Done in one
 * go, the page would freeze (the 2D board couldn't be clicked). So the
 * painters are `async` and call `await tick()` every few rows: tick() pauses
 * for a moment once ~12 ms of work have been done, letting the browser handle
 * clicks and draw a frame, then the painting continues.
 */

/** Seeded random numbers in [0, 1). Same seed -> same sequence. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Let the browser handle input and draw a frame, then carry on. */
const yieldToBrowser = () =>
  globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0));

/** Returns tick(): `await tick()` gives the browser a breather once `budgetMs` of work has passed. */
export function createTicker(budgetMs = 12) {
  let last = performance.now();
  return async function tick() {
    if (performance.now() - last < budgetMs) return;
    await yieldToBrowser();
    last = performance.now();
  };
}
const noTick = async () => {};

const smooth = (t) => t * t * (3 - 2 * t);

/**
 * A square field of fractal "value noise", values 0..1. It TILES: the right
 * edge continues into the left edge, the top into the bottom. That lets piece
 * textures wrap around a lathe without a visible seam.
 * (size must be a power of two - see sampleField.)
 */
export async function createNoiseField(size = 256, seed = 1, { octaves = 5, baseCells = 4, tick = noTick } = {}) {
  const rand = mulberry32(seed);
  const data = new Float32Array(size * size);
  let amplitude = 1;
  for (let o = 0; o < octaves; o++) {
    const cells = baseCells << o; // each octave has twice as many (smaller) bumps
    const lattice = new Float32Array(cells * cells).map(() => rand());
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells;
      const y0 = fy | 0;
      const ty = smooth(fy - y0);
      const y1 = (y0 + 1) % cells; // "% cells" wraps around: that is what makes it tile
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells;
        const x0 = fx | 0;
        const tx = smooth(fx - x0);
        const x1 = (x0 + 1) % cells;
        const a = lattice[y0 * cells + x0];
        const b = lattice[y0 * cells + x1];
        const c = lattice[y1 * cells + x0];
        const d = lattice[y1 * cells + x1];
        data[y * size + x] += amplitude * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
      }
    }
    amplitude *= 0.5;
    await tick();
  }
  // Stretch to the full 0..1 range.
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  for (let i = 0; i < data.length; i++) data[i] = (data[i] - min) / (max - min);
  return { size, data };
}

/**
 * Read the noise field at (u, v) with smooth (bilinear) blending. Wraps around.
 * (The field size is a power of two, so "& mask" is a fast way to wrap.)
 */
export function sampleField(field, u, v) {
  const n = field.size;
  const mask = n - 1;
  const x = u * n;
  const y = v * n;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = x - xi;
  const ty = y - yi;
  const x0 = xi & mask;
  const y0 = yi & mask;
  const x1 = (x0 + 1) & mask;
  const y1 = (y0 + 1) & mask;
  const d = field.data;
  const a = d[y0 * n + x0];
  const b = d[y0 * n + x1];
  const c = d[y1 * n + x0];
  const e = d[y1 * n + x1];
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + e) * tx * ty;
}

/*
 * Speed trick: a LOOK-UP TABLE. Math.sin and Math.pow are slow when called
 * millions of times, but the vein brightness only depends on the fractional
 * part of t (0..1). So we compute it ONCE for 1024 values of that fraction and
 * then just look the answer up for each pixel.
 */
const LUT_SIZE = 1024;
function veinTable(sharpness) {
  const lut = new Float32Array(LUT_SIZE + 1);
  for (let i = 0; i <= LUT_SIZE; i++) {
    lut[i] = Math.pow(1 - Math.abs(Math.sin((i / LUT_SIZE) * Math.PI)), sharpness);
  }
  return lut;
}

function makeCanvas(width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Paint marble into a rectangle of an ImageData.
 * @param {object} p
 *   base, vein: [r, g, b] colours (0..255)
 *   dir:  [kx, ky] how many stripes run across u and v (integers = tileable)
 *   dir2: the same for a second, fainter set of veins
 *   turb: how strongly the noise bends the stripes
 *   sharp: vein thinness (higher = thinner)
 *   strength: vein opacity 0..1
 *   cloud: how strong the soft cloudy patches are
 *   scale: noise zoom (integers = tileable), offset: [u, v] where to read the noise
 *   edge: darken the rectangle's border (board tiles), 0 = off
 */
export async function paintMarble(img, x0, y0, w, h, field, p, tick = noTick) {
  const data = img.data; // a Uint8ClampedArray: it clamps to 0..255 by itself
  const W = img.width;
  const lut1 = veinTable(p.sharp);
  const lut2 = veinTable(p.sharp * 1.7);
  const [br, bg, bb] = p.base;
  const [vr, vg, vb] = p.vein;
  const strength2 = p.strength * 0.55;

  for (let y = 0; y < h; y++) {
    if ((y & 15) === 0) await tick();
    const v = y / h;
    const ey = Math.abs(2 * v - 1);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const n1 = sampleField(field, u * p.scale + p.offset[0], v * p.scale + p.offset[1]);
      const n2 = sampleField(field, u * p.scale * 2 + p.offset[1], v * p.scale * 2 + p.offset[0]);

      // Two sets of veins; keep whichever is stronger at this pixel.
      const t1 = u * p.dir[0] + v * p.dir[1] + (n1 + 0.5 * n2) * p.turb;
      const t2 = u * p.dir2[0] + v * p.dir2[1] + n2 * p.turb * 1.4;
      const vein1 = lut1[((t1 - Math.floor(t1)) * LUT_SIZE) | 0] * p.strength;
      const vein2 = lut2[((t2 - Math.floor(t2)) * LUT_SIZE) | 0] * strength2;
      const vein = vein1 > vein2 ? vein1 : vein2;

      let shade = (1 + (n1 - 0.5) * p.cloud) * (1 - vein); // soft cloudy light/dark patches
      if (p.edge) {
        const ex = Math.abs(2 * u - 1);
        const e2 = (ex > ey ? ex : ey) ** 2;
        shade *= 1 - p.edge * e2 * e2 * e2 * e2 * e2; // e^10: slightly darker near the tile edges
      }

      const i = ((y0 + y) * W + (x0 + x)) * 4;
      data[i] = br * shade + vr * vein;
      data[i + 1] = bg * shade + vg * vein;
      data[i + 2] = bb * shade + vb * vein;
      data[i + 3] = 255;
    }
  }
}

/** A tileable marble texture for the pieces. */
export async function pieceMarbleCanvas(size, field, style, tick = noTick) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  await paintMarble(img, 0, 0, size, size, field, style, tick);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

const jitter = (rand, color, amount) => {
  const k = (rand() - 0.5) * amount;
  return color.map((c) => c + k);
};

/**
 * The 8x8 playing surface: every square gets its OWN marble pattern
 * (different vein angle, density and noise offset), then thin grout lines.
 * Canvas top = rank 8 (far side), canvas left = the a-file.
 */
export async function boardCanvas(size, field, { seed = 7, tick = noTick } = {}) {
  const rand = mulberry32(seed);
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const cell = size / 8;

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const rank = 8 - row;
      const isLight = (col + rank) % 2 === 0; // a1 (col 0, rank 1) is dark
      const angle = (isLight ? 0.6 : -0.5) + (rand() - 0.5) * 0.9;
      const freq = 0.8 + rand() * 1.2;
      const style = {
        base: jitter(rand, isLight ? [224, 216, 200] : [78, 64, 53], 14),
        vein: isLight ? [126, 116, 106] : [176, 156, 132],
        dir: [Math.cos(angle) * freq, Math.sin(angle) * freq],
        dir2: [Math.cos(angle + 1.3) * freq * 1.6, Math.sin(angle + 1.3) * freq * 1.6],
        turb: 2 + rand() * 1.6,
        sharp: 9 + rand() * 9,
        strength: 0.5 + rand() * 0.3,
        cloud: isLight ? 0.14 : 0.3,
        scale: 0.55 + rand() * 0.5,
        offset: [rand() * 10, rand() * 10],
        edge: 0.12,
      };
      const x0 = Math.round(col * cell);
      const y0 = Math.round(row * cell);
      await paintMarble(img, x0, y0, Math.round((col + 1) * cell) - x0, Math.round((row + 1) * cell) - y0, field, style, tick);
    }
  }
  ctx.putImageData(img, 0, 0);

  // Grout lines between the squares (dark line + faint highlight beside it).
  const lw = Math.max(1, size / 700);
  for (let i = 0; i <= 8; i++) {
    const p = Math.round(i * cell);
    ctx.fillStyle = 'rgba(24, 17, 12, 0.85)';
    ctx.fillRect(p - lw, 0, lw * 2, size);
    ctx.fillRect(0, p - lw, size, lw * 2);
    ctx.fillStyle = 'rgba(255, 240, 220, 0.10)';
    ctx.fillRect(p + lw, 0, lw, size);
    ctx.fillRect(0, p + lw, size, lw);
  }
  return canvas;
}

/**
 * Stone tiles / blocks for the floor and the walls. Returns { color, bump }:
 * two canvases - the colour, and a height map where grout lines are dark (low).
 */
export async function stoneCanvas({ size = 1024, cols = 4, rows = 4, stagger = false, seed = 3, base = [64, 57, 51], field, tick = noTick }) {
  const rand = mulberry32(seed);
  const color = makeCanvas(size);
  const bump = makeCanvas(size);
  const c = color.getContext('2d');
  const b = bump.getContext('2d');
  const img = c.createImageData(size, size);
  const bimg = b.createImageData(size, size);

  const tileW = size / cols;
  const tileH = size / rows;
  const grout = Math.max(2, size / 220);
  const tints = Array.from({ length: rows * (cols + 1) }, () => 0.82 + rand() * 0.3);

  for (let y = 0; y < size; y++) {
    if ((y & 15) === 0) await tick();
    const row = Math.floor(y / tileH);
    const shift = stagger && row % 2 ? tileW / 2 : 0;
    const ly = y - row * tileH;
    for (let x = 0; x < size; x++) {
      const sx = (x + shift) % size;
      const col = Math.floor(sx / tileW);
      const lx = sx - col * tileW;
      const tint = tints[row * (cols + 1) + col];
      const n = sampleField(field, x / size, y / size); // big mottling (tileable)
      const fine = sampleField(field, (x / size) * 4 + 0.37, (y / size) * 4 + 0.71); // small pits
      const edgeDist = Math.min(lx, tileW - lx, ly, tileH - ly);
      const inGrout = edgeDist < grout;
      const bevel = inGrout ? 0 : Math.min(1, (edgeDist - grout) / (grout * 2.5)); // rounded tile edges

      const shade = inGrout ? 0.35 : tint * (0.78 + n * 0.32 + (fine - 0.5) * 0.18) * (0.75 + 0.25 * bevel);
      const i = (y * size + x) * 4;
      img.data[i] = base[0] * shade;
      img.data[i + 1] = base[1] * shade;
      img.data[i + 2] = base[2] * shade;
      img.data[i + 3] = 255;

      const height = inGrout ? 0 : 150 + bevel * 80 + (fine - 0.5) * 50;
      bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = height;
      bimg.data[i + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  b.putImageData(bimg, 0, 0);
  return { color, bump };
}

/**
 * The carved board frame (seen from above), with a-h and 1-8 cut into it.
 * In the bump map the letters are dark = carved in.
 *
 * Returns two versions: { w: { color, bump }, b: { color, bump } }.
 * Both players watch the same screen, so the labels must be upright for
 * whichever side the camera is on: `w` has them upright from White's side,
 * `b` has every label turned 180 degrees (in place) for Black's side.
 *
 * Layout: the canvas covers the frame's full outer width `outer`; the playing
 * area is `inner` wide. Canvas top = far side (rank 8), left = a-file side.
 */
export async function frameCanvas({ size = 1024, outer, inner, field, tick = noTick }) {
  // 1. The unlabelled stone (the slow part) is painted once...
  const color = makeCanvas(size);
  const bump = makeCanvas(size);
  const c = color.getContext('2d');
  const b = bump.getContext('2d');

  // Dark stone with soft mottling.
  const img = c.createImageData(size, size);
  const bimg = b.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    if ((y & 15) === 0) await tick();
    for (let x = 0; x < size; x++) {
      const n = sampleField(field, (x / size) * 2, (y / size) * 2);
      const fine = sampleField(field, (x / size) * 9 + 0.5, (y / size) * 9 + 0.2);
      const shade = 0.75 + n * 0.35 + (fine - 0.5) * 0.15;
      const i = (y * size + x) * 4;
      img.data[i] = 56 * shade;
      img.data[i + 1] = 47 * shade;
      img.data[i + 2] = 40 * shade;
      img.data[i + 3] = 255;
      bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = 185 + (fine - 0.5) * 60;
      bimg.data[i + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  b.putImageData(bimg, 0, 0);

  const px = (units) => (units / outer) * size; // board units -> canvas pixels
  const center = size / 2;
  const border = (outer - inner) / 2;
  const mid = inner / 2 + border / 2; // distance from the centre to the middle of the border

  // A carved groove running around the frame, just inside each edge.
  for (const ctx of [c, b]) {
    ctx.strokeStyle = ctx === c ? 'rgba(18, 13, 10, 0.55)' : '#3a3a3a';
    ctx.lineWidth = px(0.025);
    for (const d of [inner / 2 + border * 0.16, outer / 2 - border * 0.16]) {
      ctx.strokeRect(center - px(d), center - px(d), px(d * 2), px(d * 2));
    }
  }

  // 2. ...then copied twice, and each copy gets its letters and numbers:
  //    bronze-filled in the colour map, carved (black) in the bump map.
  const fontPx = px(border * 0.5);
  const FILES = 'abcdefgh';

  const labelled = (rotation) => {
    const copy = { color: makeCanvas(size), bump: makeCanvas(size) };
    const contexts = [copy.color.getContext('2d'), copy.bump.getContext('2d')];
    contexts[0].drawImage(color, 0, 0);
    contexts[1].drawImage(bump, 0, 0);

    const drawLabel = (text, ux, uy) => {
      contexts.forEach((ctx, i) => {
        ctx.save();
        ctx.translate(center + px(ux), center + px(uy)); // move to the label's spot...
        ctx.rotate(rotation); // ...and turn it there, so it stays on the same file / rank
        ctx.font = `700 ${fontPx}px Georgia, 'Times New Roman', serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = i === 0 ? '#b08a56' : '#000';
        ctx.fillText(text, 0, 0);
        ctx.restore();
      });
    };

    for (let i = 0; i < 8; i++) {
      const along = i - 3.5; // centre of the file / rank, in board units
      drawLabel(FILES[i], along, mid); // White's edge
      drawLabel(FILES[i], along, -mid); // Black's edge
      drawLabel(String(i + 1), -mid, -along); // a-file side (rank 1 nearest to White)
      drawLabel(String(i + 1), mid, -along); // h-file side
    }
    return copy;
  };

  return { w: labelled(0), b: labelled(Math.PI) };
}

/** Soft round glow (white centre, transparent edge) for flames and dust. */
export function glowCanvas(size = 128) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}
