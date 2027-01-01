import { randomBytes, randomInt } from 'node:crypto';
import { CODE_ALPHABET, VERSION, type ServerMessage } from '@tidehook/protocol';

type Admission = Extract<ServerMessage, { type: 'seat' | 'error' }>;
export type Ticket = Extract<Admission, { type: 'seat' }>;
type Tokens = [string | null, string | null];
type Room = {
  seats: Tokens;
  /** Tokens that were replaced by a ticket which may not have reached its player yet. */
  previous: Tokens;
  emptySince: number | null;
};
const minute = 60_000;
const emptyLifetime = 5 * minute;
const maxRooms = 10;

function reject(reason: Extract<Admission, { type: 'error' }>['reason']): Admission {
  return { type: 'error', version: VERSION, supported: VERSION, reason };
}
function generateCode() {
  return Array.from({ length: 6 }, () =>
    CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length)),
  ).join('');
}

function newToken() {
  return randomBytes(32).toString('base64url');
}

// The transport supplies an opaque source key, independent of the connection ID.
// Keep no unbounded per-source history. Use a monotonic server clock.
export class RoomDirectory {
  private readonly rooms = new Map<string, Room>();
  private readonly attempts = new Map<string, { expires: number; create: number; join: number }>();
  private readonly now: () => number;
  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  sweep() {
    const now = this.now();
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && now - room.emptySince >= emptyLifetime)
        this.rooms.delete(code);
    }
    for (const [source, window] of this.attempts) {
      // Fixed windows are inserted in expiry order and never extended.
      if (window.expires > now) break;
      this.attempts.delete(source);
    }
  }
  private allow(source: string, op: 'create' | 'join') {
    this.sweep();
    let window = this.attempts.get(source);
    if (!window) {
      if (this.attempts.size >= 4096) return false;
      window = { expires: this.now() + minute, create: 0, join: 0 };
      this.attempts.set(source, window);
    }
    const limit = op === 'create' ? 3 : 12;
    if (window[op] >= limit) return false;
    window[op]++;
    return true;
  }
  create(source: string): Admission {
    if (!this.allow(source, 'create')) return reject('RATE_LIMITED');
    if (this.rooms.size >= maxRooms) return reject('BUSY');
    for (let attempt = 0; attempt < 16; attempt++) {
      const code = generateCode();
      if (this.rooms.has(code)) continue;
      const room: Room = { seats: [null, null], previous: [null, null], emptySince: null };
      const result = this.claim(code, room);
      this.rooms.set(code, room);
      return result;
    }
    return reject('BUSY');
  }
  join(source: string, code: string): Admission {
    if (!this.allow(source, 'join')) return reject('RATE_LIMITED');
    const room = this.rooms.get(code);
    return room ? this.claim(code, room) : reject('ROOM_GONE');
  }
  /**
   * Exchange a ticket's token for a new ticket to the same seat. The old token works until
   * `confirm`, because the new ticket can be lost on its way.
   */
  renew(source: string, code: string, token: string): Admission {
    const room = this.rooms.get(code);
    const seat = ([0, 1] as const).find(
      (side) => room?.seats[side] === token || room?.previous[side] === token,
    );
    if (!room || seat === undefined) {
      // The answer tells whether a room exists, so it counts as a guess at a code.
      if (!this.allow(source, 'join')) return reject('RATE_LIMITED');
      return reject(room ? 'SEAT_EXPIRED' : 'ROOM_GONE');
    }
    const fresh = newToken();
    room.seats[seat] = fresh;
    room.previous[seat] = token;
    return { version: VERSION, type: 'seat', code, seat, token: fresh };
  }
  /** The player has this ticket, so older tokens for the seat are no longer needed. */
  confirm({ code, seat, token }: Ticket) {
    const room = this.rooms.get(code);
    if (room?.seats[seat] === token) room.previous[seat] = null;
  }
  // Keep the availability check and assignment in one synchronous turn.
  private claim(code: string, room: Room): Admission {
    const seat = room.seats[0] === null ? 0 : 1;
    if (room.seats[seat] !== null) return reject('ROOM_FULL');
    const token = newToken();
    room.seats[seat] = token;
    room.emptySince = null;
    return { version: VERSION, type: 'seat', code, seat, token };
  }
  occupied(code: string): [boolean, boolean] | undefined {
    this.sweep();
    const room = this.rooms.get(code);
    if (room) return [room.seats[0] !== null, room.seats[1] !== null];
  }
  leave(ticket: Ticket): boolean {
    const room = this.rooms.get(ticket.code);
    if (!room || !ticket.token || room.seats[ticket.seat] !== ticket.token) return false;
    room.seats[ticket.seat] = null;
    room.previous[ticket.seat] = null;
    if (room.seats.every((value) => value === null)) room.emptySince = this.now();
    return true;
  }
}
