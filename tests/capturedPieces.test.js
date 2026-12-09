import { describe, it, expect } from 'vitest';
import { GameController } from '../src/game/GameController.js';
import { CapturedPieces } from '../src/ui2d/CapturedPieces.js';

/** The two rows (CapturedPieces only ever sets their innerHTML, so plain objects will do). */
function setup() {
  const game = new GameController();
  const rows = { w: { innerHTML: '' }, b: { innerHTML: '' } };
  const captured = new CapturedPieces(rows, game);
  const icons = (taker) => (rows[taker].innerHTML.match(/class="cap-piece/g) ?? []).length;
  const play = (...moves) => moves.forEach((san) => expect(game.tryMove(san).ok, san).toBe(true));
  return { game, rows, captured, icons, play };
}

describe('captured pieces row', () => {
  it('without the 3D view, a captured piece shows at once', () => {
    const { icons, play } = setup();
    play('e4', 'd5', 'exd5');
    expect(icons('w')).toBe(1);
  });

  it('with the 3D view, the icon waits until the piece has shattered - then pops in', () => {
    const { rows, captured, icons, play } = setup();
    captured.setHolding(true);
    play('e4', 'd5', 'exd5');
    expect(icons('w')).toBe(0); // the fight hasn't happened yet on screen
    captured.reveal({ type: 'p', color: 'b' });
    expect(icons('w')).toBe(1);
    expect(rows.w.innerHTML).toContain('cap-piece pop');

    play('Qxd5');
    expect(icons('b')).toBe(0);
    expect(rows.w.innerHTML).not.toContain('pop'); // only the newest icon pops
    captured.revealAll(); // the safety net once the animation is over
    expect(icons('b')).toBe(1);
  });

  it('Undo forgets what was waiting, and a late reveal does nothing', () => {
    const { game, captured, icons, play } = setup();
    captured.setHolding(true);
    play('e4', 'd5', 'exd5');
    game.undo();
    captured.reveal({ type: 'p', color: 'b' }); // (the 3D view finishing the cut-short fight)
    expect(icons('w')).toBe(0);
    play('exd5');
    expect(icons('w')).toBe(0);
    captured.reveal({ type: 'p', color: 'b' });
    expect(icons('w')).toBe(1);
  });
});
