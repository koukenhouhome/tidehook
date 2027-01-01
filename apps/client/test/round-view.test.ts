import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@tidehook/protocol';
import { COUNTDOWN_MS, Match, type Lobby } from '@tidehook/server';
import { createRoundView, type News, type Round } from '../src/round-view.ts';
import { join, meet, real, startServer, wait, type Player } from './network.ts';

const frameMs = 1000 / 60;
let lobby: Lobby;
beforeEach(() => {
  lobby = startServer();
});
afterEach(() => {
  vi.useRealTimers();
});

const frame = (player: Player) => player.client.view!.frame()!;
const pose = (player: Player, seat: 0 | 1) => frame(player).poses[seat];

async function begin(host: Player, guest: Player) {
  await meet(host, guest);
  for (const { client } of [host, guest]) client.setReady(true);
  await wait(COUNTDOWN_MS + 500);
  expect(frame(host).mode).toBe('play');
}

it('fires at once, then settles on the server without a jump', async () => {
  const host = join(lobby);
  const guest = join(lobby, { skew: 12_345, out: 90, back: 90 });
  await begin(host, guest);
  const before = pose(guest, 1);
  expect(guest.client.view!.shoot()).toBe(true);
  expect(pose(guest, 1)).toEqual(before);

  let previous = before;
  let largestStep = 0;
  let largestTurn = 0;
  for (let i = 1; i <= 25; i++) {
    await wait(frameMs);
    const next = pose(guest, 1);
    // It flies from the very next frame, long before the server can have answered.
    if (i === 1) expect(next.length).toBeGreaterThan(before.length + 10);
    if (i === 4) expect(pose(host, 1).length).toBe(46);
    largestStep = Math.max(largestStep, Math.abs(next.length - previous.length));
    largestTurn = Math.max(largestTurn, Math.abs(next.angle - previous.angle));
    previous = next;
  }
  // The hook itself moves 14 px a frame. Without fading, the correction alone is over 75 px.
  expect(largestStep).toBeLessThan(45);
  expect(largestTurn).toBeLessThan(0.09);

  // Long after the exchange both screens agree, whatever happened in between.
  await wait(3000);
  for (const seat of [0, 1] as const) {
    expect(Math.abs(pose(host, seat).length - pose(guest, seat).length)).toBeLessThan(15);
  }
  expect(frame(guest).game.hooks[1].shots).toBe(1);
});

it('does not fire before the start, twice, or while the hook is out', async () => {
  const host = join(lobby);
  const guest = join(lobby);
  await meet(host, guest);
  for (const { client } of [host, guest]) client.setReady(true);
  await wait(1000);
  expect(host.client.view!.shoot()).toBe(false);
  await wait(COUNTDOWN_MS);
  expect(host.client.view!.shoot()).toBe(true);
  expect(host.client.view!.shoot()).toBe(false);
  await wait(200);
  expect(host.client.view!.shoot()).toBe(false);
  expect(host.sent.filter((type) => type === 'fire')).toHaveLength(1);
});

it('takes the hook back when the server refuses the shot or never answers', async () => {
  const host = join(lobby);
  const guest = join(lobby);
  await begin(host, guest);
  // A sudden stall: the shot arrives 700 ms old and is refused before the client gives up on it.
  guest.slowDown(700);
  expect(guest.client.view!.shoot()).toBe(true);
  await wait(100);
  expect(pose(guest, 1).length).toBeGreaterThan(60);
  await wait(850);
  expect(pose(guest, 1).length).toBeLessThan(50);
  expect(guest.lobby().round).toBeDefined();

  const silent = host.client.view!;
  host.cut();
  expect(silent.shoot()).toBe(true);
  await wait(500);
  expect(silent.frame()!.poses[0].length).toBeGreaterThan(60);
  await wait(600);
  silent.frame();
  await wait(300);
  expect(silent.frame()!.poses[0].length).toBeLessThan(50);
});

it('warns when news stops and stops guessing after a second', async () => {
  const host = join(lobby);
  const guest = join(lobby);
  await begin(host, guest);
  expect(frame(host).lagging).toBe(false);
  host.mute();
  await wait(700);
  expect(frame(host).lagging).toBe(true);
  await wait(800);
  const { t } = frame(host).game;
  await wait(1000);
  expect(frame(host).game.t).toBe(t);
});

