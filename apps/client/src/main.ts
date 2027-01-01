import './style.css';
import {
  languages,
  readPreferences,
  serializePreferences,
  storageKey,
  systemLanguage,
  type Language,
} from '../../settings-preview/src/preferences.ts';
import { createLobbyClient, type LobbyState, type TicketStore } from './lobby-client.ts';
import { messages, noticeText } from './messages.ts';
import { parseRoomCode } from './room-code.ts';
import { createScene } from './scene.ts';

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
const status = find<HTMLElement>('#status');
const count = find<HTMLElement>('#count');
const play = find<HTMLElement>('#play');
const canvas = find<HTMLCanvasElement>('#scene');
const result = find<HTMLElement>('#result');
const lengths = document.querySelectorAll<HTMLButtonElement>('#length button');
const progress = find<HTMLElement>('#progress');
const hint = find<HTMLElement>('#hint');
const scene = createScene(canvas);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Fill `{name}` placeholders. */
const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const ready = find<HTMLButtonElement>('#ready');

function load(): string | null {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null; // Storage can be blocked; the page still works without it.
  }
}
const ticketKey = 'tidehook.seat';
/** Kept for this tab only, so that loading the page again returns to the same seat. */
const tickets: TicketStore = {
  load() {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(ticketKey) ?? 'null');
      if (saved && typeof saved === 'object' && 'code' in saved && 'token' in saved) {
        const { code, token } = saved;
        if (typeof code === 'string' && typeof token === 'string') return { code, token };
      }
    } catch {
      // Blocked or damaged storage only costs the automatic return.
    }
    return undefined;
  },
  save(ticket) {
    try {
      if (ticket) sessionStorage.setItem(ticketKey, JSON.stringify(ticket));
      else sessionStorage.removeItem(ticketKey);
    } catch {
      // As above.
    }
  },
};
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
  tickets,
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
  const round = state.phase === 'lobby' ? state.round : undefined;
  room.hidden = state.phase !== 'lobby' || Boolean(round);
  const starting = Boolean(round) && play.hidden;
  if (!round && !play.hidden) guardRoom();
  play.hidden = !round;
  document.body.classList.toggle('playing', Boolean(round));
  canvas.setAttribute('aria-label', text.scene);
  find('#quit').setAttribute('aria-label', text.leave);
  if (starting) {
    scene.reset();
    // Otherwise Space or Enter would still press the button that had the focus.
    canvas.focus({ preventScroll: true });
  }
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
      : !state.online[seat]
        ? text.away
        : isReady
          ? text.ready
          : text.waiting;
  });
  const mine = state.ready[state.seat];
  ready.disabled = Boolean(state.recovering) || (!mine && !state.synced);
  const { voyage } = state;
  const failed = state.result?.medal === null && state.result.level === voyage.level;
  ready.textContent = mine
    ? text.cancelReady
    : voyage.finished
      ? text.again
      : failed
        ? text.retryLevel
        : voyage.results.length
          ? text.nextLevel
          : text.getReady;
  find('#length').setAttribute('aria-label', text.lengthLabel);
  const underWay = voyage.results.length > 0 && !voyage.finished;
  for (const button of lengths) {
    button.textContent = fill(text.length, { n: button.dataset.length! });
    button.setAttribute('aria-pressed', String(Number(button.dataset.length) === voyage.length));
    button.disabled = state.seat !== 0 || underWay || Boolean(state.recovering);
  }
  // One mark for each level: its medal, the one that comes next, or still ahead.
  progress.replaceChildren(
    ...Array.from({ length: voyage.length }, (_, index) => {
      const item = document.createElement('li');
      const passed = voyage.results[index];
      item.dataset.medal = passed?.medal ?? '';
      const next = !voyage.finished && index + 1 === voyage.level;
      if (next) item.setAttribute('aria-current', 'step');
      item.textContent = String(index + 1);
      const label = fill(text.level, { n: index + 1, length: voyage.length });
      item.setAttribute(
        'aria-label',
        passed ? `${label} · ${passed.score} · ${text[passed.medal]}` : label,
      );
      item.title = item.getAttribute('aria-label')!;
      return item;
    }),
  );
  status.textContent = state.recovering
    ? text.recovering
    : !state.occupied.every(Boolean)
      ? text.needPartner
      : !state.online.every(Boolean)
        ? text.partnerAway
        : !state.synced
          ? text.syncing
          : voyage.finished
            ? text.finished
            : text.bothReady;
  result.hidden = !state.result;
  if (state.result) {
    const { level: n, score, goal, medal } = state.result;
    result.textContent = fill(text.result, { n, score, goal, medal: text[medal ?? 'missed'] });
  }
  draw();
}

/** A player may still be tapping when the round ends. Do not let that press Leave or Ready. */
function guardRoom() {
  room.inert = true;
  setTimeout(() => (room.inert = false), 800);
}

let animation = 0;
function draw() {
  cancelAnimationFrame(animation);
  const { state, view } = client;
  if (state.phase !== 'lobby' || !state.round || !view) return;
  animation = requestAnimationFrame(draw);
  const frame = view.frame();
  if (!frame) return; // The first state follows right behind the start message.
  const text = messages[preferences.language];
  const { goal, startsAt, level } = state.round;
  const { length } = state.voyage;
  const left = startsAt - client.serverNow();
  // Written every frame, so leave the page alone unless something changed.
  const put = (element: HTMLElement, value: string) => {
    if (element.textContent !== value) element.textContent = value;
  };
  put(count, left > 0 ? String(Math.ceil(left / 1000)) : left > -700 ? text.started : '');
  const stage = fill(text.level, { n: level, length });
  put(find('#level'), stage);
  put(find('#time'), fill(text.seconds, { n: Math.ceil(frame.game.time) }));
  put(find('#score'), fill(text.score, { score: frame.score, goal }));
  let advice = left > 0 ? stage : text.tap;
  if (state.recovering) advice = text.recovering;
  else if (!state.online.every(Boolean)) advice = text.partnerAway;
  else if (frame.lagging) advice = text.lagging;
  put(hint, advice);
  const { you, partner, clock, lens, boost, ring, drill } = text;
  scene.draw(
    frame,
    view.takeNews(),
    state.seat,
    { you, partner, effects: { clock, lens, boost, ring, drill } },
    performance.now(),
    calm.matches,
  );
}

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  client.shoot();
});
window.addEventListener('keydown', (event) => {
  if (!client.view || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
  // Each player has a whole device, so both same-screen keys fire the one hook.
  if (![preferences.keys.left, preferences.keys.right, 'Space'].includes(event.code)) return;
  if (event.target instanceof HTMLButtonElement && event.code === 'Space') return;
  event.preventDefault();
  client.shoot();
});

find('#create').addEventListener('click', () => client.create());
find('#join').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = parseRoomCode(code.value);
  codeError.textContent = value ? '' : messages[preferences.language].invalidCode;
  if (value) client.join(value);
  else code.focus();
});
code.addEventListener('input', () => {
  codeError.textContent = '';
});
ready.addEventListener('click', () => {
  const { state } = client;
  if (state.phase === 'lobby') client.setReady(!state.ready[state.seat]);
});
for (const button of lengths) {
  button.addEventListener('click', () => client.setLength(button.dataset.length === '10' ? 10 : 3));
}
for (const button of ['#leave', '#quit']) {
  find(button).addEventListener('click', () => client.leave());
}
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
window.addEventListener('online', () => client.resync());

render(client.state);
client.restore();
