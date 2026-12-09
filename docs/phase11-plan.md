# Phase 11 - the computer opponent

Asked 2026-12-09: from my list of ideas, "lets start with plan 1" (an AI opponent) -> picked
"Option A" (a chess brain written for Stone Clash, not Stockfish) -> design approved: "go on".
(Phase 10, built at the same time in another session, is online play: see phase10-plan.md.)

## Why
To play Stone Clash alone. The pieces still act out every move, the computer's too.

## Goals
- Settings: Opponent (a friend / the computer), You play (White / Black / either), Level
  (Easy / Medium / Hard). Changes take effect at once; playing Black turns the board round.
- Easy plays loosely (1-2 moves ahead, sometimes a weaker move on purpose); Medium looks 3
  moves ahead; Hard as deep as it can in about 1.5 s. Hard = a decent club player.
- It thinks in a Web Worker (the 3D view never stutters), takes at least half a second, and
  the turn line says "The computer is thinking...". A little variety in the opening.
- Undo takes back its move and yours; Undo while it thinks stops the thinking.
- Clicks / typed / spoken moves on its turn: "It's the computer's turn."
- Saved in the prefs: after a reload a game against the computer carries on.

## Non-goals / anti-goals
- Not in online rooms (a `?room=` page has no computer opponent).
- No Stockfish, no downloads, no opening book files. Not stronger than club level.
- A friend game must work exactly as before.

## Approaches
1. **Our own engine (picked by the user):** original, small, readable; club strength at best.
2. Stockfish (WASM): far stronger, ~1 MB, GPL licence (publishing the game = publishing its source).

## How
- `src/ai/engine.js` (pure, no DOM): its own fast board for searching - 0x88 board, pseudo-legal
  move generation + "king left in check" test, make/unmake. chess.js is used only at the edges
  (the FEN in; the chosen move checked against chess.js's legal moves). Search: iterative
  deepening negamax with alpha-beta, quiescence search (captures until quiet), move ordering
  (best move from the last depth first, then captures MVV-LVA, then killer moves), mate scores,
  a node/time budget. Evaluation: material + piece-square tables (opening and endgame king
  tables blended by material left), a small bonus for the bishop pair.
  `chooseMove(fen, { level, random }) -> { from, to, promotion, score, depth }`.
- Levels: easy = depth 2, then pick among moves within 150 centipawns of the best at random
  (never a move that hangs mate in one); medium = depth 3; hard = iterative deepening until
  1.5 s. Every level: among moves within 15 cp of the best, pick at random (variety).
- `src/ai/worker.js`: a Web Worker that runs chooseMove; `src/ai/brain.js`: talks to it with
  promises, and can cancel (terminate + restart the worker).
- `src/ai/ComputerPlayer.js`: watches the controller. When the computer is on, it's the
  computer's colour to move, the game isn't over, and the 3D move is finished (input unlocked),
  it asks the brain, waits at least 0.5 s, then `controller.tryMove(...)` with a "computer" flag
  that passes the move gate. Undo/New game/settings changes cancel a pending think.
- Wiring (after the online work is done, it shares these files): a move gate on the controller
  (the same `setMoveGate` online play uses) refuses the human's moves on the computer's turn;
  Undo takes two moves; Settings rows; TurnIndicator text; board flipped for Black.

## Tests
- engine: perft (move generation counts) from the start position and two tricky positions;
  only legal moves; takes a free queen; finds mate in one and mate in two; doesn't leave its
  queen hanging; promotes; level timing stays inside the budget.
- ComputerPlayer (fake brain): moves only on its turn and when unlocked; never after game
  over; cancelled by undo / new game / turning it off; Undo takes two; the 0.5 s minimum.

## Review focus
1. The computer's move arrives after Undo / New game was pressed: must be thrown away.
2. Reload mid-game with the computer to move: it moves (once, not twice).
3. You play Black: the computer opens as White straight away.
4. Promotion by the computer (no picker): always a queen unless a knight mates.
5. Online room: the computer opponent never appears or moves.

## Results (2026-12-09)

Built as designed, while Phase 10 (online play) was being built in another session in the same
folder. To stay out of each other's way, the brain is all new files (`src/ai/`), and the shared
files got small additions: index.html (the Opponent rows), panels.js (prefs + a `takeBack` option
for Undo), TurnIndicator.js (`setThinking`), main.js (wiring), styles.css (2 rules). The other
session was told which files and why.

Found while building:
- **Repetition:** the search can't see the game's past, so a winning engine could walk into a
  threefold-repetition draw. `chooseMove` now takes `history` (the game's earlier FENs) and
  counts a move back into one of them as a draw (score 0).
- **"Thinking" stayed on too briefly:** the brain usually answers while your move is still
  being animated, and its move waits for the animation; the turn line went back to "Black to
  move" in between, as if nothing was happening. Now "thinking" lasts until its move is played.
- Speed: about 600,000 positions a second in Node; Hard reaches 5-6 moves deep in 1.5 s.
  Quick matches: Medium beat Easy 6-0; Hard (at only 0.3 s a move) beat Medium 4-0.
- Typed moves during your own move's animation get "Wait for the move to finish" (the input
  lock is checked first); after that, on its turn, "It's the computer's turn."

Tests: 34 new (engine 16 - perft to the published totals in 4 positions, tactics, levels,
repetition, time; computer player 15; brain/worker 3). Whole suite: 438, with Phase 10's.
Browser (production build on `[::1]:4173`, its own saved game): chose the computer mid-game (it
answered at once), played moves by typing, Undo took back two, a reload kept the game and the
settings, switching to Black handed White to the computer and turned both boards round, Hard
thought in the worker with the page's timers never stalling more than 88 ms. No console errors.
