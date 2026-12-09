import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';

let app;
let base;
let staticDir;

beforeAll(async () => {
  staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stone-clash-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>game</title>');
  app = createApp({ staticDir });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `127.0.0.1:${app.server.address().port}`;
});

afterAll(async () => {
  await app.close();
  fs.rmSync(staticDir, { recursive: true, force: true });
});

/** A test player: a real WebSocket plus an inbox we can wait on. */
function player(code, token) {
  const ws = new WebSocket(`ws://${base}/ws?room=${code}`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data);
    inbox.push(msg);
    for (const w of [...waiters]) if (w.test(msg)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
  });
  const next = (type) => {
    const i = inbox.findIndex((m) => m.type === type);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve) => waiters.push({ test: (m) => m.type === type && inbox.splice(inbox.indexOf(m), 1), resolve }));
  };
  const opened = new Promise((resolve) => ws.on('open', resolve));
  return {
    ws, inbox, next,
    send: (msg) => ws.send(JSON.stringify(msg)),
    async hello() { await opened; ws.send(JSON.stringify({ type: 'hello', token })); return next('state'); },
    close: () => ws.close(),
  };
}

async function newRoom() {
  const res = await fetch(`http://${base}/api/rooms`, { method: 'POST' });
  expect(res.status).toBe(201);
  return (await res.json()).code;
}

describe('HTTP', () => {
  it('answers /api/health', async () => {
    const res = await fetch(`http://${base}/api/health`);
    expect(await res.json()).toMatchObject({ ok: true, lan: expect.any(Array) });
  });

  it('creates rooms and can look them up', async () => {
    const code = await newRoom();
    expect(code).toMatch(/^[A-Z0-9]{4}$/);
    expect((await fetch(`http://${base}/api/rooms/${code}`)).status).toBe(200);
    expect((await fetch(`http://${base}/api/rooms/QQQQ9`)).status).toBe(404);
  });

  it('serves the game, and index.html for unknown pages', async () => {
    const res = await fetch(`http://${base}/?room=ABCD`);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('<title>game</title>');
  });

  it("doesn't let a path climb out of the game folder", async () => {
    const res = await fetch(`http://${base}/%2e%2e/%2e%2e/package.json`);
    expect(await res.text()).not.toContain('"name"');
  });
});

describe('WebSocket play', () => {
  it('seats White then Black, and passes moves to the other player', async () => {
    const code = await newRoom();
    const white = player(code, 'white-token-1');
    const black = player(code, 'black-token-1');
    expect((await white.hello()).seat).toBe('w');
    expect((await black.hello()).seat).toBe('b');

    white.send({ type: 'move', ply: 1, lan: 'e2e4' });
    expect(await black.next('move')).toEqual({ type: 'move', ply: 1, lan: 'e2e4' });
    black.send({ type: 'move', ply: 2, lan: 'e7e5' });
    expect(await white.next('move')).toMatchObject({ ply: 2, lan: 'e7e5' });
    expect(app.rooms.get(code).game.moves()).toEqual(['e2e4', 'e7e5']);
    white.close(); black.close();
  });

  it('refuses a move out of turn and sends the real game back', async () => {
    const code = await newRoom();
    const white = player(code, 'white-token-2');
    const black = player(code, 'black-token-2');
    await white.hello(); await black.hello();
    black.send({ type: 'move', ply: 1, lan: 'e7e5' });
    expect(await black.next('refused')).toMatchObject({ reason: 'not-your-turn' });
    expect(await black.next('state')).toMatchObject({ seat: 'b', moves: [] });
    white.close(); black.close();
  });

  it('a player who reconnects with the same token gets the same seat and the game so far', async () => {
    const code = await newRoom();
    const white = player(code, 'white-token-3');
    const black = player(code, 'black-token-3');
    await white.hello(); await black.hello();
    white.send({ type: 'move', ply: 1, lan: 'd2d4' });
    await black.next('move');
    black.close();
    const again = player(code, 'black-token-3');
    expect(await again.hello()).toMatchObject({ seat: 'b', moves: ['d2d4'] });
    const watcher = player(code, 'watcher-token-3');
    expect((await watcher.hello()).seat).toBe(null);
    white.close(); again.close(); watcher.close();
  });

  it('runs an undo request: ask -> allow -> both get undo', async () => {
    const code = await newRoom();
    const white = player(code, 'white-token-4');
    const black = player(code, 'black-token-4');
    await white.hello(); await black.hello();
    white.send({ type: 'move', ply: 1, lan: 'e2e4' });
    await black.next('move');
    white.send({ type: 'ask', what: 'undo' });
    expect(await black.next('ask')).toEqual({ type: 'ask', what: 'undo', from: 'w' });
    black.send({ type: 'answer', what: 'undo', yes: true });
    expect(await white.next('undo')).toEqual({ type: 'undo', moves: [] });
    expect(await black.next('undo')).toEqual({ type: 'undo', moves: [] });
    white.close(); black.close();
  });

  it('tells you when a room does not exist', async () => {
    const ghost = player('NOPE', 'ghost-token-5');
    expect(await ghost.next('error')).toMatchObject({ code: 'no-room' });
  });

  it('reports who is online', async () => {
    const code = await newRoom();
    const white = player(code, 'white-token-6');
    await white.hello();
    expect(await white.next('players')).toMatchObject({ online: { w: true, b: false } });
    const black = player(code, 'black-token-6');
    await black.hello();
    expect(await white.next('players')).toMatchObject({ online: { w: true, b: true } });
    black.close();
    expect(await white.next('players')).toMatchObject({ online: { w: true, b: false } });
    white.close();
  });
});
