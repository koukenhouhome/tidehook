import { angle, fire, LOCAL_TICK_RATE, step, type Game } from '@tidehook/core';
import type { ServerMessage } from '@tidehook/protocol';

type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
export type Round = Omit<Of<'start'>, 'type' | 'version'>;
export type News = Of<'event'>;
type Seat = 0 | 1;

/** Where a hook is drawn: radians from vertical and pixels from its pivot. */
export interface Pose {
  readonly angle: number;
  readonly length: number;
}
type Poses = readonly [Pose, Pose];

export interface Frame {
  /** The rules run forward to the present. Only for drawing: it can still turn out wrong. */
  readonly game: Readonly<Game>;
  readonly poses: Poses;
  /** Confirmed by the server, unlike the score inside `game`. */
  readonly score: number;
  readonly mode: Game['mode'];
  /** No news for half a second or more. */
  readonly lagging: boolean;
}

const pivotY = 142;
/** Without news, stop guessing after a second. */
const maxTicksAhead = LOCAL_TICK_RATE;
const laggingTicks = LOCAL_TICK_RATE / 2;
/** A correction fades by a factor of e in this time, so it is invisible after about 0.1 s. */
const fadeMs = 40;
const confirmWithinMs = 1000;
const askAgainMs = 300;

/** Where the heart is while both hooks lift it. */
export function jointLift({ joint, items, t }: Readonly<Game>) {
  const item = joint && items[joint.id];
  if (!item) return undefined;
  const progress = Math.min(1, (t - joint.start) / 1.35);
  return { x: item.x + (640 - item.x) * progress, y: item.y + (pivotY - item.y) * progress };
}

function poseOf(game: Readonly<Game>, seat: Seat): Pose {
  const hook = game.hooks[seat];
  const lift = hook.s === 'pair' ? jointLift(game) : undefined;
  if (lift) {
    const x = lift.x + (seat ? 16 : -16) - hook.x;
    const y = lift.y - pivotY;
    return { angle: Math.atan2(x, y), length: Math.hypot(x, y) };
  }
  // Before the first tick only the phase is set.
  return { angle: hook.s === 'aim' ? angle(hook.p) : hook.a, length: hook.d };
}

/**
 * One round as this player sees it. The server's states are the truth, but they are old when they
 * arrive, so the same rules run them forward to the present. The player's own shot flies at once
 * and is replaced by the server's as soon as that is known.
 */
export function createRoundView(options: {
  round: Round;
  seat: Seat;
  /** Estimated server time. It jumps when the estimate improves, so it only decides ticks. */
  serverNow(): number;
  /** The device's steady clock, for everything that lasts. */
  now(): number;
  sendShot(seq: number, serverTime: number): void;
  askForState(): void;
}) {
  const { round, seat, serverNow, now } = options;
  let truth: { tick: number; game: Game } | undefined;
  let ahead: { tick: number; game: Game } | undefined;
  let shot: { tick: number; game: Game; firedAt: number; shots: number } | undefined;
  let offsets: { at: number; poses: Poses } | undefined;
  let seq = 0;
  let askedAt = -Infinity;
  const seen = new Set<number>();
  let news: News[] = [];

  const tickNow = () =>
    Math.max(0, Math.floor(((serverNow() - round.startsAt) * LOCAL_TICK_RATE) / 1000));

  /** Bring the guesses up to now. They never run backwards when the clock estimate shifts. */
  function catchUp() {
    if (!truth || !ahead) return;
    const target = Math.min(tickNow(), truth.tick + maxTicksAhead);
    while (ahead.tick < target) {
      step(ahead.game, 1 / LOCAL_TICK_RATE, round.speed);
      ahead.tick++;
    }
    if (!shot) return;
    if (now() - shot.firedAt > confirmWithinMs || ahead.game.mode !== 'play') {
      change(() => (shot = undefined));
      return;
    }
    // Stop at the first contact. What it catches is for the server to say.
    while (shot.tick < target && shot.game.hooks[seat].s === 'out') {
      step(shot.game, 1 / LOCAL_TICK_RATE, round.speed);
      shot.tick++;
    }
  }

  function targets(): Poses | undefined {
    if (!ahead) return undefined;
    const source = (side: Seat) => (shot && side === seat ? shot.game : ahead!.game);
    return [poseOf(source(0), 0), poseOf(source(1), 1)];
  }

  function shown(): Poses | undefined {
    const poses = targets();
    if (!poses || !offsets) return poses;
    const left = Math.exp(-(now() - offsets.at) / fadeMs);
    const add = (side: Seat): Pose => ({
      angle: poses[side].angle + offsets!.poses[side].angle * left,
      length: poses[side].length + offsets!.poses[side].length * left,
    });
    return [add(0), add(1)];
  }

  /** Apply a change of the underlying state without letting the hooks jump on screen. */
  function change(apply: () => void) {
    const before = shown();
    apply();
    const after = targets();
    if (!before || !after) return;
    const difference = (side: Seat): Pose => ({
      angle: before[side].angle - after[side].angle,
      length: before[side].length - after[side].length,
    });
    offsets = { at: now(), poses: [difference(0), difference(1)] };
  }

  function accept(tick: number, game: Game) {
    catchUp();
    change(() => {
      truth = { tick, game };
      ahead = { tick, game: structuredClone(game) };
      if (shot && game.hooks[seat].shots > shot.shots) shot = undefined;
      catchUp();
    });
  }

  function ask() {
    if (now() - askedAt < askAgainMs) return;
    askedAt = now();
    options.askForState();
  }

  return {
    receive(message: Of<'snapshot'> | Of<'delta'> | Of<'event'>) {
      if (message.round !== round.round) return;
      switch (message.type) {
        case 'snapshot':
          if (truth && message.tick < truth.tick) return;
          return accept(message.tick, message.state as Game);
        case 'delta': {
          if (truth && message.tick <= truth.tick) return;
          if (!truth || message.from !== truth.tick) return ask();
          const game: Record<string, unknown> = { ...truth.game, ...message.changes };
          for (const key of Object.keys(game)) if (game[key] === null) delete game[key];
          return accept(message.tick, game as unknown as Game);
        }
        case 'event':
          if (seen.has(message.eventId)) return;
          seen.add(message.eventId);
          news.push(message);
      }
    },

    /** Fire the player's own hook. Returns whether there was anything to fire. */
    shoot(): boolean {
      catchUp();
      const serverTime = serverNow();
      if (!truth || !ahead || shot || serverTime < round.startsAt) return false;
      const game = structuredClone(ahead.game);
      const { shots } = truth.game.hooks[seat];
      if (!fire(game, seat)) return false;
      shot = { tick: ahead.tick, game, firedAt: now(), shots };
      options.sendShot(++seq, serverTime);
      return true;
    },

    /** The server turned the last shot down. */
    refuse() {
      if (shot) change(() => (shot = undefined));
    },

    frame(): Frame | undefined {
      catchUp();
      const poses = shown();
      if (!truth || !ahead || !poses) return undefined;
      return {
        game: ahead.game,
        poses,
        score: truth.game.score,
        mode: truth.game.mode,
        lagging: truth.game.mode !== 'done' && tickNow() - truth.tick >= laggingTicks,
      };
    },

    /** Events since the last call, each exactly once. */
    takeNews(): News[] {
      const taken = news;
      news = [];
      return taken;
    },
  };
}
export type RoundView = ReturnType<typeof createRoundView>;
