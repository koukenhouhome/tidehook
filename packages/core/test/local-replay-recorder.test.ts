import { expect, it } from 'vitest';
import {
  createLocalReplayRecorder,
  init,
  playReplay,
  stepLocalRound,
  type LocalRoundAction,
  type ReplayV1,
} from '@tidehook/core';

const start = { type: 'start' } as const;
const left = { type: 'fire', player: 0 } as const;
const right = { type: 'fire', player: 1 } as const;

function actionsAt(frame: number): LocalRoundAction[] {
  if (frame < 0) return [left];
  if (frame === 0) return [left, start, right, left, left];
  if (frame === 1) return [left, start, right];
  const actions: LocalRoundAction[] = [];
  if (frame % 43 === 0) actions.push(left);
  if (frame % 61 === 0) actions.push(right);
  return actions;
}

it('records ready ticks and ordered attempts and recreates the round through JSON', () => {
  const recorder = createLocalReplayRecorder();
  expect(recorder.exportReplay()).toBeUndefined();
  let finalFrame = -3;
  for (let frame = -2; frame < 4500; frame++) {
    const game = recorder.advance(actionsAt(frame));
    if (game.mode === 'done') {
      finalFrame = frame;
      break;
    }
    expect(recorder.exportReplay()).toBeUndefined();
  }

  const recording = recorder.exportReplay()!;
  expect(recording.readyFrames).toBe(2);
  expect(recording.inputs.filter((input) => input.frame <= 1)).toEqual([
    { frame: 0, player: 1 },
    { frame: 0, player: 0 },
    { frame: 0, player: 0 },
    { frame: 1, player: 0 },
    { frame: 1, player: 1 },
  ]);

  let live = init();
  let frame = -2;
  const decoded: ReplayV1 = JSON.parse(JSON.stringify(recording));
  const replayed = playReplay(decoded, (snapshot, replayFrame) => {
    expect(replayFrame).toBe(frame++);
    live = stepLocalRound(live, actionsAt(replayFrame));
    expect(snapshot).toStrictEqual(live);
  });
  expect(replayed.mode).toBe('done');
  expect(frame - 1).toBe(finalFrame);
});

it('ignores late attempts after settlement and starts a separate replay on retry', () => {
  const recorder = createLocalReplayRecorder();
  recorder.advance();
  const finish = (actions: readonly LocalRoundAction[]) => {
    let game = recorder.advance(actions);
    for (let i = 0; i < 4500 && game.mode !== 'done'; i++) game = recorder.advance();
    expect(game.mode).toBe('done');
    return game;
  };
  const first = finish([start, left]);
  const firstReplay = recorder.exportReplay()!;
  expect(firstReplay).toEqual({ version: 1, readyFrames: 1, inputs: [{ frame: 0, player: 0 }] });
  expect(recorder.advance([right])).toStrictEqual(first);
  expect(recorder.exportReplay()).toEqual(firstReplay);
  expect(recorder.exportReplay()!.inputs[0]).not.toBe(firstReplay.inputs[0]);

  const second = finish([left, start, right]);
  const secondReplay = recorder.exportReplay()!;
  expect(secondReplay).toEqual({ version: 1, readyFrames: 0, inputs: [{ frame: 0, player: 1 }] });
  expect(playReplay(firstReplay)).toStrictEqual(first);
  expect(playReplay(secondReplay)).toStrictEqual(second);
});

it('isolates the simulation from drawing transformations on the returned snapshot', () => {
  const recorder = createLocalReplayRecorder();
  const ready = recorder.advance();
  ready.items.sort((a, b) => a.y - b.y);
  ready.hooks[0].p = 0.65;
  ready.items[0]!.state = 'gone';

  let live = recorder.advance([start, left]);
  for (let i = 0; i < 4500 && live.mode !== 'done'; i++) live = recorder.advance();

  expect(live.mode).toBe('done');
  expect(live.score).toBe(80);
  expect(playReplay(recorder.exportReplay()!)).toStrictEqual(live);
});
