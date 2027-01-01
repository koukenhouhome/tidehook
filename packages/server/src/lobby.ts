import { getLevelInfo, initLevel } from '@tidehook/core';
import { decodeClient, VERSION, type ErrorReason, type ServerMessage } from '@tidehook/protocol';
import { RoomDirectory, type Ticket } from './rooms.ts';

/** Time between the second player getting ready and both hooks starting to swing. */
export const COUNTDOWN_MS = 3000;
const level = 1;

/** One connection, as seen by the lobby. Both calls must be safe after it has closed. */
export interface Peer {
  send(message: ServerMessage): void;
  close(): void;
}

export interface Session {
  readonly seated: boolean;
  receive(wire: string): void;
  /** Call once the connection is gone. Repeated calls do nothing. */
  disconnect(): void;
}

interface Table {
  peers: [Peer | null, Peer | null];
  ready: [boolean, boolean];
  round: number;
  playing: boolean;
}

/** Seats, readiness and round starts. Knows nothing about sockets. */
export class Lobby {
  private readonly tables = new Map<string, Table>();
  private readonly rooms: RoomDirectory;
  private readonly now: () => number;

  /** `now` must be monotonic: clients estimate their offset to it. */
  constructor(now: () => number = () => performance.now()) {
    this.now = now;
    this.rooms = new RoomDirectory(now);
  }

  /** `source` groups connections for rate limiting. It is kept in memory only. */
  connect(source: string, peer: Peer): Session {
    let ticket: Ticket | undefined;
    let open = true;

    const fail = (reason: ErrorReason) =>
      peer.send({ version: VERSION, type: 'error', supported: VERSION, reason });

    const release = () => {
      if (!ticket) return;
      const { code, seat } = ticket;
      this.rooms.leave(ticket);
      ticket = undefined;
      const table = this.tables.get(code);
      if (!table) return;
      table.peers[seat] = null;
      table.ready = [false, false];
      // Losing either player voids the round, including one still counting down.
      table.playing = false;
      if (table.peers.every((other) => other === null)) this.tables.delete(code);
      else this.announce(table);
    };

    const disconnect = () => {
      open = false;
      release();
    };

    return {
      get seated() {
        return ticket !== undefined;
      },
      disconnect,
      receive: (wire) => {
        if (!open) return;
        const decoded = decodeClient(wire);
        if (!decoded.ok) {
          // Our own client never sends these, so there is nothing to recover.
          fail(decoded.reason);
          disconnect();
          peer.close();
          return;
        }
        const { message } = decoded;
        switch (message.type) {
          case 'ping':
            peer.send({
              version: VERSION,
              type: 'pong',
              sentAt: message.sentAt,
              serverTime: this.now(),
            });
            return;
          case 'create':
          case 'join': {
            if (ticket) return fail('INVALID_STATE');
            const admission =
              message.type === 'create'
                ? this.rooms.create(source)
                : this.rooms.join(source, message.code);
            peer.send(admission);
            if (admission.type === 'error') return;
            ticket = admission;
            const table = this.tables.get(ticket.code) ?? {
              peers: [null, null],
              ready: [false, false],
              round: 0,
              playing: false,
            };
            this.tables.set(ticket.code, table);
            table.peers[ticket.seat] = peer;
            this.announce(table);
            return;
          }
          case 'leave':
            if (!ticket) return fail('INVALID_STATE');
            release();
            return;
          case 'ready': {
            const table = ticket && this.tables.get(ticket.code);
            if (!ticket || !table || table.playing) return fail('INVALID_STATE');
            if (table.ready[ticket.seat] === message.ready) return;
            table.ready[ticket.seat] = message.ready;
            this.announce(table);
            if (table.ready[0] && table.ready[1]) this.start(table);
            return;
          }
          case 'resume':
            // Seats are not held for a lost connection yet (#63).
            return fail('SEAT_EXPIRED');
          default:
            return fail('INVALID_STATE');
        }
      },
    };
  }

  private start(table: Table) {
    table.playing = true;
    table.round++;
    const { version: layout, medals } = getLevelInfo(level);
    const { hooks } = initLevel(level, layout);
    this.broadcast(table, {
      version: VERSION,
      type: 'start',
      round: table.round,
      level,
      layout,
      goal: medals.bronze,
      phases: [hooks[0].p, hooks[1].p],
      speed: 1,
      startsAt: this.now() + COUNTDOWN_MS,
    });
  }

  private announce(table: Table) {
    const [left, right] = table.peers;
    this.broadcast(table, {
      version: VERSION,
      type: 'lobby',
      occupied: [left !== null, right !== null],
      ready: [...table.ready],
    });
  }

  private broadcast(table: Table, message: ServerMessage) {
    for (const peer of table.peers) peer?.send(message);
  }
}
