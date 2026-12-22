import { expect, it } from 'vitest';
import { getFirstRoundResult, init, stepLocalRound } from '@tidehook/core';

it('waits for a pending solo delivery before reporting the final score', () => {
  const game = init();
  expect(getFirstRoundResult(game)).toBeUndefined();
  game.hooks[0].p = Math.asin(40 / 68);
  game.time = 0.65;
  stepLocalRound(game, [{ type: 'start' }, { type: 'fire', player: 0 }]);
  expect(getFirstRoundResult(game)).toBeUndefined();

  for (let frame = 0; frame < 40; frame++) stepLocalRound(game);
  expect(game.mode).toBe('closing');
  expect(getFirstRoundResult(game)).toBeUndefined();
  for (let frame = 0; frame < 500; frame++) stepLocalRound(game);

  expect(getFirstRoundResult(game)).toStrictEqual({
    score: 260,
    goal: 2200,
    medal: null,
    jointLifts: 0,
    players: [
      { shots: 1, hits: 1 },
      { shots: 0, hits: 0 },
    ],
  });
});

it.each([
  [2199, null],
  [2200, 'bronze'],
  [2499, 'bronze'],
  [2500, 'silver'],
  [2799, 'silver'],
  [2800, 'gold'],
] as const)('awards %i points the %s medal', (score, medal) => {
  const game = { ...init(), score, mode: 'done' } as const;
  expect(getFirstRoundResult(game)?.medal).toBe(medal);
});

it('snapshots one joint lift and both players in order before a restart', () => {
  const game = init();
  game.hooks[0].p = Math.asin(40 / 68);
  game.hooks[1].p = Math.asin(-40 / 68);
  game.time = 0.8;
  stepLocalRound(game, [
    { type: 'start' },
    { type: 'fire', player: 0 },
    { type: 'fire', player: 1 },
  ]);
  for (let frame = 0; frame < 200; frame++) stepLocalRound(game);

  const before = structuredClone(game);
  const result = getFirstRoundResult(game);
  expect(game).toStrictEqual(before);
  const next = stepLocalRound(game, [{ type: 'start' }]);
  expect(getFirstRoundResult(next)).toBeUndefined();

  // The summary contains copies of the player stats, not references to live hooks.
  game.hooks[0].shots++;
  expect(result).toStrictEqual({
    score: 560,
    goal: 2200,
    medal: null,
    jointLifts: 1,
    players: [
      { shots: 1, hits: 1 },
      { shots: 1, hits: 1 },
    ],
  });
});
