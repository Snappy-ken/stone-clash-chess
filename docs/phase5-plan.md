# Phase 5 plan (voice commands and the command box)

Status: built (2026-12-08). All 205 tests pass and `npm run build` succeeds.

Change after Phase 5 (2026-12-08): the user asked to remove the narrator's voice and keep the effect
sounds. The narrator (decision 7), its Settings switch (decision 8), src/voice/narrator.js and its tests
were removed. Moves are now silent apart from the sound effects.

## What the spec asks for
- Typing: a command box that accepts "Qe4", "queen to e4", "knight takes c6", "e4", "castle kingside".
- Voice: the mic button (or M) + "Queen to e4". Web Speech API, live transcript, feature-detected:
  unsupported -> hide the mic and show a tip to use Chrome or Edge (it also needs https or localhost).
- Parser: a PURE function, text -> move, matched against the current legal moves. Speech fixes:
  night -> knight, rock -> rook, two/too/2 between a piece and a square = "to", for -> 4,
  letter sounds ("see" -> c, "be" -> b). Two pieces could make the move -> ask which one.
  No piece can -> a friendly "can't do that".
- Narrator (Settings toggle): speechSynthesis reads each move, like "Queen takes pawn on e4!".
  (Built, then removed at the user's request - see the change note at the top.)
- Tests: at least "queen to e4", "queen 2 e4", "night to f3", "knight b1 to c3", "rook takes h8",
  "e4", "castle kingside", "e8 queen".
- Layout: under the board panel go the turn indicator, the mic button and the command box.

## Decisions (calls made from the spec - the user can change any of them)
1. Every input still ends in controller.tryMove(): the parser only PICKS one of the legal moves.
2. Parser (src/voice/parser.js), in steps:
   a. clean up: lower case (keeping the original for "B" = bishop in SAN), O-O / 0-0-0 -> "castle kingside/queenside",
      "=" -> "promote", "king side" -> "kingside", punctuation out;
   b. each word gets its possible meanings: piece, square, file, rank, "to", "takes", "castle", side, "promote",
      "from", "with", a colour - or nothing (unknown words are ignored). Words that can mean two things get both
      (e.g. "be" = the letter b before a number, otherwise just "be"; lower-case "b" = the b-file or a bishop);
   c. every combination of meanings is a "reading"; a small grammar turns each reading into a pattern
      ({ piece, from, to, capture, target, promotion, castle });
   d. each pattern is matched against the legal moves. Exactly one move fits -> play it. Several fit -> ask
      (which piece / which square / which promotion piece / which side to castle). None -> explain why.
   The spec's speech rules are built in (two/too/2 between a piece and a square is always "to").
3. "Ask which one": a short question under the command box with a button per choice ("Knight on b1",
   "Knight on f3"). You can click, type or say the answer ("b1", "the one on f3", "queen").
   A pawn move without a piece ("e8") asks Queen / Rook / Bishop / Knight the same way.
4. Bare squares follow chess notation: "e4" means a pawn. "takes d5" with no piece means any piece.
5. Voice (src/voice/speech.js): one command per press (click the mic or press M; it stops after the phrase).
   The words appear live in the command box while you speak, then go through the same parser. Up to 5
   alternative transcripts are tried, and the first that makes a legal move wins. M or Escape stops early.
   No speech API, or not https/localhost: the mic is hidden and a tip says to use Chrome or Edge.
   Errors (mic blocked, no speech heard, no service) get friendly messages; "this browser can't" errors hide the mic.
6. While a move is still playing, a command is refused with the controller's "wait" message (the input lock).
7. Narrator: removed after Phase 5 at the user's request (see the change note at the top).
8. Settings: no new switch (the Narrator switch went with the narrator).
9. The command box and its messages stay visible when the board is collapsed (play from the 3D view only).

## Files
New: src/voice/parser.js, src/voice/commands.js (question/answer flow, no DOM), src/voice/speech.js,
     src/ui2d/CommandBox.js (the DOM side), src/ui2d/keys.js (isTyping, shared with Skip)
Changed: index.html (mic, command box, feedback line), styles.css, skip.js (shared isTyping), main.js (wiring)
Tests: parser (the spec's list + speech fixes + ambiguity + can't/unknown + answers), commands (with a real
     GameController), speech (a fake SpeechRecognition).
