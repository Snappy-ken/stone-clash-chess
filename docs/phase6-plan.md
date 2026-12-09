# Phase 6 plan (polish: quality settings, performance, phone layout, save/resume, Netlify)

Status: built 2026-12-08. 234 tests pass, `npm run build` works, no console errors (dev and production).
See "Results" at the end for what was checked and measured, and "Changed after Phase 6" for the
blurry-Low fix (Low is as sharp as Medium now; the drop line is 25 fps, not 45).

## What the spec asks for
- Graphics quality: Low / Medium / High (shadow size, pixel ratio, bloom on/off). Pick one automatically
  for the device, and drop a level if FPS stays low. Target 60 fps on a laptop with integrated graphics.
- Settings gets "graphics quality" (the last missing setting).
- Phone (portrait): 2D board on top, 3D view below.
- Save the game in localStorage so refreshing the page doesn't lose it (save/resume).
- It must build and deploy to Netlify (npm run build -> dist/).
- Done when: it runs smoothly on Medium on a laptop with integrated graphics, the phone layout works,
  and there are no console errors.

## Decisions (calls made from the spec - the user can change any of them)
1. Settings: "Graphics: Low | Medium | High", next to Animation speed.
   The presets (src/scene3d/quality.js, from Phase 2) set the shadow size (1024 / 2048 / 4096), the pixel
   ratio cap (1 / 1.5 / 2), and now bloom (a soft glow around bright things - High only, because it costs
   the most and Medium has to stay smooth on integrated graphics). They also set texture detail, how round
   the pieces are, smooth edges, torches and dust.
2. Changing the quality rebuilds the 3D view (under "Changing graphics..."; measured on the test laptop:
   about 2 s for Low and Medium, 4-5 s for High - painting the bigger marble textures), because smooth
   edges, texture detail and piece roundness are fixed when the view is built. The game carries on: the
   2D board works during the rebuild, and the 3D view catches up when it is back. A move that is still
   playing finishes at once, like Skip (so its captured icon and victory card still appear).
3. Automatic pick on the first visit, from the graphics chip name the browser reports and the device:
   - Low: software rendering (no real graphics chip), phones, 2 CPU cores or fewer, 2 GB memory or less;
   - High: a separate graphics card (NVIDIA, AMD Radeon RX/Pro, Intel Arc A-series) or an Apple M-chip,
     unless the device reports 4 GB memory or less;
   - Medium: everything else - laptops with integrated graphics, tablets, and anything unknown.
4. Dropping a level: if the frame rate averages under 45 fps for 6 seconds (after 4 seconds to settle),
   the quality drops one level. It waits until the current move has finished playing, rebuilds, and shows
   a short note ("Graphics lowered to Low to keep the game smooth - Settings to change it").
   - Frames longer than 0.15 s don't count: that is a hidden or background window, not a slow computer.
   - If a drop didn't make it faster (for example, a battery saver that caps every page at 30 fps), it
     stops dropping.
   - Only while the level was picked automatically. Once you pick a level yourself, the game keeps it.
   - The level is saved, so a slow computer doesn't start too high again next time.
5. The picture stays sharp when the window moves to another monitor or the browser zoom changes
   (the pixel ratio is re-read - a to-do from Phase 2).
6. Performance: measure Medium at laptop size; fix anything obvious.
7. Phone (portrait, up to 700 px wide): board panel on top, and the 3D view fills the rest of the first
   screen (at least 240 px), so the board and the movie are both visible without scrolling. Move list,
   buttons and settings come below. On the 3D view: one finger sideways turns the camera, one finger up or
   down scrolls the page, two fingers zoom and tilt. Notches and rounded corners are respected.
8. Save/resume: the game and the settings are already saved (Phases 1-5). Phase 6 adds: opening a game
   that ended in checkmate shows the beaten king gone in 3D too (it crumbled), like when the game ended.
   Checked by hand: reload in the middle of a move, in check, after a mate or a draw, with a broken save,
   and with storage blocked.
9. Netlify: netlify.toml (build command, publish folder, Node 22, long caching for the hashed files in
   dist/assets) and a "Put it online" section in the README. The deploy itself needs the user's Netlify
   account, so the user does the last step (or asks me to run the Netlify CLI after logging in).

## Files
New: src/scene3d/SceneManager.js (keeps one 3D view at the chosen level: build, rebuild, automatic drop),
     tests/quality.test.js, tests/sceneManager.test.js, netlify.toml
