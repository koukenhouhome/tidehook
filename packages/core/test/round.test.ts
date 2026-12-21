import { describe, expect, it } from 'vitest';
import prototype from '../../../prototype/game.js';
import { fire, goal, init, step } from '@tidehook/core';

const dt = 1 / 60;

function scenario(time = 60) {
  const game = init();
  const reference = prototype.init();
  game.mode = reference.mode = 'play';
  game.time = reference.time = time;
  let frame = 0;

  function aim(player: 0 | 1, degrees: number) {
    game.hooks[player].p = reference.hooks[player]!.p = Math.asin(degrees / 68);
    for (const accepted of [true, false]) {
      expect(fire(game, player)).toBe(accepted);
      expect(prototype.fire(reference, player)).toBe(accepted);
    }
    expect(game).toStrictEqual(reference);
  }

  function run(frames: number) {
    for (let i = 0; i < frames; i++) {
      frame++;
      step(game, dt);
      prototype.step(reference, dt);
      expect(game, 'frame ' + frame).toStrictEqual(reference);
    }
  }

  return { game, reference, aim, run };
}

describe('prototype/check.cjs scenarios', () => {
  it('joint lift: banks the heart once and releases both hooks', () => {
    const { game, aim, run } = scenario();
    aim(0, 40);
    aim(1, -40);
    run(145);
    expect(game.paired).toBe(true);
    expect(game.score).toBe(560);
    expect(game.hooks.map((h) => h.s)).toEqual(['aim', 'aim']);
    run(300);
    expect(game.score).toBe(560);
  });

  it('solo: waits three seconds, then reels in the heart alone', () => {
    const { game, aim, run } = scenario();
    aim(0, 40);
    run(28);
    expect(game.hooks[0]).toMatchObject({ s: 'wait', hold: game.t + 3 });
    run(492);
    expect(game.score).toBe(260);
    expect(game.paired).toBe(false);
  });

  it('lens + clock: shares the guide and adds six seconds during play', () => {
    const { game, aim, run } = scenario();
    aim(0, -15);
    aim(1, 15);
    run(120);
    expect(game.guide).toBe(true);
    expect(game.time).toBeCloseTo(64);
  });

  it('speed: starts a ten-second boost on delivery', () => {
    const { game, aim, run } = scenario();
    aim(0, 66);
    run(60);
    expect(game.fast).toBe(game.t + 10);
    run(30);
    expect(game.fast).toBeGreaterThan(game.t + 8);
  });

  it('deadline: a late clock cannot reopen a round', () => {
    const { game, aim, run } = scenario(0.28);
    aim(1, 15);
    run(100);
    expect(game.mode).toBe('done');
    expect(game.time).toBe(0);
  });

  it('pending lift: a locked heart still scores when time expires', () => {
    const { game, aim, run } = scenario(0.65);
    aim(0, 40);
    run(40);
    expect(game.mode).toBe('closing');
    expect(fire(game, 1)).toBe(false);
    run(360);
    expect(game.mode).toBe('done');
    expect(game.score).toBe(260);
  });

  it('miss: retracts an outbound hook without scoring at the deadline', () => {
    const { game, aim, run } = scenario(0.02);
    aim(0, 40);
    run(50);
    expect(game.score).toBe(0);
    expect(game.mode).toBe('done');
  });

  it('contested item: the first player wins an exact tie', () => {
    const { game, aim, run } = scenario();
    aim(0, 66);
    aim(1, -66);
    run(90);
    expect(game.hooks.map((h) => h.hits)).toEqual([1, 0]);
  });
});

describe('round boundaries', () => {
  it('advances aiming while ready and freezes the full state after the last delivery', () => {
    const { game, reference, aim, run } = scenario();
    expect(goal).toBe(prototype.goal);
    game.mode = reference.mode = 'ready';
    run(60);
    expect(game.time).toBe(60);
    game.mode = reference.mode = 'play';
    for (const round of [game, reference]) {
      for (const item of round.items) if (item.id !== 3) item.state = 'gone';
    }
    aim(0, 0);
    run(19);
    expect(game).toMatchObject({ mode: 'done', time: 0, score: 80 });
    const final = structuredClone(game);
    run(10);
    expect(game).toStrictEqual(final);
  });

  it('resolves contacts by arrival within a frame even if the second player gets there first', () => {
    const { game, reference, aim, run } = scenario();
    aim(0, 66);
    aim(1, -66);
    game.hooks[1].d = reference.hooks[1]!.d = 47;
    run(90);
    expect(game.hooks.map((h) => h.hits)).toEqual([0, 1]);
  });

  it('completes a joint lift in progress after time runs out', () => {
    const { game, aim, run } = scenario(0.65);
    aim(1, -40);
    run(5);
    aim(0, 40);
    run(35);
    expect(game.mode).toBe('closing');
    expect(game.hooks.map((h) => h.s)).toEqual(['pair', 'pair']);
    run(100);
    expect(game).toMatchObject({ mode: 'done', score: 560, paired: true });
  });

  it('accepts a clock banked on the last playable frame', () => {
    const { game, aim, run } = scenario(27 * dt);
    aim(1, 15);
    run(27);
    expect(game.mode).toBe('play');
    expect(game.time).toBeCloseTo(6);
  });

  it('boosts both loaded hooks but leaves an empty return at its normal speed', () => {
    const { game, aim, run } = scenario();
    aim(0, 66);
    run(60);
    aim(0, 0);
    aim(1, 0);
    run(6);
    const before = game.hooks[0].d;
    run(1);
    for (const hook of game.hooks) expect(hook.d).toBeCloseTo(before - dt * 360 * 1.6);
    run(10);
    expect(game.score).toBe(160);
    aim(0, -66);
    run(21);
    const wall = game.hooks[0].d;
    run(1);
    expect(game.hooks[0].d).toBeCloseTo(wall - dt * 980);
  });
});

it('matches a full round of repeated two-player input through final settlement', () => {
  const { game, reference, run } = scenario();
  for (let frame = 0; frame < 4500 && game.mode !== 'done'; frame++) {
    if (frame % 43 === 0) expect(fire(game, 0)).toBe(prototype.fire(reference, 0));
    if (frame % 61 === 0) expect(fire(game, 1)).toBe(prototype.fire(reference, 1));
    run(1);
  }
  expect(game.mode).toBe('done');
  expect(game.score).toBe(2990);
});
