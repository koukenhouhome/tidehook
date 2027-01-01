import { expect, it } from 'vitest';
import { measure } from './latency.ts';

const rounds = 3;

it('repeats exactly for the same conditions', () => {
  const conditions = { trip: 100, jitter: 30, maxRewindMs: 0, rounds };
  expect(measure(conditions)).toEqual(measure(conditions));
});

it('catches what the player aimed at despite a 100 ms round trip', () => {
  const conditions = { trip: 100, jitter: 30, rounds };
  expect(measure({ ...conditions, maxRewindMs: 100 }).aimedItemCaught).toBeGreaterThan(95);
  expect(measure({ ...conditions, maxRewindMs: 0 }).aimedItemCaught).toBeLessThan(65);
});

it('catches what the player aimed at when there is no delay', () => {
  const { refused, ignored, sameFirstHit, offsetP90 } = measure({
    trip: 0,
    jitter: 0,
    maxRewindMs: 0,
    rounds,
  });
  expect({ refused, ignored, offsetP90 }).toEqual({ refused: 0, ignored: 0, offsetP90: 0 });
  expect(sameFirstHit).toBeGreaterThan(97);
});
