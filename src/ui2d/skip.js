import { isTyping } from './keys.js';

/**
 * The Skip button and the Space key: while a move plays in 3D, finish it at
 * once. The button only shows while something is playing.
 *
 * The 3D view can be rebuilt (new graphics quality), and each one has its own
 * MovePlayer: use(player) says which one to follow (null = no 3D view).
 *
 * @param {HTMLButtonElement} button
 * @returns {{ use(player: import('../cinema/MovePlayer.js').MovePlayer | null): void }}
 */
export function setupSkip(button) {
  let player = null;
  let stopListening = null;
  const showButton = () => {
    button.hidden = !player?.busy;
  };

  button.addEventListener('click', () => player?.skip());

  // Space skips - unless you are typing (the command box needs its spaces).
  let spaceTaken = false;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !player?.busy || isTyping(e.target)) return;
    e.preventDefault(); // don't scroll the page or "press" whichever button has focus
    spaceTaken = true;
    if (!e.repeat) player.skip();
  });
  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !spaceTaken) return;
    e.preventDefault(); // buttons react to Space when it is released - not this time
    spaceTaken = false;
  });

  return {
    use(newPlayer) {
      stopListening?.();
      player = newPlayer;
      stopListening = player ? player.on('busy', showButton) : null;
      showButton();
    },
  };
}
