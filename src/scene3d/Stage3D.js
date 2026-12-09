import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { defaultView, swingView, MIN_POLAR, MAX_POLAR } from './cameraViews.js';
import { easeInOutCubic } from '../cinema/easing.js';

const FOV = 38; // vertical field of view, in degrees
const MIN_WIDE_ASPECT = 1.3;
const FOG_COLOR = 0x0a0807;
const SWING_SECONDS = 1.6; // how long "Flip board" takes to swing the camera round
const BOARD_CENTRE = new THREE.Vector3(0, 0, 0);
// Bloom (High only): how strong the glow is, how far it spreads, and how bright
// something must be to glow (1 = white; flames and glows are brighter than white).
const BLOOM = { strength: 0.5, radius: 0.45, threshold: 0.9 };

/**
 * Stage3D owns the renderer, the camera, the orbit controls and the frame loop.
 * Other modules add objects to `stage.scene` and register per-frame work with
 * `stage.onUpdate((dt, time) => ...)`.
 */
export class Stage3D {
  #updaters = new Set();
  #resizeListeners = new Set();
  #frameTimeListeners = new Set();
  #insets = { left: 0, right: 0 };
  #size = { width: 1, height: 1 };
  #swing = null; // the camera swing in progress, if any
  #shot = null; // the camera director's shot in progress, if any (see takeCamera)
  #shake = { offset: new THREE.Vector3(), roll: 0 }; // camera shake, only while a frame is drawn
  #side;
  #composer = null; // bloom (High only), see #createComposer
  #resizeObserver;
  #unwatchPixelRatio = null;

  /**
   * @param {HTMLElement} container
   * @param {object} quality  a preset from quality.js
   * @param {object} [options]
   * @param {'w'|'b'} [options.side]  which player's side the camera starts on
   */
  constructor(container, quality, { side = 'w' } = {}) {
    this.container = container;
    this.quality = quality;
    this.#side = side;

    // ---- renderer
    // (With bloom, the scene is drawn off-screen first, and that picture smooths
    // its own edges - see #createComposer - so the screen's smoothing would be wasted.)
    const renderer = new THREE.WebGLRenderer({ antialias: quality.antialias && !quality.bloom, powerPreference: 'high-performance' });
    this.renderer = renderer;
    this.#applyPixelRatio();
    renderer.toneMapping = THREE.ACESFilmicToneMapping; // film-like handling of bright light
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // softened by light.shadow.radius
    // Shadows only change when pieces move, so we re-draw the shadow map on request, not every frame.
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.domElement.className = 'stage-canvas';
    container.appendChild(renderer.domElement);

    // ---- scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(FOG_COLOR);
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, 0.026);

