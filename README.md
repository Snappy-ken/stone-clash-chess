# Stone Clash

A "living chess" game for two players - on one device, or online on two: a 2D board for making moves,
and a 3D stone hall where the pieces act the moves out - they walk, fight, and
shatter into rubble. Moves can also be typed ("knight to f3") or spoken (Chrome, Edge).

## Run it

```
npm install
npm run dev      # open http://localhost:5173
npm test         # run the Vitest tests once
npm run build    # production build into dist/
npm run preview  # try the production build at http://localhost:4173
```

## Play the computer

Settings > Opponent > **The computer**, then pick your side (White, Black, or
Either - a random side each game) and a level:

| Level | How it plays |
| --- | --- |
| Easy | looks 2 moves ahead, and often picks a move that is not its best |
| Medium | looks 3 moves ahead |
| Hard | looks as far as it can in 1.5 seconds (usually 5 or 6 moves): a decent club player |

Its pieces walk and fight like yours. While it thinks, the turn line says so;
Undo takes back its move and yours. The chess brain is written for this game
(no download, no outside engine): `src/ai/engine.js` explains how it searches
(negamax with alpha-beta pruning, quiescence, iterative deepening) and how it
scores a position. It thinks in a Web Worker (`src/ai/worker.js`), so the 3D
view never stutters. There is no computer opponent in an online room.

## Play online (same Wi-Fi)

Stone Clash has its own small server (`server/`, Node.js + WebSockets):

```
npm run play     # builds the game, then starts the server on port 8787
```

It prints two addresses. Open the **This computer** one, click **Play online**,
then **Copy link** and send it to a friend on the same Wi-Fi: whoever opens it
plays Black, anyone after that watches. The first time, Windows may ask whether
Node.js may use the network - allow it on private networks, or your friend's
device can't connect.

- Moves show on both screens straight away. The server keeps the real game and
  checks every move, so a page can't cheat.
- Refresh, or lose Wi-Fi for a moment: you get your seat and the game back.
- Undo and New game become requests your opponent can Allow or Decline.
- Games live in the server's memory: stopping the server ends them. Your
  one-device game is saved separately and isn't touched.

While developing: `npm run server` (API only) next to `npm run dev` - Vite
passes `/api` and `/ws` on to it.

How the server works: `server/rooms.js` (rooms, seats, moves - no networking,
easy to test) and `server/app.js` (HTTP + WebSockets). The design notes and the
message list are in `docs/phase10-plan.md`.

## Put it online (Netlify)

`netlify.toml` tells Netlify how to build the site: `npm run build`, then publish
the `dist/` folder. You need a free Netlify account. Any of these works:

- **Drag and drop:** run `npm run build`, open https://app.netlify.com/drop and
  drag the `dist` folder onto the page. Netlify gives you a link like
  `https://some-name.netlify.app`.
- **Command line**, from this folder (the first time, it asks to create a site):
  ```
  npx netlify-cli login
  npx netlify-cli deploy --build --prod
  ```
- **From GitHub:** put the project on GitHub, then in Netlify choose
  "Add new site > Import an existing project". It rebuilds the site on every push.

Voice commands need https - Netlify sites have it, so they work there too.
Netlify only hosts files, it can't run our server: there the Play online
button simply doesn't appear.

## The pieces

The 3D pieces are a Norse set: original figures in the spirit of old Viking
carving, white marble against black stone. Each keeps its chess outline, so you
can tell them apart at a glance:

| Piece | Figure |
| --- | --- |
| Pawn | a spearman: pointed helmet with a nose guard, beard, round plank shield, spear |
| Rook | a wooden watchtower: plank walls, a door, arched windows, two shingled roofs with dragon heads at the eaves |
| Knight | a dragon: its body coiled round the base, the neck rising in an S, horns, open jaws, a crest of fins |
| Bishop | a seer: a deep pointed hood, a long beard, a fur cloak, a rope belt, a staff with a raven on top |
| Queen | long braids, a crown of leaves, a fur cape, oval brooches with strings of beads, a drinking horn and a sword |
| King | the tallest: a fur cape and mantle, a forked and braided beard, a crown with an orb and a cross, a great axe |

They are carved in code while the 3D view loads (about two seconds on Medium):
each figure is soft shapes blended together like clay - a "signed distance
function" (`src/scene3d/sculpt/sdf.js`) - which `src/scene3d/sculpt/surfaceNets.js`
turns into a smooth mesh. Heads, beards and the raven are carved again on finer
grids, faces finest of all, so their features show. Parts too thin for any grid
(spears, crowns, ropes, the shield, the tower) are ordinary three.js shapes
(`src/scene3d/pieces/crisp.js`). Last, the creases are shaded darker, like dust
settled in a carving, and the edges of the fine detail lighter, like worn stone
(`src/scene3d/sculpt/occlusion.js`). The stone has a satin finish rather than a
wet gloss, so the light shows the carving instead of sliding over it. The
figures are in `src/scene3d/pieces/norse.js`.

### They are alive

Every capture is a fight, fought with the figure's own weapon. The pawn raises
its spear, leaps, and smashes it down; the dragon lands in front of its victim,
rears its head back and bites; the seer sweeps his staff round; the tower rams;
the queen holds her sword out and whirls in; the king heaves his great axe
overhead and chops. The victim sees it coming: it turns to face its attacker and
raises its guard - the pawn lifts its shield, the dragon pulls its head back,
the seer, the queen and the king bring their weapon across, the tower braces -
before the blow shatters it. Each weapon has its own sound: the crack of the
spear, the ring of the sword, the deeper clang of the axe, the dragon's hiss and
snap, the thwack of the staff, the boom of the ramming tower (all made in code,
`src/audio/sounds.js`).

