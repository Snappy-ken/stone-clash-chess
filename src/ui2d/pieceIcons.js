/**
 * Original 2D piece icons for Stone Clash, drawn as SVG (no Unicode chess
 * symbols - those turn into emoji on some phones).
 *
 * Every piece lives in a 45 x 45 box, standing on a base whose bottom edge is at y = 39.5.
 * Each piece is a list of shapes ("parts"). We draw the parts with a fill and
 * an outline, then draw a few "detail" lines on top (the bishop's slit, the
 * knight's eye...).
 */

/*
 * The knight's horse-head outline, written as drawing commands instead of a raw
 * SVG string. That way the 3D knight (Phase 2) can extrude the SAME outline:
 *   ['M', x, y]                    move to
 *   ['L', x, y]                    straight line to
 *   ['C', c1x, c1y, c2x, c2y, x, y] cubic Bezier curve to
 * The horse faces left. y grows downwards (SVG style).
 */
export const KNIGHT_OUTLINE = [
  ['M', 14, 35.5],
  ['C', 14.5, 31.5, 17, 28.5, 20.5, 25.5], // front of the neck up to the throat
  ['C', 17.5, 26.5, 14, 27.5, 11.5, 27], // under the jaw to the chin
  ['C', 9.5, 26.5, 8.5, 25, 9, 23], // chin round to the muzzle
  ['C', 10, 20, 13.5, 16.5, 16.5, 13], // nose bridge up to the forehead
  ['C', 17.5, 11.5, 18.5, 10, 19.5, 8.5], // forehead to the ear
  ['L', 21.5, 5.5], // ear tip
  ['L', 23.5, 9], // back of the ear
  ['C', 29, 10, 33.5, 15, 34, 23], // back of the head (mane)
  ['C', 34.2, 28, 33.5, 32, 33, 35.5], // back of the neck down to the base
];

export function outlineToSvgPath(commands) {
  return commands.map(([cmd, ...nums]) => cmd + nums.join(' ')).join(' ') + ' Z';
}

/** A trapezoid base, half-width w at the bottom. */
const base = (w) => `<path d="M${22.5 - w} 39.5 H${22.5 + w} L${21 + w} 35.5 H${24 - w} Z"/>`;

