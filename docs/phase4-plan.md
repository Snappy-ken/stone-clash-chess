# Phase 4 plan (battles, shatter, dust, camera director, check/mate, sounds)

Status: built (2026-12-08). All 107 tests pass and `npm run build` succeeds.

## Decisions (calls made from the spec - the user can change any of them)
1. Normal moves hop ONE square at a time (the spec says so; Phase 3 used 2-3 longer hops),
   with a small side-to-side waddle and a stone clack on every landing.
2. Captures: the attacker moves to the square before the target, attacks in its own style,
   the victim flinches, then shatters; then the attacker steps onto the square.
   - Pawn: hop + headbutt (en passant: turns sideways, headbutts the pawn beside it, then steps diagonally)
   - Knight: high leap, stomps down on the target
   - Bishop: glides in, side slash (wind-up turn, fast whip)
   - Rook: rumbles straight in (vibrating slide), backs up, rams
   - Queen: approaches, spin attack
   - King: slow step forward, rears back, heavy overhead smash
3. Shatter: 20-40 chunks (pawn 20 ... king 40) in ONE InstancedMesh, using a transparent copy of the
   victim's own material. Gravity, bounces on the board (and plinth/step/floor heights off the board),
   spin, then fade. Plus a dust puff (THREE.Points) and a short camera shake.
4. Captured row: the new icon pops in when the piece shatters (a 'captured' cue from the 3D view);
   it appears at once if the 3D view isn't running.
5. Check: the king shakes and glows red, then keeps a soft red glow until the next move.
   A "Check!" banner appears, and a gong sounds.
6. Checkmate: the king topples in slow motion (pivoting on the edge of its base), crumbles into chunks
   (it stays in the PieceSet's books, just hidden, so the safety net doesn't rebuild it).
   Then a victory card appears ("Checkmate - White wins!", with New game / Keep looking) and a victory sound plays.
   Draws: no end screen (not in the spec) - ask the user if they want one.
7. Camera director (src/cinema/cameraDirector.js):
   - Stage3D gets takeCamera()/release() (OrbitControls off during a shot) and a shake offset
     applied just before render and removed after it.
   - Normal moves: a subtle glide toward the move, then back.
   - Captures: CUT to a low close-up beside the fight. The camera spot is picked from candidate
     spots, scored for distance from pieces, pieces blocking the view, staying on the same side
     of the action as before, and height >= 0.8. Slow motion on impact, then glide back.
   - Glide back to the user's own pre-move view: rise first, then turn (so it never sweeps through pieces).
   - Flip board cancels the shot. Cinematic camera OFF = no framing, close-ups or slow motion (the shake stays).
8. Slow motion: Timeline.slowMotion(factor, realSeconds) scales time; Skip cancels it; it is shorter at 1.5x / 2x.
9. Input lock lasts until the camera is back and the chunks have faded (the spec's lock rule).
10. Sounds (src/audio/sounds.js, Web Audio, no files): clack/steps, whoosh, impact crack + rubble,
    rook rumble, check gong, victory (original arpeggio). AudioContext starts on the first click or key press.
    While skipping, sounds are dropped except gong/victory. Mute button in the board panel header +
    a Sound toggle in Settings (kept in sync and saved). New settings: Cinematic camera, Sound.
11. The 3D view emits cues (scene3d.cues: 'sound', 'captured', 'check', 'checkmate'); main.js wires
    them to the audio, the captured row and the overlays (src/ui2d/overlays.js). If WebGL fails, main.js
    uses the controller's events instead.

## three.js facts checked
- renderer.compile() compiles the materials of hidden objects too (scene.traverse), but the shadow-depth
  shaders only compile on a real render: show the chunk/dust meshes during the warm-up render, then hide them.
- OrbitControls' pointerup resets its state even while disabled, so disabling it mid-drag is safe.
- `transparent` changes the shader (OPAQUE define), so the transparent chunk materials need that warm-up.

## Files
New: src/cinema/battles.js, shatter.js, particles.js, cameraDirector.js, checkEffects.js,
     src/audio/sounds.js, src/ui2d/overlays.js
Changed: src/cinema/moveAnimations.js (one-square hops, captures -> battles, check/mate after the move,
     remove sinkAway), Timeline.js (slow motion), effects.js, src/scene3d/Stage3D.js, scene3d/index.js,
     PieceSet.js (find a king), ui2d/CapturedPieces.js (hold/reveal), panels.js, main.js, index.html, styles.css
Tests: slow motion, a battle for every piece type + en passant, shatter physics (never below the ground,
     comes to rest, 20-40 chunks), close-up spot helpers, check glow cleared on the next move,
     mate = king hidden + 'checkmate' cue. Update the "long moves" test: 6 squares -> 6 landings.
