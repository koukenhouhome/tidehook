import { decodeClient, VERSION, type ErrorReason, type ServerMessage } from '@tidehook/protocol';
import { Match } from './match.ts';
import { RoomDirectory, type Ticket } from './rooms.ts';
import { Voyage } from './voyage.ts';

/** Time between the second player getting ready and both hooks starting to swing. */
export const COUNTDOWN_MS = 3000;
/** How long a seat waits for a player whose connection was lost (ADR 0007). */
export const HOLD_MS = 15_000;
/** A full state is far larger than the request for it, so answer one connection this rarely. */
const resyncEveryMs = 250;

/** One connection, as seen by the lobby. Both calls must be safe after it has closed. */
export interface Peer {
  send(message: ServerMessage): void;
  close(): void;
}

export interface Session {
  readonly seated: boolean;
  receive(wire: string): void;
  /** Call once the connection is gone. The seat waits for a while. Repeated calls do nothing. */
  disconnect(): void;
}

interface Seat {
  readonly ticket: Ticket;
  /** Missing while the player is away. */
  peer?: Peer;
  /** When the connection was lost. */
  lostAt?: number;
}

interface Table {
  seats: [Seat | null, Seat | null];
  ready: [boolean, boolean];
  round: number;
  /** The latest round. It stays after the end so that players can still ask for the result. */
  match?: Match;
  /** From the start until both players know the result. */
  playing: boolean;
  voyage: Voyage;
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

    /** This connection's table, unless a newer connection has taken over the seat. */
    const own = () => {
      const table = ticket && this.tables.get(ticket.code);
      return table?.seats[ticket!.seat]?.peer === peer ? table : undefined;
    };

    const sit = (admission: Ticket) => {
      ticket = admission;
      const table = this.tables.get(ticket.code) ?? {
        seats: [null, null],
        ready: [false, false],
        round: 0,
        playing: false,
        voyage: new Voyage(3),
      };
      this.tables.set(ticket.code, table);
      table.seats[ticket.seat] = { ticket, peer };
      peer.send(ticket);
      return table;
    };

    const resume = (code: string, token: string) => {
      this.expireHolds();
      const admission = this.rooms.renew(source, code, token);
      if (admission.type === 'error') return fail(admission.reason);
      const before = this.tables.get(code)?.seats[admission.seat]?.peer;
      const table = sit(admission);
      // The old connection may still look alive, e.g. after a phone has changed networks.
      before?.close();
      if (table.match) {
        for (const message of table.match.rejoin(admission.seat)) peer.send(message);
      }
      peer.send(table.voyage.message());
      if (!table.playing) this.announce(table);
      this.announcePresence(table);
    };

