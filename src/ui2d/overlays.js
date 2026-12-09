import { pieceSvg } from './pieceIcons.js';
import { COLOR_NAMES } from '../game/GameController.js';

const BANNER_SECONDS = 1.9; // keep in step with the banner's CSS animation (styles.css: banner-in-out)

/**
 * The two big messages over the 3D view:
 *   - the "Check!" banner: slams in, holds for a moment, fades away by itself.
 *   - the victory card after checkmate: "Checkmate - White wins!", with
 *     New game and Keep looking (which just closes the card).
 *
 * WHEN they appear is decided elsewhere: by the 3D view (in time with its
 * animation), or straight from the game's events if there is no 3D view.
 * Both go away as soon as the game moves on: a move, Undo or New game.
 *
 * @param {{ banner: HTMLElement, card: HTMLElement }} elements  (index.html)
 * @param {import('../game/GameController.js').GameController} controller
 */
export function createOverlays({ banner, card }, controller, { onNewGame = () => controller.newGame() } = {}) {
  const title = card.querySelector('.victory-title');
  const winnerLine = card.querySelector('.victory-winner');
  const crest = card.querySelector('.victory-crest');
  let bannerTimer = 0;
  let focusBefore = null; // where the keyboard focus was before the card opened

  function hideBanner() {
    clearTimeout(bannerTimer);
    banner.classList.remove('show');
    banner.hidden = true;
  }

  function hideVictory() {
    if (card.hidden) return;
    const hadFocus = card.contains(document.activeElement);
    card.hidden = true;
    // Hand the keyboard focus back to where it was - otherwise it would fall
    // to the top of the page, and a keyboard player would have to start over.
    if (hadFocus && focusBefore?.isConnected) focusBefore.focus({ preventScroll: true });
    focusBefore = null;
  }

  card.querySelector('.victory-new').addEventListener('click', () => {
    hideVictory();
    onNewGame(); // (no "are you sure?": the game is over. Online, this asks the opponent.)
  });
  card.querySelector('.victory-close').addEventListener('click', hideVictory);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideVictory();
  });

  // The game moved on: whatever was on screen is out of date.
  for (const event of ['move', 'undo', 'reset']) {
    controller.on(event, () => {
      hideBanner();
      hideVictory();
    });
  }

  return {
    showCheck() {
      hideBanner();
      banner.hidden = false;
      // Restart the CSS animation: take the class off, make the browser notice
      // (reading offsetWidth forces it to lay the page out), put it back on.
      void banner.offsetWidth;
      banner.classList.add('show');
      bannerTimer = setTimeout(hideBanner, BANNER_SECONDS * 1000);
    },

    /** @param {'w'|'b'} winner */
    showVictory(winner) {
      hideBanner();
      title.textContent = 'Checkmate';
      winnerLine.textContent = `${COLOR_NAMES[winner]} wins!`;
      crest.innerHTML = pieceSvg(winner, 'k');
      if (card.hidden) focusBefore = document.activeElement;
      card.hidden = false;
      // Move the keyboard focus to the card, so a screen reader reads it out
      // (but not onto New game: one stray key press must not end the game).
      card.focus({ preventScroll: true });
    },

    hideAll() {
      hideBanner();
      hideVictory();
    },
  };
}
