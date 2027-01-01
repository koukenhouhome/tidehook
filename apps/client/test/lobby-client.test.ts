import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@tidehook/protocol';
import { COUNTDOWN_MS, type Lobby } from '@tidehook/server';
import { join, meet, real, startServer, wait } from './network.ts';

let lobby: Lobby;
beforeEach(() => {
  lobby = startServer();
});
afterEach(() => {
  vi.useRealTimers();
});
const player = (options?: Parameters<typeof join>[1]) => join(lobby, options);

it('starts both hooks at the same real moment on devices with different clocks', async () => {
  const host = player({ skew: 3_600_000, out: 15, back: 25 });
  const guest = player({ skew: 42, out: 90, back: 90 });
  await meet(host, guest);
  host.client.setReady(true);
  await wait(500);
  expect(host.lobby().round).toBeUndefined();
  guest.client.setReady(true);
  await wait(90);
  const begins = real() + COUNTDOWN_MS;
  await wait(200);
  expect(guest.lobby().round).toEqual(host.lobby().round);
  expect(host.lobby().round?.round).toBe(1);

  // How far each device is from the true start, in real milliseconds.
  const errors = [host, guest].map(
    ({ client, lobby }) => lobby().round!.startsAt - client.serverNow() - (begins - real()),
  );
  // Half the difference between the two directions is the most a symmetric estimate can miss.
  expect(Math.abs(errors[0]!)).toBeLessThanOrEqual(5.001);
  expect(Math.abs(errors[1]!)).toBeLessThanOrEqual(0.001);

  const poses = ({ client }: typeof host) => client.view!.frame()!.poses;
  const resting = poses(host);
  expect(poses(guest)).toEqual(resting);
  await wait(begins - real() + 900);
  const [left, right] = [poses(host), poses(guest)];
  expect(left).not.toEqual(resting);
  // One 60 Hz tick of swing at full speed is about 2 degrees.
  for (const seat of [0, 1] as const) {
    expect(Math.abs(left[seat].angle - right[seat].angle)).toBeLessThan(0.036);
  }
});

it('offers ready only after the clock is measured', async () => {
  const host = player();
  host.client.create();
  await wait(70);
  expect(host.lobby().synced).toBe(false);
  host.client.setReady(true);
  expect(host.sent).not.toContain('ready');
  await wait(500);
  expect(host.lobby().synced).toBe(true);
  host.client.resync();
  expect(host.lobby().synced).toBe(false);
  await wait(500);
  expect(host.lobby().synced).toBe(true);
});

it('returns to the lobby when the partner drops out of the countdown', async () => {
  const host = player();
  const guest = player();
  await meet(host, guest);
  const { code } = host.lobby();
  host.client.setReady(true);
  guest.client.setReady(true);
  await wait(200);
  expect(host.lobby().round).toBeDefined();
  guest.cut();
  await wait(100);
  expect(host.lobby()).toMatchObject({ occupied: [true, false], ready: [false, false] });
  expect(host.lobby().round).toBeUndefined();
  expect(guest.client.state).toEqual({ phase: 'idle', notice: 'DISCONNECTED', lastCode: code });
  guest.client.join(code);
  await wait(1000);
  expect(guest.lobby().synced).toBe(true);
});

it('returns to the lobby when the round is over and can start another', async () => {
  const host = player();
  const guest = player();
  await meet(host, guest);
  for (const { client } of [host, guest]) client.setReady(true);
  await wait(COUNTDOWN_MS + 30_000);
  expect(host.lobby().round?.round).toBe(1);
  await wait(31_000);
  expect(host.lobby()).toMatchObject({
    occupied: [true, true],
    ready: [false, false],
    result: { round: 1, score: 0, goal: 2200, medal: null },
  });
  expect(host.lobby().round).toBeUndefined();
  for (const { client } of [host, guest]) client.setReady(true);
  await wait(200);
  expect(guest.lobby().round?.round).toBe(2);
  expect(guest.lobby()).not.toHaveProperty('result');
});

it('stays in the room when the server refuses a late action', async () => {
  const late = { version: 1, type: 'error', supported: 1, reason: 'STALE_INPUT' };
  const host = player({ alter: (m) => (m.type === 'lobby' && m.ready[0] ? late : m) });
  host.client.create();
  await wait(1000);
  host.client.setReady(true);
  await wait(200);
  expect(host.lobby().occupied).toEqual([true, false]);
});

it.each([
  ['the protocol', (m: ServerMessage) => ({ ...m, version: 2 })],
  ['a level layout', (m: ServerMessage) => (m.type === 'start' ? { ...m, layout: 99 } : m)],
])('asks for an update when %s is newer than the page', async (_, alter) => {
  const host = player({ alter });
  const guest = player();
  host.client.create();
  await wait(1000);
  if (host.client.state.phase === 'lobby') {
    guest.client.join(host.lobby().code);
    await wait(1000);
    host.client.setReady(true);
    guest.client.setReady(true);
    await wait(200);
  }
  expect(host.client.state).toMatchObject({ phase: 'idle', notice: 'UNSUPPORTED_VERSION' });
});

it('explains a wrong code and lets the player try again', async () => {
  const guest = player();
  guest.client.join('ABC234');
  await wait(100);
  expect(guest.client.state).toEqual({ phase: 'idle', notice: 'ROOM_GONE' });
  guest.client.create();
  await wait(100);
  expect(guest.lobby().seat).toBe(0);
});

it('gives up on a silent connection and ignores it afterwards', async () => {
  const host = player();
  host.client.create();
  await wait(1000);
  host.mute();
  await wait(13_000);
  expect(host.client.state).toMatchObject({ phase: 'idle', notice: 'DISCONNECTED' });
  const changes = host.states.length;
  await wait(60_000);
  expect(host.states).toHaveLength(changes);
});

it('leaves quietly and frees the seat', async () => {
  const host = player();
  const guest = player();
  await meet(host, guest);
  guest.client.leave();
  expect(guest.client.state).toMatchObject({ phase: 'idle' });
  expect(guest.client.state).not.toHaveProperty('notice');
  await wait(200);
  expect(host.lobby().occupied).toEqual([true, false]);
});