The arms that fight (and the pawn's shield arm, and the dragon's neck) are
carved as separate parts that turn at the shoulder, the fist or the base of the
neck (`src/scene3d/rig.js`; the fights are in `src/cinema/battles.js`).

While they wait, the pieces breathe, shift their weight, move their weapon arm
a little and now and then glance round. When a piece moves, the ones near it
turn to watch; when a king is in check, the pieces around it look at it
(`src/cinema/life.js`). If your computer is set to reduce motion, the waiting
pieces keep still (the moves still play).

The big moments have their own gestures (`src/cinema/gestures.js`). When castling,
the rook comes up to the king, the two turn to each other and nod, then the rook
hops over him. A pawn about to be promoted raises its spear to the sky first, and
the new piece salutes once it has landed. And at checkmate, once the beaten king
has crumbled, the winners raise their weapons and cheer while the losers bow their
heads - and stay bowed until Undo or New game.

### The other sets

Two earlier sets are kept: the first carved figures ("stone guardians",
`src/scene3d/pieces/guardians.js`) and the classic pieces of the first version
(`src/scene3d/pieces/classic.js`). See "Swapping in Blender models later" for
how to pick one.

## Graphics quality

Settings > Graphics: Low / Medium / High (`src/scene3d/quality.js`).

| | Low | Medium | High |
| --- | --- | --- | --- |
| Torches (lights in the hall) | 2 | 4 | 4 |
| Shadow detail | 1024 | 2048 | 4096 |
| Pixel ratio (sharpness) | up to 1.5 | up to 1.5 | up to 2 |
| Bloom (glow around flames) | off | off | on |
| Smooth edges | on | on | on |
| Figure detail (carving grid, in squares) | 0.028 | 0.02 | 0.015 |
| Carving the figures (a typical laptop) | about 1.3 s | about 2 s | about 3.5 s |

No level is blurry: on a normal laptop screen (100% to 150% scaling) every
level draws the 3D view at the screen's own resolution. The lower levels save
work with fewer torches, smaller shadows and less dust instead.

On the first visit the game picks a level from the graphics chip the browser
reports: Medium for most laptops (integrated graphics), High for a separate
graphics card or an Apple M-chip, Low for phones and weak devices. If the game
then runs under 25 frames per second (choppy) for several seconds, it drops a
level by itself (between moves) and says so. Once you pick a level yourself, it stays.

## Saving

The game and the settings are saved in the browser (localStorage), so
refreshing the page - or closing it - doesn't lose them.

## Folders

| Folder        | What's inside                                                        |
| ------------- | -------------------------------------------------------------------- |
| `src/game`    | `GameController` (all game state, wraps chess.js), event emitter, storage |
| `src/ui2d`    | 2D board, promotion picker, move list, captured pieces, panels, command box |
| `src/scene3d` | three.js stage, graphics quality, procedural marble textures, board, pieceFactory, the pieces' joints (`rig.js`) and the carved pieces (`pieces/`, `sculpt/`), hall, lights, dust |
| `src/cinema`  | the animation timeline, move animations, battles, the idle life, shatter, camera director, check and checkmate |
| `src/ai`      | the computer opponent: the chess brain (`engine.js`), its worker, `ComputerPlayer` |
| `src/online`  | `OnlineSession`: connects the game to a room on the server          |
| `server`      | the online server: rooms (`rooms.js`), HTTP + WebSockets (`app.js`), start (`index.js`) |
| `src/voice`   | the command parser, typed and spoken commands (Web Speech API)      |
| `src/audio`   | sound effects made with the Web Audio API (no sound files)          |
| `tests`       | Vitest tests                                                         |

## Swapping in Blender models later

All 3D pieces come from `await createPieceFactory()` in `src/scene3d/pieceFactory.js`.
A replacement factory only has to keep the same contract: `create(type, color)`
returns an Object3D standing on y = 0, facing -z, about 0.75 (pawn) to 1.5 (king)
units tall (a square is 1 unit), with its own material copy, and a rig (see the
top of `src/scene3d/rig.js`): everything hangs from a `pose` object, which the
idle life moves. To fight with its weapon, a model also needs joints: empty nodes
named `arm` (at the shoulder) with `weapon` (at the fist) inside it, and `shield`
or `neck` where they apply, each with its part as children. A model without
joints still works - it fights and breathes with its whole body. The factory is
async (it carves the figures before the game starts), so one that loads `.glb`
files fits the same shape: load the models first, then `create()` clones them.
`createPieceFactory({ set: 'guardians' })` gives the stone guardians instead, and
`createPieceFactory({ set: 'classic' })` the classic pieces (the call is in
`src/scene3d/index.js`).

## How the parts talk

Every input calls `controller.tryMove(...)`. The controller emits events
(`move`, `capture`, `check`, `gameover`, `undo`, `reset`, `change`) and every
view only listens to them. See the comment at the top of
`src/game/GameController.js`.

## Credits

- Chess rules: [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause).
- 3D: [three.js](https://threejs.org) (MIT). All 3D models and textures are generated in code.
- 2D piece icons: original, drawn for this project in `src/ui2d/pieceIcons.js`.