const SHAPES = {
  p: {
    parts: [
      '<path d="M16 35.5 C17.5 31 19.5 27.5 19.8 23.5 H25.2 C25.5 27.5 27.5 31 29 35.5 Z"/>',
      base(11),
      '<circle cx="22.5" cy="16.5" r="5.5"/>',
      '<ellipse cx="22.5" cy="23" rx="5.8" ry="1.9"/>',
    ],
    details: '',
  },
  r: {
    parts: [
      '<path d="M14.5 32.5 L15.5 17.5 H29.5 L30.5 32.5 Z"/>',
      '<path d="M13 14.5 V9 H17 V11.5 H20.5 V9 H24.5 V11.5 H28 V9 H32 V14.5 Z"/>',
      '<rect x="13" y="14.5" width="19" height="3" rx="0.6"/>',
      '<rect x="12" y="32.5" width="21" height="3" rx="0.6"/>',
      base(12.5),
    ],
    details: '',
  },
  n: {
    parts: [`<path d="${outlineToSvgPath(KNIGHT_OUTLINE)}"/>`, base(12.5)],
    details:
      '<circle cx="18.3" cy="15.6" r="1.1" class="dot"/>' +
      '<circle cx="11.3" cy="23.4" r="0.8" class="dot"/>' +
      '<path d="M25 11.5 C29.3 13.5 31.3 18.5 31.4 25"/>',
  },
  b: {
    parts: [
      '<path d="M15 35.5 C17.5 31.5 19.6 28.5 19.8 25.5 H25.2 C25.4 28.5 27.5 31.5 30 35.5 Z"/>',
      base(12),
      '<path d="M22.5 9 C16.5 13 15 17.5 16 20.5 C16.8 22.6 19 23.6 22.5 23.6 C26 23.6 28.2 22.6 29 20.5 C30 17.5 28.5 13 22.5 9 Z"/>',
      '<ellipse cx="22.5" cy="25" rx="7" ry="2"/>',
      '<circle cx="22.5" cy="7.4" r="2.2"/>',
    ],
    details: '<path d="M24.8 13.2 L20.6 18.6"/>',
  },
  q: {
    parts: [
      '<path d="M13.5 35.5 C15.5 30.5 17 26.5 17.5 23 H27.5 C28 26.5 29.5 30.5 31.5 35.5 Z"/>',
      base(12.5),
      '<path d="M14.5 23 L10.5 12.5 L17 18 L16.5 10 L21 17 L22.5 8.5 L24 17 L28.5 10 L28 18 L34.5 12.5 L30.5 23 Z"/>',
      '<circle cx="10.5" cy="12" r="2"/>',
      '<circle cx="16.5" cy="9.5" r="2"/>',
      '<circle cx="22.5" cy="7.8" r="2"/>',
      '<circle cx="28.5" cy="9.5" r="2"/>',
      '<circle cx="34.5" cy="12" r="2"/>',
      '<ellipse cx="22.5" cy="23" rx="8.3" ry="2"/>',
    ],
    details: '',
  },
  k: {
    parts: [
      '<path d="M13.5 35.5 C15.5 30.5 17 26.5 17.5 23 H27.5 C28 26.5 29.5 30.5 31.5 35.5 Z"/>',
      base(12.5),
      '<path d="M21.3 4 H23.7 V6.8 H26.3 V9.2 H23.7 V14.6 H21.3 V9.2 H18.7 V6.8 H21.3 Z"/>',
      '<path d="M14.5 23 C13 18.5 15.5 14.5 22.5 14.5 C29.5 14.5 32 18.5 30.5 23 Z"/>',
      '<ellipse cx="22.5" cy="23" rx="8.3" ry="2"/>',
    ],
    details: '<path d="M16.2 19.2 C20 17.9 25 17.9 28.8 19.2"/>',
  },
};

const STYLE = {
  // White: ivory fill, dark outline, dark details.
  w: { fill: '#f4f0e6', outline: '#1c1916', outlineWidth: 1.5, inner: null, detail: '#1c1916' },
  // Black: a thick dark outline first, then a thin warm-grey line on top so the
  // separate parts (collar, crown...) stay readable on a dark body.
  b: { fill: '#2a2521', outline: '#0b0a09', outlineWidth: 2.6, inner: '#7a6f63', detail: '#e6dfd3' },
};

const cache = new Map();

/**
 * SVG markup for one piece.
 * @param {'w'|'b'} color
 * @param {'p'|'n'|'b'|'r'|'q'|'k'} type
 */
export function pieceSvg(color, type) {
  const key = color + type;
  if (cache.has(key)) return cache.get(key);

  const shape = SHAPES[type];
  const s = STYLE[color];
  const parts = shape.parts.join('');
  const layers = [
    `<g fill="${s.fill}" stroke="${s.outline}" stroke-width="${s.outlineWidth}" stroke-linejoin="round">${parts}</g>`,
  ];
  if (s.inner) {
    layers.push(`<g fill="${s.fill}" stroke="${s.inner}" stroke-width="0.9" stroke-linejoin="round">${parts}</g>`);
  }
  if (shape.details) {
    // Lines get the detail colour; small dots (eye, nostril) are filled with it.
    const details = shape.details.replace(/class="dot"/g, `fill="${s.detail}" stroke="none"`);
    layers.push(`<g fill="none" stroke="${s.detail}" stroke-width="1.5" stroke-linecap="round">${details}</g>`);
  }

  const svg = `<svg viewBox="0 0 45 45" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">${layers.join('')}</svg>`;
  cache.set(key, svg);
  return svg;
}
