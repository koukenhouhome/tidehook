import { expect, it } from 'vitest';
import { init, playReplay, step, stepLocalRound, type LocalRoundAction } from '@tidehook/core';
import prototype from '../../../prototype/game.js';

const start = { type: 'start' } as const;
const left = { type: 'fire', player: 0 } as const;
const right = { type: 'fire', player: 1 } as const;

it('rejects shots while ready and preserves the prepared swing when starting', () => {
  const game = init();
  const reference = prototype.init();
  expect(stepLocalRound(game, [left, right])).toBe(game);
  prototype.step(reference, 1 / 60);
  expect(game).toStrictEqual(reference);
  expect(game.time).toBe(60);
  expect(game.hooks.map((hook) => hook.shots)).toEqual([0, 0]);

  stepLocalRound(game, [start, left]);
  reference.mode = 'play';
  prototype.fire(reference, 0);
  prototype.step(reference, 1 / 60);
  expect(game).toStrictEqual(reference);
});

it('fires both hooks in one tick and preserves the active game on repeated starts', () => {
  const game = stepLocalRound(init(), [start, left, right]);
  expect(game.hooks.map((hook) => hook.shots)).toEqual([1, 1]);
  expect(stepLocalRound(game, [start, left, right])).toBe(game);
  expect(game.hooks.map((hook) => hook.shots)).toEqual([1, 1]);
  expect(game.t).toBe(2 / 60);
});

it('ignores start and fire while settling a pending delivery', () => {
  const game = stepLocalRound(init(), [start, left]);
  game.time = 1 / 60;
  stepLocalRound(game);
  expect(game.mode).toBe('closing');

  const reference = structuredClone(game);
  step(reference, 1 / 60);
  expect(stepLocalRound(game, [start, left, right])).toBe(game);
  expect(game).toStrictEqual(reference);
});

it('freezes the settled game until restart, which creates a fresh round', () => {
  const inputs = Array.from({ length: 200 }, (_, i) => ({ frame: i * 43, player: 0 as const }));
  const game = playReplay({ version: 1, readyFrames: 0, inputs });
  const settled = structuredClone(game);
  expect(settled.score).toBeGreaterThan(0);
  expect(stepLocalRound(game, [left, right])).toStrictEqual(settled);

  const next = stepLocalRound(game, [start]);
  const reference = prototype.init();
  reference.mode = 'play';
  prototype.step(reference, 1 / 60);
  expect(next).not.toBe(game);
  expect(next).toStrictEqual(reference);
  expect(game).toStrictEqual(settled);
});

it('matches fixed replay inputs through settlement, including the ready frames', () => {
  let game = init();
  const inputs: { frame: number; player: 0 | 1 }[] = [];
  for (let frame = 0; frame < 4500; frame++) {
    if (frame % 43 === 0) inputs.push({ frame, player: 0 });
    if (frame % 61 === 0) inputs.push({ frame, player: 1 });
  }
  let cursor = 0;
  const final = playReplay({ version: 1, readyFrames: 36, inputs }, (expected, frame) => {
    const actions: LocalRoundAction[] = [];
    if (frame === 0) actions.push(start);
    while (inputs[cursor]?.frame === frame) {
      actions.push({ type: 'fire', player: inputs[cursor]!.player });
      cursor++;
    }
    game = stepLocalRound(game, actions);
    expect(game, `frame ${frame}`).toStrictEqual(expected);
  });
  expect(game.mode).toBe('done');
  expect(game).toStrictEqual(final);
});