    return {
      get seated() {
        return own() !== undefined;
      },
      disconnect: () => {
        if (!open) return;
        open = false;
        const table = own();
        if (!table || !ticket) return;
        const seat = table.seats[ticket.seat]!;
        delete seat.peer;
        seat.lostAt = this.now();
        if (!table.playing) {
          table.ready[ticket.seat] = false;
          this.announce(table);
        }
        this.announcePresence(table);
      },
      receive: (wire) => {
        if (!open) return;
        const decoded = decodeClient(wire);
        if (!decoded.ok) {
          // Our own client never sends these, so there is nothing to recover.
          fail(decoded.reason);
          open = false;
          if (own()) this.release(ticket!);
          peer.close();
          return;
        }
        const { message } = decoded;
        // Whoever speaks on a connection has received the ticket that was sent on it.
        if (ticket) this.rooms.confirm(ticket);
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
            this.expireHolds();
            const admission =
              message.type === 'create'
                ? this.rooms.create(source)
                : this.rooms.join(source, message.code);
            if (admission.type === 'error') return fail(admission.reason);
            const table = sit(admission);
            peer.send(table.voyage.message());
            this.announce(table);
            if (table.seats.some((seat) => seat && !seat.peer)) this.announcePresence(table);
            return;
          }
          case 'resume':
            if (ticket) return fail('INVALID_STATE');
            return resume(message.code, message.token);
          case 'leave':
            if (!own()) return fail('INVALID_STATE');
            this.release(ticket!);
            ticket = undefined;
            return;
          case 'configure': {
            const table = own();
            // Whoever sits on the left decides, which is the player who made the room.
            if (!table || ticket!.seat !== 0 || table.playing || table.voyage.underWay)
              return fail('INVALID_STATE');
            if (table.voyage.length === message.length && !table.voyage.finished) return;
            table.voyage = new Voyage(message.length);
            // The partner agreed to something else.
            table.ready = [false, false];
            this.broadcast(table, table.voyage.message());
            this.announce(table);
            return;
          }
          case 'ready': {
            const table = own();
            if (!table || table.playing) return fail('INVALID_STATE');
            const { seat } = ticket!;
            if (table.ready[seat] === message.ready) return;
            table.ready[seat] = message.ready;
            this.announce(table);
            if (table.ready[0] && table.ready[1]) this.start(table);
            return;
          }
          case 'fire': {
            const table = own();
            if (!table?.match || !table.playing) return fail('INVALID_STATE');
            const refusal = table.match.shoot(ticket!.seat, message, this.now());
            if (refusal) fail(refusal);
            return;
          }
          case 'resync': {
            const match = own()?.match;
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
    this.expireHolds();
    for (const table of this.tables.values()) this.advanceTable(table);
  }

  private advanceTable(table: Table) {
    if (!table.match || !table.playing) return;
    table.match.advance(this.now());
    if (!table.match.done) return;
    table.playing = false;
    table.voyage.settle(table.match);
    // Settled: both players can get ready for another round.
    table.ready = [false, false];
    this.broadcast(table, table.voyage.message());
    this.announce(table);
  }

  /** Give up seats whose player has been away for too long. */
  private expireHolds() {
    const now = this.now();
    for (const table of this.tables.values()) {
      for (const seat of table.seats) {
        if (seat?.lostAt !== undefined && now - seat.lostAt >= HOLD_MS) this.release(seat.ticket);
      }
    }
  }

  /** Free a seat for good. Losing either player voids the round, even one still counting down. */
  private release(ticket: Ticket) {
    this.rooms.leave(ticket);
    const table = this.tables.get(ticket.code);
    if (!table) return;
    table.seats[ticket.seat] = null;
    table.ready = [false, false];
    delete table.match;
    table.playing = false;
    // What was achieved belongs to these two players.
    table.voyage = new Voyage(table.voyage.length);
    if (table.seats.every((seat) => seat === null)) {
      this.tables.delete(ticket.code);
      return;
    }
    this.announcePresence(table);
    this.broadcast(table, table.voyage.message());
    this.announce(table);
  }

  private start(table: Table) {
    table.playing = true;
    table.round++;
    if (table.voyage.finished) {
      table.voyage = new Voyage(table.voyage.length);
      this.broadcast(table, table.voyage.message());
    }
    table.match = new Match({
      round: table.round,
      level: table.voyage.next,
      startsAt: this.now() + this.countdownMs,
      broadcast: (message) => this.broadcast(table, message),
    });
  }

  private announce(table: Table) {
    const [left, right] = table.seats;
    this.broadcast(table, {
      version: VERSION,
      type: 'lobby',
      occupied: [left !== null, right !== null],
      ready: [...table.ready],
    });
  }

  /** Tell who is connected. An empty seat is not away, so it counts as online. */
  private announcePresence(table: Table) {
    const online = (seat: Seat | null) => seat === null || seat.peer !== undefined;
    this.broadcast(table, {
      version: VERSION,
      type: 'presence',
      online: [online(table.seats[0]), online(table.seats[1])],
    });
  }

  private broadcast(table: Table, message: ServerMessage) {
    for (const seat of table.seats) seat?.peer?.send(message);
  }
}
