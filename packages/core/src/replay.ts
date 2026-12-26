import { LOCAL_TICK_RATE } from './fixed-step-clock.ts';
import { fire } from './aiming.ts';
import { init, initLevel, type Game } from './level.ts';
import { step } from './round.ts';

const defaultMaxReadyFrames = 60 * 60 * LOCAL_TICK_RATE;

export interface ReplayV1 {
  readonly version: 1;
  readonly readyFrames: number;
  readonly inputs: readonly { readonly frame: number; readonly player: 0 | 1 }[];
}

export interface ReplayV2 extends Omit<ReplayV1, 'version'> {
  readonly version: 2;
  readonly levelId: number;
  readonly levelVersion: number;
}

export type Replay = ReplayV1 | ReplayV2;

function validate(replay: Replay, maxReadyFrames: number) {
  if (replay?.version !== 1 && replay?.version !== 2) {
    throw new TypeError('Unsupported replay version');
  }
  if (replay.version === 2) {
    if (!Number.isSafeInteger(replay.levelId) || replay.levelId < 1) {
      throw new RangeError('Invalid level ID');
    }
    if (!Number.isSafeInteger(replay.levelVersion) || replay.levelVersion < 1) {
      throw new RangeError('Invalid layout version');
    }
  }
  if (!Number.isSafeInteger(replay.readyFrames) || replay.readyFrames < 0) {
    throw new RangeError('Invalid readyFrames');
  }
  if (!Number.isSafeInteger(maxReadyFrames) || maxReadyFrames < 0) {
    throw new RangeError('Invalid maxReadyFrames');
  }
  if (replay.readyFrames > maxReadyFrames) {
    throw new RangeError(`readyFrames exceeds maxReadyFrames (${maxReadyFrames})`);
  }
  if (!Array.isArray(replay.inputs)) throw new TypeError('Expected an inputs array');

  let previous = 0;
  for (const [index, input] of replay.inputs.entries()) {
    if (!Number.isSafeInteger(input?.frame) || input.frame < previous) {
      throw new RangeError('Invalid or out-of-order frame at inputs[' + index + ']');
    }
    if (input.player !== 0 && input.player !== 1) {
      throw new RangeError('Invalid player at inputs[' + index + ']');
    }
    previous = input.frame;
  }
}

/**
 * Run a replay to completion using its registered layout. Frame zero is the first playable tick.
 * Only the caller can override the one-hour ready limit for this invocation.
 * The observer sees the same live game after each tick, including negative ready
 * frames. Copy the state before keeping it. Attempts after settlement are ignored.
 */
export function playReplay(
  replay: Replay,
  onFrame?: (game: Readonly<Game>, frame: number) => void,
  { maxReadyFrames = defaultMaxReadyFrames }: { maxReadyFrames?: number } = {},
): Game {
  validate(replay, maxReadyFrames);
  const game = replay.version === 1 ? init() : initLevel(replay.levelId, replay.levelVersion);
  let next = 0;
  for (let frame = 0 - replay.readyFrames; game.mode !== 'done'; frame++) {
    if (frame === 0) game.mode = 'play';
    while (replay.inputs[next]?.frame === frame) {
      fire(game, replay.inputs[next]!.player);
      next++;
    }
    step(game, 1 / LOCAL_TICK_RATE);
    onFrame?.(game, frame);
  }
  return game;
}
