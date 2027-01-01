import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { COUNTDOWN_MS, type Lobby } from '@tidehook/server';
import { join, meet, startServer, wait, type Player } from './network.ts';

let lobby: Lobby;
beforeEach(() => {
  lobby = startServer();
});
afterEach(() => {
  vi.useRealTimers();
});

const frame = (player: Player) => player.client.view!.frame()!;

async function play(host = join(lobby), guest = join(lobby)) {
  await meet(host, guest);
  for (const { client } of [host, guest]) client.setReady(true);
  await wait(COUNTDOWN_MS + 500);
  expect(frame(host).mode).toBe('play');
  return { host, guest };
}
/** Both screens show the same round at the same time with the same score. */
function expectSame(host: Player, guest: Player) {
  const [left, right] = [frame(host), frame(guest)];
  expect(left.score).toBe(right.score);
  expect(Math.abs(left.game.time - right.game.time)).toBeLessThan(0.05);
  expect(left.game.items).toEqual(right.game.items);
  expect(right.lagging).toBe(false);
}

it('returns to the running round by itself after 14 seconds without a network', async () => {
  const { host, guest } = await play();
  expect(guest.client.shoot()).toBe(true);
  await wait(2500);
  const { code, seat } = guest.lobby();
  const score = frame(guest).score;
  const { view } = guest.client;

  guest.goDown();
  await wait(200);
  expect(guest.lobby()).toMatchObject({ recovering: true, round: { round: 1 } });
  expect(host.lobby()).toMatchObject({ online: [true, false], round: { round: 1 } });
  expect(guest.client.shoot()).toBe(false);
  expect(host.client.shoot()).toBe(true);
  await wait(13_800);

  guest.comeBack();
  await wait(900);
  expect(guest.lobby()).toMatchObject({ code, seat, online: [true, true], round: { round: 1 } });
  expect(guest.lobby()).not.toHaveProperty('recovering');
  expect(host.lobby().online).toEqual([true, true]);
  // The same view goes on, so nothing flickers and no event is shown twice.
  expect(guest.client.view).toBe(view);
  expectSame(host, guest);
  expect(frame(guest).score).toBeGreaterThanOrEqual(score);

  // The player can act again, and nobody else needs to do anything.
  await wait(2000);
  expect(guest.client.shoot()).toBe(true);
  await wait(300);
  expect(frame(host).game.hooks[1].shots).toBe(2);
});

it('changes networks without waiting for the old connection to time out', async () => {
  const { host, guest } = await play();
  guest.goDown({ silent: true });
  await wait(7000);
  expect(guest.lobby().recovering).toBe(true);
  // The server has not noticed anything, so the seat still looks taken.
  expect(host.lobby().online).toEqual([true, true]);
  guest.comeBack();
  await wait(900);
  expect(guest.lobby()).not.toHaveProperty('recovering');
  expectSame(host, guest);
});

it('gives up after the seat is gone and sends the partner back to the lobby', async () => {
  const { host, guest } = await play();
  const { code } = guest.lobby();
  guest.goDown();
  await wait(15_100);
  expect(host.lobby()).toMatchObject({ occupied: [true, false], online: [true, true] });
  expect(host.lobby()).not.toHaveProperty('round');
  expect(host.lobby()).not.toHaveProperty('result');
  guest.comeBack();
  await wait(900);
  expect(guest.client.state).toEqual({ phase: 'idle', notice: 'SEAT_EXPIRED', lastCode: code });
  expect(guest.storage.ticket).toBeUndefined();
  guest.client.join(code);
  await wait(500);
  expect(guest.lobby().seat).toBe(1);
});

it('stops trying when the network does not come back', async () => {
  const { guest } = await play();
  guest.goDown();
  await wait(25_000);
  expect(guest.client.state).toMatchObject({ phase: 'idle', notice: 'DISCONNECTED' });
  const changes = guest.states.length;
  await wait(60_000);
  expect(guest.states).toHaveLength(changes);
});

it('restores the round after the page was loaded again', async () => {
  const { host, guest } = await play();
  guest.client.shoot();
  await wait(3000);
  // The old page is gone without a goodbye; the new one shares its storage.
  guest.goDown();
  const again = join(lobby, { storage: guest.storage });
  again.client.restore();
  await wait(1000);
  expect(again.lobby()).toMatchObject({ seat: 1, round: { round: 1 }, online: [true, true] });
  expectSame(host, again);
  expect(again.client.view!.takeNews()).toEqual([]);
  expect(again.client.shoot()).toBe(true);
  await wait(300);
  expect(frame(host).game.hooks[1].shots).toBe(2);
});

it('does not fight over the seat with a second tab', async () => {
  const { host, guest } = await play();
  const copy = join(lobby, { storage: { ...guest.storage } });
  copy.client.restore();
  await wait(2000);
  expect(copy.lobby()).toMatchObject({ seat: 1, round: { round: 1 } });
  expect(guest.client.state).toMatchObject({ phase: 'idle', notice: 'SEAT_EXPIRED' });
  await wait(5000);
  expect(copy.lobby()).not.toHaveProperty('recovering');
  expect(host.lobby().online).toEqual([true, true]);
});

it('shows the result when the round ended during the absence', async () => {
  const { host, guest } = await play();
  guest.client.shoot();
  await wait(55_000);
  guest.goDown();
  await wait(7000);
  guest.comeBack();
  await wait(900);
  expect(guest.lobby()).not.toHaveProperty('round');
  expect(guest.lobby().result).toEqual(host.lobby().result);
  expect(guest.lobby().result).toMatchObject({ round: 1 });
});

it('says that the room has ended when the server was restarted', async () => {
  const { guest } = await play();
  const { code, token } = guest.storage.ticket!;
  vi.useRealTimers();
  const fresh = startServer();
  const again = join(fresh, { storage: { ticket: { code, token } } });
  again.client.restore();
  await wait(500);
  expect(again.client.state).toEqual({ phase: 'idle', notice: 'ROOM_ENDED' });
});

it('keeps the seat while the host is away to invite someone', async () => {
  const host = join(lobby);
  host.client.create();
  await wait(1000);
  const { code } = host.lobby();
  host.goDown();
  const guest = join(lobby);
  guest.client.join(code);
  await wait(1000);
  expect(guest.lobby()).toMatchObject({ seat: 1, occupied: [true, true], online: [false, true] });
  host.comeBack();
  await wait(1000);
  expect(host.lobby()).toMatchObject({ seat: 0, occupied: [true, true], online: [true, true] });
  expect(guest.lobby().online).toEqual([true, true]);
});
