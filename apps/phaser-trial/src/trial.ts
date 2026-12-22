import { fire, init, step, type Game, type Hook, type ReplayV1 } from '@tidehook/core';

export const expected = { frames: 3974, score: 2990 };
export const rate = 60;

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
  elapsed = 0;
  intervals = 0;
  sampleMs = 0;
  private cursor = 0;
  private lastUpdate?: number;
  private lastRender?: number;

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
    delete this.lastUpdate;
    delete this.lastRender;
  }

  update(now: number) {
    if (this.contextLost || this.game.mode === 'done') return;
    if (this.game.mode === 'ready') this.game.mode = 'play';
    this.elapsed += now - (this.lastUpdate ?? now);
    this.lastUpdate = now;
    const target = Math.floor((this.elapsed * rate) / 1000);
    while (this.frame < target) {
      while (replay.inputs[this.cursor]?.frame === this.frame) {
        fire(this.game, replay.inputs[this.cursor++]!.player);
      }
      step(this.game, 1 / rate);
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
