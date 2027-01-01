import assert from 'node:assert/strict';
import { beforeEach, describe, expect, it } from 'vitest';
import { cast, fire, initLevel, playReplay, step, type ReplayV2 } from '@tidehook/core';
import { decodeServer, type ClientMessage, type ServerMessage } from '@tidehook/protocol';
import { COUNTDOWN_MS, Lobby, Match } from '../src/index.ts';

const version = 1;
const frameMs = 1000 / 60;
type Input = ReplayV2['inputs'][number];
type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

/** Park and Miller's generator, as in the core differential test. */
function randomFrom(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

let time: number;
beforeEach(() => {
  time = 5000;
});

function play() {
  const lobby = new Lobby(() => time);
  // Both players get most messages, so check each wire once.
  let checked = { wire: '', message: undefined as ServerMessage | undefined };
  const players = [0, 1].map(() => {
    const inbox: ServerMessage[] = [];
    const session = lobby.connect('test', {
      send(message) {
        const wire = JSON.stringify(message);
        // What the client decodes, so that a field the protocol refuses cannot slip through.
        if (checked.wire !== wire) {
          const decoded = decodeServer(wire);
          assert.ok(decoded.ok, wire);
          checked = { wire, message: decoded.message };
        }
        inbox.push(checked.message!);
      },
      close() {},
    });
    return {
      inbox,
      session,
      say: (message: ClientMessage) => session.receive(JSON.stringify(message)),
      all: <T extends ServerMessage['type']>(type: T) =>
        inbox.filter((message): message is Of<T> => message.type === type),
    };
  }) as [Player, Player];
  const [host, guest] = players;
  host.say({ version, type: 'create' });
  guest.say({ version, type: 'join', code: host.all('seat')[0]!.code });
  const ready = () =>
    players.forEach((player) => player.say({ version, type: 'ready', ready: true }));
  ready();
  const { startsAt } = host.all('start')[0]!;
  const seqs = [0, 0];
  return {
    lobby,
    host,
    guest,
    players,
    startsAt,
    ready,
    /** Move to somewhere inside a frame, given as a fraction of it. */
    at(frame: number, fraction = 0.5) {
      time = startsAt + (frame + fraction) * frameMs;
    },
    shoot(seat: 0 | 1, patch = {}) {
      players[seat].say({
        version,
        type: 'fire',
        round: 1,
        seq: ++seqs[seat]!,
        serverTime: time,
        ...patch,
      });
    },
    /** Run to the end in steps of 1 to 40 ms, as an unreliable timer would. */
    finish(random: () => number) {
      while (!host.all('event').some(({ kind }) => kind === 'end')) {
        time += 1 + random() * 39;
        lobby.advance();
      }
    },
  };
}
interface Player {
  inbox: ServerMessage[];
  session: ReturnType<Lobby['connect']>;
  say(message: ClientMessage): void;
  all<T extends ServerMessage['type']>(type: T): Of<T>[];
}

/** Rebuild every state a client would see from the snapshot and the updates that follow it. */
function rebuild(inbox: ServerMessage[]) {
  const states = new Map<number, Record<string, unknown>>();
  let tick = -1;
  let state: Record<string, unknown> = {};
  for (const message of inbox) {
    if (message.type === 'snapshot') state = { ...message.state };
    else if (message.type === 'delta') {
      assert.equal(message.from, tick);
      state = { ...state, ...message.changes };
      for (const key of Object.keys(state)) if (state[key] === null) delete state[key];
    } else continue;
    tick = message.tick;
    states.set(tick, state);
  }
  return states;
}

// From the design document, section 3.3, rather than from the rules package.
const points = { ore: 80, gold: 160, gem: 200, rock: 10, heart: 260, clock: 0, lens: 0, boost: 0 };
const kinds = initLevel(1).items.map(({ k }) => k as keyof typeof points);

/** Play the inputs through the server and compare every shared state with the core replay. */
function compare(inputs: Input[], random: () => number) {
  const match = play();
  for (const { frame, player } of inputs) {
    const target = match.startsAt + (frame + 0.05 + random() * 0.9) * frameMs;
    while (time + 40 < target) {
      time += 1 + random() * 39;
      match.lobby.advance();
    }
    // Two inputs can share a frame, in this order.
    time = Math.max(time, target);
    match.shoot(player);
  }
  match.finish(random);

  const { inbox } = match.host;
  const states = rebuild(inbox);
  assert.ok(states.size > 1000);
  let last = 0;
  const replay: ReplayV2 = { version: 2, levelId: 1, levelVersion: 1, readyFrames: 0, inputs };
  const final = playReplay(replay, (game, frame) => {
    last = frame + 1;
    const state = states.get(last);
    if (state) assert.deepEqual(state, JSON.parse(JSON.stringify(game)), 'tick ' + last);
  });
  assert.deepEqual(states.get(last), JSON.parse(JSON.stringify(final)));

  const events = match.host.all('event');
  assert.deepEqual(
    events.map(({ eventId }) => eventId),
    events.map((_, index) => index + 1),
  );
  assert.deepEqual(match.guest.all('event'), events);
  const scores = events.filter(({ kind }) => kind === 'score');
  assert.equal(new Set(scores.map(({ item }) => item)).size, scores.length);
  const total = scores.reduce(
    (sum, { item, seat }) => sum + (seat === undefined ? 560 : points[kinds[item!]!]),
    0,
  );
  assert.equal(total, final.score);
  assert.deepEqual(
    [0, 1].map((seat) => events.filter((e) => e.kind === 'fire' && e.seat === seat).length),
    final.hooks.map(({ shots }) => shots),
  );
  assert.deepEqual(
    [0, 1].map((seat) => events.filter((e) => e.kind === 'hit' && e.seat === seat).length),
    final.hooks.map(({ hits }) => hits),
  );
  return { events, final };
}

const seeds = Array.from({ length: 100 }, (_, index) => 12345 + 104729 * index);

describe('the server round', () => {
  it.each(seeds)('counts a contested item once, seed %i', (seed) => {
    const random = randomFrom(seed);
    let inputs: Input[] = [];
    let contested = 0;
    // Look ahead with the rules for moments when both hooks aim at the same item. Stray shots can
    // take all of those items first, so draw again until at least one contest happens.
    while (contested === 0) {
      inputs = [];
      const game = initLevel(1);
      game.mode = 'play';
      for (let frame = 0; game.mode === 'play'; frame++) {
        const [left, right] = game.hooks;
        const target = cast(game, left).id;
        const same =
          left.s === 'aim' && right.s === 'aim' && target !== -1 && target === cast(game, right).id;
        const players: (0 | 1)[] = [];
        if (same && (contested === 0 || random() < 0.3)) {
          contested++;
          players.push(0, 1);
        } else if (random() < 0.004) players.push(random() < 0.5 ? 0 : 1);
        for (const player of players) {
          inputs.push({ frame, player });
          fire(game, player);
        }
        step(game, 1 / 60);
      }
    }
    compare(inputs, random);
  });

  it.each(seeds)('finishes what is on the hooks when time runs out, seed %i', (seed) => {
    const random = randomFrom(seed);
    let inputs: Input[] = [];
    let bell = 0;
    // Draw late shots until a hook still carries something when the time is up.
    while (!bell) {
      inputs = ([0, 1] as const)
        .map((player) => ({ frame: 3599 - Math.floor(random() * 120), player }))
        .sort((a, b) => a.frame - b.frame);
      let closing = false;
      const replay = { version: 2, levelId: 1, levelVersion: 1, readyFrames: 0, inputs } as const;
      playReplay(replay, ({ mode, hooks }, frame) => {
        if (closing || mode !== 'closing') return;
        closing = true;
        if (hooks.some(({ id }) => id !== -1)) bell = frame + 1;
      });
    }
    const { events } = compare(inputs, random);
    expect(events.some(({ kind, tick }) => kind === 'score' && tick > bell)).toBe(true);
    expect(events.at(-1)).toMatchObject({ kind: 'end' });
  });
});

it('keeps the pace after a stall and sends one update for it', () => {
  const match = play();
  match.at(0);
  match.lobby.advance();
  const before = match.host.inbox.length;
  match.at(600);
  match.lobby.advance();
  expect(match.host.inbox.slice(before)).toEqual([
    expect.objectContaining({ type: 'delta', from: 0, tick: 600 }),
  ]);
});

it.each([
  ['a repeated number', { seq: 1 }, 'STALE_INPUT'],
  ['another round', { round: 2 }, 'STALE_INPUT'],
  ['a shot from too long ago', { serverTime: 0 }, 'STALE_INPUT'],
  ['a shot from the future', { serverTime: 1e9 }, 'STALE_INPUT'],
  ['a claimed seat', { seat: 0 }, 'INVALID_MESSAGE'],
  ['a claimed hit', { item: 0 }, 'INVALID_MESSAGE'],
  ['a claimed score', { score: 560 }, 'INVALID_MESSAGE'],
])('refuses %s without touching the round', (_, patch, reason) => {
  const match = play();
  match.at(10);
  match.shoot(1);
  match.at(200);
  match.lobby.advance();
  const shots = () => match.host.all('event').filter(({ kind }) => kind === 'fire');
  expect(shots()).toHaveLength(1);
  match.shoot(1, patch);
  expect(match.guest.all('error').at(-1)).toMatchObject({ reason });
  expect(shots()).toHaveLength(1);
});

it('accepts shots at the edges of the time window', () => {
  const match = play();
  match.at(100);
  match.shoot(0, { serverTime: time - 500 });
  match.shoot(1, { serverTime: time + 100 });
  expect(match.host.all('event').map(({ kind, seat }) => [kind, seat])).toEqual([
    ['fire', 0],
    ['fire', 1],
  ]);
  expect(match.host.all('error')).toEqual([]);
});

it('ignores a press while the hook is out and refuses one before the start', () => {
  const match = play();
  match.shoot(0);
  expect(match.host.all('error')).toHaveLength(1);
  match.at(5);
  match.shoot(0);
  match.shoot(0);
  expect(match.host.all('event')).toHaveLength(1);
  expect(match.host.all('error')).toHaveLength(1);
});

it('gives a resync that the next update continues from', () => {
  const match = play();
  match.at(100);
  match.lobby.advance();
  // A shot after the last update must not leak into the snapshot.
  match.shoot(0);
  match.guest.inbox.length = 0;
  match.guest.say({ version, type: 'resync', round: 1 });
  match.at(110);
  match.lobby.advance();
  const states = rebuild(match.guest.inbox);
  expect([...states.keys()]).toEqual([99, 108].map(() => expect.any(Number)));
  const expected = rebuild(match.host.inbox);
  const last = [...states.keys()].at(-1)!;
  expect(states.get(last)).toEqual(expected.get(last));
  match.guest.say({ version, type: 'resync', round: 7 });
  expect(match.guest.all('error').at(-1)).toMatchObject({ reason: 'STALE_INPUT' });
});

it('answers a burst of resync requests once, then again later', () => {
  const match = play();
  match.at(100);
  match.lobby.advance();
  const answers = () => match.guest.all('snapshot').length;
  const before = answers();
  const ask = () => match.guest.say({ version, type: 'resync', round: 1 });
  for (let i = 0; i < 20; i++) ask();
  expect(answers()).toBe(before + 1);
  time += 250;
  ask();
  expect(answers()).toBe(before + 2);
});

it('returns both players to the lobby after the result, even if a shot ends the round', () => {
  const match = play();
  match.at(4000);
  match.shoot(0);
  expect(match.host.all('error').at(-1)).toMatchObject({ reason: 'INVALID_STATE' });
  match.lobby.advance();
  for (const player of match.players) {
    expect(player.inbox.at(-1)).toMatchObject({ type: 'lobby', ready: [false, false] });
    expect(player.all('snapshot').at(-1)).toMatchObject({ state: { mode: 'done', time: 0 } });
  }
  match.guest.say({ version, type: 'resync', round: 1 });
  expect(match.guest.inbox.at(-1)).toMatchObject({ type: 'snapshot', state: { mode: 'done' } });
  match.ready();
  expect(match.host.all('start').map(({ round }) => round)).toEqual([1, 2]);
  expect(match.host.all('start')[1]!.startsAt).toBe(time + COUNTDOWN_MS);
});

it('stops the round when a player leaves', () => {
  const match = play();
  match.at(30);
  match.guest.say({ version, type: 'leave' });
  const count = match.host.inbox.length;
  match.at(300);
  match.lobby.advance();
  match.shoot(0);
  expect(match.host.inbox.slice(count)).toEqual([
    expect.objectContaining({ type: 'error', reason: 'INVALID_STATE' }),
  ]);
});

describe('the rewind of a late shot', () => {
  /** The angle at which a shot flies when it arrives this late. */
  function angleOf(age: number, maxRewindMs?: number, at = 1000) {
    const wire: ServerMessage[] = [];
    const match = new Match({
      round: 1,
      level: 1,
      startsAt: 0,
      broadcast: (message) => wire.push(message),
      ...(maxRewindMs !== undefined && { maxRewindMs }),
    });
    const now = at + 0.5;
    match.advance(now);
    match.shoot(0, { version, type: 'fire', round: 1, seq: 1, serverTime: now - age }, now);
    match.advance(now + 50);
    const update = wire.findLast((message) => message.type === 'delta')!;
    return update.changes.hooks![0].a;
  }

  it('reaches back 100 ms by default and can be switched off', () => {
    expect(angleOf(300)).toBe(angleOf(300, 100));
    expect(angleOf(90)).not.toBe(angleOf(90, 0));
    expect(angleOf(90, 0)).toBe(angleOf(0, 0));
  });

  it('aims where the hook was, up to the limit', () => {
    // Six ticks are 100 ms, so a shot that is 50 ms old was aimed three ticks earlier.
    expect(angleOf(50, 100)).toBeCloseTo(angleOf(0, 0, 950), 10);
    expect(angleOf(100, 100)).toBeCloseTo(angleOf(0, 0, 900), 10);
    expect(angleOf(300, 100)).toBe(angleOf(100, 100));
  });

  it('aims by the very tick that was on the screen, whatever the fraction', () => {
    // Drawn from tick 60 at 1,015 ms, received in tick 64 at 1,068 ms: 53 ms, but four ticks.
    for (const pressed of [1001, 1008, 1015]) {
      for (const received of [1034, 1049, 1068, 1083]) {
        expect(angleOf(received - pressed, 100, received)).toBeCloseTo(angleOf(0, 0, 1005), 10);
      }
    }
  });

  it('never aims from before the hook started to swing, or from the future', () => {
    expect(angleOf(100, 100, 50)).toBe(angleOf(50, 100, 50));
    expect(angleOf(-50, 100)).toBe(angleOf(0, 100));
  });
});
