/**
 * Stone Clash - entry point.
 *
 * Wiring only: create the ONE GameController, then hand it to every part of
 * the UI. Each part listens to the controller's events and redraws itself.
 */
import './styles.css';
import { GameController } from './game/GameController.js';
import { browserStorage } from './game/storage.js';
import { Board2D } from './ui2d/Board2D.js';
import { TurnIndicator } from './ui2d/TurnIndicator.js';
import { MoveList } from './ui2d/MoveList.js';
import { CapturedPieces } from './ui2d/CapturedPieces.js';
import { createOverlays } from './ui2d/overlays.js';
import { loadUiPrefs, saveUiPrefs, setupBoardPanel, setupGameButtons, setupSettings } from './ui2d/panels.js';
import { setupSkip } from './ui2d/skip.js';
import { CommandBox } from './ui2d/CommandBox.js';
import { createSounds } from './audio/sounds.js';
import { Commands } from './voice/commands.js';
import { SpeechInput } from './voice/speech.js';
import { QUALITY_VERSION, pickQuality, shouldPickQuality, detectDevice } from './scene3d/quality.js';
import { SceneManager } from './scene3d/SceneManager.js';
import { OnlineSession } from './online/OnlineSession.js';
import { setupOnlinePanel, setupPlayOnline, roomToken } from './ui2d/OnlinePanel.js';
import { createBrain } from './ai/brain.js';
import { ComputerPlayer } from './ai/ComputerPlayer.js';
import { setupOpponentSettings } from './ui2d/OpponentSettings.js';

const $ = (id) => document.getElementById(id);
const LEVEL_NAMES = { low: 'Low', medium: 'Medium', high: 'High' };
const NOTE_SECONDS = 7; // keep in step with the note's CSS animation (styles.css: note-in-out)

// Online play: a link like /?room=K7QX. Decided once, when the page loads.
const roomCode = new URLSearchParams(window.location.search).get('room')?.toUpperCase() || null;

// The game state. The saved game (if any) is restored from localStorage here.
// An online game has no storage: the server keeps it - and it must never
// overwrite the one-device game saved on this computer.
const controller = new GameController({ storage: roomCode ? null : browserStorage() });
const online = roomCode ? new OnlineSession({ controller, room: roomCode, token: roomToken(roomCode) }) : null;
const prefs = loadUiPrefs();

// Graphics quality: the saved level - or one picked for this device: on the first
// visit, and once more if the game picked the saved one itself under older rules.
if (shouldPickQuality(prefs)) {
  prefs.quality = pickQuality(detectDevice());
  prefs.qualityBy = 'auto';
  prefs.qualityVersion = QUALITY_VERSION;
  saveUiPrefs(prefs);
}

const board = new Board2D($('board2d'), controller, { flipped: prefs.flipped });
const turnIndicator = new TurnIndicator($('turn-indicator'), controller);
// The computer opponent (Settings > Opponent). Not in an online room: there, the other player is a person.
const computer = online ? null : new ComputerPlayer({ controller, brain: createBrain() });
computer?.on('thinking', (on) => turnIndicator.setThinking(on));
new MoveList($('move-list'), controller);
const captured = new CapturedPieces({ w: $('captured-by-w'), b: $('captured-by-b') }, controller);
const overlays = createOverlays({ banner: $('check-banner'), card: $('victory-card') }, controller, {
  onNewGame: online ? () => online.askNewGame() : undefined,
});
const sounds = createSounds();
const skip = setupSkip($('skip-btn'));

// Typed and spoken moves: the command box under the board.
const commands = new Commands(controller);
const speech = new SpeechInput();
new CommandBox(
  { form: $('command-form'), input: $('command-input'), micBtn: $('mic-btn'), message: $('command-message'), options: $('command-options') },
  { commands, speech },
);

// ---- the 3D view
// The SceneManager builds it at the chosen graphics quality, rebuilds it when the
// quality changes, and lowers the quality by itself if the game runs slowly.
// `scene3d` is the view on screen: null while it loads or is being rebuilt (or if
// it can't start at all) - the 2D board works without it.
let scene3d = null;
const graphics = new SceneManager({
  // Loaded with a dynamic import(): the 2D board works straight away while
  // three.js downloads and the stone textures are painted.
  build: async (level) => {
    const { createScene3D } = await import('./scene3d/index.js');
    return createScene3D($('stage'), controller, { quality: level, flipped: board.flipped });
  },
  onStart: connect3D,
  onStop: disconnect3D,
  onAutoDrop: (level) => {
    prefs.quality = level; // saved, so a slow computer doesn't start too high next time
    saveUiPrefs(prefs); //    (still picked automatically: it may drop again)
    settings.showQuality(level);
    showNote(`Graphics lowered to ${LEVEL_NAMES[level]} to keep the game smooth. You can change this in Settings.`);
  },
  onError: (err) => {
    console.error('3D view failed to start:', err);
    showPlaceholder("The 3D view couldn't start on this device (WebGL may be off). The 2D board still works.");
  },
});

setupBoardPanel({ panel: $('board-panel'), collapseBtn: $('collapse-btn'), sizeSlider: $('board-size') }, prefs);
setupGameButtons(
  { undoBtn: $('undo-btn'), newBtn: $('new-btn'), flipBtn: $('flip-btn') },
  { controller, board, prefs, onFlip: (flipped) => scene3d?.setFlipped(flipped), online, takeBack: computer && (() => computer.takeBack()) },
);
if (computer) {
  setupOpponentSettings(
    {
      opponentInputs: document.querySelectorAll('input[name="opponent"]'),
      sideInputs: document.querySelectorAll('input[name="you-play"]'),
      levelInputs: document.querySelectorAll('input[name="level"]'),
      computerRows: document.querySelectorAll('#opponent-settings .computer-only'),
    },
    prefs,
    {
      computer,
      controller,
      save: saveUiPrefs,
      setFlipped: (flipped) => {
        board.setFlipped(flipped);
        scene3d?.setFlipped(flipped);
        prefs.flipped = flipped;
        saveUiPrefs(prefs);
      },
    },
  );
} else {
  $('opponent-settings').hidden = true;
}

