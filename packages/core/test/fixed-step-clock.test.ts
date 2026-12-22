import { expect, it } from 'vitest';
import { createFixedStepClock } from '@tidehook/core';

it.each([30, 60, 120])('reaches 3,600 ticks after a minute sampled at %i Hz', (hz) => {
  const clock = createFixedStepClock();
  const start = 2375;
  expect(clock.update(start)).toBe(0);

  let ticks = 0;
  for (let sample = 1; sample <= hz * 60; sample++) {
    ticks = clock.update(start + (sample * 1000) / hz);
  }
  expect(ticks).toBe(3600);
  expect(clock.elapsedMs).toBe(60_000);
});

it('catches up from uneven foreground samples without advancing on repeated timestamps', () => {
  const clock = createFixedStepClock();
  const samples = [10, 12, 17, 110, 110, 212, 1010];
  expect(samples.map((ms) => clock.update(ms))).toEqual([0, 0, 0, 6, 6, 12, 60]);
});

it('excludes two suspended gaps while retaining partial ticks', () => {
  const clock = createFixedStepClock();
  expect(clock.update(0)).toBe(0);
  expect(clock.update(10)).toBe(0);
  clock.suspend();
  expect(clock.update(30_000)).toBe(0);
  expect(clock.update(30_007)).toBe(1);
  clock.suspend();
  clock.suspend();
  expect(clock.update(60_000)).toBe(1);
  expect(clock.update(60_033)).toBe(3);
  expect(clock.elapsedMs).toBe(50);
});

it('rejects invalid timestamps without consuming elapsed time', () => {
  const clock = createFixedStepClock();
  clock.update(100);
  expect(() => clock.update(Number.NaN)).toThrow(RangeError);
  expect(() => clock.update(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  expect(() => clock.update(90)).toThrow(RangeError);
  expect(clock.elapsedMs).toBe(0);
  expect(clock.update(150)).toBe(3);
});
