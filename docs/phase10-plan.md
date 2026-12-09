# Phase 10 - Stone Clash Online (design)

Asked 2026-12-09: "create a server" -> picked "Stone Clash Online" -> "okay go on".

## Why
The user wants to build a real server and learn how one works. Playing a friend
on another device is the most exciting thing a server can add to Stone Clash.

## Goals
- One player clicks **Play online** and gets a link `/?room=K7QX`. The friend who opens it plays Black.
  Anyone after that watches.
- Moves appear on both screens straight away, with the full 3D fights.
- The server owns the real game and checks every move (no cheating by editing the page).
- You can only move on your turn, and Black's board starts turned round.
- Refreshing or losing Wi-Fi puts you back in the same seat of the same game.
- Undo and New game become requests the opponent can Allow or Decline.
- Step 1 = same Wi-Fi: the server runs on the laptop (`npm run play`).

## Non-goals (for now)
- Hosting on the internet (step 2, e.g. Render; Netlify can't run a WebSocket server).
- Accounts, chat, clocks, matchmaking, saving rooms when the server restarts.

## Anti-goals
- Local (one-device) play must keep working exactly as now, including its saved game.
- An online game must never overwrite the local saved game.
- On Netlify (no server) the Play online button must not appear and then fail.

## Approaches considered
1. **Our own Node.js server with WebSockets (picked).** The user wants to build a server. Real-time, and the server can check moves.
2. Players connect straight to each other (WebRTC): no server to build, so it misses the point.
3. A ready-made service (Firebase): quick, but hides how a server works.

## How it works
- `server/` - Node.js. `http` serves `dist/` and `POST /api/rooms`, `GET /api/health`.
  The `ws` package runs WebSockets on `/ws`. Rooms live in memory. An empty room is removed after 30 minutes.
- Each room uses the game's own `GameController` (with no storage), so the server and the browser share the same rules code.
- Seats: the browser makes a random token per room (kept in localStorage) and sends it on join.
  The first token gets White, the second gets Black, and everyone after that watches. A token gets its old seat back on reconnect.
- Messages (JSON):
  - browser -> server: `hello {token}`, `move {ply, lan}`, `ask {what: undo|new}`, `answer {what, yes}`
  - server -> browser: `state {seat, startFen, moves, players}`, `move {ply, lan}`, `players`, `ask {what}`,
    `declined {what}`, `undo`, `reset`, `error {message}`
- The browser plays your own move straight away, then sends it. If the server refuses it (out of step), it
  sends `state` and the browser reloads the game from the server's move list.
- The opponent's moves wait in a queue while a 3D move is still playing (the input lock), then play in order.
- `GameController` gets: `moves()` (LAN list), `loadGame({startFen, moves})` (replay + `reset` event),
  a move gate (`setMoveGate(fn)`; remote moves skip it).
- The page decides at load time: `?room=` in the URL means online mode, with a controller that has no storage.
  Play online = create a room, then go to `?room=CODE`. Leave = go back to `/`.
- Dev: Vite proxies `/api` and `/ws` to the server on port 8787.

## Left to the builder
Look of the online panel, room code alphabet, reconnect timing, wording.

---

# Implementation plan

**Goal:** two browsers on the same Wi-Fi play one Stone Clash game through our own Node server.
**Tech:** Node 22+ `http` + `ws`, chess.js via the shared `GameController`, Vitest (node environment).

## Global constraints
- Local play and its saved game (`stone-clash:game`) must not change.
- Server port 8787; all paths under `/api` and `/ws`.
- No new client dependencies; server adds only `ws`.

## Review focus (each gets a test in its task)
1. A move from the wrong seat / a spectator / out of turn -> refused, sender gets `state`.
2. The opponent's move arrives while a 3D move plays -> queued, played after unlock, in order.
3. A reload with the same token -> same seat; a third token -> spectator.
4. An unknown room code -> `error`, and the page offers to go back to local play.
5. A stale `ply` (two moves crossing) -> refused + resync, never a double move.

### Task 1: GameController additions (tests/gameController.test.js)
- `moves(): string[]` (LAN list), `loadGame({ startFen, moves }): boolean` (replays, emits `reset` then `change`; false + unchanged on a bad list),
  `setMoveGate(fn | null)` where `fn(turn) -> string | null` (a message refuses with reason `'not-your-turn'`), `tryMove(input, { remote })` skips the gate.

### Task 2: Room logic (server/rooms.js, tests/server.rooms.test.js)
- `class Room { constructor(code); join(token) -> seat ('w'|'b'|null); state(token); move(token, {ply, lan}) -> {ok} | {ok:false, reason};
  ask(token, what) -> {ok, to}; answer(token, what, yes) -> {ok, done}; players() }`; `makeRoomCode(rand)`; `class RoomStore { create(); get(code); sweep(now) }`.

### Task 3: Network server (server/app.js, server/index.js, tests/server.app.test.js)
- `createApp({ staticDir }) -> { server: http.Server, rooms: RoomStore, close() }`; routes `GET /api/health`, `POST /api/rooms`, static `dist/`, WebSocket `/ws?room=CODE`.
- Test with a real `ws` client on port 0: create room, two clients join, a move reaches the other, a bad move gets `state`.
- `package.json`: `"server": "node server/index.js"`, `"play": "vite build && node server/index.js"`; vite proxy for `/api`, `/ws`.

### Task 4: Browser session (src/online/OnlineSession.js, tests/onlineSession.test.js)
- `new OnlineSession({ controller, room, token, socketFactory })`; events `seat`, `players`, `ask`, `declined`, `status`, `error`.
  Methods `askUndo()`, `askNewGame()`, `answer(what, yes)`, `close()`. Sets the move gate; sends local moves; queues remote moves while locked; reconnects with back-off.

### Task 5: Page wiring + panel (src/main.js, src/ui2d/OnlinePanel.js, index.html, styles.css, panels.js)
- Online mode from `?room=`; controller without storage; Black flipped; Undo/New game/Play again go through the session; Play online button only when `/api/health` answers.

### Task 6: Try it for real
- `npm test`, `npm run play`, two browser tabs on `[::1]:8787`: create, join, moves both ways, undo request, reload keeps seat.
