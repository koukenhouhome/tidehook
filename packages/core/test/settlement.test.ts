import assert from 'node:assert/strict';
import { it } from 'vitest';
import * as core from '@tidehook/core';
import type { Game, Item } from '@tidehook/core';
import prototype from '../../../prototype/game.js';

// GDD §3.3. Keep these values independent of both implementations' scoring tables.
const firstLevelPoints = {
  ore: 80,
  gold: 160,
  gem: 200,
  rock: 10,
  heart: 260,
  clock: 0,
  lens: 0,
  boost: 0,
};
const points: Record<Item['k'], number> = { ...firstLevelPoints, ring: 0, drill: 0 };

function ledger(items: Item[], covered = new Set<string>()) {
  const previous = items.map(({ k, state }) => ({ k, state }));
  let expected = 0;
  return (game: Pick<Game, 'items' | 'score'>, where: string) => {
    assert.equal(game.items.length, previous.length, where);
    let deliveries = 0;
    for (const item of game.items) {
      // First-level ids are immutable indices. Snapshot state, not live item references.
      const prior = previous[item.id];
      if (!prior || prior.k !== item.k || game.items[item.id] !== item) {
        assert.fail(`${where}: invalid item id ${item.id}`);
      }
      if (prior.state === item.state) continue;
      if (prior.state === 'gone') assert.fail(`${where}: item ${item.id} returned after delivery`);
      if (item.state === 'gone') {
        const joint = prior.state === 'pair' && prior.k === 'heart';
        if (!joint && prior.state !== 'lift')
          assert.fail(`${where}: unexpected delivery ${item.id}`);
        expected += joint ? 560 : points[prior.k];
        covered.add(joint ? 'joint' : prior.k);
        deliveries++;
      }
      prior.state = item.state;
    }
    if (deliveries > 1) covered.add('simultaneous');
    if (game.score !== expected) {
      assert.fail(`${where}: expected ${expected} points, got ${game.score}`);
    }
  };
}

for (const [name, rules] of [
  ['core', core],
  ['prototype', prototype],
] as const) {
  it(
    name + ' credits each item once across 100 settlements',
    () => {
      const covered = new Set<string>();
      for (let i = 0; i < 100; i++) {
        const left = 43 + (i % 10);
        const right = 61 + Math.floor(i / 10);
        const label = `${name} round ${i + 1} (intervals ${left}, ${right})`;
        const game: Game = { ...(rules.init() as Game), mode: 'play' };
        const check = ledger(game.items, covered);
        check(game, label + ' initial');
        let frame = 0;
        // Includes the clock extension and time to finish a pending lift.
        while (frame < 4500 && game.mode !== 'done') {
          if (frame % left === 0) rules.fire(game, 0);
          if (frame % right === 0) rules.fire(game, 1);
          rules.step(game, 1 / 60);
          check(game, `${label} frame ${frame}`);
          frame++;
        }
        assert.equal(game.mode, 'done', `${label} not settled after ${frame} frames`);
        const final = structuredClone(game);
        for (let repeat = 0; repeat < 100; repeat++) {
          const where = `${label} frame ${frame + repeat} after settlement`;
          assert.equal(rules.fire(game, 0), false, where);
          assert.equal(rules.fire(game, 1), false, where);
          rules.step(game, 1 / 60);
          assert.deepStrictEqual(game, final, where);
        }
      }
      assert.deepStrictEqual(
        covered,
        new Set([...Object.keys(firstLevelPoints), 'joint', 'simultaneous']),
      );
    },
    30_000,
  );
}

it('rejects extra points even when the delivered item stays gone', () => {
  const game = core.init();
  const check = ledger(game.items);
  const ore = game.items.find((item) => item.k === 'ore')!;
  ore.state = 'lift';
  check(game, 'reel');
  ore.state = 'gone';
  game.score = 80;
  check(game, 'delivery');
  game.score = 160;
  assert.throws(() => check(game, 'duplicate'), /duplicate: expected 80 points, got 160/);
});

it('rejects a delivered item reappearing even if it was worth zero', () => {
  const game = core.init();
  const check = ledger(game.items);
  const clock = game.items.find((item) => item.k === 'clock')!;
  clock.state = 'lift';
  check(game, 'reel');
  clock.state = 'gone';
  check(game, 'delivery');
  clock.state = 'free';
  assert.throws(() => check(game, 'duplicate'), /returned after delivery/);
});

it('rejects two payouts for a single joint lift', () => {
  const game = core.init();
  const check = ledger(game.items);
  const heart = game.items.find((item) => item.k === 'heart')!;
  heart.state = 'pair';
  check(game, 'pair');
  heart.state = 'gone';
  game.score = 1120;
  assert.throws(() => check(game, 'joint'), /joint: expected 560 points, got 1120/);
});
