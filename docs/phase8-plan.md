# Phase 8 plan: living fighters

The user (2026-12-09): "we need the pieces to be like alive like for example the pawn it will [take]
its spear and smash it ... feel real". Asked fights only or fights plus idle: "fights plus idle".

## Global constraints
- Everything original (no film's chess set, names, characters, music).
- After the phase: run the app and the tests, fix every error, explain in simple English, wait for "next".
- Comment the tricky parts (the rig, the life controller, the swings).
- Keep the pieceFactory contract so Blender .glb models can be swapped in later: moving parts are
  named joints (a .glb would bring nodes with the same names, origins at their pivots).
- The guardians and classic sets have no joints: every attack must still play with them (the arms
  just don't move). Test origin [::1]; never touch the user's saved game.

## How a piece is built now
```
group  (PieceSet: square, facing; the move animations: hop, lean, squash)
  pose (idle life: breathing, swaying, glancing - nothing else touches it)
    body, detail meshes
    joint "arm"  at the shoulder  (the move animations; idle when the piece is free)
      arm mesh
      joint "weapon"  at the fist
        spear / staff / sword / axe
    joint "shield" (pawn) / "neck" (dragon)
```
Joints have no rotation at rest: the parts are carved in their resting place, so the piece looks
exactly as before until something moves. A part's root is a ball centred on its pivot (the shoulder,
the base of the dragon's neck), so it can turn without opening a gap.

| Piece | Moving parts | Attack | Guard (when attacked) |
| --- | --- | --- | --- |
| Pawn | spear arm + spear; shield arm | raises the spear overhead and smashes it down | shield up |
| Knight | neck + head | leaps in front of its prey, rears up and bites | rears back |
| Bishop | staff arm + staff | raises the staff and brings it down | staff across |
| Rook | - | rams (as before) | - |
| Queen | sword arm (left) + sword | draws the sword up and slashes down across | sword up |
| King | axe arm + axe | lifts the great axe and chops | axe across |

The victim turns to face its attacker and raises its guard during the wind-up; it shatters the
moment the blow lands (as before: strike()).

## Idle life (src/cinema/life.js)
- Breathing (pose scale, under 1%), a slow sway, the weapon arm shifting a little.
- Glances: now and then a piece looks aside; while a move plays, pieces within a few squares turn
  to watch the moving piece (each with its own small delay), and turn back after.
- Pieces in the move (mover, victim, rook, promoted piece, the king in check) are "busy": their
  pose eases back to neutral at once and idle leaves their joints to the animations.
- Off when the system asks for reduced motion (`prefers-reduced-motion`).
- Shadows: the shadow map is redrawn while pieces breathe, but at a capped rate
  (quality preset `lifeShadowRate`: Low 5, Medium 15, High 30 per second); every frame during moves.

## Files
- `src/scene3d/pieces/norse.js`: figures declare `parts` (name, pivot, carved regions, crisp,
  details, child parts); buildNorse carves and shades them; the arms come out of the body.
- `src/scene3d/rig.js` (new): attach a rig, find a joint (or a stand-in), reset to rest.
- `src/scene3d/pieceFactory.js`: builds group > pose > meshes + joints; one material per piece.
- `src/scene3d/PieceSet.js`: place() also puts the rig back at rest.
- `src/cinema/battles.js`: the weapon attacks and guards.
- `src/cinema/life.js` (new), `src/cinema/moveAnimations.js`, `src/cinema/checkEffects.js`
  (busy pieces), `src/scene3d/index.js` (wiring, shadows), `src/scene3d/quality.js`.

## Tasks
1. Parts in the figures (tests: each figure has its parts and pivots; a pivot is inside both the
   part and the body; no holes in any part; the weapon is in the part, not the body).
2. Rig in the factory and PieceSet (tests: joints by name, same material, place() resets).
3. Attacks and guards (tests: per attacker, its weapon joints swing - raised, then the blow lands
   as it comes down; victims raise their guard; joint-less pieces still fight; all at rest after).
4. Life (tests: breathing within limits; busy pieces calm down; spectators turn to watch, within
   limits; reduced motion = still; deterministic with a seeded random).
5. Browser check of every attack and the idle life; speed; docs.

## Review focus
1. Skip / Undo in the middle of a swing: every joint back at rest (place() resets the rig).
2. Black pieces face +z: glances and guards must turn the right way for both colours.
3. Checkmate fall: restingPose must use the rig at rest (the fallen king's axe).
4. Promotion mid-fight: the new queen's joints at rest, idle picks it up.
5. Low quality (phones): idle shadow refresh capped; frame time still fine.

## Results (2026-12-09)

Built as planned, with these changes found on the way:

- **Bishop:** he sweeps his staff round (long end first, starting on his right) instead of an
  overhead blow with the raven end. A staff fights like a quarterstaff, and the sweep keeps his
  old turn-away wind-up.
- **Knight:** no more stomp from above. It leaps to land in front of the victim, rears its head
  back and bites (the neck is the moving part).
- **Queen:** she holds the sword out level at her side through the spin. The spin ends a quarter
  turn short (or long, for a right-handed figure), so her sword side meets the victim.
- **The idle life has its own layer inside each joint** (`rig.idle`), instead of sharing the
  joints with the fights. With shared joints, whichever wrote last in a frame would win and an
  arm would jitter. That happens, for example, when a queen standing right next to her victim
  draws her sword at once. Rule: each layer has one owner (see the top of `rig.js`).
- **Arms are carved at `ARM` = 0.75** of the body's grid (not `FINE`). A Medium board is 440,448
  triangles (budget 450,000); the king is 30,850 (budget 32,000).
- **A part's carving box keeps 0.04 of air all round.** Surface nets make no faces in the grid's
  outermost layer, so a tight box left the elbow and the base of the neck open.
- **Tests:** 346 in all, 31 of them new:
  - the parts in each figure;
  - the rig, and the joints in the factory;
  - each attacker's fight: weapon raised before the blow, pointing into the victim at the blow;
    the victim turns to face it and raises its guard;
  - the idle life (14 tests);
  - the shadow rate.
- **Browser** (a `[::1]` test tab):
  - the pawn and queen fights were played, and paused at key moments;
  - these poses were set by hand and looked at up close: the king's axe raised and the chop;
    the dragon at rest, rearing and biting; the pawn's wind-up, thrust and shield guard; the
    queen's sword held out; the seer's sweep wind-up and his guard;
  - no console errors.

Review focus, how each is covered:
1. Skip/Undo mid-swing: `place()` resets the rig. Checked by a PieceSet test and the Skip test
   (`expectAllAtRest` now checks the joints too).
2. Black pieces: the guards are in each piece's own frame. The life turns by
   `headingTo(...) - piece.rotation.y`, so any facing works. A black queen fought in the browser.
3. Checkmate fall: `involve(king)` fades the king's breathing out during its 0.7 s tremble (the
   fade takes a quarter of a second), so the topple measures it at rest; its joints are at rest
   already (`place()`). With Skip there are no frames in between, so a trace of a breath can be
   measured, but then the king crumbles at once and the lying pose never shows. The checkmate
   tests pass with rigged pieces.
4. Promotion: the new piece starts with its joints at rest, and its life fades in. The promotion
   test passes.
5. Low quality: shadows are redrawn 5 times a second while the pieces only breathe.
