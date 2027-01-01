import {
  fire,
  getLevelInfo,
  initLevel,
  LOCAL_TICK_RATE,
  step,
  swingBy,
  type Game,
  type SwingSpeed,
} from '@tidehook/core';
import {
  VERSION,
  type ClientMessage,
  type ErrorReason,
  type ServerMessage,
} from '@tidehook/protocol';

type Shot = Extract<ClientMessage, { type: 'fire' }>;
type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
type Event = Of<'event'>;
type Delta = Of<'delta'>;
type Snapshot = Of<'snapshot'>;

/** A shot older than this no longer goes where the player aimed. */
const maxShotAgeMs = 500;
/** Room for the error of the client's clock estimate. */
const maxShotLeadMs = 100;
const ticksPerUpdate = 3; // 20 updates a second
/** How far back a late shot may be aimed. Measured in docs/latency-report.md (#64). */
const defaultMaxRewindMs = 100;

/** One round, run only by the server. Every message goes to both players. */
export class Match {
  readonly round: number;
  private readonly startsAt: number;
  private readonly speed: SwingSpeed = 1;
  private readonly levelId: number;
  private readonly game: Game;
  private readonly lastSeq: [number, number] = [0, 0];
  private readonly broadcast: (message: ServerMessage) => void;
  private readonly maxRewindTicks: number;
  private readonly startMessage: Of<'start'>;
  /** The tick at which each hook last started to swing. */
  private readonly aimingSince: [number, number] = [0, 0];
  private tick = 0;
  private events = 0;
  /** The state both players have, by field. Updates and resyncs are relative to it. */
  private shared = { tick: 0, fields: new Map<string, string>() };

  constructor(options: {
    round: number;
    level: number;
    startsAt: number;
    broadcast(message: ServerMessage): void;
    /**
     * A shot is aimed by where its own hook was when the player fired, at most this long ago.
     * Items, scores and the other hook are never rewound. Zero aims by the time of arrival.
     */
    maxRewindMs?: number;
  }) {
    this.round = options.round;
    this.levelId = options.level;
    this.startsAt = options.startsAt;
    this.broadcast = options.broadcast;
    this.maxRewindTicks = Math.floor(
      ((options.maxRewindMs ?? defaultMaxRewindMs) * LOCAL_TICK_RATE) / 1000,
    );
    this.game = initLevel(options.level);
    const { version: layout, medals } = getLevelInfo(options.level);
    const [left, right] = this.game.hooks;
    this.startMessage = {
      version: VERSION,
      type: 'start',
      round: this.round,
      level: this.levelId,
      layout,
      goal: medals.bronze,
      phases: [left.p, right.p],
      speed: this.speed,
      startsAt: this.startsAt,
    };
    this.broadcast(this.startMessage);
    this.game.mode = 'play';
    this.share();
    this.broadcast(this.snapshot());
  }

  /** Meaningful once the round is done. */
  get result() {
    const { score, jointLifts, paired } = this.game;
    return { level: this.levelId, score, jointLifts: jointLifts ?? Number(paired) };
  }

  get done() {
    return this.game.mode === 'done';
  }

  /** The last state sent to everyone, so that the next update applies to it. */
  snapshot(): Snapshot {
    const state = Object.fromEntries(
      [...this.shared.fields].map(([key, value]) => [key, JSON.parse(value) as unknown]),
    );
    return {
      version: VERSION,
      type: 'snapshot',
      round: this.round,
      tick: this.shared.tick,
      state: state as unknown as Snapshot['state'],
    };
  }

  /**
   * What a player needs to take the seat again. The new connection numbers its shots from one,
   * and nothing can arrive on the old one any more. Past events are not repeated.
   */
  rejoin(seat: 0 | 1): ServerMessage[] {
    this.lastSeq[seat] = 0;
    return [this.startMessage, this.snapshot()];
  }

  /**
   * Run every tick that is due. The count comes from the clock, not from how often this is called,
   * so a late or busy timer never slows the round down.
   */
  advance(now: number) {
    const due = this.tickAt(now);
    while (this.tick < due && !this.done) this.runTick();
    if (this.done) return;
    const period = (tick: number) => Math.floor(tick / ticksPerUpdate);
    if (period(this.tick) > period(this.shared.tick)) this.update();
  }

