import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GameController } from '../src/game/GameController.js';
import { OnlineSession } from '../src/online/OnlineSession.js';

/** A pretend WebSocket: the test plays the server. */
class FakeSocket {
  static OPEN = 1;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeSocket.last = this;
  }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.onclose?.({}); }
  // test helpers
  open() { this.readyState = 1; this.onopen?.({}); }
  receive(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  drop() { this.readyState = 3; this.onclose?.({}); }
  sentOf(type) { return this.sent.filter((m) => m.type === type); }
}

function setup({ seat = 'w', moves = [] } = {}) {
  const controller = new GameController();
  const session = new OnlineSession({ controller, room: 'ABCD', token: 'token-123456', url: 'ws://test/ws?room=ABCD', createSocket: (u) => new FakeSocket(u) });
  const socket = FakeSocket.last;
  socket.open();
  socket.receive({ type: 'state', room: 'ABCD', seat, startFen: undefined, moves, request: null });
  return { controller, session, socket };
}

describe('OnlineSession', () => {
  it('says hello with its token when the socket opens', () => {
    const { socket, session } = setup();
    expect(socket.sent[0]).toEqual({ type: 'hello', token: 'token-123456' });
    expect(session.seat).toBe('w');
    expect(session.status).toBe('online');
  });

  it('loads the game from the server on state', () => {
    const { controller } = setup({ seat: 'b', moves: ['e2e4'] });
    expect(controller.history()).toEqual(['e4']);
  });

  it('sends my own moves to the server with their ply', () => {
    const { controller, socket } = setup();
    expect(controller.tryMove('e4').ok).toBe(true);
    expect(socket.sentOf('move')).toEqual([{ type: 'move', ply: 1, lan: 'e2e4' }]);
  });

  it("doesn't let me move for my opponent, or at all while watching", () => {
    const { controller } = setup({ seat: 'b' });
    expect(controller.tryMove('e4')).toMatchObject({ ok: false, reason: 'not-your-turn' });
    const watching = setup({ seat: null });
    expect(watching.controller.tryMove('e4')).toMatchObject({ ok: false, message: expect.stringMatching(/watching/i) });
  });

  it("plays the opponent's move, and does not send it back", () => {
    const { controller, socket } = setup({ seat: 'b' });
    socket.receive({ type: 'move', ply: 1, lan: 'e2e4' });
    expect(controller.history()).toEqual(['e4']);
    expect(socket.sentOf('move')).toEqual([]);
    expect(controller.tryMove('e5').ok).toBe(true);
    expect(socket.sentOf('move')).toEqual([{ type: 'move', ply: 2, lan: 'e7e5' }]);
  });

  it("queues the opponent's moves while a 3D move is still playing, then plays them in order", () => {
    const { controller, socket } = setup({ seat: null });
    controller.setInputLocked(true);
    socket.receive({ type: 'move', ply: 1, lan: 'e2e4' });
    socket.receive({ type: 'move', ply: 2, lan: 'e7e5' });
    expect(controller.history()).toEqual([]);
    controller.setInputLocked(false);
    expect(controller.history()).toEqual(['e4', 'e5']);
  });

  it('asks the server for the game when a move arrives out of step', () => {
    const { controller, socket } = setup({ seat: 'b' });
    socket.receive({ type: 'move', ply: 3, lan: 'g1f3' });
    expect(controller.history()).toEqual([]);
    expect(socket.sentOf('sync')).toHaveLength(1);
  });

  it('undo and reset from the server change the game; a mismatch reloads it', () => {
    const { controller, socket } = setup({ seat: 'w', moves: ['e2e4', 'e7e5'] });
    socket.receive({ type: 'undo', moves: ['e2e4'] });
    expect(controller.moves()).toEqual(['e2e4']);
    socket.receive({ type: 'undo', moves: ['d2d4'] }); // out of step: trust the server's list
    expect(controller.moves()).toEqual(['d2d4']);
    socket.receive({ type: 'reset', moves: [] });
    expect(controller.moves()).toEqual([]);
  });

  it('sends undo / new game requests and answers', () => {
    const { session, socket } = setup();
    session.askUndo();
    session.askNewGame();
    session.answer('undo', true);
    expect(socket.sent.slice(1)).toEqual([
      { type: 'ask', what: 'undo' },
      { type: 'ask', what: 'new' },
      { type: 'answer', what: 'undo', yes: true },
    ]);
  });

  it('passes on requests, saying whether I asked', () => {
    const { session, socket } = setup({ seat: 'b' });
    const asks = [];
    session.on('ask', (a) => asks.push(a));
    socket.receive({ type: 'ask', what: 'undo', from: 'w' });
    socket.receive({ type: 'ask', what: 'new', from: 'b' });
    expect(asks).toEqual([{ what: 'undo', from: 'w', mine: false }, { what: 'new', from: 'b', mine: true }]);
  });

  it('pauses moves and reconnects when the connection drops', () => {
    vi.useFakeTimers();
    try {
      const { controller, session, socket } = setup();
      socket.drop();
      expect(session.status).toBe('offline');
      expect(controller.tryMove('e4')).toMatchObject({ ok: false, message: expect.stringMatching(/connect/i) });
      vi.advanceTimersByTime(1000);
      const again = FakeSocket.last;
      expect(again).not.toBe(socket);
      again.open();
      expect(again.sent[0]).toEqual({ type: 'hello', token: 'token-123456' });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops for good when the room doesn't exist", () => {
    vi.useFakeTimers();
    try {
      const { session, socket } = setup();
      const errors = [];
      session.on('error', (e) => errors.push(e));
      socket.receive({ type: 'error', code: 'no-room', message: 'There is no game with the code ABCD.' });
      socket.drop();
      vi.advanceTimersByTime(60_000);
      expect(FakeSocket.last).toBe(socket);
      expect(session.status).toBe('gone');
      expect(errors[0].code).toBe('no-room');
    } finally {
      vi.useRealTimers();
    }
  });

  it('close() removes the gate and stops listening', () => {
    const { controller, session } = setup({ seat: 'b' });
    session.close();
    expect(controller.tryMove('e4').ok).toBe(true);
  });
});
