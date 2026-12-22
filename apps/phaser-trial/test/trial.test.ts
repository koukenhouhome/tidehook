import { expect, it } from 'vitest';
import { playReplay } from '@tidehook/core';
import { carriesItem, replay, Trial } from '../src/trial.ts';

it.each([30, 60, 120])('matches the entire replay at %i renders per second', (hz) => {
  const trial = new Trial();
  const reference = playReplay(replay);
  for (let i = 0; i < hz * 75 && !trial.matches; i++) {
    const now = (i * 1000) / hz;
    trial.update(now);
    trial.rendered(now);
  }
  expect(trial.game).toStrictEqual(reference);
  expect(trial.frame).toBe(3974);
  expect(trial.matches).toBe(true);
  expect(trial.fps).toBeCloseTo(hz);
});

it('preserves foreground time across pauses and skips both background gaps', () => {
  const trial = new Trial();
  for (const time of [0, 25, 1025, 1050, 8000, 8050]) {
    if (time === 1025 || time === 8000) trial.suspend();
    trial.update(time);
    trial.rendered(time + 1);
  }
  expect(trial.elapsed).toBe(100);
  expect(trial.frame).toBe(6);
  expect(trial.sampleMs).toBe(100);
  expect(trial.intervals).toBe(3);
  expect(trial.fps).toBe(30);
});

it('retains a slow frame and resets all counters on a fresh run', () => {
  const trial = new Trial();
  trial.update(10);
  trial.rendered(12);
  trial.update(1010);
  trial.rendered(1012);
  expect(trial.frame).toBe(60);
  expect(trial.fps).toBe(1);
  const next = new Trial();
  expect(next.frame).toBe(0);
  expect(next.game.mode).toBe('ready');
  expect(next.fps).toBe(0);
  expect(next.game.hooks[0].shots).toBe(0);
});

it('anchors the waiting heart until the other hook connects', () => {
  const trial = new Trial();
  trial.update(0);
  trial.update(467);
  const right = trial.game.hooks[1];
  expect(trial.frame).toBe(28);
  expect(right).toMatchObject({ s: 'wait', id: 0 });
  expect(carriesItem(right)).toBe(false);
  trial.update(1184);
  expect(trial.frame).toBe(71);
  expect(trial.game.hooks.every(carriesItem)).toBe(true);
});

it('ignores updates and post-render events until WebGL recovers', () => {
  const trial = new Trial();
  for (const t of [0, 100]) {
    trial.update(t);
    trial.rendered(t);
  }
  trial.setContextLost(true);
  trial.update(4000);
  trial.rendered(4000);
  expect(trial.frame).toBe(6);
  expect(trial.sampleMs).toBe(100);
  expect(trial.intervals).toBe(1);
  trial.setContextLost(false);
  for (const t of [6000, 6100]) {
    trial.update(t);
    trial.rendered(t);
  }
  expect(trial.frame).toBe(12);
  expect(trial.intervals).toBe(2);
  expect(trial.sampleMs).toBe(200);
});
