import {
  createFixedStepClock,
  fire,
  init,
  LOCAL_TICK_RATE,
  step,
  type Game,
  type Hook,
  type ReplayV1,
} from '@tidehook/core';

export const expected = { frames: 3974, score: 2990 };

// Same two players as the full-round regression test in @tidehook/core.
const inputs: ReplayV1['inputs'][number][] = [];
for (let frame = 0; frame < 4500; frame++) {
  if (frame % 43 === 0) inputs.push({ frame, player: 0 });
  if (frame % 61 === 0) inputs.push({ frame, player: 1 });
}
export const replay: ReplayV1 = { version: 1, readyFrames: 0, inputs };

// A waiting hook touches the edge of the heart. Its center is still stationary.
export function carriesItem(hook: Hook) {
  return hook.id !== -1 && (hook.s === 'back' || hook.s === 'pair');
}

export class Trial {
  contextLost = false;

  setContextLost(lost: boolean) {
    this.contextLost = lost;
    this.suspend();
  }

  game: Game = init();
  frame = 0;
  intervals = 0;
  sampleMs = 0;
  private cursor = 0;
  private readonly clock = createFixedStepClock();
  private lastRender?: number;

  get elapsed() {
    return this.clock.elapsedMs;
  }

  get fps() {
    return this.sampleMs ? (1000 * this.intervals) / this.sampleMs : 0;
  }

  get matches() {
    return (
      this.game.mode === 'done' &&
      this.frame === expected.frames &&
      this.game.score === expected.score
    );
  }

  // Drop the interval spanning a pause, but retain completed samples.
  suspend() {
    this.clock.suspend();
    delete this.lastRender;
  }

  update(now: number) {
    if (this.contextLost || this.game.mode === 'done') return;
    const target = this.clock.update(now);
    if (this.game.mode === 'ready') this.game.mode = 'play';
    while (this.frame < target) {
      while (replay.inputs[this.cursor]?.frame === this.frame) {
        fire(this.game, replay.inputs[this.cursor++]!.player);
      }
      step(this.game, 1 / LOCAL_TICK_RATE);
      this.frame++;
      if (this.finished()) break;
    }
  }

  private finished() {
    return this.game.mode === 'done';
  }

  // Only POST_RENDER events count. A single render may cover several simulation ticks.
  rendered(now: number) {
    if (this.contextLost) return;
    if (this.lastRender !== undefined && now > this.lastRender) {
      this.intervals++;
      this.sampleMs += now - this.lastRender;
    }
    this.lastRender = now;
  }
}
