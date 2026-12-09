/**
 * Settings > Opponent: play a friend (both sides on this screen) or the
 * computer - which side you play, and how well it plays.
 *
 *   Opponent   A friend | The computer
 *   You play   White | Black | Either      (only with the computer)
 *   Level      Easy | Medium | Hard        (only with the computer)
 *
 * "Either" picks a side at random - now, and again at every new game.
 * Playing Black turns the board round, so your pieces are at the bottom.
 * Everything takes effect at once and is saved with the other settings.
 *
 * @param {object} els  { opponentInputs, sideInputs, levelInputs, computerRows }
 * @param {object} prefs  the UI prefs (saved by `save`)
 * @param {object} o
 * @param {import('../ai/ComputerPlayer.js').ComputerPlayer} o.computer
 * @param {import('../game/GameController.js').GameController} o.controller
 * @param {(prefs) => void} o.save
 * @param {(flipped: boolean) => void} o.setFlipped  turn the 2D and 3D boards
 * @param {() => number} [o.random]
 */
export function setupOpponentSettings(
  { opponentInputs, sideInputs, levelInputs, computerRows },
  prefs,
  { computer, controller, save, setFlipped, random = Math.random },
) {
  if (!['friend', 'computer'].includes(prefs.opponent)) prefs.opponent = 'friend';
  if (!['w', 'b', 'either'].includes(prefs.youPlay)) prefs.youPlay = 'w';
  if (!['easy', 'medium', 'hard'].includes(prefs.level)) prefs.level = 'medium';
  if (!['w', 'b'].includes(prefs.eitherSide)) prefs.eitherSide = 'w'; // the side "Either" picked for this game

  const pickEither = () => {
    prefs.eitherSide = random() < 0.5 ? 'w' : 'b';
  };
  const yourSide = () => (prefs.youPlay === 'either' ? prefs.eitherSide : prefs.youPlay);

  /** Tell the computer player, show or hide the rows, and face your own pieces. */
  function apply({ turnBoard }) {
    const vsComputer = prefs.opponent === 'computer';
    for (const row of computerRows) row.hidden = !vsComputer;
    const you = yourSide();
    computer.configure({ on: vsComputer, color: you === 'w' ? 'b' : 'w', level: prefs.level });
    if (vsComputer && turnBoard) setFlipped(you === 'b');
  }

  const wire = (inputs, key, { turnBoard = false, onPick } = {}) => {
    for (const input of inputs) {
      input.checked = input.value === prefs[key];
      input.addEventListener('change', () => {
        if (!input.checked) return;
        prefs[key] = input.value;
        onPick?.();
        save(prefs);
        apply({ turnBoard });
      });
    }
  };
  wire(opponentInputs, 'opponent', { turnBoard: true });
  wire(sideInputs, 'youPlay', { turnBoard: true, onPick: () => prefs.youPlay === 'either' && pickEither() });
  wire(levelInputs, 'level');

  // A new game with "Either": a fresh pick of sides.
  controller.on('reset', () => {
    if (prefs.opponent !== 'computer' || prefs.youPlay !== 'either') return;
    pickEither();
    save(prefs);
    apply({ turnBoard: true });
  });

  apply({ turnBoard: false }); // (the board keeps the way it was saved on a reload)
}
