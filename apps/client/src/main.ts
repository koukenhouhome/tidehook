import './style.css';
import { CODE_ALPHABET } from '@tidehook/protocol';
import {
  languages,
  readPreferences,
  serializePreferences,
  storageKey,
  systemLanguage,
  type Language,
} from '../../settings-preview/src/preferences.ts';
import { createLobbyClient, type LobbyState } from './lobby-client.ts';
import { messages, noticeText } from './messages.ts';
import { hookAngles } from './swing.ts';

const find = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const language = find<HTMLSelectElement>('#language');
const notice = find<HTMLElement>('#notice');
const reload = find<HTMLButtonElement>('#reload');
const entry = find<HTMLElement>('#entry');
const connecting = find<HTMLElement>('#connecting');
const room = find<HTMLElement>('#room');
const code = find<HTMLInputElement>('#code');
const codeError = find<HTMLElement>('#code-error');
const seats = document.querySelectorAll<HTMLElement>('#seats li');
const hooks = document.querySelectorAll<SVGPathElement>('#hooks g path');
const status = find<HTMLElement>('#status');
const count = find<HTMLElement>('#count');
const ready = find<HTMLButtonElement>('#ready');

function load(): string | null {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null; // Storage can be blocked; the page still works without it.
  }
}
let preferences = readPreferences(load(), systemLanguage(navigator.languages));

const client = createLobbyClient({
  connect(events) {
    const url = new URL('/ws', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    socket.addEventListener('open', () => events.open());
    socket.addEventListener('message', (event) => events.message(String(event.data)));
    socket.addEventListener('close', () => events.close());
    return {
      send: (wire) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(wire);
      },
      close: () => socket.close(),
    };
  },
  now: () => performance.now(),
  onChange: render,
});

function render(state: LobbyState) {
  const text = messages[preferences.language];
  document.documentElement.lang = preferences.language;
  language.value = preferences.language;
  for (const element of document.querySelectorAll<HTMLElement>('[data-text]')) {
    element.textContent = text[element.dataset.text as Exclude<keyof typeof text, 'notices'>];
  }

  entry.hidden = state.phase !== 'idle';
  connecting.hidden = state.phase !== 'connecting';
  room.hidden = state.phase !== 'lobby';
  const shown = state.phase === 'idle' ? state.notice : undefined;
  notice.hidden = !shown;
  if (shown) notice.querySelector('span')!.textContent = noticeText(preferences.language, shown);
  reload.hidden = shown !== 'UNSUPPORTED_VERSION';
  if (state.phase === 'idle' && state.lastCode) code.value = state.lastCode;
  if (state.phase !== 'lobby') return;

  find('#room-code').textContent = state.code;
  seats.forEach((item, seat) => {
    const isReady = state.ready[seat]!;
    const who = seat === state.seat ? text.you : text.partner;
    item.dataset.ready = String(isReady);
    item.querySelector('b')!.textContent = `${seat ? text.right : text.left} · ${who}`;
    item.querySelector('span')!.textContent = !state.occupied[seat]
      ? text.empty
      : isReady
        ? text.ready
        : text.waiting;
  });
  const mine = state.ready[state.seat];
  ready.hidden = Boolean(state.round);
  ready.disabled = !mine && !state.synced;
  ready.textContent = mine ? text.cancelReady : text.getReady;
  if (!state.round) {
    status.textContent = !state.occupied.every(Boolean)
      ? text.needPartner
      : state.synced
        ? text.bothReady
        : text.syncing;
  }
  draw();
}

let frame = 0;
function draw() {
  cancelAnimationFrame(frame);
  const { state } = client;
  const round = state.phase === 'lobby' ? state.round : undefined;
  if (!round) {
    count.textContent = '';
    for (const hook of hooks) hook.removeAttribute('transform');
    return;
  }
  const text = messages[preferences.language];
  const now = client.serverNow();
  const left = round.startsAt - now;
  count.textContent = left > 0 ? String(Math.ceil(left / 1000)) : text.started;
  const label = `${text.round.replace('{n}', String(round.round))} · ${left > 0 ? text.countdown : text.started}`;
  if (status.textContent !== label) status.textContent = label;
  hookAngles(round, now).forEach((angle, seat) => {
    // Screen y points down, so a positive angle (to the right) turns counterclockwise.
    hooks[seat]!.setAttribute('transform', `rotate(${(-angle * 180) / Math.PI})`);
  });
  frame = requestAnimationFrame(draw);
}

find('#create').addEventListener('click', () => client.create());
find('#join').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = code.value.trim().toUpperCase();
  const valid = value.length === 6 && [...value].every((letter) => CODE_ALPHABET.includes(letter));
  codeError.textContent = valid ? '' : messages[preferences.language].invalidCode;
  if (valid) client.join(value);
  else code.focus();
});
code.addEventListener('input', () => {
  codeError.textContent = '';
});
ready.addEventListener('click', () => {
  const { state } = client;
  if (state.phase === 'lobby') client.setReady(!state.ready[state.seat]);
});
find('#leave').addEventListener('click', () => client.leave());
reload.addEventListener('click', () => location.reload());
language.addEventListener('change', () => {
  const chosen = languages.find((value): value is Language => value === language.value);
  if (!chosen) return;
  preferences = { ...preferences, language: chosen };
  codeError.textContent = '';
  try {
    localStorage.setItem(storageKey, serializePreferences(preferences));
  } catch {
    // The choice still applies to this visit.
  }
  render(client.state);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) client.resync();
});

render(client.state);
