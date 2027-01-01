import { expect, it } from 'vitest';
import { createServerClock, PROBES_TO_SYNC } from '../src/server-clock.ts';

it('trusts the shortest round trip over delayed, lopsided ones', () => {
  let time = 0;
  const clock = createServerClock(() => time);
  const ahead = 50_000;
  // [out, back] delays: the slow replies alone would put the estimate off by 200 ms.
  for (const [out, back] of [
    [20, 420],
    [20, 420],
    [10, 12],
    [20, 420],
    [420, 20],
  ] as const) {
    const sentAt = time;
    time += out;
    const serverTime = time + ahead;
    time += back;
    clock.add(sentAt, serverTime);
  }
  expect(clock.synced).toBe(true);
  expect(clock.serverNow() - time).toBe(ahead - 1);
});

it('needs enough probes, again after a reset, and keeps its last estimate meanwhile', () => {
  const clock = createServerClock(() => 100);
  for (let i = 1; i < PROBES_TO_SYNC; i++) clock.add(100, 900);
  expect(clock.synced).toBe(false);
  clock.add(100, 900);
  expect(clock.synced).toBe(true);
  clock.reset();
  expect(clock.synced).toBe(false);
  expect(clock.serverNow()).toBe(900);
});

it('ignores a reply from before the local clock started', () => {
  const clock = createServerClock(() => 100);
  clock.add(200, 5000);
  expect(clock.serverNow()).toBe(100);
});
