import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  cast,
  createLocalVoyage,
  fire,
  getLevelInfo,
  initLevel,
  LOCAL_TICK_RATE,
  playReplay,
  step,
} from '@tidehook/core';
import type { Game, Item, LocalRoundAction } from '@tidehook/core';

type Input = [frame: number, player: 0 | 1];
const fixtures: readonly Input[][] = JSON.parse(
  readFileSync(new URL('./fixtures/voyage-inputs.json', import.meta.url), 'utf8'),
);
const dt = 1 / LOCAL_TICK_RATE;

it.each(fixtures.map((inputs, index) => ({ inputs, levelId: index + 1 })))(
  'level $levelId has a valid layout and a gold replay',
  ({ inputs, levelId }) => {
    const { duration, medals } = getLevelInfo(levelId, 1);
    const game = initLevel(levelId, 1);
    expect(game.time).toBe(duration);
    expect(medals.bronze).toBeLessThan(medals.silver);
    expect(medals.silver).toBeLessThan(medals.gold);
    for (const [id, item] of game.items.entries()) {
      expect(item.id).toBe(id);
      expect(item.x - item.r).toBeGreaterThanOrEqual(12);
      expect(item.x + item.r).toBeLessThanOrEqual(1268);
      expect(item.y - item.r).toBeGreaterThan(142);
      expect(item.y + item.r).toBeLessThanOrEqual(658);
      for (const other of game.items.slice(0, id)) {
        expect(Math.hypot(item.x - other.x, item.y - other.y)).toBeGreaterThanOrEqual(
          item.r + other.r,
        );
      }
    }
    const replay = {
      version: 2,
      levelId,
      levelVersion: 1,
      readyFrames: 0,
      inputs: inputs.map(([frame, player]) => ({ frame, player })),
    } as const;
    expect(playReplay(replay).score).toBeGreaterThanOrEqual(medals.gold);
  },
);

it.each([3, 10] as const)(
  'plays the entire %i-level voyage and retries a failed round',
  (lastLevel) => {
    const voyage = createLocalVoyage(lastLevel);
    const start = [{ type: 'start' }] as const;
    voyage.advance(start);
    for (let frame = 1; frame < 3600; frame++) voyage.advance();
    expect(voyage.result?.medal).toBeNull();
    expect(voyage.results).toHaveLength(0);
    voyage.advance(start);
    expect(voyage.game.mode).toBe('ready');
    expect(voyage.levelId).toBe(1);

    for (let levelId = 1; levelId <= lastLevel; levelId++) {
      let next = 0;
      const inputs = fixtures[levelId - 1]!;
      for (let frame = 0; frame < 6000 && voyage.game.mode !== 'done'; frame++) {
        const actions: LocalRoundAction[] = frame === 0 ? [...start] : [];
        while (inputs[next]?.[0] === frame)
          actions.push({ type: 'fire', player: inputs[next++]![1] });
        voyage.advance(actions);
      }
      expect(voyage.result).toMatchObject({ levelId, medal: 'gold' });
      expect(voyage.results).toHaveLength(levelId);
      expect(voyage.finished).toBe(levelId === lastLevel);
      if (levelId === lastLevel) {
        expect(voyage.result?.jointLifts).toBe(2);
        voyage.advance(start);
        expect(voyage.finished).toBe(true);
      } else {
        voyage.advance(start);
        expect(voyage.levelId).toBe(levelId + 1);
        expect(voyage.game.mode).toBe('ready');
        expect(voyage.game.score).toBe(0);
        expect(voyage.game.ring).toBeUndefined();
        expect(voyage.game.drill).toBeUndefined();
      }
    }
  },
);

function aimAt(game: Game, player: 0 | 1, item: Item) {
  const hook = game.hooks[player];
  hook.a = Math.atan2(item.x - hook.x, item.y - 142);
  hook.p = Math.asin(hook.a / ((68 * Math.PI) / 180));
  expect(cast(game, hook).id).toBe(item.id);
  expect(fire(game, player)).toBe(true);
}

