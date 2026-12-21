import { describe, expect, it } from 'vitest';
import prototype from '../../../prototype/game.js';
import { advanceAiming, cast, fire, init } from '@tidehook/core';

const dt = 1 / 60;

it('creates an independent copy of the entire first level for each round', () => {
  const first = init();
  const second = init();
  expect(first).toStrictEqual(prototype.init());
  expect(first.items).toHaveLength(26);
  first.items[0]!.state = 'gone';
  first.hooks[1].shots++;
  expect(second).toStrictEqual(prototype.init());
});

it('matches both hooks and their predictions every frame of a full ready swing', () => {
  const game = init();
  const reference = prototype.init();
  for (let frame = 1; frame <= 216; frame++) {
    advanceAiming(game, dt);
    prototype.step(reference, dt);
    expect(game.t).toBe(reference.t);
    expect(game.time).toBe(60);
    expect(game.hooks).toStrictEqual(reference.hooks);
    for (const player of [0, 1] as const) {
      expect(cast(game, game.hooks[player])).toStrictEqual(
        prototype.cast(reference, reference.hooks[player]),
      );
    }
  }
  expect(game).toStrictEqual(reference);
});

it('locks the fired hook at its current phase and leaves its partner aiming', () => {
  const game = init();
  const reference = prototype.init();
  expect(fire(game, 0)).toBe(false);
  expect(game).toStrictEqual(reference);
  game.mode = reference.mode = 'play';
  // Change phase without ticking: fire must compute a fresh angle.
  game.hooks[0].p = reference.hooks[0]!.p = Math.asin(40 / 68);
  expect(fire(game, 0)).toBe(true);
  expect(fire(game, 0)).toBe(false);
  prototype.fire(reference, 0);
  prototype.fire(reference, 0);
  expect(game).toStrictEqual(reference);
  expect(game.hooks[0]).toMatchObject({ shots: 1, s: 'out' });

  const locked = { ...game.hooks[0] };
  advanceAiming(game, dt);
  prototype.step(reference, dt);
  // The prototype also extends the rope and counts down during play.
  expect(game.hooks[0]).toStrictEqual(locked);
  expect(game.hooks[1]).toStrictEqual(reference.hooks[1]);
  expect(fire(game, 1)).toBe(true);
  prototype.fire(reference, 1);
  expect(game.hooks[1]).toStrictEqual(reference.hooks[1]);
});

it('rejects late shots and stops the clock and swing when done', () => {
  const game = init();
  game.mode = 'closing';
  expect(fire(game, 0)).toBe(false);
  game.mode = 'done';
  advanceAiming(game, dt);
  expect(fire(game, 1)).toBe(false);
  expect(game).toStrictEqual({ ...prototype.init(), mode: 'done' });
});

describe('first contact', () => {
  it.each([
    [0, 40, 0],
    [1, -40, 0],
    [0, 66, 1],
    [1, -66, 1],
    [0, -66, -1],
    [1, 66, -1],
  ] as const)(
    'player %i at %i degrees finds id %i without changing state',
    (player, degrees, id) => {
      const game = init();
      const reference = prototype.init();
      const hook = game.hooks[player];
      const original = reference.hooks[player]!;
      hook.a = original.a = (degrees * Math.PI) / 180;
      const result = cast(game, hook);
      expect(result.id).toBe(id);
      expect(result).toStrictEqual(prototype.cast(reference, original));
      expect(game).toStrictEqual(reference);
    },
  );

  it('keeps the waiting heart available to the other player', () => {
    const game = init();
    const reference = prototype.init();
    game.items[0]!.state = reference.items[0]!.state = 'wait';
    game.hooks[1].a = reference.hooks[1]!.a = (-40 * Math.PI) / 180;
    const result = cast(game, game.hooks[1]);
    expect(result.id).toBe(0);
    expect(result).toStrictEqual(prototype.cast(reference, reference.hooks[1]));
    expect(game).toStrictEqual(reference);
  });

  it.each(['lift', 'pair', 'gone'] as const)('looks past a %s item to the next one', (state) => {
    const game = init();
    const reference = prototype.init();
    expect(cast(game, game.hooks[0]).id).toBe(3);
    game.items[3]!.state = reference.items[3]!.state = state;
    const result = cast(game, game.hooks[0]);
    expect(result.id).toBe(10);
    expect(result).toStrictEqual(prototype.cast(reference, reference.hooks[0]));
  });

  it('counts a tangent and breaks ties in original item order', () => {
    const game = init();
    const hook = game.hooks[0];
    const tangent = { ...game.items[3]!, id: 0, x: hook.x + 35, y: 300 };
    game.items = [tangent, { ...tangent, id: 1 }];
    expect(cast(game, hook)).toStrictEqual({ id: 0, dist: 158 });
    tangent.x += 0.001;
    expect(cast(game, hook)).toStrictEqual({ id: 1, dist: 158 });
  });

  it('keeps the floor on an exact tie and ignores items behind the pivot', () => {
    const game = init();
    const hook = game.hooks[0];
    const ore = { ...game.items[3]!, id: 0, x: hook.x, y: 693 };
    game.items = [ore, { ...ore, id: 1, y: 50 }];
    expect(cast(game, hook)).toStrictEqual({ id: -1, dist: 516 });
  });

  it('takes the nearest entry even when encountered last and stops at the floor', () => {
    const game = init();
    const hook = game.hooks[0];
    const ore = game.items[3]!;
    game.items = [
      { ...ore, id: 0, x: hook.x, y: 500 },
      { ...ore, id: 1, x: hook.x, y: 300 },
    ];
    expect(cast(game, hook)).toStrictEqual({ id: 1, dist: 123 });
    game.items = [];
    expect(cast(game, hook)).toStrictEqual({ id: -1, dist: 516 });
  });
});
