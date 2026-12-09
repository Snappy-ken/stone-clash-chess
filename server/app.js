/**
 * The Stone Clash server: one Node.js process that
 *   - serves the built game (dist/) like any web server,
 *   - answers a tiny HTTP API:   GET /api/health   POST /api/rooms   GET /api/rooms/CODE
 *   - keeps a WebSocket open to every player:   /ws?room=CODE
 *
 * HTTP is "ask once, get one answer". A WebSocket stays open, so the server can
 * PUSH a move to your opponent's screen the moment you make it.
 *
 * The rules live in rooms.js; this file only moves messages around.
 * Every message is one JSON object with a `type` (see docs/phase10-plan.md).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import { RoomStore } from './rooms.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};
const HEARTBEAT_MS = 30_000; // ping every socket; one that doesn't answer is gone (laptop lid shut, Wi-Fi lost)
const MAX_MESSAGE_BYTES = 2_000; // our messages are tiny - refuse anything big

/**
 * @param {object} [options]
 * @param {string|null} [options.staticDir]  folder to serve (dist/), or null for API only
 * @returns {{ server: http.Server, rooms: RoomStore, close: () => Promise<void> }}
 */
export function createApp({ staticDir = null } = {}) {
  const rooms = new RoomStore();
  const server = http.createServer((req, res) => handleHttp(req, res, { rooms, staticDir }));
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const socketsByRoom = new Map(); // room code -> Set of sockets

  // A WebSocket starts life as an HTTP request asking to "upgrade".
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, url.searchParams.get('room')));
  });

  function onConnect(ws, code) {
    const room = rooms.get(code);
    if (!room) {
      send(ws, { type: 'error', code: 'no-room', message: `There is no game with the code ${code ?? '(none)'}.` });
      return ws.close(4404, 'no such room');
    }
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    ws.room = room;
    ws.token = null; // set by the first message: hello

    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return send(ws, { type: 'notice', message: 'The server could not read a message.' });
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'hello') return hello(ws, msg);
      if (!ws.token) return; // everything else needs hello first
      if (msg.type === 'move') return move(ws, msg);
      if (msg.type === 'sync') return send(ws, ws.room.state(ws.token)); // "my screen is confused: send me the game"
      if (msg.type === 'ask') return ask(ws, msg);
      if (msg.type === 'answer') return answer(ws, msg);
    });

    ws.on('close', () => {
      const set = socketsByRoom.get(room.code);
      if (!set?.delete(ws)) return;
      room.connected = set.size;
      if (set.size === 0) room.emptySince = Date.now();
      broadcastPlayers(room);
    });
  }

  function hello(ws, { token }) {
    if (ws.token || typeof token !== 'string' || token.length < 8 || token.length > 64) return;
    ws.token = token;
    const { room } = ws;
    room.join(token);
    if (!socketsByRoom.has(room.code)) socketsByRoom.set(room.code, new Set());
    const set = socketsByRoom.get(room.code);
    set.add(ws);
    room.connected = set.size;
    send(ws, room.state(token));
    broadcastPlayers(room);
  }

  function move(ws, { ply, lan }) {
    const { room } = ws;
    const result = room.move(ws.token, { ply, lan });
    if (!result.ok) {
      // Refused: tell the sender why, and send the real game so their screen catches up.
      send(ws, { type: 'refused', reason: result.reason, message: result.message });
      return send(ws, room.state(ws.token));
    }
    broadcast(room, { type: 'move', ...result.move }, ws); // everyone else; the sender already shows it
  }

  function ask(ws, { what }) {
    const { room } = ws;
    const result = room.ask(ws.token, what);
    if (!result.ok) return send(ws, { type: 'notice', message: result.message });
    broadcast(room, { type: 'ask', what, from: room.seatOf(ws.token) });
  }

  function answer(ws, { what, yes }) {
    const { room } = ws;
    const result = room.answer(ws.token, what, Boolean(yes));
    if (!result.ok) return send(ws, { type: 'notice', message: result.message });
    if (!result.done) return broadcast(room, { type: 'declined', what });
    // `moves` lets each browser check it ended up with exactly the server's game.
    broadcast(room, { type: what === 'undo' ? 'undo' : 'reset', moves: room.game.moves() });
  }

  /** Who sits where, and who is online right now. */
  function broadcastPlayers(room) {
    const online = { w: false, b: false };
    let watchers = 0;
    for (const ws of socketsByRoom.get(room.code) ?? []) {
      const seat = room.seatOf(ws.token);
      if (seat) online[seat] = true;
      else if (ws.token) watchers++;
    }
    broadcast(room, { type: 'players', seated: room.players(), online, watchers });
  }

  function broadcast(room, msg, except = null) {
    for (const ws of socketsByRoom.get(room.code) ?? []) {
      if (ws !== except && ws.token) send(ws, msg);
    }
  }

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
    rooms.sweep();
  }, HEARTBEAT_MS);
  heartbeat.unref(); // don't keep Node running just for this timer

  async function close() {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
  }

  return { server, rooms, close };
}

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

// ---------------------------------------------------------------- plain HTTP

function handleHttp(req, res, { rooms, staticDir }) {
  const url = new URL(req.url, 'http://x');
  const { pathname } = url;

  // `lan`: this computer's Wi-Fi addresses, so the page can make a link that works on a friend's device.
  if (pathname === '/api/health' && req.method === 'GET') return json(res, 200, { ok: true, lan: lanAddresses() });
  if (pathname === '/api/rooms' && req.method === 'POST') return json(res, 201, { code: rooms.create().code });
  const match = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{1,8})$/);
  if (match && req.method === 'GET') {
    const room = rooms.get(match[1]);
    return room ? json(res, 200, { code: room.code, seated: room.players() }) : json(res, 404, { error: 'no-room' });
  }
  if (pathname.startsWith('/api/')) return json(res, 404, { error: 'not-found' });

  if (!staticDir || (req.method !== 'GET' && req.method !== 'HEAD')) return json(res, 404, { error: 'not-found' });
  serveFile(res, staticDir, pathname);
}

function serveFile(res, root, pathname) {
  // path.resolve + the startsWith check stop "/../../secret.txt" from leaving dist/.
  const rootDir = path.resolve(root);
  let file = path.resolve(rootDir, '.' + decodeURIComponent(pathname));
  if (file !== rootDir && !file.startsWith(rootDir + path.sep)) return json(res, 403, { error: 'forbidden' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(rootDir, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('The game is not built yet: run "npm run build" first (or use "npm run play").');
  }
  const cache = file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': cache });
  fs.createReadStream(file).pipe(res);
}

/** This computer's IPv4 addresses on the local network (like 192.168.1.23). */
export function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
