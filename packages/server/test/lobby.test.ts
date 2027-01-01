import { beforeEach, expect, it } from 'vitest';
import { initLevel } from '@tidehook/core';
import { decodeServer, type ClientMessage, type ServerMessage } from '@tidehook/protocol';
import { COUNTDOWN_MS, Lobby } from '../src/index.ts';

const version = 1;
let time: number;
let lobby: Lobby;
beforeEach(() => {
  time = 1000;
  lobby = new Lobby(() => time);
});

function player(source: string) {
  const inbox: ServerMessage[] = [];
  let closed = false;
  const session = lobby.connect(source, {
    send(message) {
      expect(decodeServer(JSON.stringify(message))).toEqual({ ok: true, message });
      inbox.push(message);
    },
    close() {
      closed = true;
    },
  });
  return {
    session,
    inbox,
    get closed() {
      return closed;
    },
    say: (message: ClientMessage) => session.receive(JSON.stringify(message)),
    ready: (ready = true) => session.receive(JSON.stringify({ version, type: 'ready', ready })),
    last: () => inbox.at(-1),
    starts: () => inbox.filter((message) => message.type === 'start'),
    code() {
      const seat = inbox.find((message) => message.type === 'seat');
      if (!seat) throw Error('not seated');
      return seat.code;
    },
  };
}
function pair() {
  const host = player('a');
  host.say({ version, type: 'create' });
  const guest = player('b');
  guest.say({ version, type: 'join', code: host.code() });
  return { host, guest };
}

it('tells both players about seats without exposing the other ticket', () => {
  const { host, guest } = pair();
  const both = { version, type: 'lobby', occupied: [true, true], ready: [false, false] };
  expect(host.last()).toEqual(both);
  expect(guest.last()).toEqual(both);
  expect(host.inbox.filter((message) => message.type === 'seat')).toHaveLength(1);
  const third = player('c');
  third.say({ version, type: 'join', code: host.code() });
  expect(third.inbox).toEqual([expect.objectContaining({ type: 'error', reason: 'ROOM_FULL' })]);
});

it('does not start for one ready player or after a cancel', () => {
  const { host, guest } = pair();
  host.ready();
  expect(guest.last()).toMatchObject({ ready: [true, false] });
  host.ready(false);
  guest.ready();
  expect(host.last()).toMatchObject({ type: 'lobby', ready: [false, true] });
  expect([...host.starts(), ...guest.starts()]).toEqual([]);
});

it('creates one identical round for repeated ready messages', () => {
  const { host, guest } = pair();
  host.ready();
  host.ready();
  guest.ready();
  guest.ready();
  host.ready();
  const hooks = initLevel(1).hooks;
  const start = {
    version,
    type: 'start',
    round: 1,
    level: 1,
    layout: 1,
    goal: 2200,
    phases: [hooks[0].p, hooks[1].p],
    speed: 1,
    startsAt: time + COUNTDOWN_MS,
  };
  expect(host.starts()).toEqual([start]);
  expect(guest.starts()).toEqual([start]);
  // Too late to cancel once the round exists.
  host.ready(false);
  expect(host.last()).toMatchObject({ type: 'error', reason: 'INVALID_STATE' });
});

it('voids the round when a player leaves, then starts the next one', () => {
  const { host, guest } = pair();
  host.ready();
  guest.ready();
  guest.say({ version, type: 'leave' });
  guest.session.disconnect();
  expect(host.last()).toMatchObject({ occupied: [true, false], ready: [false, false] });
  const back = player('b');
  back.say({ version, type: 'join', code: host.code() });
  back.ready();
  expect(host.starts()).toHaveLength(1);
  host.ready();
  expect(host.starts().map((message) => message.round)).toEqual([1, 2]);
  expect(back.starts().map((message) => message.round)).toEqual([2]);
});

it('lets a player return to an empty room by code', () => {
  const host = player('a');
  host.say({ version, type: 'create' });
  host.say({ version, type: 'leave' });
  const back = player('a');
  back.say({ version, type: 'join', code: host.code() });
  expect(back.last()).toMatchObject({ type: 'lobby', occupied: [true, false] });
});

it('rejects a second seat on one connection and orders that need a seat', () => {
  const { host } = pair();
  host.say({ version, type: 'create' });
  expect(host.last()).toMatchObject({ reason: 'INVALID_STATE' });
  const stranger = player('c');
  for (const message of [
    { version, type: 'ready', ready: true },
    { version, type: 'leave' },
    { version, type: 'fire', round: 1, seq: 1, serverTime: 1 },
  ] as const) {
    stranger.say(message);
    expect(stranger.last()).toMatchObject({ reason: 'INVALID_STATE' });
  }
  expect(stranger.closed).toBe(false);
});

it('answers clock probes with server time', () => {
  const host = player('a');
  time = 4321;
  host.say({ version, type: 'ping', sentAt: 7 });
  expect(host.last()).toEqual({ version, type: 'pong', sentAt: 7, serverTime: 4321 });
});

it.each([
  ['{"version":2,"type":"create"}', 'UNSUPPORTED_VERSION'],
  ['not json', 'INVALID_MESSAGE'],
])('explains, then drops the peer that sent %s', (wire, reason) => {
  const { host, guest } = pair();
  guest.session.receive(wire);
  expect(guest.last()).toMatchObject({ type: 'error', reason, supported: 1 });
  expect(guest.closed).toBe(true);
  expect(host.last()).toMatchObject({ occupied: [true, false] });
  const count = guest.inbox.length;
  guest.say({ version, type: 'create' });
  expect(guest.inbox).toHaveLength(count);
});