Changed: src/scene3d/quality.js (bloom, pickQuality, lowerQuality, FrameRateWatcher, detectDevice),
     src/scene3d/Stage3D.js (bloom, onFrameTime, compile, pixel ratio, touch, dispose),
     src/scene3d/index.js (dispose, resume after mate, near-first draw order),
     src/cinema/checkEffects.js (hideBeatenKing), src/main.js (SceneManager wiring, quality setting, note),
     src/ui2d/skip.js (follows whichever 3D view is current), src/ui2d/panels.js (quality setting),
     index.html, src/styles.css (phone layout, touch, safe areas, note), README.md, tests/checkEffects.test.js
Tests: pickQuality (graphics chip names, phones, weak devices), FrameRateWatcher (steady, slow, spikes,
     hidden window, settle time, the "didn't help" rule), lowerQuality, SceneManager (build, rebuild, only the
     newest level, build failure, automatic drop, waits for the move, the player's pick wins, never below
     Low, stops if a drop didn't help), hideBeatenKing (mate, check, draw, Undo).

## Results (checked 2026-12-08 on the user's laptop: AMD Radeon integrated graphics, 12 cores, 125% screen)
- Automatic pick: this laptop -> Medium (integrated graphics); an emulated phone (375x812) -> Low.
- Switching Low / Medium / High rebuilds the view: one canvas afterwards, the old WebGL context released,
  settings saved as picked by the user. High has bloom: a soft halo around the torch flames (Medium: none).
- Automatic drop: fed 30 fps frames -> dropped Medium -> Low, rebuilt in 1.7 s, note shown, saved as 'auto'.
- Pixel ratio follows the screen without a reload (emulated 2x -> 1.25x -> 2x).
- Phone (375x812): board panel 8-500 px, 3D view 508-812 px (the rest of the first screen), canvas
  touch-action pan-y. (Real touch gestures could only be emulated, not tried on a phone.)
- Save/resume (production build): reload after checkmate (king gone in 3D; Undo stands it up again), in check
  (red glow), after stalemate, with a broken save (fresh game, silent), in the middle of a move (the move is
  kept, the piece stands on its new square). Changing graphics in the middle of a capture or a checkmate
  finishes the move: the captured icon and the victory card still appear.
- Performance, Medium at 1280x720 (1600x900 canvas pixels): about 3.5 ms of JavaScript and 5.5 ms of
  graphics-card time per frame (6.4 ms before drawing near things first) - room for 60 fps.
  In Claude's in-app browser it showed only about 35 fps - but a dummy canvas with the same 10 ms of
  graphics work per frame also ran at 33 fps there, while a nearly empty one ran at 59: the in-app browser
  adds its own cost to every busy frame. So in the in-app browser the game will usually lower itself to Low
  (the automatic drop working as designed); in Chrome or Edge it should stay on Medium. To be confirmed
  by the user in a normal browser window.
- Known limit of the in-app browser (not of the game): it suppresses confirm() dialogs and answers "Cancel",
  so New game in the middle of a game does nothing there. It works in Chrome and Edge.

## Changed after Phase 6 (2026-12-08): "the graphics look blurry"
What happened: the user's game had dropped itself to Low (saved as picked automatically). Low drew
the 3D view at 1 pixel per CSS pixel, and the screen is at 125%, so the browser stretched the
picture 1.25x - blurry - with no smooth edges and 256 px piece textures. Medium measured at a steady
60 fps in the in-app browser afterwards (also during moves with captures), so the drop most likely
came from a short slow spell (a battery saver, a build running, a window being resized): one
6-second window under 45 fps was enough, and the drop was saved for good.
What changed:
- No level is blurry: every level draws at the screen's own resolution up to 150% scaling
  (Low's pixel ratio cap 1 -> 1.5), with smooth edges, 512 px piece and 2048 px board textures and
  8x texture filtering. Low still saves work: 2 torches instead of 4, 1024 shadow maps, less dust,
  slightly less round pieces (28 segments instead of 40).
- The drop line is 25 fps (was 45): below that, movement looks choppy. 30 fps - where a battery
  saver often holds every page - is smooth enough and no reason to make the game look worse.
- QUALITY_VERSION (quality.js): a level the game picked by itself under older rules is picked
  afresh once (so the user's game goes back to Medium). A level picked by hand always stays.
Tests: no level is blurry (the presets), the 25 fps line, shouldPickQuality (first visit, picked by
hand, picked automatically under the current or older rules); the SceneManager drop tests feed 20 fps.
