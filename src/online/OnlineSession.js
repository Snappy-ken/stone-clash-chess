import { Emitter } from '../game/Emitter.js';

const RETRY_MS = [1000, 2000, 4000, 8000, 10000]; // wait a bit longer after each failed try

/**
 * OnlineSession: connects this page's GameController to a room on the server.
 *
 *   my move     -> controller 'move' event -> sent to the server
 *   their move  -> from the server -> controller.tryMove(..., { remote: true })
 *
 * The server's copy of the game is the real one. Whenever this screen and the
 * server disagree, the session asks for the server's game and loads it.
 *
 * It also sets the controller's move gate, so every way of moving (2D board,
 * 3D clicks, typed or spoken moves) stops when it isn't this player's turn.
 *
 * Events:
 *   'status'   ('connecting' | 'online' | 'offline' | 'gone')
 *   'seat'     ('w' | 'b' | null)          null = watching
 *   'players'  ({ seated, online, watchers })
 *   'ask'      ({ what: 'undo'|'new', from, mine })
 *   'declined' ({ what })
 *   'notice'   ({ message })
 *   'error'    ({ code, message })         e.g. no-room (then status is 'gone')
 */
export class OnlineSession extends Emitter {
  #controller;
  #url;
  #token;
  #createSocket;
  #socket = null;
  #queue = []; // the opponent's moves waiting for the 3D view to finish the current one
  #applyingRemote = false;
  #retries = 0;
  #retryTimer = null;
  #closed = false;
  #offs = [];

  status = 'connecting';
  seat = undefined; // undefined until the server says; then 'w' | 'b' | null
  room;

  /**
   * @param {object} options
   * @param {import('../game/GameController.js').GameController} options.controller
   * @param {string} options.room          the room code
   * @param {string} options.token         this browser's token for the room
   * @param {string} [options.url]         WebSocket address (default: /ws on this site)
   * @param {(url: string) => WebSocket} [options.createSocket]  tests pass a fake
   */
  constructor({ controller, room, token, url, createSocket = (u) => new WebSocket(u) }) {
    super();
    this.#controller = controller;
    this.room = room;
    this.#token = token;
    this.#url = url ?? defaultUrl(room);
    this.#createSocket = createSocket;

    controller.setMoveGate((turn) => this.#gate(turn));
    this.#offs.push(
      controller.on('move', (move) => {
        if (!this.#applyingRemote) this.#send({ type: 'move', ply: move.ply, lan: move.lan });
      }),
      controller.on('lock', ({ locked }) => {
        if (!locked) this.#drain();
      }),
    );
    this.#connect();
  }

  askUndo() {
    this.#send({ type: 'ask', what: 'undo' });
  }

  askNewGame() {
    this.#send({ type: 'ask', what: 'new' });
  }

  answer(what, yes) {
    this.#send({ type: 'answer', what, yes: Boolean(yes) });
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    for (const off of this.#offs) off();
    this.#controller.setMoveGate(null);
    this.#socket?.close();
  }

  // ---------------------------------------------------------------- the gate

  /** null = this screen may move now; otherwise the reason it can't. */
  #gate(turn) {
    if (this.status !== 'online') return 'Connecting to the game... moves are paused.';
    if (this.seat === undefined) return 'Joining the game...';
    if (this.seat === null) return "You're watching this game.";
    if (this.#queue.length > 0 || turn !== this.seat) return "It's your opponent's turn.";
    return null;
  }

  // ---------------------------------------------------------------- the connection

  #connect() {
    if (this.#closed) return;
    this.#setStatus(this.seat === undefined ? 'connecting' : 'offline');
    const socket = this.#createSocket(this.#url);
    this.#socket = socket;
    socket.onopen = () => {
      this.#retries = 0;
      this.#send({ type: 'hello', token: this.#token });
    };
    socket.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      this.#receive(msg);
    };
    socket.onclose = () => {
      if (this.#socket !== socket || this.#closed || this.status === 'gone') return;
      this.#setStatus('offline');
      const wait = RETRY_MS[Math.min(this.#retries++, RETRY_MS.length - 1)];
      this.#retryTimer = setTimeout(() => this.#connect(), wait);
    };
  }

  #send(msg) {
    const socket = this.#socket;
    if (socket && socket.readyState === 1) socket.send(JSON.stringify(msg)); // 1 = OPEN
  }

  #setStatus(status) {
    if (status === this.status) return;
    this.status = status;
    this.emit('status', status);
  }

  // ---------------------------------------------------------------- messages from the server

  #receive(msg) {
    switch (msg.type) {
      case 'state':
        return this.#loadState(msg);
      case 'move':
        return this.#theirMove(msg);
      case 'undo':
      case 'reset': {
        this.#queue = [];
        const c = this.#controller;
        if (msg.type === 'undo') c.undo();
        else c.newGame();
        if (!sameMoves(c.moves(), msg.moves ?? [])) c.loadGame({ moves: msg.moves ?? [] });
        return;
      }
      case 'players':
        return this.emit('players', msg);
      case 'ask':
        return this.emit('ask', { what: msg.what, from: msg.from, mine: msg.from === this.seat });
      case 'declined':
        return this.emit('declined', { what: msg.what });
      case 'refused':
      case 'notice':
        return this.emit('notice', { message: msg.message });
      case 'error':
        if (msg.code === 'no-room') this.#setStatus('gone');
        return this.emit('error', { code: msg.code, message: msg.message });
      default:
    }
  }

  #loadState({ seat, startFen, moves = [], request }) {
    this.#queue = [];
    const c = this.#controller;
    if (!sameMoves(c.moves(), moves)) c.loadGame({ startFen: startFen ?? undefined, moves });
    if (seat !== this.seat) {
      this.seat = seat;
      this.emit('seat', seat);
    }
    this.#setStatus('online');
    if (request) this.emit('ask', { what: request.what, from: request.from, mine: request.from === seat });
  }

  #theirMove({ ply, lan }) {
    const expected = this.#controller.moves().length + this.#queue.length + 1;
    if (ply !== expected) return this.#send({ type: 'sync' }); // missed something: get the real game
    this.#queue.push(lan);
    this.#drain();
  }

  /** Play waiting moves - but only while the 3D view isn't busy with one. */
  #drain() {
    const c = this.#controller;
    while (this.#queue.length > 0 && !c.inputLocked) {
      const lan = this.#queue.shift();
      this.#applyingRemote = true;
      let result;
      try {
        result = c.tryMove({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] }, { remote: true });
      } finally {
        this.#applyingRemote = false;
      }
      if (!result.ok) {
        this.#queue = [];
        this.#send({ type: 'sync' });
        return;
      }
    }
  }
}

function sameMoves(a, b) {
  return a.length === b.length && a.every((m, i) => m === b[i]);
}

/** ws://this-site/ws?room=CODE (wss:// when the page is https). */
function defaultUrl(room) {
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws?room=${encodeURIComponent(room)}`;
}
