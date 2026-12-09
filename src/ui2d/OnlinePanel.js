import { COLOR_NAMES } from '../game/GameController.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const REQUEST_TEXT = { undo: 'take back the last move', new: 'start a new game' };

/**
 * The "Online" box at the top of the game panel.
 *
 * Local play: a Play online button - shown only if our server answers
 * (on Netlify there is no server, so there is no button).
 * Online play: the room code, a link to send, who plays which side, whose
 * turn it is, Allow / Decline for undo and new-game requests, and Leave.
 */

/** Local play: show "Play online" if the server is there. */
export async function setupPlayOnline(el, { fetchFn = fetch } = {}) {
  try {
    const res = await fetchFn('/api/health');
    if (!res.ok || !(await res.json()).ok) return;
  } catch {
    return; // no server (e.g. the Netlify site): stay a one-device game
  }
  el.innerHTML = `
    <button class="online-start" type="button">Play online</button>
    <p class="online-hint">Play a friend on another device: you get a link to send them.</p>
    <p class="online-message" role="status" aria-live="polite"></p>`;
  el.hidden = false;
  const button = el.querySelector('.online-start');
  const message = el.querySelector('.online-message');
  button.addEventListener('click', async () => {
    button.disabled = true;
    message.textContent = 'Making a room...';
    try {
      const res = await fetchFn('/api/rooms', { method: 'POST' });
      const { code } = await res.json();
      window.location.href = `/?room=${code}`; // the page restarts in online mode
    } catch {
      button.disabled = false;
      message.textContent = "Couldn't reach the server. Is it still running?";
    }
  });
}

/**
 * Online play.
 * @param {HTMLElement} el
 * @param {import('../online/OnlineSession.js').OnlineSession} session
 * @param {import('../game/GameController.js').GameController} controller
 */
export function setupOnlinePanel(el, session, controller, { fetchFn = fetch } = {}) {
  el.innerHTML = `
    <div class="online-head">
      <span class="online-dot" aria-hidden="true"></span>
      <span class="online-title">Online game <b>${session.room}</b></span>
    </div>
    <p class="online-seat"></p>
    <p class="online-turn"></p>
    <div class="online-link">
      <input class="online-url" type="text" readonly aria-label="Link to send to your friend" />
      <button class="online-copy" type="button">Copy link</button>
    </div>
    <div class="online-ask" hidden>
      <p class="online-ask-text"></p>
      <div class="online-ask-buttons">
        <button class="online-allow" type="button">Allow</button>
        <button class="online-decline" type="button">Decline</button>
      </div>
    </div>
    <p class="online-message" role="status" aria-live="polite"></p>
    <button class="online-leave" type="button">Back to one-device play</button>`;
  el.hidden = false;
  el.classList.add('is-online');

  const $ = (sel) => el.querySelector(sel);
  const seatLine = $('.online-seat');
  const turnLine = $('.online-turn');
  const url = $('.online-url');
  const askBox = $('.online-ask');
  const askText = $('.online-ask-text');
  const message = $('.online-message');
  let pendingAsk = null;
  let players = null;

  // ---- the link to send
  url.value = `${window.location.origin}/?room=${session.room}`;
  // Opened as "localhost"? That link only works on this computer: use the Wi-Fi address instead.
  if (LOCAL_HOSTS.has(window.location.hostname)) {
    fetchFn('/api/health')
      .then((res) => res.json())
      .then(({ lan }) => {
        if (lan?.length) url.value = `${window.location.protocol}//${lan[0]}:${window.location.port}/?room=${session.room}`;
      })
      .catch(() => {});
  }
  $('.online-copy').addEventListener('click', async () => {
    url.select();
    try {
      await navigator.clipboard.writeText(url.value);
      say('Link copied. Send it to your friend.');
    } catch {
      say('Select the link and copy it by hand.');
    }
  });
  $('.online-leave').addEventListener('click', () => {
    window.location.href = '/';
  });

  // ---- requests
  $('.online-allow').addEventListener('click', () => answer(true));
  $('.online-decline').addEventListener('click', () => answer(false));
  function answer(yes) {
    if (!pendingAsk) return;
    session.answer(pendingAsk.what, yes);
    hideAsk();
  }
  function hideAsk() {
    pendingAsk = null;
    askBox.hidden = true;
  }

  session.on('ask', (ask) => {
    if (ask.mine) return say(`Asked your opponent to ${REQUEST_TEXT[ask.what]}...`);
    if (session.seat === null) return say(`${COLOR_NAMES[ask.from]} asks to ${REQUEST_TEXT[ask.what]}.`);
    pendingAsk = ask;
    askText.textContent = `Your opponent wants to ${REQUEST_TEXT[ask.what]}.`;
    askBox.hidden = false;
  });
  session.on('declined', () => {
    hideAsk();
    say('Your opponent said no.');
  });
  session.on('notice', ({ message: text }) => say(text));
  session.on('error', ({ message: text }) => say(text));

  // A move, undo or new game ends any open question (and its "Asked..." note).
  for (const event of ['move', 'undo', 'reset']) {
    controller.on(event, () => {
      hideAsk();
      say('');
    });
  }

  session.on('seat', render);
  session.on('status', render);
  session.on('players', (p) => {
    players = p;
    render();
  });
  controller.on('change', render);
  render();

  function render() {
    el.dataset.status = session.status;
    const seat = session.seat;
    if (seat === undefined) seatLine.textContent = 'Joining...';
    else if (seat === null) seatLine.textContent = "You're watching this game.";
    else seatLine.textContent = `You play ${COLOR_NAMES[seat]}.`;

    turnLine.textContent = turnText(seat);
    turnLine.classList.toggle('your-turn', turnLine.textContent === 'Your turn!');
    // The link is for inviting: once both seats are taken it can tuck away.
    $('.online-link').hidden = Boolean(players?.seated.w && players?.seated.b) && seat !== null;
  }

  function turnText(seat) {
    if (session.status === 'gone') return 'This game is gone (the server may have restarted).';
    if (session.status !== 'online') return 'Connection lost - reconnecting...';
    if (seat === undefined) return '';
    const other = seat === 'w' ? 'b' : 'w';
    if (seat && players && !players.seated[other]) return 'Waiting for your friend - send them the link below.';
    if (seat && players && !players.online[other]) return 'Your opponent is offline - waiting for them to come back.';
    const status = controller.status();
    if (status.over) return 'Game over.';
    if (seat === null) return `${COLOR_NAMES[status.turn]} to move.`;
    return status.turn === seat ? 'Your turn!' : "Your opponent's turn.";
  }

  function say(text) {
    message.textContent = text;
  }
}

/** This browser's token for a room: made once, then kept, so a refresh gets the same seat back. */
export function roomToken(room, storage = window.localStorage) {
  const key = `stone-clash:online:${room}`;
  try {
    let token = storage.getItem(key);
    if (!token) {
      token = randomToken();
      storage.setItem(key, token);
    }
    return token;
  } catch {
    return randomToken(); // storage blocked: still playable, just no seat back after a refresh
  }
}

/**
 * 32 random hex characters. (Not crypto.randomUUID(): browsers only allow that on
 * "secure" pages - https or localhost - and a friend opening http://192.168.x.x
 * is on neither. getRandomValues works everywhere.)
 */
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
