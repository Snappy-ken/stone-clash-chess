# Phase 9 - victory scene, weapon sounds, castling and promotion with character

Asked 2026-12-09 ("4, 5 and 6" from my list of ideas; design approved with "Go ahead").

## What and why
The pieces came alive in Phase 8 (weapon fights, idle life). This phase gives the big
moments the same life: the end of the game, the sound of each weapon, and the two
special moves.

1. **Victory scene.** After the beaten king crumbles (and before the victory screen,
   about 3 s): the winners raise their weapons and cheer, not all at once; the losers
   bow their heads and stay bowed until New game / Undo (also after a page reload).
2. **Weapon sounds** (Web Audio, no files): spear crack, sword clang, axe clang (heavier,
   deeper), dragon hiss as it rears + snap of the jaws, staff thwack, tower boom.
   Swing whooshes pitched to the weapon. The Sound switch covers all of it.
3. **Castling:** the rook comes up to the king, they turn to each other and nod, then the
   rook hops over. **Promotion:** the pawn raises its spear to the sky before it rises; the
   new piece raises its weapon once (a salute) after it lands.

Not in this phase: no draw screen (the user passed on it), no new music, no voice.

## How
- `src/cinema/gestures.js` (new): `swing` / `relax` move out of battles.js (shared now),
  plus the poses `CHEERS`, `BOWS`, and `cheer()`, `bow()`, `bowNow()`, `nod()`, `salute()`.
  - Cheer: weapon up high (pawn/seer/king: arm ~2.8 with the weapon turned back upright;
    queen: arm up, her hanging sword then points at the sky; dragon rears its head; tower
    hops), with a small hop; twice; then relax. Start times staggered by square, so it
    looks like a crowd (and stays testable: no randomness).
  - Bow: the whole piece tips forward (piece layer, rotation.x < 0), weapon lowered, the
    dragon's head down. It lives on the piece and joint layers, so `PieceSet.place()` -
    which Undo and New game call for every piece - stands them up again for free.
  - Reload / rebuilt 3D view after a mate: `bowBeaten(pieces, status)` next to
    `hideBeatenKing` in `resyncNow`.
- `checkEffects.playCheckmate`: after the crumble, the victory fanfare plays as the cheer
  starts; the 'checkmate' cue (victory screen) comes after the cheer.
- `sounds.js`: `impact` takes `weapon` ('spear' | 'blade' | 'axe' | 'jaws' | 'staff' |
  'ram') and adds that weapon's layer on top of the stone crack; new `hiss`; `whoosh`
  takes `pitch`. battles.js `strike()` passes each attacker's weapon.
- `moveAnimations.js`: castle() = walk, rook up to the king, both face each other and nod,
  the rook hops over as the king turns home. promote(): spear up first; salute at the end.

## Tests (written first)
- sounds (new file, a fake AudioContext): every recipe and every weapon plays without an
  error; a weapon's impact adds to the plain one; Sound off = silence.
- each attacker's impact names its weapon; the dragon hisses before the bite.
- checkmate: winners' weapons go up during the scene, losers end bowed, the victory screen
  is the last cue and comes after the cheer; Skip ends the same way; Undo stands everyone
  up; `bowBeaten` bows the losers of a finished game.
- castling: before the rook leaves the ground, king and rook face each other and both nod;
  the existing checks (king walks, rook clears the crown, all at rest) still pass.
- promotion: the pawn's arm is up before it rises; the new piece's arm goes up after it
  lands; all at rest at the end.

## Review focus
1. Skip / Undo during the victory scene: winners at rest, losers bowed (Skip) or standing (Undo).
2. Black pieces: bows and nods tip forward for both colours (rotation order YXZ: local x).
3. A mate by promotion (new queen gives mate): salute, then the scene.
4. Sound off: no new sound slips through (all go through `sound()` / `play()`).
5. Reload after a mate: the losers are bowed again, the king stays rubble.

## Results (2026-12-09)

Built as planned. Small things settled while building:
- The tower bows a little less than the figures (0.12 rad against about 0.2): it is one block.
- `swing()` / `relax()` moved from battles.js to gestures.js unchanged; battles imports them.
- In the victory scene the fanfare now plays as the cheering starts (it used to play right
  before the victory screen). The cheer takes up to 2 s (0.4 s of staggered starts + 1.6 s),
  against about 1.5 s for the rubble to settle, so the victory screen comes about half a second
  later than before - about 2.9 s after the king crumbles.
- Tests: 357 in all, 11 new (sounds 4, the dragon's hiss 1, victory scene 4 including Undo and
  a reload, castling nod 1, promotion salute 1). The new `tests/sounds.test.js` uses a fake
  AudioContext.
- Browser (a background `[::1]:5173` tab; no moves made, so no saved game was touched):
  - every new sound rendered in the browser's real audio engine (an OfflineAudioContext: no
    sound out) with no errors and no broken samples;
  - the cheer and the bow posed by hand and looked at from the front and the side.
  The full scenes (timing) were not played in the browser: that needs moves, and moves are
  saved. The tests play every frame of them.
