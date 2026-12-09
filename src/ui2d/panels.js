import { loadPrefs, savePrefs } from '../game/storage.js';

const PREFS_KEY = 'stone-clash:ui';
const DEFAULT_PREFS = {
  boardSize: 360,
  collapsed: false,
  flipped: false,
  quality: null, // graphics: 'low' | 'medium' | 'high' (null: not picked yet - main.js picks one for the device)
  qualityBy: 'auto', // who picked it: 'auto' (it may drop if the game runs slowly) or 'user' (it stays)
  qualityVersion: 0, // the automatic rules the game picked it under (QUALITY_VERSION in quality.js)
  animationSpeed: 1,
  cinematic: true,
  sound: true,
  opponent: 'friend', // 'friend' | 'computer' (OpponentSettings.js)
  youPlay: 'w', //       against the computer: 'w' | 'b' | 'either'
  eitherSide: 'w', //    the side "either" picked for this game
  level: 'medium', //    'easy' | 'medium' | 'hard'
};
const ANIMATION_SPEEDS = [1, 1.5, 2];

/** UI preferences (board size, collapsed, flipped, settings) - remembered across page reloads. */
export function loadUiPrefs() {
  return loadPrefs(PREFS_KEY, DEFAULT_PREFS);
}

export function saveUiPrefs(prefs) {
  savePrefs(PREFS_KEY, prefs);
}

/** Collapse button + board-size slider of the floating board panel. */
export function setupBoardPanel({ panel, collapseBtn, sizeSlider }, prefs) {
  const applyCollapsed = () => {
    panel.classList.toggle('collapsed', prefs.collapsed);
    collapseBtn.setAttribute('aria-expanded', String(!prefs.collapsed));
    collapseBtn.title = prefs.collapsed ? 'Show board' : 'Hide board';
  };
  const applySize = () => {
    document.documentElement.style.setProperty('--board-size', `${prefs.boardSize}px`);
    sizeSlider.value = String(prefs.boardSize);
  };

  collapseBtn.addEventListener('click', () => {
    prefs.collapsed = !prefs.collapsed;
    applyCollapsed();
    saveUiPrefs(prefs);
  });
  sizeSlider.addEventListener('input', () => {
    prefs.boardSize = Number(sizeSlider.value);
    applySize();
  });
  sizeSlider.addEventListener('change', () => saveUiPrefs(prefs)); // save once the user lets go

  applyCollapsed();
  applySize();
}

/**
 * Undo / New game / Flip board buttons.
 * `onFlip(flipped)` is called after each flip, so other views (the 3D one) can follow.
 */
export function setupGameButtons(
  { undoBtn, newBtn, flipBtn },
  { controller, board, prefs, onFlip = () => {}, online = null, takeBack = null },
) {
  // Online (`online` = the OnlineSession), Undo and New game are requests the opponent answers.
  // Against the computer, `takeBack` undoes its move and yours (ComputerPlayer.takeBack).
  undoBtn.addEventListener('click', () => {
    if (online) online.askUndo();
    else if (takeBack) takeBack();
    else controller.undo();
  });

  newBtn.addEventListener('click', () => {
    if (online) return online.askNewGame();
    const inProgress = controller.history().length > 0 && !controller.isGameOver();
    if (inProgress && !window.confirm('Start a new game? The current game will be lost.')) return;
    controller.newGame();
  });

  flipBtn.addEventListener('click', () => {
    const flipped = !board.flipped;
    board.setFlipped(flipped);
    onFlip(flipped);
    if (online) return; // online, each side starts facing its own pieces: don't change the saved setting
    prefs.flipped = flipped;
    saveUiPrefs(prefs);
  });

  const update = () => {
    const watching = online && !online.seat;
    undoBtn.disabled = controller.history().length === 0 || watching;
    newBtn.disabled = Boolean(watching);
  };
  online?.on('seat', update);
  controller.on('change', update);
  update();
}

/**
 * The Settings section, and the mute button in the board panel's header.
 *   - Graphics: Low / Medium / High             -> onQuality(level)
 *   - Animation speed: 1x / 1.5x / 2x          -> onSpeed(speed)
 *   - Cinematic camera: on / off                -> onCinematic(on)
 *   - Sound: on / off (the mute button too)     -> onSound(on)
 * The Sound switch and the mute button are two handles on the same setting,
 * so each one updates the other.
 * Returns { showQuality(level) }: for when the game lowers the graphics by itself.
 */
export function setupSettings(
  { qualityInputs, speedInputs, cinematicToggle, soundToggle, muteBtn },
  prefs,
  { onQuality = () => {}, onSpeed = () => {}, onCinematic = () => {}, onSound = () => {} } = {},
) {
  // Repair broken saved values.
  if (!ANIMATION_SPEEDS.includes(prefs.animationSpeed)) prefs.animationSpeed = 1;
  if (typeof prefs.cinematic !== 'boolean') prefs.cinematic = true;
  if (typeof prefs.sound !== 'boolean') prefs.sound = true;

  const showQuality = (level) => {
    for (const input of qualityInputs) input.checked = input.value === level;
  };
  for (const input of qualityInputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      prefs.quality = input.value;
      prefs.qualityBy = 'user'; // picked by hand: the game won't lower it by itself any more
      saveUiPrefs(prefs);
      onQuality(prefs.quality);
    });
  }
  showQuality(prefs.quality);

  for (const input of speedInputs) {
    input.checked = Number(input.value) === prefs.animationSpeed;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      prefs.animationSpeed = Number(input.value);
      saveUiPrefs(prefs);
      onSpeed(prefs.animationSpeed);
    });
  }

  cinematicToggle.checked = prefs.cinematic;
  cinematicToggle.addEventListener('change', () => {
    prefs.cinematic = cinematicToggle.checked;
    saveUiPrefs(prefs);
    onCinematic(prefs.cinematic);
  });

  const showSound = () => {
    soundToggle.checked = prefs.sound;
    muteBtn.setAttribute('aria-pressed', String(!prefs.sound)); // pressed = muted
    muteBtn.title = prefs.sound ? 'Mute sound' : 'Turn sound back on';
  };
  const setSound = (on) => {
    prefs.sound = on;
    showSound();
    saveUiPrefs(prefs);
    onSound(on);
  };
  soundToggle.addEventListener('change', () => setSound(soundToggle.checked));
  muteBtn.addEventListener('click', () => setSound(!prefs.sound));
  showSound();

  return { showQuality };
}
