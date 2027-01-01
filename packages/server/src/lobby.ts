import { decodeClient, VERSION, type ErrorReason, type ServerMessage } from '@tidehook/protocol';
import { Match } from './match.ts';
import { RoomDirectory, type Ticket } from './rooms.ts';

/** Time between the second player getting ready and both hooks starting to swing. */
export const COUNTDOWN_MS = 3000;
/** A full state is far larger than the request for it, so answer one connection this rarely. */
const resyncEveryMs = 250;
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
  /** The latest round. It stays after the end so that players can still ask for the result. */
  match?: Match;
  /** From the start until both players know the result. */
  playing: boolean;
}

/** Seats, readiness and rounds. Knows nothing about sockets. */
export class Lobby {
  private readonly tables = new Map<string, Table>();
  private readonly rooms: RoomDirectory;
  private readonly now: () => number;
  private readonly countdownMs: number;

  /** `now` must be monotonic: clients estimate their offset to it. */
  constructor(now: () => number = () => performance.now(), countdownMs = COUNTDOWN_MS) {
    this.now = now;
    this.countdownMs = countdownMs;
    this.rooms = new RoomDirectory(now);
  }

  /** `source` groups connections for rate limiting. It is kept in memory only. */
  connect(source: string, peer: Peer): Session {
    let ticket: Ticket | undefined;
    let open = true;
    let resyncFrom = 0;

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
      delete table.match;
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
          case 'fire': {
            const table = ticket && this.tables.get(ticket.code);
            if (!ticket || !table?.match || !table.playing) return fail('INVALID_STATE');
            const refusal = table.match.shoot(ticket.seat, message, this.now());
            if (refusal) fail(refusal);
            return;
          }
          case 'resync': {
            const match = ticket && this.tables.get(ticket.code)?.match;
            if (!match) return fail('INVALID_STATE');
            if (message.round !== match.round) return fail('STALE_INPUT');
            // The answer to the previous request is already on its way.
            if (this.now() < resyncFrom) return;
            resyncFrom = this.now() + resyncEveryMs;
            peer.send(match.snapshot());
            return;
          }
        }
      },
    };
  }

  /** Run all rounds up to the current time. Call this often, at any rhythm. */
  advance() {
    for (const table of this.tables.values()) this.advanceTable(table);
  }

  private advanceTable(table: Table) {
    if (!table.match || !table.playing) return;
    table.match.advance(this.now());
    if (!table.match.done) return;
    table.playing = false;
    // Settled: both players can get ready for another round.
    table.ready = [false, false];
    this.announce(table);
  }

  private start(table: Table) {
    table.playing = true;
    table.round++;
    table.match = new Match({
      round: table.round,
      level,
      startsAt: this.now() + this.countdownMs,
      broadcast: (message) => this.broadcast(table, message),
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