    // ---- camera + orbit controls (orbit and zoom only - moves are never made in 3D)
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 120);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    Object.assign(this.controls, {
      enableDamping: true, // smooth, "heavy" camera motion
      dampingFactor: 0.08,
      enablePan: false, // keep the board in the middle
      minDistance: 6, // never close enough to clip through a piece
      maxDistance: 18, // never out through the hall's pillars
      minPolarAngle: MIN_POLAR,
      maxPolarAngle: MAX_POLAR, // never down at (or under) the board's level
    });
    // Touch: one finger turns the camera, two fingers zoom (pinch) and tilt.
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
    // The orbit controls switch off ALL touch scrolling on the canvas. We leave
    // that to the stylesheet instead: on a phone, a finger moving up or down
    // must still scroll the page (styles.css: touch-action).
    renderer.domElement.style.touchAction = '';

    if (quality.bloom) this.#composer = this.#createComposer();
    this.#resize();
    this.#resizeObserver = new ResizeObserver(() => this.#resize());
    this.#resizeObserver.observe(container);
    this.#watchPixelRatio();
    this.resetView();

    // ---- frame loop (started by start(), once everything is loaded)
    this.timer = new THREE.Timer();
    this.timer.connect(document); // pauses the clock while the tab is hidden
  }

  /**
   * Bloom (High only): a soft glow around the brightest things - the torch
   * flames, a king flaring red in check, the promotion flash. It works in three
   * steps ("passes"): draw the scene into an off-screen picture; blur its bright
   * parts and add them on top; then tone-map the result onto the screen
   * (without bloom, the renderer does that last step by itself).
   */
  #createComposer() {
    // The off-screen picture keeps colours brighter than white (HalfFloat: needed
    // to find what glows), and smooths its own edges (samples: 4).
    const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(this.renderer, picture);
    composer.addPass(new RenderPass(this.scene, this.camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM.strength, BLOOM.radius, BLOOM.threshold));
    composer.addPass(new OutputPass());
    return composer;
  }

  /** Draw one frame now. (The frame loop calls this; so does the loading warm-up.) */
  render() {
    if (this.#composer) this.#composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /**
   * Compile every shader the scene needs, without freezing the page. (With
   * bloom, the scene is drawn off-screen, and three.js uses slightly different
   * shaders for that than for the screen: so compile those ones.)
   */
  compile() {
    const { renderer } = this;
    const before = renderer.getRenderTarget();
    if (this.#composer) renderer.setRenderTarget(this.#composer.readBuffer);
    const done = renderer.compileAsync(this.scene, this.camera); // (it picks the shaders right away, then waits)
    renderer.setRenderTarget(before);
    return done;
  }

  /**
   * Take the 3D view down for good: stop drawing, stop listening to the window,
   * and give back the graphics card's memory. (Used when the graphics quality
   * changes: the view is rebuilt from scratch.)
   */
  dispose() {
    this.renderer.setAnimationLoop(null);
    this.#resizeObserver.disconnect();
    this.#unwatchPixelRatio?.();
    this.controls.dispose();
    this.timer.dispose();
    this.#updaters.clear();
    this.#resizeListeners.clear();
    this.#frameTimeListeners.clear();
    if (this.#composer) {
      for (const pass of this.#composer.passes) pass.dispose?.();
      this.#composer.dispose();
    }
    this.renderer.dispose();
    // Losing the WebGL context frees everything it holds on the graphics card at
    // once (textures, shapes, shaders) - and browsers only allow a few at a time.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** Screen pixels per CSS pixel - but never more than the quality level allows. */
  #applyPixelRatio() {
    const ratio = Math.min(window.devicePixelRatio, this.quality.maxPixelRatio);
    this.renderer.setPixelRatio(ratio);
    this.#composer?.setPixelRatio(ratio);
  }

  /**
   * The pixel ratio changes when the browser zooms, or when the window moves to
   * a monitor with smaller or bigger pixels. Then the picture must be drawn at
   * the new resolution, or it goes blurry. A media query that matches only the
   * current ratio tells us when that happens: it stops matching.
   */
  #watchPixelRatio() {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onChange = () => {
      this.#applyPixelRatio();
      this.#resize();
      this.#watchPixelRatio(); // ...and watch for the next change, from the new ratio
    };
    query.addEventListener('change', onChange, { once: true });
    this.#unwatchPixelRatio = () => query.removeEventListener('change', onChange);
  }

  /** Start drawing frames (about 60 per second). */
  start() {
    this.renderer.setAnimationLoop((timestamp) => this.#frame(timestamp));
  }

  /** Register a function called every frame with (deltaSeconds, elapsedSeconds). Returns an "unsubscribe". */
  onUpdate(fn) {
    this.#updaters.add(fn);
    return () => this.#updaters.delete(fn);
  }

  /**
   * Register fn(seconds): how long each frame really took (not capped like the
   * updaters' deltaSeconds). For the frame-rate watcher. Returns an "unsubscribe".
   */
  onFrameTime(fn) {
    this.#frameTimeListeners.add(fn);
    return () => this.#frameTimeListeners.delete(fn);
  }

  /** Ask for the shadows to be redrawn on the next frame (call after pieces move). */
  requestShadowUpdate() {
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Which player's side the camera is on (or swinging to): 'w' or 'b'. */
  get side() {
    return this.#side;
  }

  /** Put the camera straight back to the default three-quarter view of the current side. */
  resetView() {
    this.#swing = null;
    this.#cancelShot();
    this.controls.enabled = true;
    this.controls.target.set(0, 0, 0);
    this.camera.position.setFromSpherical(defaultView(this.#side));
    this.controls.update();
  }

  /**
   * Swing the camera round the board to the default view of `side` ('w' or 'b').
   * `onHalfway()` runs when the camera is side-on to the board: a good moment
   * to swap things that should turn round with the view (like the frame labels).
   * Calling it again mid-swing is fine: the new swing starts from wherever the
   * camera is right now.
   */
  swingTo(side, { onHalfway } = {}) {
    this.#side = side;
    // Flipping the board beats the camera director: its shot (if any) ends here,
    // and the swing starts from wherever that shot had put the camera.
    if (this.#shot) this.controls.target.copy(this.#shot.target);
    this.#cancelShot();
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    const fromTarget = this.controls.target.clone();
    this.#swing = { from, fromTarget, to: defaultView(side), elapsed: 0, onHalfway, halfwayDone: false };
    this.controls.enabled = false; // the user can't drag against the swing
  }

  /**
   * The camera director takes the camera for a scripted shot. The orbit
   * controls stop listening to the mouse, and every frame the camera is put at
   * `shot.position`, looking at `shot.target` - the director moves those two.
   * Returns null if the camera is busy (a Flip board swing).
   */
  takeCamera() {
    if (this.#swing) return null;
    this.#cancelShot();
    const shot = { position: this.camera.position.clone(), target: this.controls.target.clone(), active: true };
    this.#shot = shot;
    this.controls.enabled = false;
    return shot;
  }

  /** The shot is over: the orbit controls carry on from wherever it left the camera. */
  releaseCamera(shot) {
    if (!shot || this.#shot !== shot) return; // already over (a Flip board swing cancelled it)
    this.#shot = null;
    shot.active = false;
    this.controls.target.copy(shot.target);
    this.camera.position.copy(shot.position);
    this.controls.enabled = true;
    this.controls.update();
  }

  #cancelShot() {
    if (!this.#shot) return;
    this.#shot.active = false;
    this.#shot = null;
  }

  /**
   * Camera shake: `offset` (world units) and `roll` (radians) are added just
   * while a frame is drawn, then taken off again - so the shake never builds
   * up in the camera's real position, which the orbit controls work from.
   */
  setShake(offset, roll = 0) {
    this.#shake.offset.copy(offset);
    this.#shake.roll = roll;
  }

  #updateSwing(dt) {
    const swing = this.#swing;
    swing.elapsed += dt;
    const t = Math.min(1, swing.elapsed / SWING_SECONDS);
    // (After a cancelled shot the orbit centre may be off the board's centre: it glides back there.)
    this.controls.target.lerpVectors(swing.fromTarget, BOARD_CENTRE, easeInOutCubic(t));
    this.camera.position.setFromSpherical(swingView(swing.from, swing.to, t)).add(this.controls.target);
    this.camera.lookAt(this.controls.target);
    if (!swing.halfwayDone && t >= 0.5) {
      swing.halfwayDone = true;
      swing.onHalfway?.();
    }
    if (t >= 1) {
      this.#swing = null;
      this.controls.enabled = true; // hand the camera back to the user
    }
  }

  /**
   * The floating 2D panels cover part of the screen. Tell the stage how many
   * pixels are covered on the left and right, and the picture is shifted so
   * the board sits in the middle of the free space. (It uses the camera's
   * "film offset", which slides the image sideways without moving the camera,
   * so orbiting still turns around the board's centre.)
   */
  setViewInsets({ left = 0, right = 0 }) {
    this.#insets = { left, right };
    this.#applyFilmOffset();
  }

  /** Current canvas size in CSS pixels, plus the pixel ratio. */
  get viewport() {
    return { ...this.#size, pixelRatio: this.renderer.getPixelRatio() };
  }

  /**
   * The field of view (FOV) is measured top-to-bottom. On a tall, narrow
   * screen (a phone) that leaves very little room side-to-side, and the board
   * gets cut off. So we never let the side-to-side view get narrower than it
   * is on a 1.3 : 1 screen - a narrow screen gets a taller FOV instead.
   */
  #applyFov() {
    const aspect = this.camera.aspect;
    const halfTan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.camera.fov = aspect >= MIN_WIDE_ASPECT ? FOV : 2 * THREE.MathUtils.radToDeg(Math.atan((halfTan * MIN_WIDE_ASPECT) / aspect));
  }

  #applyFilmOffset() {
    const shiftPx = (this.#insets.left - this.#insets.right) / 2; // move the picture right by this much
    this.camera.filmOffset = -(shiftPx / this.#size.width) * this.camera.getFilmWidth();
    this.camera.updateProjectionMatrix();
  }

  #resize() {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.#size = { width, height };
    this.renderer.setSize(width, height, false); // false: CSS controls the canvas size
    this.#composer?.setSize(width, height);
    this.camera.aspect = width / height;
    this.#applyFov();
    this.#applyFilmOffset(); // (this also calls updateProjectionMatrix)
    for (const fn of this.#resizeListeners) fn(this.viewport);
  }

  /** Run fn(viewport) now and whenever the canvas is resized. */
  onResize(fn) {
    this.#resizeListeners.add(fn);
    fn(this.viewport);
    return () => this.#resizeListeners.delete(fn);
  }

  #frame(timestamp) {
    this.timer.update(timestamp);
    const frameSeconds = this.timer.getDelta();
    for (const fn of this.#frameTimeListeners) fn(frameSeconds);
    const dt = Math.min(frameSeconds, 0.1); // after a hiccup, don't jump ahead too far
    const time = this.timer.getElapsed();
    for (const fn of this.#updaters) {
      try {
        fn(dt, time);
      } catch (err) {
        // A crash here would stop the frame loop - and freeze the whole 3D view.
        console.error('[Stage3D] per-frame update failed:', err);
      }
    }
    // The orbit controls always run: during a swing that lets any leftover spin
    // from a mouse "flick" die away, so the camera doesn't drift once it lands...
    this.controls.update(dt);
    // ...but a scripted camera move, if there is one, has the last word.
    if (this.#swing) {
      this.#updateSwing(dt);
    } else if (this.#shot) {
      this.camera.position.copy(this.#shot.position);
      this.camera.lookAt(this.#shot.target);
    }

    const { offset, roll } = this.#shake;
    const shaking = roll !== 0 || offset.lengthSq() > 0;
    if (shaking) {
      this.camera.position.add(offset);
      this.camera.rotateZ(roll);
    }
    this.render();
    if (shaking) {
      this.camera.rotateZ(-roll);
      this.camera.position.sub(offset);
    }
  }
}