/** Park and Miller's generator, as in the other tests. */
function randomFrom(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

it.each([12345, 117074, 221803, 326532, 431261])(
  'recovers from lost, repeated and reordered messages, seed %i',
  async (seed) => {
    const random = randomFrom(seed);
    const counts = { lost: 0, repeated: 0 };
    let calm = false;
    const deliver = (message: ServerMessage) => {
      const mangled = ['snapshot', 'delta', 'event'].includes(message.type) && !calm;
      if (!mangled) return [30];
      const delay = () => 20 + random() * 120;
      const luck = random();
      if (luck < 0.1) {
        counts.lost++;
        return [];
      }
      if (luck < 0.2) {
        counts.repeated++;
        return [delay(), delay()];
      }
      return [delay()];
    };
    const players = [join(lobby, { deliver }), join(lobby, { deliver })] as const;
    await meet(...players);
    for (const { client } of players) client.setReady(true);
    await wait(COUNTDOWN_MS + 500);
    const news: News[][] = [[], []];
    const scores: number[][] = [[], []];
    const ends = real() + 54_000;
    while (real() < ends) {
      await wait(50);
      players.forEach((player, seat) => {
        if (random() < 0.05) player.client.view!.shoot();
        news[seat]!.push(...player.client.view!.takeNews());
        scores[seat]!.push(frame(player).score);
      });
    }
    expect(counts.lost).toBeGreaterThan(100);
    expect(counts.repeated).toBeGreaterThan(100);
    for (const player of players) expect(player.sent).toContain('resync');

    // The network calms down. Before the round ends, both must have caught up.
    calm = true;
    await wait(1500);
    expect(frame(players[0]).score).toBe(frame(players[1]).score);
    expect(frame(players[0]).lagging).toBe(false);
    for (const seat of [0, 1] as const) {
      const ids = news[seat]!.map(({ eventId }) => eventId);
      expect(new Set(ids).size).toBe(ids.length);
      // The confirmed score never goes back.
      expect(scores[seat]).toEqual(scores[seat]!.toSorted((a, b) => a - b));
    }

    while (players[0].lobby().round) await wait(100);
    const results = players.map((player) => player.lobby().result);
    expect(results[0]).toEqual(results[1]);
    expect(results[0]!.score).toBeGreaterThan(0);
  },
);

/** One view fed by hand from a real match, without a network. */
function direct() {
  let now = 0;
  let shift = 0;
  const wire: ServerMessage[] = [];
  const match = new Match({ round: 1, level: 1, startsAt: 0, broadcast: (m) => wire.push(m) });
  const round = wire.shift() as unknown as Round;
  const asks: number[] = [];
  const view = createRoundView({
    round,
    seat: 0,
    serverNow: () => now + shift,
    now: () => now,
    sendShot: (seq, serverTime) =>
      match.shoot(0, { version: 1, type: 'fire', round: 1, seq, serverTime }, now),
    askForState: () => asks.push(now),
  });
  const give = (messages: ServerMessage[]) => {
    for (const m of messages) {
      if (m.type === 'snapshot' || m.type === 'delta' || m.type === 'event') view.receive(m);
    }
  };
  give(wire.splice(0));
  return {
    view,
    asks,
    give,
    match,
    /** Correct the estimate of the server's clock. */
    shiftClock: (ms: number) => (shift = ms),
    /** Run the server and return what it sent, for the test to deliver or not. */
    run(ms: number) {
      for (const end = now + ms; now < end;) {
        now += 10;
        match.advance(now);
      }
      return wire.splice(0);
    },
  };
}

it('ignores repeated and old updates without asking for the state', () => {
  const { view, run, give, asks } = direct();
  const messages = run(300);
  give(messages);
  const before = view.frame()!;
  give(messages);
  give([messages[0]!]);
  expect(view.frame()).toEqual(before);
  expect(asks).toEqual([]);
});

it('keeps fading a correction when the clock estimate moves back', () => {
  const { view, run, give, shiftClock } = direct();
  give(run(420));
  // Within the lead that the server accepts.
  shiftClock(90);
  expect(view.shoot()).toBe(true);
  // The server's answer replaces the early shot: a correction starts to fade here.
  for (let i = 0; i < 20 && view.frame()!.game.hooks[0].shots === 0; i++) give(run(10));
  expect(view.frame()!.game.hooks[0].shots).toBe(1);
  const before = view.frame()!.poses[0];
  shiftClock(0);
  const after = view.frame()!.poses[0];
  expect(Math.abs(after.length - before.length)).toBeLessThan(1);
  expect(Math.abs(after.angle - before.angle)).toBeLessThan(0.01);
});

it('asks for a lost state at most once every 300 ms', () => {
  const { give, run, asks } = direct();
  give(run(100));
  run(60);
  for (let i = 0; i < 20; i++) give(run(50));
  expect(asks.length).toBeGreaterThan(2);
  for (const [i, at] of asks.slice(1).entries()) expect(at - asks[i]!).toBeGreaterThanOrEqual(300);
});

it('shows points only after the server has confirmed them', () => {
  const { view, run, give, match } = direct();
  // A shot that catches something well before the round is over.
  give(run(420));
  view.shoot();
  let held: ServerMessage[] = [];
  while (!held.some((m) => m.type === 'event' && m.kind === 'score')) {
    give(held);
    held = run(50);
    expect(match.done).toBe(false);
  }
  expect(view.frame()!.game.score).toBeGreaterThan(0);
  expect(view.frame()!.score).toBe(0);
  give(held);
  expect(view.frame()!.score).toBeGreaterThan(0);
});
