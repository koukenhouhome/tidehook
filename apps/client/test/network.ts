import { vi } from 'vitest';
import type { ServerMessage } from '@tidehook/protocol';
import { Lobby } from '@tidehook/server';
import { createLobbyClient, type LobbyState, type Ticket } from '../src/lobby-client.ts';

// Everything here runs on fake time, including the delays of a simulated network.
export const real = () => performance.now();
export const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** The real server rules on fake timers, without sockets. Call `vi.useRealTimers` afterwards. */
export function startServer() {
  vi.useFakeTimers();
  const lobby = new Lobby(() => real() + 777_000);
  setInterval(() => lobby.advance(), 16);
  return lobby;
}

export function join(
  lobby: Lobby,
  {
    skew = 0,
    out = 20,
    back = 20,
    alter = (m: ServerMessage): unknown => m,
    /** Delays at which a message arrives: none loses it, several repeat it. */
    deliver = (() => [back]) as (m: ServerMessage) => number[],
    /** The tab's storage. Share it to load the page again. */
    storage = {} as { ticket?: Ticket | undefined },
  } = {},
) {
  const states: LobbyState[] = [];
  const sent: string[] = [];
  let cut = () => {};
  let muted = false;
  let sendDelay = out;
  let down = false;
  const client = createLobbyClient({
    now: () => real() + skew,
    onChange: (state) => states.push(state),
    tickets: {
      load: () => storage.ticket,
      save: (ticket) => (storage.ticket = ticket),
    },
    connect(events) {
      if (down) {
        setTimeout(events.close, 50);
        return { send() {}, close() {} };
      }
      let open = true;
      const closed = () => {
        if (!open) return;
        open = false;
        session.disconnect();
        setTimeout(events.close, back);
      };
      const session = lobby.connect('test', {
        send: (message) => {
          const wire = JSON.stringify(alter(message));
          for (const delay of deliver(message)) {
            setTimeout(() => !muted && !down && events.message(wire), delay);
          }
        },
        close: closed,
      });
      cut = closed;
      setTimeout(events.open, out);
      return {
        send: (wire) => {
          sent.push((JSON.parse(wire) as { type: string }).type);
          setTimeout(() => !down && session.receive(wire), sendDelay);
        },
        // Without a network, the server does not learn about it either.
        close: () => setTimeout(() => !down && closed(), out),
      };
    },
  });
  return {
    client,
    states,
    sent,
    cut: () => cut(),
    mute: () => (muted = true),
    /** Lose the network. The server notices at once, or never when it is silent. */
    goDown({ silent = false } = {}) {
      if (!silent) cut();
      down = true;
    },
    comeBack: () => (down = false),
    storage,
    /** From now on, messages to the server take this long. */
    slowDown: (ms: number) => (sendDelay = ms),
    lobby() {
      if (client.state.phase !== 'lobby') throw Error(`in ${client.state.phase}`);
      return client.state;
    },
  };
}
export type Player = ReturnType<typeof join>;

export async function meet(host: Player, guest: Player) {
  host.client.create();
  await wait(1000);
  guest.client.join(host.lobby().code);
  await wait(3000);
}
