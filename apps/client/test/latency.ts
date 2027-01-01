import { cast } from '@tidehook/core';
import type { ServerMessage } from '@tidehook/protocol';
import { Match } from '@tidehook/server';
import { createRoundView, type Round, type RoundView } from '../src/round-view.ts';
import { createServerClock } from '../src/server-clock.ts';

export interface Conditions {
  /** Round trip in milliseconds, without jitter. */
  readonly trip: number;
  /** Up to this much is added to every round trip, half in each direction. */
  readonly jitter: number;
  readonly maxRewindMs: number;
  readonly rounds: number;
}

export interface Shot {
  /** Item the hook pointed at on the player's screen, or -1. */
  readonly aimed: number;
  /** Item the server's hook caught first, or -1. */
  caught: number;
  readonly angle: number;
  serverAngle?: number;
  outcome: 'sent' | 'flown' | 'refused' | 'ignored';
}

/** Park and Miller's generator, as in the other tests. */
function randomFrom(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** Play one round in simulated time with the real server round and the real client prediction. */
function playRound({ trip, jitter, maxRewindMs }: Conditions, seed: number): Shot[] {
  const random = randomFrom(seed);
  const oneWay = () => (trip + random() * jitter) / 2;
  const queue: { at: number; run(): void }[] = [];
  let time = 0;
  const at = (when: number, run: () => void) => {
    let i = queue.length;
    while (i > 0 && queue[i - 1]!.at > when) i--;
    queue.splice(i, 0, { at: when, run });
  };
  /** One direction of a connection: delayed, but in order. */
  const pipe = () => {
    let last = 0;
    return (run: () => void) => {
      last = Math.max(last, time + oneWay());
      at(last, run);
    };
  };

  const shots: Shot[] = [];
  const players = ([0, 1] as const).map((seat) => {
    const clock = createServerClock(() => time);
    const probe = (left: number) => {
      const sentAt = time;
      up(() => {
        const serverTime = time;
        down(() => {
          clock.add(sentAt, serverTime);
          if (left > 1) probe(left - 1);
        });
      });
    };
    const up = pipe();
    const down = pipe();
    probe(8);
    return {
      seat,
      clock,
      up,
      down,
      view: undefined as RoundView | undefined,
      waiting: [] as Shot[],
      flying: undefined as Shot | undefined,
    };
  });

  let match: Match | undefined;
  const broadcast = (message: ServerMessage) => {
    if (message.type === 'event' && message.seat !== undefined) {
      const player = players[message.seat]!;
      if (message.kind === 'fire') {
        player.flying = player.waiting[0]!;
        player.flying.outcome = 'flown';
      } else if (message.kind === 'hit' && player.flying?.caught === -1) {
        player.flying.caught = message.item!;
      }
    }
    if (message.type === 'delta' && message.changes.hooks) {
      for (const { seat, flying } of players) {
        if (flying) flying.serverAngle ??= message.changes.hooks[seat].a;
      }
    }
    for (const player of players) {
      player.down(() => {
        if (message.type === 'start') player.view = viewOf(player, message);
        else if (message.type === 'snapshot' || message.type === 'delta')
          player.view!.receive(message);
      });
    }
  };
  const viewOf = (player: (typeof players)[number], round: Round) =>
    createRoundView({
      round,
      seat: player.seat,
      serverNow: () => player.clock.serverNow(),
      now: () => time,
      askForState: () => {
        throw Error('An ordered connection must never lose an update');
      },
      sendShot: (seq, serverTime) =>
        player.up(() => {
          const refusal = match!.shoot(
            player.seat,
            { version: 1, type: 'fire', round: 1, seq, serverTime },
            time,
          );
          const shot = player.waiting.shift()!;
          // The event, if any, was handled while the server took the shot.
          if (shot.outcome === 'sent') shot.outcome = refusal ? 'refused' : 'ignored';
          if (refusal) player.down(() => player.view!.refuse());
        }),
    });

  const startsAt = 10_000;
  at(7000, () => {
    match = new Match({ round: 1, level: 1, startsAt, broadcast, maxRewindMs });
    const pump = () => {
      match!.advance(time);
      if (!match!.done) at(time + 16, pump);
    };
    pump();
  });
  for (const player of players) {
    const press = () => {
      if (match!.done) return;
      const { view, seat } = player;
      const frame = view!.frame()!;
      const hook = frame.game.hooks[seat];
      const shot: Shot = {
        aimed: cast(frame.game, hook).id,
        caught: -1,
        angle: hook.a,
        outcome: 'sent',
      };
      player.waiting.push(shot);
      if (view!.shoot()) shots.push(shot);
      else player.waiting.pop();
      at(time + 100 + random() * 700, press);
    };
    at(startsAt + 300 + random() * 700, press);
  }
  while (queue.length) {
    const next = queue.shift()!;
    time = next.at;
    next.run();
  }
  return shots;
}

const percent = (part: number, whole: number) => Math.round((1000 * part) / whole) / 10;
function quantile(sorted: readonly number[], q: number) {
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! * 10) / 10;
}

export function measure(conditions: Conditions) {
  const shots = Array.from({ length: conditions.rounds }, (_, i) =>
    playRound(conditions, 12345 + 104729 * i),
  ).flat();
  const flown = shots.filter(({ outcome }) => outcome === 'flown');
  // How far apart the two aims are at 400 px from the winch, a typical distance to an item.
  const offs = flown
    .filter(({ serverAngle }) => serverAngle !== undefined)
    .map(({ angle, serverAngle }) => Math.abs(Math.sin(angle - serverAngle!)) * 400)
    .sort((a, b) => a - b);
  const aimed = flown.filter(({ aimed }) => aimed !== -1);
  return {
    trip: conditions.trip,
    rewind: conditions.maxRewindMs,
    shots: shots.length,
    flown: flown.length,
    refused: shots.filter(({ outcome }) => outcome === 'refused').length,
    ignored: shots.filter(({ outcome }) => outcome === 'ignored').length,
    sameFirstHit: percent(
      flown.filter(({ aimed, caught }) => aimed === caught).length,
      flown.length,
    ),
    aimedItemCaught: percent(
      aimed.filter(({ aimed, caught }) => aimed === caught).length,
      aimed.length,
    ),
    offsetMedian: quantile(offs, 0.5),
    offsetP90: quantile(offs, 0.9),
  };
}
