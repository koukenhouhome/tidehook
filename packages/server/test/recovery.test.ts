import assert from 'node:assert/strict';
import { beforeEach, expect, it } from 'vitest';
import { decodeServer, type ClientMessage, type ServerMessage } from '@tidehook/protocol';
import { HOLD_MS, Lobby } from '../src/index.ts';

const version = 1;
type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
let time: number;
let lobby: Lobby;
beforeEach(() => {
  time = 1000;
  lobby = new Lobby(() => time);
});

function connect(source = 'test') {
  const inbox: ServerMessage[] = [];
  let closed = false;
  const session = lobby.connect(source, {
    send(message) {
      assert.deepEqual(decodeServer(JSON.stringify(message)), { ok: true, message });
      inbox.push(message);
    },
    close() {
      closed = true;
    },
  });
  const all = <T extends ServerMessage['type']>(type: T) =>
    inbox.filter((message): message is Of<T> => message.type === type);
  return {
    inbox,
    all,
    last: <T extends ServerMessage['type']>(type: T) => all(type).at(-1),
    session,
    get closed() {
      return closed;
    },
    say: (message: ClientMessage) => session.receive(JSON.stringify(message)),
  };
}
type Player = ReturnType<typeof connect>;

function resume({ code, token }: { code: string; token: string }) {
  const back = connect();
  back.say({ version, type: 'resume', code, token });
  return back;
}
const ticketOf = (player: Player) => player.last('seat')!;

function pair() {
  const host = connect();
  host.say({ version, type: 'create' });
  const guest = connect();
  guest.say({ version, type: 'join', code: ticketOf(host).code });
  return { host, guest };
}
/** Run the server until this long after now, as its timer would. */
function run(ms: number) {
  for (const end = time + ms; time < end;) {
    time = Math.min(end, time + 16);
    lobby.advance();
  }
}
function play() {
  const players = pair();
  for (const player of [players.host, players.guest]) {
    player.say({ version, type: 'ready', ready: true });
  }
  run(3000 + 500);
  return players;
}
const fire = (player: Player, seq: number) =>
  player.say({ version, type: 'fire', round: 1, seq, serverTime: time });

it('gives back the same seat, round, score and time after 14 seconds', () => {
  const { host, guest } = play();
  fire(guest, 1);
  fire(host, 1);
  run(100);
  guest.session.disconnect();
  expect(host.last('presence')).toMatchObject({ online: [true, false] });
  const cut = guest.inbox.length;
  const shots = () => host.all('event').filter((e) => e.kind === 'fire' && e.seat === 1).length;
  run(14_000);

  const stranger = connect('other');
  stranger.say({ version, type: 'join', code: ticketOf(guest).code });
  expect(stranger.last('error')).toMatchObject({ reason: 'ROOM_FULL' });

  const back = resume(ticketOf(guest));
  expect(back.inbox.map(({ type }) => type)).toEqual([
    'seat',
    'start',
    'snapshot',
    'voyage',
    'presence',
  ]);
  expect(ticketOf(back)).toMatchObject({ code: ticketOf(guest).code, seat: 1 });
  expect(ticketOf(back).token).not.toBe(ticketOf(guest).token);
  expect(back.last('start')).toEqual(guest.last('start'));
  expect(host.last('presence')).toMatchObject({ online: [true, true] });
  // The round went on, and what was already on the hook came home and counted once.
  const { state } = back.last('snapshot')!;
  expect(state.time).toBeLessThan(46);
  expect(state.hooks[1]).toMatchObject({ s: 'aim', shots: 1 });
  const scored = host.all('event').filter(({ kind }) => kind === 'score');
  expect(new Set(scored.map(({ item }) => item)).size).toBe(scored.length);
  expect(back.all('event')).toEqual([]);

  // A page that was loaded again counts its shots from one.
  fire(back, 1);
  run(60);
  expect(shots()).toBe(2);
  expect(guest.inbox).toHaveLength(cut);
  expect(back.last('delta')).toEqual(host.last('delta'));
});

it('refuses to restore after 15 seconds and voids the round', () => {
  const { host, guest } = play();
  guest.session.disconnect();
  const lost = time;
  time = lost + HOLD_MS - 1;
  lobby.advance();
  expect(host.last('lobby')).not.toMatchObject({ occupied: [true, false] });
  time = lost + HOLD_MS;
  // Even before the next tick of the server notices.
  const late = resume(ticketOf(guest));
  expect(late.inbox).toEqual([expect.objectContaining({ type: 'error', reason: 'SEAT_EXPIRED' })]);
  expect(host.inbox.at(-1)).toMatchObject({ type: 'lobby', occupied: [true, false] });
  expect(host.all('event').some(({ kind }) => kind === 'end')).toBe(false);
  // Somebody else can sit down now.
  const next = connect('other');
  next.say({ version, type: 'join', code: ticketOf(host).code });
  expect(ticketOf(next).seat).toBe(1);
});

