/**
 * The 3D view ("the movie"). It is watch-only: it listens to the
 * GameController's events and never makes moves itself.
 */
import { Stage3D } from './Stage3D.js';
import { QUALITY_PRESETS } from './quality.js';
import { createMaterials } from './materials.js';
import { applyEnvironment } from './environment.js';
import { createBoard } from './board.js';
import { createHall } from './hall.js';
import { createLights } from './lights.js';
import { createDust } from './dust.js';
import { createPieceFactory } from './pieceFactory.js';
import { PieceSet } from './PieceSet.js';
import { createTicker } from './textures.js';
import { Emitter } from '../game/Emitter.js';
import { Timeline } from '../cinema/Timeline.js';
import { MovePlayer } from '../cinema/MovePlayer.js';
import { createEffects } from '../cinema/effects.js';
import { CameraDirector } from '../cinema/cameraDirector.js';
import { playMove } from '../cinema/moveAnimations.js';
import { showCheckGlow, clearCheckGlow, hideBeatenKing, bowBeaten } from '../cinema/checkEffects.js';
import { createLife } from '../cinema/life.js';

/** Every texture used by the materials in the scene (each one once). */
function texturesIn(scene) {
  const found = new Set();
  scene.traverse((obj) => {
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of list) {
      for (const value of Object.values(material ?? {})) {
        if (value?.isTexture) found.add(value);
      }
    }
  });
  return found;
}

/** "Flip board" on = watching from Black's side. */
const sideFor = (flipped) => (flipped ? 'b' : 'w');

/**
 * Builds the whole 3D view. Async: the textures are painted in slices and the
 * shaders compiled in the background, so the page never freezes while loading.
 * `quality`: 'low' | 'medium' | 'high' (see quality.js).
 * `flipped`: start on Black's side (the saved "Flip board" setting).
 */
export async function createScene3D(container, controller, { quality = 'medium', flipped = false } = {}) {
  const preset = QUALITY_PRESETS[quality] ?? QUALITY_PRESETS.medium;
  const stage = new Stage3D(container, preset, { side: sideFor(flipped) });
  try {
    return await fillStage(stage, controller, preset);
  } catch (err) {
    stage.dispose(); // don't leave half a 3D view behind (the page shows a message instead)
    throw err;
  }
}

