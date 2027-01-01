import { getLevelInfo } from '@tidehook/core';
import { decodeServer, VERSION, type ClientMessage, type ErrorReason } from '@tidehook/protocol';
import { createRoundView, type Round, type RoundView } from './round-view.ts';
import { createServerClock } from './server-clock.ts';

export type Notice = ErrorReason | 'DISCONNECTED';
type Pair = readonly [boolean, boolean];

export interface Result {
  readonly round: number;
  readonly score: number;
  readonly goal: number;
  readonly medal: 'gold' | 'silver' | 'bronze' | null;
}

export type LobbyState =
  | { readonly phase: 'idle'; readonly notice?: Notice; readonly lastCode?: string }
  | { readonly phase: 'connecting' }
  | {
      readonly phase: 'lobby';
      readonly code: string;
      readonly seat: 0 | 1;
      readonly occupied: Pair;
      readonly ready: Pair;
      readonly synced: boolean;
      readonly round?: Round;
      /** The last finished round, until the next one starts. */
      readonly result?: Result;
    };

export interface Connection {
  send(wire: string): void;
  close(): void;
}
export interface ConnectionEvents {
  open(): void;
  message(wire: string): void;
  close(): void;
}

const probeEveryMs = 2000;
const replyWithinMs = 10_000;

/** One player's way into a room. Each visit uses a fresh connection. */
export function createLobbyClient(options: {
  connect(events: ConnectionEvents): Connection;
  now(): number;
  onChange(state: LobbyState): void;
}) {
  const { now } = options;
  let clock = createServerClock(now);
  let state: LobbyState = { phase: 'idle' };
  let connection: Connection | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let probeSentAt: number | undefined;
  let view: RoundView | undefined;

  function change(next: LobbyState) {
    state = next;
    options.onChange(state);
  }
  function send(message: ClientMessage) {
    connection?.send(JSON.stringify(message));
  }
  function end(notice?: Notice) {
    const lastCode = state.phase === 'lobby' ? state.code : undefined;
    const closing = connection;
    connection = undefined;
    view = undefined;
    clearTimeout(timer);
    closing?.close();
    change({ phase: 'idle', ...(notice && { notice }), ...(lastCode && { lastCode }) });
  }
  function probe() {
    clearTimeout(timer);
    probeSentAt = now();
    timer = setTimeout(() => end('DISCONNECTED'), replyWithinMs);
    send({ version: VERSION, type: 'ping', sentAt: probeSentAt });
  }

  function resultOf({ round, level, layout }: Round): Result | undefined {
    const last = view?.frame();
    if (last?.mode !== 'done') return undefined;
    const { score } = last;
    const { medals } = getLevelInfo(level, layout);
    const medal = (['gold', 'silver', 'bronze'] as const).find((name) => score >= medals[name]);
    return { round, score, goal: medals.bronze, medal: medal ?? null };
  }

  function receive(wire: string) {
    const decoded = decodeServer(wire);
    if (!decoded.ok) return end(decoded.reason);
    const { message } = decoded;
    switch (message.type) {
      case 'seat':
        change({
          phase: 'lobby',
          code: message.code,
          seat: message.seat,
          occupied: [message.seat === 0, message.seat === 1],
          ready: [false, false],
          synced: false,
        });
        return probe();
      case 'pong':
        if (state.phase !== 'lobby' || message.sentAt !== probeSentAt) return;
        probeSentAt = undefined;
        clock.add(message.sentAt, message.serverTime);
        clearTimeout(timer);
        if (!clock.synced) return probe();
        timer = setTimeout(probe, probeEveryMs);
        if (!state.synced) change({ ...state, synced: true });
        return;
      case 'lobby': {
        if (state.phase !== 'lobby') return;
        const { code, seat, synced } = state;
        const result = state.round ? resultOf(state.round) : state.result;
        view = undefined;
        // A lobby update after the start means that the round ended or a player left.
        const { occupied, ready } = message;
        return change({
          phase: 'lobby',
          code,
          seat,
          synced,
          occupied,
          ready,
          ...(result && { result }),
        });
      }
      case 'start': {
        if (state.phase !== 'lobby') return;
        const { level, layout, round, goal, phases, speed, startsAt } = message;
        try {
          getLevelInfo(level, layout);
        } catch {
          // The server knows a layout that this page was built without.
          return end('UNSUPPORTED_VERSION');
        }
        const details: Round = { level, layout, round, goal, phases, speed, startsAt };
        view = createRoundView({
          round: details,
          seat: state.seat,
          serverNow: () => clock.serverNow(),
          now,
          sendShot: (seq, serverTime) =>
            send({ version: VERSION, type: 'fire', round, seq, serverTime }),
          askForState: () => send({ version: VERSION, type: 'resync', round }),
        });
        const next = { ...state, round: details };
        delete next.result;
        return change(next);
      }
      case 'snapshot':
      case 'delta':
      case 'event':
        view?.receive(message);
        return;
      case 'error':
        // Losing a race, e.g. cancelling just as the round starts or firing too late, only costs
        // that one action.
        if (
          state.phase === 'lobby' &&
          (message.reason === 'INVALID_STATE' || message.reason === 'STALE_INPUT')
        ) {
          view?.refuse();
          return;
        }
        return end(message.reason);
    }
  }

  function enter(request: ClientMessage) {
    if (state.phase !== 'idle') return;
    clock = createServerClock(now);
    probeSentAt = undefined;
    change({ phase: 'connecting' });
    timer = setTimeout(() => end('DISCONNECTED'), replyWithinMs);
    // Events from a connection that was already given up must not touch a newer one.
    const ifCurrent =
      <T extends unknown[]>(handle: (...args: T) => void) =>
      (...args: T) => {
        if (connection === opened) handle(...args);
      };
    const opened: Connection = options.connect({
      open: ifCurrent(() => send(request)),
      message: ifCurrent(receive),
      close: ifCurrent(() => end('DISCONNECTED')),
    });
    connection = opened;
  }

  return {
    get state() {
      return state;
    },
    create: () => enter({ version: VERSION, type: 'create' }),
    join: (code: string) => enter({ version: VERSION, type: 'join', code }),
    setReady(ready: boolean) {
      if (state.phase !== 'lobby' || state.round || (ready && !state.synced)) return;
      send({ version: VERSION, type: 'ready', ready });
    },
    leave() {
      if (state.phase === 'idle') return;
      if (state.phase === 'lobby') send({ version: VERSION, type: 'leave' });
      end();
    },
    /** The device may have slept, which can stop its clock. Measure again. */
    resync() {
      if (state.phase !== 'lobby') return;
      clock.reset();
      if (state.synced) change({ ...state, synced: false });
      probe();
    },
    /** The round being played, if any. */
    get view() {
      return view;
    },
    serverNow: () => clock.serverNow(),
  };
}
