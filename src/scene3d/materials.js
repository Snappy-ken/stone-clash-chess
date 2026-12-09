import * as THREE from 'three';
import { createTicker, createNoiseField, pieceMarbleCanvas, boardCanvas, stoneCanvas, frameCanvas } from './textures.js';
import { FRAME_OUTER, PLAY_SIZE } from './coords.js';

/*
 * All materials of the scene, built once.
 *
 * MeshPhysicalMaterial is three.js's most realistic material. The settings that matter here:
 *   roughness           0 = mirror-smooth, 1 = chalky
 *   clearcoat           an extra glossy "varnish" layer on top - that's the polished-stone shine
 *   clearcoatRoughness  how sharp the reflections in that layer are
 * The reflections themselves come from scene.environment (see environment.js).
 */

const WHITE_MARBLE = {
  base: [236, 231, 222],
  vein: [146, 143, 146],
  dir: [1, 2], // integers so the texture tiles around the pieces without a seam
  dir2: [3, -1],
  turb: 2.4,
  sharp: 14,
  strength: 0.55,
  cloud: 0.1,
  scale: 1,
  offset: [0.13, 0.57],
};

const BLACK_STONE = {
  base: [26, 24, 25],
  vein: [92, 88, 86],
  dir: [2, 1],
  dir2: [-1, 3],
  turb: 2.8,
  sharp: 20,
  strength: 0.5,
  cloud: 0.5,
  scale: 1,
  offset: [0.71, 0.29],
};

function canvasTexture(canvas, { anisotropy = 1, srgb = true, repeat = null } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace; // colour maps are sRGB; bump maps are plain data
  tex.anisotropy = anisotropy; // keeps the board sharp when seen at a low angle
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  return tex;
}

/** Async: the textures are painted a slice at a time (see "time-slicing" in textures.js). */
export async function createMaterials(quality, renderer) {
  const anisotropy = Math.min(quality.anisotropy, renderer.capabilities.getMaxAnisotropy());
  const tick = createTicker();
  const field = await createNoiseField(256, 1234, { tick });

  // ---- pieces
  const whiteMap = canvasTexture(await pieceMarbleCanvas(quality.pieceTexture, field, WHITE_MARBLE, tick), { anisotropy, repeat: [2, 1] });
  const blackMap = canvasTexture(await pieceMarbleCanvas(quality.pieceTexture, field, BLACK_STONE, tick), { anisotropy, repeat: [2, 1] });
  // A satin finish, not a wet gloss: on a carved figure, mirror-sharp reflections
  // slide over every curve and smear the carving (it looked like melted wax);
  // soft ones let the light and shade show the shapes. The black stone keeps a
  // little more polish - on a dark stone the sheen is what shows its form.
  const piece = {
    w: new THREE.MeshPhysicalMaterial({
      name: 'white-marble',
      map: whiteMap,
      roughness: 0.45,
      clearcoat: 0.3,
      clearcoatRoughness: 0.3,
    }),
    b: new THREE.MeshPhysicalMaterial({
      name: 'black-stone',
      map: blackMap,
      roughness: 0.4,
      clearcoat: 0.55,
      clearcoatRoughness: 0.24,
    }),
  };
  // Little details (the bishop's slit, the knight's eyes): dark and matte.
  const detail = new THREE.MeshStandardMaterial({ name: 'detail', color: 0x0d0b0a, roughness: 0.7 });

  // ---- board squares (every square has its own marble pattern)
  const board = new THREE.MeshPhysicalMaterial({
    name: 'board',
    map: canvasTexture(await boardCanvas(quality.boardTexture, field, { tick }), { anisotropy }),
    roughness: 0.35,
    clearcoat: 0.7,
    clearcoatRoughness: 0.14,
  });

  // ---- carved frame: top face with the labels + plain sides
  const frameTex = await frameCanvas({ size: quality.frameTexture, outer: FRAME_OUTER, inner: PLAY_SIZE + 0.06, field, tick });
  // The frame geometry's top face has UVs equal to its x/y position (-4.7 .. 4.7),
  // so repeat + offset squeeze that range into 0..1.
  const fitFrame = (tex) => {
    tex.repeat.set(1 / FRAME_OUTER, 1 / FRAME_OUTER);
    tex.offset.set(0.5, 0.5);
    return tex;
  };
  // One set of label textures per side the camera can watch from (see frameCanvas).
  const frameLabels = {};
  for (const side of ['w', 'b']) {
    frameLabels[side] = {
      map: fitFrame(canvasTexture(frameTex[side].color, { anisotropy })),
      bumpMap: fitFrame(canvasTexture(frameTex[side].bump, { anisotropy, srgb: false })),
    };
  }
  const frameTop = new THREE.MeshPhysicalMaterial({
    name: 'frame-top',
    ...frameLabels.w,
    bumpScale: 3,
    roughness: 0.42,
    clearcoat: 0.5,
    clearcoatRoughness: 0.25,
  });
  /** Turn the frame's letters and numbers upright for side 'w' or 'b'. */
  const setFrameLabels = (side) => Object.assign(frameTop, frameLabels[side]);

  // ---- rough stone for the hall: floor tiles and wall blocks
  // (texture.clone() shares the same image on the GPU, only the repeat differs)
  const floorTex = await stoneCanvas({ size: 1024, cols: 4, rows: 4, seed: 11, base: [70, 63, 56], field, tick });
  const floorMap = canvasTexture(floorTex.color, { anisotropy, repeat: [10, 10] });
  const floor = new THREE.MeshStandardMaterial({
    name: 'floor',
    map: floorMap,
    bumpMap: canvasTexture(floorTex.bump, { anisotropy, srgb: false, repeat: [10, 10] }),
    bumpScale: 2,
    roughness: 0.82,
  });
  const frameSideMap = floorMap.clone();
  frameSideMap.repeat.set(0.4, 0.4);
  const frameSide = new THREE.MeshStandardMaterial({ name: 'frame-side', map: frameSideMap, color: 0x9a8a7c, roughness: 0.6 });

  // The walls are far away in the fog, so a smaller texture is plenty.
  const wallTex = await stoneCanvas({ size: 512, cols: 4, rows: 8, stagger: true, seed: 5, base: [58, 52, 47], field, tick });
  const wallMap = canvasTexture(wallTex.color, { anisotropy, repeat: [16, 3] });
  const wall = new THREE.MeshStandardMaterial({
    name: 'wall',
    map: wallMap,
    bumpMap: canvasTexture(wallTex.bump, { anisotropy, srgb: false, repeat: [16, 3] }),
    bumpScale: 3,
    roughness: 0.9,
  });
  const plinthMap = wallMap.clone();
  plinthMap.repeat.set(1.5, 0.4);
  const plinth = new THREE.MeshStandardMaterial({ name: 'plinth', map: plinthMap, roughness: 0.75 });

  return { piece, detail, board, frameTop, frameSide, floor, wall, plinth, frameLabels, setFrameLabels };
}