function tickUntil(game: Game, condition: () => boolean) {
  for (let i = 0; i < 600 && !condition(); i++) step(game, dt);
  expect(condition()).toBe(true);
}

it('opens both sides of level 2 and consumes the buckle on the next heart only', () => {
  const game = initLevel(2);
  game.mode = 'play';
  const heart = game.items.find(({ k }) => k === 'heart')!;
  const ring = game.items.find(({ k }) => k === 'ring')!;
  for (const player of [0, 1] as const) {
    const hook = game.hooks[player];
    hook.a = Math.atan2(heart.x - hook.x, heart.y - 142);
    const blocker = game.items[cast(game, hook).id]!;
    expect(blocker.k).toBe('rock');
    aimAt(game, player, blocker);
    tickUntil(game, () => blocker.state === 'gone');
  }
  aimAt(game, 0, ring);
  tickUntil(game, () => ring.state === 'gone');
  expect(game.ring).toBe(true);
  aimAt(game, 0, heart);
  tickUntil(game, () => heart.state === 'wait');
  expect(game.hooks[0].hold - game.t).toBeCloseTo(5);
  expect(game.ring).toBeUndefined();
  aimAt(game, 1, heart);
  tickUntil(game, () => heart.state === 'gone');
  expect(game.jointLifts).toBe(1);
  expect(game.score).toBe(580);
});

it('uses one drill charge to break a rock without banking it, then catches the next rock', () => {
  const game = initLevel(3);
  game.mode = 'play';
  game.drill = true;
  const first: Item = { id: 0, k: 'rock', x: 320, y: 272, r: 30, state: 'free' };
  const second: Item = { ...first, id: 1, y: 405 };
  game.items = [first, second];
  aimAt(game, 0, first);
  tickUntil(game, () => first.state === 'gone');
  expect(game.hooks[0].s).toBe('out');
  expect(game.score).toBe(0);
  expect(game.drill).toBeUndefined();
  tickUntil(game, () => second.state === 'gone');
  expect(game.score).toBe(10);
});

it.each([
  [0.8, 270],
  [1, 216],
  [1.2, 180],
] as const)('previews a complete swing at %sx in %i ticks', (speed, ticks) => {
  const voyage = createLocalVoyage();
  voyage.setSwingSpeed(speed);
  const phases = voyage.game.hooks.map((h) => h.p);
  for (let i = 0; i < ticks; i++) voyage.advance();
  for (const [index, hook] of voyage.game.hooks.entries())
    expect(hook.p - phases[index]!).toBeCloseTo(2 * Math.PI, 10);
});

it('locks the multiplier until retry and preserves real time and retrieval', () => {
  const slow = createLocalVoyage(3, 0.8);
  const normal = createLocalVoyage();
  const commands = [{ type: 'start' }, { type: 'fire', player: 0 }] as const;
  slow.advance(commands);
  normal.advance(commands);
  slow.setSwingSpeed(1.2);
  expect(slow.swingSpeed).toBe(0.8);
  for (let i = 0; i < 3600; i++) {
    if (normal.game.hooks[0].s !== 'aim') expect(slow.game.hooks[0]).toEqual(normal.game.hooks[0]);
    slow.advance();
    normal.advance();
  }
  expect(slow.result).toEqual(normal.result);
  expect(slow.game.time).toBe(0);
  slow.advance([{ type: 'start' }]);
  expect(slow.swingSpeed).toBe(1.2);
  expect(slow.game.mode).toBe('ready');
});
it('applies pending speed on the next level', () => {
  const voyage = createLocalVoyage();
  voyage.game.mode = 'done';
  voyage.game.score = voyage.goal;
  voyage.setSwingSpeed(0.8);
  voyage.advance([{ type: 'start' }]);
  expect(voyage.levelId).toBe(2);
  expect(voyage.swingSpeed).toBe(0.8);
});
