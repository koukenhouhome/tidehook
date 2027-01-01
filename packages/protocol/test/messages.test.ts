import { expect, it } from 'vitest';
import { initLevel } from '@tidehook/core';
import {
  decodeClient,
  decodeServer,
  type ClientMessage,
  type ServerMessage,
} from '../src/index.ts';
const code = 'ABC234',
  token = 'x'.repeat(43),
  version = 1,
  round = 1;
const fire = { version, type: 'fire', round, serverTime: 50, seq: 1 } as const;
const requests: ClientMessage[] = [
  { version, type: 'create' },
  { version, type: 'join', code },
  { version, type: 'leave' },
  { version, type: 'resume', code, token },
  { version, type: 'configure', length: 10 },
  { version, type: 'ready', ready: true },
  { version, type: 'ping', sentAt: 0 },
  fire,
  { version, type: 'resync', round },
];
it.each(requests)('accepts client $type', (m) => {
  expect(decodeClient(JSON.stringify(m))).toEqual({ ok: true, message: m });
});
const delta = { version, type: 'delta', round, from: 1, tick: 2, changes: { score: 80 } } as const;
const replies: ServerMessage[] = [
  { version, type: 'seat', code, token, seat: 0 },
  { version, type: 'lobby', occupied: [true, false], ready: [false, false] },
  { version, type: 'presence', online: [true, false] },
  {
    version,
    type: 'voyage',
    length: 3,
    level: 2,
    finished: false,
    results: [{ level: 1, score: 2210, goal: 2200, medal: 'bronze', jointLifts: 1 }],
  },
  { version, type: 'pong', sentAt: 1, serverTime: 2 },
  {
    version,
    type: 'start',
    round,
    level: 1,
    layout: 1,
    goal: 2200,
    phases: [0, 1],
    speed: 1,
    startsAt: 3000,
  },
  delta,
  { version, type: 'event', round, eventId: 1, tick: 2, kind: 'hit', seat: 1, item: 0 },
  { version, type: 'error', reason: 'UNSUPPORTED_VERSION', supported: 1 },
];
it.each(replies)('accepts server $type', (m) => {
  expect(decodeServer(JSON.stringify(m))).toEqual({ ok: true, message: m });
});
it('round trips all registered layouts', () => {
  for (let level = 1; level <= 10; level++) {
    const m: ServerMessage = { version, type: 'snapshot', tick: 0, round, state: initLevel(level) };
    expect(decodeServer(JSON.stringify(m))).toEqual({ ok: true, message: m });
  }
});
it('rejects unsupported peers on either side', () => {
  for (const decode of [decodeClient, decodeServer]) {
    expect(decode('{"version":2}')).toEqual({ ok: false, reason: 'UNSUPPORTED_VERSION' });
  }
});
it('never dispatches malformed input', () => {
  const room = { actions: 0 };
  for (const wire of [
    '{',
    'null',
    ' '.repeat(65537),
    ...[
      {},
      ...replies,
      { ...fire, seat: 1 },
      { ...fire, score: 1 },
      { ...fire, round: undefined },
      ...[0, -1, 0.5, 2 ** 32, '1', null].map((seq) => ({ ...fire, seq })),
      { type: 'join', version, code: 'IO1234' },
      { type: 'configure', version, length: 4 },
    ].map((m) => JSON.stringify(m)),
  ]) {
    const r = decodeClient(wire);
    if (r.ok) room.actions++;
    expect(r).toEqual({ ok: false, reason: 'INVALID_MESSAGE' });
  }
  expect(room.actions).toBe(0);
});
it('rejects invalid deltas, direction and corrupted snapshots', () => {
  const state = initLevel(1);
  for (const m of [
    fire,
    { ...delta, tick: 1 },
    { ...delta, changes: {} },
    { ...delta, changes: { score: -1 } },
    ...[
      { ...state, hooks: [] },
      { ...state, items: [state.items[0], state.items[0]] },
      { ...state, mode: 'fake' },
    ].map((state) => ({ version, type: 'snapshot', round, tick: 0, state })),
  ]) {
    expect(decodeServer(JSON.stringify(m))).toEqual({ ok: false, reason: 'INVALID_MESSAGE' });
  }
});
it('distinguishes clearing optional state from keeping it', () => {
  const clear = { ...delta, changes: { ring: null, drill: null, joint: null } };
  expect(decodeServer(JSON.stringify(clear))).toEqual({ ok: true, message: clear });
  expect(decodeServer(JSON.stringify({ ...delta, changes: { score: null } })).ok).toBe(false);
});
