import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import {
  init,
  initLevel,
  playReplay,
  type Game,
  type ReplayV1,
  type ReplayV2,
} from '@tidehook/core';

const empty: ReplayV1 = { version: 1, readyFrames: 0, inputs: [] };

it('initializes a fresh round by level ID or exact layout version', () => {
  const game = initLevel(1);
  expect(game).toStrictEqual(init());
  game.items[0]!.state = 'gone';
  expect(initLevel(1, 1)).toStrictEqual(init());
  expect(() => initLevel(11)).toThrow(/Unknown level ID/);
  expect(() => initLevel(1, 2)).toThrow(/Unsupported layout version/);
});

it('replays the exact layout from V2 JSON with the same frames as V1', () => {
  const legacy: ReplayV1 = { ...empty, readyFrames: 22, inputs: [{ frame: 0, player: 0 }] };
  const recorded: ReplayV2 = { ...legacy, version: 2, levelId: 1, levelVersion: 1 };
  const replay: ReplayV2 = JSON.parse(JSON.stringify(recorded));
  const frames: Readonly<Game>[] = [];
  const first = playReplay(replay, (game) => frames.push(structuredClone(game)));
  const compare = (game: Readonly<Game>, frame: number) => {
    assert.deepStrictEqual(game, frames[frame + legacy.readyFrames], 'frame ' + frame);
  };

  expect(playReplay(replay, compare)).toStrictEqual(first);
  expect(playReplay(legacy, compare)).toStrictEqual(first);
  expect(first.score).toBe(260);
  expect(replay).toStrictEqual(recorded);
});

it.each([
  [{ levelId: 11 }, /Unknown level ID/],
  [{ levelId: '1' }, /Invalid level ID/],
  [{ levelVersion: 2 }, /Unsupported layout version/],
  [{ levelVersion: undefined }, /Invalid layout version/],
] as const)('rejects an invalid V2 layout before any ticks: %j', (patch, message) => {
  const data = JSON.parse(
    JSON.stringify({ ...empty, version: 2, levelId: 1, levelVersion: 1, ...patch }),
  );
  let ticks = 0;
  expect(() => playReplay(data, () => ticks++)).toThrow(message);
  expect(ticks).toBe(0);
});

it('finishes without input after 3,600 playable ticks', () => {
  let frames = 0;
  const game = playReplay(empty, (_, frame) => assert.equal(frame, frames++));
  expect(frames).toBe(3600);
  expect(game).toMatchObject({ mode: 'done', time: 0, score: 0 });
});

it('restores the ready swing before applying frame zero', () => {
  const inputs = [{ frame: 0, player: 0 }] as const;
  expect(playReplay({ ...empty, inputs }).score).toBe(80);
  expect(playReplay({ ...empty, inputs, readyFrames: 22 }).score).toBe(260);
});

it('replays JSON twice without consuming inputs or sharing round state', () => {
  const recorded: ReplayV1 = {
    version: 1,
    readyFrames: 22,
    inputs: [
      { frame: 0, player: 0 },
      { frame: 0, player: 1 },
      { frame: 1, player: 0 },
      { frame: 3599, player: 1 },
    ],
  };
  const replay: ReplayV1 = JSON.parse(JSON.stringify(recorded));
  const states: Readonly<Game>[] = [];
  const first = playReplay(replay, (game, frame) => {
    assert.equal(frame, states.length - 22);
    states.push(structuredClone(game));
  });
  expect(states[21]?.mode).toBe('ready');
  expect(states[22]?.hooks.map((hook) => hook.s)).toEqual(['out', 'out']);
  expect(states[23]?.hooks.map((hook) => hook.shots)).toEqual([1, 1]);
  expect(states[22 + 3599]?.mode).toBe('closing');
  expect(first.mode).toBe('done');
  expect(replay).toStrictEqual(recorded);

  let index = 0;
  const second = playReplay(replay, (game, frame) => {
    assert.equal(frame, index - 22);
    assert.deepStrictEqual(game, states[index++], 'frame ' + frame);
  });
  expect(index).toBe(states.length);
  expect(second).toStrictEqual(first);
  expect(second.hooks).not.toBe(first.hooks);
  expect(replay).toStrictEqual(recorded);
});

it('does not reopen a settled round for later inputs', () => {
  const game = playReplay({ ...empty, inputs: [{ frame: 3600, player: 0 }] });
  expect(game).toStrictEqual(playReplay(empty));
});

it.each([
  [{ version: 3 }, /version/],
  [{ readyFrames: -1 }, /readyFrames/],
  [{ readyFrames: 1.5 }, /readyFrames/],
  [{ inputs: null }, /inputs/],
  [{ inputs: [null] }, /frame/],
  [{ inputs: [{ frame: -1, player: 0 }] }, /frame/],
  [{ inputs: [{ frame: 1.5, player: 1 }] }, /frame/],
  [
    {
      inputs: [
        { frame: 2, player: 0 },
        { frame: 1, player: 1 },
      ],
    },
    /frame/,
  ],
  [{ inputs: [{ frame: 0, player: 2 }] }, /player/],
  [{ inputs: [{ frame: 3601, player: '0' }] }, /player/],
] as const)('rejects invalid JSON data before playback: %j', (patch, message) => {
  const data = JSON.parse(JSON.stringify({ ...empty, ...patch }));
  let ticks = 0;
  expect(() => playReplay(data, () => ticks++)).toThrow(message);
  expect(ticks).toBe(0);
});

it('accepts exactly one hour of ready ticks and rejects the next tick before playback', () => {
  let ready = 0;
  const countReady = (game: Readonly<Game>) => {
    if (game.mode === 'ready') ready++;
  };
  const game = playReplay({ ...empty, readyFrames: 216_000 }, countReady);
  expect(ready).toBe(216_000);
  expect(game.mode).toBe('done');

  const oversized = { ...empty, readyFrames: 216_001, maxReadyFrames: 216_001 };
  let ticks = 0;
  expect(() => playReplay(oversized, () => ticks++)).toThrow(/maxReadyFrames/);
  expect(ticks).toBe(0);
});

it('raises the ready limit for one call without truncating the replay', () => {
  const replay = { ...empty, readyFrames: 216_001 };
  let ticks = 0;
  const game = playReplay(replay, () => ticks++, { maxReadyFrames: 216_001 });
  expect(ticks).toBe(216_001 + 3600);
  expect(game.mode).toBe('done');
  expect(() => playReplay(replay)).toThrow(/maxReadyFrames/);
});

it('allows a zero limit only for immediate starts', () => {
  const options = { maxReadyFrames: 0 };
  expect(playReplay(empty, undefined, options).mode).toBe('done');
  expect(() => playReplay({ ...empty, readyFrames: 1 }, undefined, options)).toThrow(
    /maxReadyFrames/,
  );
});

it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  'rejects invalid maxReadyFrames %s',
  (maxReadyFrames) => {
    expect(() => playReplay(empty, undefined, { maxReadyFrames })).toThrow(
      /Invalid maxReadyFrames/,
    );
  },
);