// ---- online play
if (online) {
  setupOnlinePanel($('online-panel'), online, controller);
  // Each player starts facing their own pieces (Black: the board turned round).
  online.on('seat', (seat) => {
    board.setMySide(seat);
    const flipped = seat === 'b';
    board.setFlipped(flipped);
    scene3d?.setFlipped(flipped);
  });
  board.setMySide(null); // until the server says which side this screen plays
} else {
  setupPlayOnline($('online-panel'));
}
const settings = setupSettings(
  {
    qualityInputs: document.querySelectorAll('input[name="quality"]'),
    speedInputs: document.querySelectorAll('input[name="anim-speed"]'),
    cinematicToggle: $('cinematic-toggle'),
    soundToggle: $('sound-toggle'),
    muteBtn: $('mute-btn'),
  },
  prefs,
  {
    onQuality: (level) => graphics.show(level), // picked by hand: it won't drop by itself any more
    onSpeed: (speed) => scene3d?.setAnimationSpeed(speed),
    onCinematic: (on) => scene3d?.setCinematic(on),
    onSound: (on) => sounds.setEnabled(on),
  },
);
sounds.setEnabled(prefs.sound); // the saved setting

// ---- sounds, "Check!" and the victory card WITHOUT the 3D view (still
// loading, or no WebGL): straight from the game's events. While a 3D view
// runs, it says when they are due instead, in time with its animations (below).
controller.on('move', (move) => {
  if (!scene3d) sounds.play(move.captured ? 'impact' : 'clack');
});
controller.on('check', () => {
  if (scene3d) return;
  sounds.play('gong');
  overlays.showCheck();
});
controller.on('gameover', ({ reason, winner }) => {
  if (scene3d || reason !== 'checkmate') return;
  sounds.play('victory');
  overlays.showVictory(winner);
});

const updateFreeSpace = keepBoardInFreeSpace();

// Handy while developing: type `stoneClash.controller` in the browser console.
if (import.meta.env.DEV) window.stoneClash = { controller, board, sounds, overlays, commands, speech, graphics, online, computer };

graphics.show(prefs.quality, { auto: prefs.qualityBy === 'auto' });

/** A new 3D view is up: from now on it says when each sound, message and captured icon is due. */
function connect3D(view) {
  scene3d = view;
  // Settings may have changed while it was loading: catch up now.
  view.setFlipped(board.flipped);
  view.setAnimationSpeed(prefs.animationSpeed);
  view.setCinematic(prefs.cinematic);

  const { cues, player } = view;
  cues.on('sound', ({ name, ...options }) => sounds.play(name, options));
  cues.on('check', () => overlays.showCheck());
  cues.on('checkmate', ({ winner }) => overlays.showVictory(winner));
  cues.on('captured', (piece) => captured.reveal(piece));
  captured.setHolding(true); // a captured piece's icon waits until the piece has shattered

  // While a move plays in 3D, new moves wait (the input lock) and Skip is offered.
  player.on('busy', (busy) => {
    if (scene3d !== view) return; // (an old view, being taken down)
    controller.setInputLocked(busy);
    if (!busy) captured.revealAll(); // a safety net, in case a reveal was missed
  });
  skip.use(player);
  $('stage-placeholder').hidden = true;
  updateFreeSpace();
  if (import.meta.env.DEV) window.stoneClash.scene3d = view;
}

/** The 3D view is going (new graphics). Until the next one is up, the page works without it. */
function disconnect3D() {
  scene3d = null;
  skip.use(null);
  controller.setInputLocked(false);
  captured.setHolding(false); // (this also shows any captured icon still waiting)
  showPlaceholder('Changing graphics...');
  if (import.meta.env.DEV) window.stoneClash.scene3d = null;
}

function showPlaceholder(text) {
  $('stage-status').textContent = text;
  $('stage-placeholder').hidden = false;
}

/** A short note over the 3D view. It fades away by itself. */
function showNote(text) {
  const note = document.createElement('p');
  note.className = 'stage-note';
  note.textContent = text;
  $('stage-notes').replaceChildren(note); // (inside a role="status" box: screen readers read it out)
  setTimeout(() => note.remove(), NOTE_SECONDS * 1000);
}

/**
 * On a laptop the panels float over the 3D view: centre the board in the space
 * between them. The Skip button and the notes are centred in the same space
 * (via CSS variables). On a phone, the 3D view fills the rest of the first
 * screen under the board panel, so the CSS needs that panel's height too.
 * Returns update(): call it when a new 3D view starts.
 */
function keepBoardInFreeSpace() {
  const boardPanel = $('board-panel');
  const gamePanel = $('game-panel');
  const root = document.documentElement.style;
  const update = () => {
    const floating = getComputedStyle(boardPanel).position === 'fixed';
    const insets = floating
      ? { left: boardPanel.getBoundingClientRect().right, right: window.innerWidth - gamePanel.getBoundingClientRect().left }
      : { left: 0, right: 0 };
    scene3d?.stage.setViewInsets(insets);
    root.setProperty('--free-left', `${insets.left}px`);
    root.setProperty('--free-right', `${insets.right}px`);
    root.setProperty('--board-panel-h', `${boardPanel.offsetHeight}px`);
  };
  const observer = new ResizeObserver(update);
  observer.observe(boardPanel);
  observer.observe(gamePanel);
  window.addEventListener('resize', update);
  update();
  return update;
}