/** Everything in the 3D view: the hall, the board, the pieces - and the movie that follows the game. */
async function fillStage(stage, controller, preset) {
  const { scene, renderer } = stage;

  const materials = await createMaterials(preset, renderer);
  materials.setFrameLabels(stage.side);
  applyEnvironment(renderer, scene);
  const hall = createHall(materials);
  const board = createBoard(materials);
  scene.add(hall, board);

  const lights = createLights(preset);
  scene.add(lights.group);
  stage.onUpdate(lights.update);

  const dust = createDust(preset.dust);
  scene.add(dust.object);
  stage.onUpdate(dust.update);
  stage.onResize(({ height, pixelRatio }) => dust.setViewport(height * pixelRatio, stage.camera.fov));

  // Everything the moves animate runs on ONE timeline (so Skip, speed and slow motion apply to all of it).
  const timeline = new Timeline();

  // Glow, flash, shatter, dust, shake. Created now, before the shaders are
  // compiled below, because the flash's light must be part of them from the start.
  const effects = createEffects(scene, { timeline, stage, materials, quality: preset });
  stage.onResize(({ height, pixelRatio }) => effects.setViewport(height * pixelRatio, stage.camera.fov));

  // ---- pieces follow the game, one animated move at a time
  // (The figures are carved now - in small slices, so the page keeps breathing.)
  const factory = await createPieceFactory({ materials, segments: preset.latheSegments, cell: preset.sculptCell, tick: createTicker() });
  const pieces = new PieceSet(scene, factory);
  const pieceAt = (square) => controller.pieceAt(square);
  // Performance: draw what is nearest the camera first - the pieces, then the board,
  // then the hall. The graphics card then skips the hidden parts (the floor under the
  // board, the squares under the pieces) before working out their lighting: the same
  // picture for about 13% less work. (A group's renderOrder applies to everything in it.)
  pieces.group.renderOrder = -3;
  board.renderOrder = -2;
  hall.renderOrder = -1;

  const player = new MovePlayer(timeline);
  const director = new CameraDirector({ stage, timeline, pieces });
  // Cues for the rest of the page: 'sound', 'captured', 'check', 'checkmate' (main.js passes them on).
  const cues = new Emitter();
  // While Undo / New game cuts the animations short, their cues are stale - those
  // moves no longer happened (no "Check!" for a check that was taken back).
  let quiet = false;
  const emit = (event, data) => {
    if (!quiet) cues.emit(event, data);
  };
  // The pieces' idle life: they breathe and look round while they wait (cinema/life.js) -
  // unless the player asked their computer for less motion.
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const life = createLife({ pieces, enabled: !calm?.matches });
  const onCalmChange = (event) => life.setEnabled(!event.matches);
  calm?.addEventListener?.('change', onCalmChange);
  // Everything the move animations need:
  const cast = { timeline, pieces, effects, director, emit, life, state: {} };
  let shadowWait = 0; // seconds until the idle life's next shadow redraw
  stage.onUpdate((dt) => {
    timeline.update(dt);
    life.update(dt);
    if (player.busy) {
      stage.requestShadowUpdate(); // pieces are moving: their shadows must follow
    } else if (life.active) {
      // Breathing and glancing move the shadows only a little: a few redraws a second
      // are enough, and each one costs the graphics card a whole extra pass.
      shadowWait -= dt;
      if (shadowWait <= 0) {
        shadowWait = 1 / preset.lifeShadowRate;
        stage.requestShadowUpdate();
      }
    }
  });

  let disposed = false; // taken down (see dispose() below)

  const resyncNow = () => {
    if (disposed) return;
    clearCheckGlow(cast);
    effects.clear();
    pieces.sync(pieceAt);
    // In check right now (say, after Undo)? Then that king glows, as it would have after the move.
    const status = controller.status();
    if (status.inCheck && !status.over) showCheckGlow(cast, pieces.at(status.checkSquare));
    // Over by checkmate (say, the page was reloaded after it)? Then the beaten king is rubble
    // already, and its side stands bowed.
    hideBeatenKing(pieces, status);
    bowBeaten(pieces, status);
    stage.requestShadowUpdate();
  };
  // Undo / New game: finish any animation instantly (and silently) first, then match the real board.
  const resync = () => {
    if (!player.busy) return resyncNow();
    quiet = true;
    player.skip();
    player.idle().then(() => {
      if (disposed) return;
      quiet = false;
      resyncNow();
    });
  };

  let failed = false;
  player.on('error', () => {
    failed = true;
  });
  player.on('busy', (busy) => {
    if (busy) return;
    stage.requestShadowUpdate(); // the final positions
    // Safety net: once the animations are done, the 3D board must match the real one.
    if (failed || !pieces.matches(pieceAt)) resyncNow();
    failed = false;
  });

  resyncNow(); // the pieces must be on the board for the shaders to be compiled below

  // Compile every shader now, without blocking the page (instead of freezing on the first frame)...
  await stage.compile();
  // ...and upload the textures to the graphics card one at a time, for the same reason.
  // (Both sets of frame labels: the one for the other side isn't in the scene yet,
  // and uploading it in the middle of a Flip board swing would make it stutter.)
  const textures = texturesIn(scene);
  for (const set of Object.values(materials.frameLabels)) {
    for (const texture of Object.values(set)) textures.add(texture);
  }
  const tick = createTicker();
  for (const texture of textures) {
    renderer.initTexture(texture);
    await tick();
  }
  // One warm-up frame while the "loading" text still covers the canvas. It compiles
  // the shadow shaders - including those of the chunks and dust, which are drawn
  // just this once, hidden inside the plinth. (And with bloom, the bloom's own shaders.)
  effects.warmUp(true);
  stage.render();
  effects.warmUp(false);

  // From now on, the 3D view follows the game. (Only now, and with no `await`
  // between here and the end: the page switches its sounds, banner and captured
  // row over to the 3D view's cues the moment this function returns - so every
  // move is shown either the 2D-only way or the 3D way, never both.)
  // Moves made while loading are simply caught up on, without animation.
  resyncNow();
  stage.start();
  // The 2D board has already updated; now the 3D scene plays the move.
  const stopFollowing = [
    controller.on('move', (move) => player.play(() => playMove(cast, move))),
    controller.on('undo', resync),
    controller.on('reset', resync),
  ];

  /**
   * Flip board: swing the camera round to the other player's side. The frame's
   * letters and numbers turn round half-way, while the camera looks across the
   * board from the side - both ways round look equally sideways then, so the
   * swap is hard to notice.
   */
  function setFlipped(isFlipped) {
    const side = sideFor(isFlipped);
    if (side === stage.side) return;
    stage.swingTo(side, { onHalfway: () => materials.setFrameLabels(side) });
  }

  return {
    stage,
    pieces,
    materials,
    factory,
    player, // 'busy' events (lock input, show Skip) and skip()
    cues, // 'sound', 'captured', 'check', 'checkmate'
    setFlipped,
    /** Animation speed setting: 1, 1.5 or 2. */
    setAnimationSpeed(speed) {
      timeline.speed = speed;
    },
    /** Cinematic camera setting: on = the director films each move; off = the camera stays put. */
    setCinematic(on) {
      director.enabled = Boolean(on);
    },
    /**
     * Take the 3D view down for good (the graphics quality changed: a new one is
     * built). A move still playing is finished at once, as with Skip - its cues
     * still come (that move did happen: say, the victory card after a checkmate).
     */
    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const stop of stopFollowing) stop();
      calm?.removeEventListener?.('change', onCalmChange);
      player.skip();
      await player.idle();
      stage.dispose();
    },
  };
}