  /** Apply a shot to the tick that is about to run. The seat comes from the connection. */
  shoot(seat: 0 | 1, shot: Shot, now: number): ErrorReason | undefined {
    if (shot.round !== this.round || shot.seq <= this.lastSeq[seat]) return 'STALE_INPUT';
    this.lastSeq[seat] = shot.seq;
    if (now < this.startsAt) return 'INVALID_STATE';
    const age = now - shot.serverTime;
    if (age > maxShotAgeMs || age < -maxShotLeadMs) return 'STALE_INPUT';
    this.advance(now);
    if (this.done) return 'INVALID_STATE';
    this.rewindAim(seat, shot.serverTime);
    // Pressing while the hook is out is normal play and simply does nothing.
    if (fire(this.game, seat)) this.announce({ kind: 'fire', seat });
    return undefined;
  }

  /** The last tick that is complete at a server time. Clients show this one, too. */
  private tickAt(time: number) {
    return Math.floor(((time - this.startsAt) * LOCAL_TICK_RATE) / 1000);
  }

  private rewindAim(seat: 0 | 1, firedAt: number) {
    const hook = this.game.hooks[seat];
    if (this.game.mode !== 'play' || hook.s !== 'aim') return;
    const aimed = Math.max(
      this.tickAt(firedAt),
      this.tick - this.maxRewindTicks,
      this.aimingSince[seat],
    );
    const ticks = this.tick - aimed;
    if (ticks > 0) hook.p -= swingBy(ticks / LOCAL_TICK_RATE, this.speed);
  }

  private runTick() {
    const { game } = this;
    const hooks = game.hooks.map(({ id, hits, s }) => ({ id, hits, s }));
    const items = game.items.map(({ state }) => state);
    const { joint } = game;
    step(game, 1 / LOCAL_TICK_RATE, this.speed);
    this.tick++;

    for (const seat of [0, 1] as const) {
      const hook = game.hooks[seat];
      if (hook.s === 'aim' && hooks[seat]!.s !== 'aim') this.aimingSince[seat] = this.tick;
      if (hook.hits > hooks[seat]!.hits) this.announce({ kind: 'hit', seat, item: hook.id });
    }
    if (game.joint && !joint) this.announce({ kind: 'joint', item: game.joint.id });
    for (const { id, state } of game.items) {
      const before = items[id];
      // A rock broken by the drill also disappears, but straight from `free` and without points.
      if (state !== 'gone' || (before !== 'lift' && before !== 'pair')) continue;
      const seat = hooks[0]!.id === id ? 0 : 1;
      this.announce({ kind: 'score', item: id, ...(before === 'lift' && { seat }) });
    }
    if (this.done) {
      this.announce({ kind: 'end' });
      this.share();
      this.broadcast(this.snapshot());
    }
  }

  private announce(event: Pick<Event, 'kind' | 'seat' | 'item'>) {
    this.broadcast({
      version: VERSION,
      type: 'event',
      round: this.round,
      eventId: ++this.events,
      tick: this.tick,
      ...event,
    });
  }

  private update() {
    const from = this.shared.tick;
    const changes = this.share();
    this.broadcast({
      version: VERSION,
      type: 'delta',
      round: this.round,
      from,
      tick: this.tick,
      changes: changes as Delta['changes'],
    });
  }

  /** Record the current state as shared and return what changed. Null marks a removed field. */
  private share(): Record<string, unknown> {
    const previous = this.shared.fields;
    const fields = new Map(
      Object.entries(this.game).map(([key, value]) => [key, JSON.stringify(value)]),
    );
    const changes: Record<string, unknown> = {};
    for (const [key, value] of fields) {
      if (previous.get(key) !== value) changes[key] = JSON.parse(value);
    }
    for (const key of previous.keys()) if (!fields.has(key)) changes[key] = null;
    this.shared = { tick: this.tick, fields };
    return changes;
  }
}
