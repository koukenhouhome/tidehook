import { getLevelInfo, medalFor, type RoundMedal } from '@tidehook/core';
import {
  decodeServer,
  VERSION,
  type ClientMessage,
  type ErrorReason,
  type ServerMessage,
} from '@tidehook/protocol';
import { createRoundView, type Round, type RoundView } from './round-view.ts';
import { createServerClock } from './server-clock.ts';

export type Notice = ErrorReason | 'DISCONNECTED' | 'ROOM_ENDED';
type Pair = readonly [boolean, boolean];

export type Voyage = Omit<Extract<ServerMessage, { type: 'voyage' }>, 'type' | 'version'>;

export interface Result {
  readonly level: number;
  readonly score: number;
  readonly goal: number;
  readonly medal: RoundMedal | null;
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
      /** False for a player whose connection is lost but whose seat is still kept. */
      readonly online: Pair;
      readonly synced: boolean;
      /** This device has lost the server and is trying to get its seat back. */
      readonly recovering?: true;
      readonly voyage: Voyage;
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

/** Proves that a seat is ours. Keep it out of links and logs. */
export interface Ticket {
  readonly code: string;
  readonly token: string;
}
export interface TicketStore {
  load(): Ticket | undefined;
  save(ticket: Ticket | undefined): void;
}

const probeEveryMs = 2000;
const replyWithinMs = 4000;
const connectWithinMs = 10_000;
const retryEveryMs = 500;
/** The server keeps a seat for 15 seconds from when it notices, which can be later than we do. */
const recoverWithinMs = 20_000;

/** One player's way into a room and, after a lost connection, back into the same seat. */
export function createLobbyClient(options: {
  connect(events: ConnectionEvents): Connection;
  now(): number;
  onChange(state: LobbyState): void;
  tickets: TicketStore;
}) {
  const { now, tickets } = options;
  let clock = createServerClock(now);
  let state: LobbyState = { phase: 'idle' };
  let connection: Connection | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let probeSentAt: number | undefined;
  let view: RoundView | undefined;
  let ticket: Ticket | undefined;
  /** When to stop trying to get the seat back. Undefined while all is well. */
  let recoverUntil: number | undefined;

  function change(next: LobbyState) {
    state = next;
    options.onChange(state);
  }
  function send(message: ClientMessage) {
    connection?.send(JSON.stringify(message));
  }
  function drop() {
    const closing = connection;
    connection = undefined;
    clearTimeout(timer);
    probeSentAt = undefined;
    closing?.close();
  }
  function end(notice?: Notice) {
    const lastCode = notice === 'ROOM_ENDED' ? undefined : ticket?.code;
    drop();
    view = undefined;
    ticket = undefined;
    recoverUntil = undefined;
    tickets.save(undefined);
    change({ phase: 'idle', ...(notice && { notice }), ...(lastCode && { lastCode }) });
  }

  /** The connection failed. With a seat to return to, keep trying for a while. */
  function lose() {
    if (!ticket) return end('DISCONNECTED');
    recoverUntil ??= now() + recoverWithinMs;
    drop();
    if (now() >= recoverUntil) return end('DISCONNECTED');
    if (state.phase === 'lobby' && !state.recovering) change({ ...state, recovering: true });
    timer = setTimeout(recover, retryEveryMs);
  }
  function recover() {
    if (!ticket) return;
    open({ version: VERSION, type: 'resume', ...ticket }, replyWithinMs);
  }

  function probe() {
    clearTimeout(timer);
    probeSentAt = now();
    timer = setTimeout(lose, replyWithinMs);
    send({ version: VERSION, type: 'ping', sentAt: probeSentAt });
  }

  function resultOf({ level, layout }: Round): Result | undefined {
    const last = view?.frame();
    if (last?.mode !== 'done') return undefined;
    const { score } = last;
    const { medals } = getLevelInfo(level, layout);
    return { level, score, goal: medals.bronze, medal: medalFor(medals, score) };
  }

  function receive(wire: string) {
    const decoded = decodeServer(wire);
    if (!decoded.ok) return end(decoded.reason);
    const { message } = decoded;
    switch (message.type) {
      case 'seat': {
        const { code, seat, token } = message;
        ticket = { code, token };
        tickets.save(ticket);
        recoverUntil = undefined;
        if (state.phase === 'lobby') {
          // Back in our seat. What follows says whether the round is still on.
          const next = { ...state, seat, synced: false };
          delete next.recovering;
          clock.reset();
          change(next);
        } else {
          change({
            phase: 'lobby',
            code,
            seat,
            occupied: [seat === 0, seat === 1],
            ready: [false, false],
            online: [true, true],
            synced: false,
            // The real one follows right behind.
            voyage: { length: 3, level: 1, results: [], finished: false },
          });
        }
        return probe();
      }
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
        const { code, seat, synced, online, voyage } = state;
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
          online,
          voyage,
          ...(result && { result }),
        });
      }
      case 'voyage': {
        if (state.phase !== 'lobby') return;
        const { length, level, results, finished } = message;
        return change({ ...state, voyage: { length, level, results, finished } });
      }
      case 'presence':
        if (state.phase === 'lobby') change({ ...state, online: message.online });
        return;
      case 'start': {
        if (state.phase !== 'lobby') return;
        const { level, layout, round, goal, phases, speed, startsAt } = message;
        // Our own round, still on after a short absence: keep what is on the screen.
        if (view && state.round?.round === round) return;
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
        // While recovering, a missing room has ended or its server was restarted.
        return end(ticket && message.reason === 'ROOM_GONE' ? 'ROOM_ENDED' : message.reason);
    }
  }

  function open(request: ClientMessage, withinMs: number) {
    timer = setTimeout(lose, withinMs);
    // Events from a connection that was already given up must not touch a newer one.
    const ifCurrent =
      <T extends unknown[]>(handle: (...args: T) => void) =>
      (...args: T) => {
        if (connection === opened) handle(...args);
      };
    const opened: Connection = options.connect({
      open: ifCurrent(() => send(request)),
      message: ifCurrent(receive),
      close: ifCurrent(lose),
    });
    connection = opened;
  }
  function enter(request: ClientMessage) {
    if (state.phase !== 'idle') return;
    clock = createServerClock(now);
    change({ phase: 'connecting' });
    open(request, connectWithinMs);
  }

  return {
    get state() {
      return state;
    },
    create: () => enter({ version: VERSION, type: 'create' }),
    join: (code: string) => enter({ version: VERSION, type: 'join', code }),
    /** After the page was loaded again: return to the seat that it had, if any. */
    restore() {
      const saved = tickets.load();
      if (!saved || state.phase !== 'idle') return;
      ticket = saved;
      enter({ version: VERSION, type: 'resume', ...saved });
    },
    setReady(ready: boolean) {
      if (state.phase !== 'lobby' || state.round || state.recovering) return;
      if (ready && !state.synced) return;
      send({ version: VERSION, type: 'ready', ready });
    },
    /** Only the left player may do this, and not in the middle of a voyage. */
    setLength(length: Voyage['length']) {
      if (state.phase !== 'lobby' || state.round || state.recovering) return;
      send({ version: VERSION, type: 'configure', length });
    },
    shoot(): boolean {
      if (state.phase !== 'lobby' || state.recovering) return false;
      return view?.shoot() ?? false;
    },
    leave() {
      if (state.phase === 'idle') return;
      if (state.phase === 'lobby') send({ version: VERSION, type: 'leave' });
      end();
    },
    /** The device may have slept, which can stop its clock. Measure again. */
    resync() {
      if (state.phase !== 'lobby') return;
      if (state.recovering) {
        // Do not wait for a timer that may have been slowed down in the background.
        drop();
        return recover();
      }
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