it('refuses a wrong, used or foreign token and an unknown room', () => {
  const { host, guest } = play();
  const { code, token } = ticketOf(guest);
  guest.session.disconnect();
  const reason = (ticket: { code: string; token: string }) => resume(ticket).last('error')?.reason;
  expect(reason({ code, token: 'x'.repeat(43) })).toBe('SEAT_EXPIRED');
  expect(reason({ code: code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA', token })).toBe('ROOM_GONE');
  const back = resume({ code, token });
  expect(back.last('error')).toBeUndefined();
  back.say({ version, type: 'ping', sentAt: 1 });
  expect(reason({ code, token })).toBe('SEAT_EXPIRED');
  // The real players are not disturbed by any of this.
  expect(back.closed).toBe(false);
  expect(host.last('presence')).toMatchObject({ online: [true, true] });
});

it('accepts the old token again when the new ticket was lost on its way', () => {
  const { guest } = play();
  const old = ticketOf(guest);
  guest.session.disconnect();
  for (let i = 0; i < 3; i++) {
    // The reply never reaches the player, who only has the old token to try again with.
    const lost = resume(old);
    expect(ticketOf(lost).seat).toBe(1);
    lost.session.disconnect();
    run(1000);
  }
  const back = resume(old);
  back.say({ version, type: 'ping', sentAt: 1 });
  expect(resume(old).last('error')).toMatchObject({ reason: 'SEAT_EXPIRED' });
  back.session.disconnect();
  expect(ticketOf(resume(ticketOf(back))).seat).toBe(1);
});

it('limits guesses with resume like guesses with join, but never a real return', () => {
  const { guest } = play();
  const { code, token } = ticketOf(guest);
  guest.session.disconnect();
  const reasons = Array.from(
    { length: 20 },
    () => resume({ code, token: 'x'.repeat(43) }).last('error')!.reason,
  );
  // One of the twelve tries was the join that made this pair.
  expect(reasons.filter((reason) => reason === 'SEAT_EXPIRED')).toHaveLength(11);
  expect(reasons.at(-1)).toBe('RATE_LIMITED');
  expect(ticketOf(resume({ code, token })).seat).toBe(1);
});

it('lets the newer connection take over at once and ignores the old one', () => {
  const { host, guest } = play();
  const back = resume(ticketOf(guest));
  expect(guest.closed).toBe(true);
  const presence = host.all('presence').length;
  const errors = guest.all('error').length;
  fire(guest, 1);
  guest.say({ version, type: 'leave' });
  guest.session.disconnect();
  expect(guest.all('error').length).toBe(errors + 2);
  expect(host.all('presence')).toHaveLength(presence);
  expect(host.all('event')).toEqual([]);
  fire(back, 1);
  expect(host.all('event')).toHaveLength(1);
});

it('keeps the seat in the lobby, but not the readiness', () => {
  const { host, guest } = pair();
  host.say({ version, type: 'ready', ready: true });
  host.session.disconnect();
  expect(guest.last('lobby')).toMatchObject({ occupied: [true, true], ready: [false, false] });
  expect(guest.last('presence')).toMatchObject({ online: [false, true] });
  guest.say({ version, type: 'ready', ready: true });
  run(10_000);
  expect(guest.all('start')).toEqual([]);
  const back = resume(ticketOf(host));
  expect(back.inbox.map(({ type }) => type)).toEqual(['seat', 'voyage', 'lobby', 'presence']);
  back.say({ version, type: 'ready', ready: true });
  expect(guest.all('start')).toHaveLength(1);
});

it('shows the result to a player who was away when the round ended', () => {
  const { host, guest } = play();
  run(55_000);
  guest.session.disconnect();
  run(6000);
  expect(host.last('lobby')).toMatchObject({ ready: [false, false] });
  const back = resume(ticketOf(guest));
  expect(back.inbox.map(({ type }) => type)).toEqual([
    'seat',
    'start',
    'snapshot',
    'voyage',
    'lobby',
    'presence',
  ]);
  expect(back.last('snapshot')!.state.mode).toBe('done');
});

it('lets the waiting partner leave, and forgets the room when both are gone', () => {
  const { host, guest } = play();
  guest.session.disconnect();
  host.say({ version, type: 'leave' });
  const back = resume(ticketOf(guest));
  expect(back.last('lobby')).toMatchObject({ occupied: [false, true] });
  expect(back.all('start')).toEqual([]);
  back.session.disconnect();
  run(HOLD_MS);
  expect(resume(ticketOf(back)).last('error')).toMatchObject({ reason: 'SEAT_EXPIRED' });
  run(5 * 60_000);
  const late = connect('other');
  late.say({ version, type: 'join', code: ticketOf(back).code });
  expect(late.last('error')).toMatchObject({ reason: 'ROOM_GONE' });
});

it('carries on for both players when both were away', () => {
  const { host, guest } = play();
  host.session.disconnect();
  guest.session.disconnect();
  run(10_000);
  const [left, right] = [resume(ticketOf(host)), resume(ticketOf(guest))];
  expect(left.last('presence')).toMatchObject({ online: [true, true] });
  run(60);
  expect(right.last('delta')).toEqual(left.last('delta'));
  expect(left.last('delta')!.tick).toBeGreaterThan(600);
});
