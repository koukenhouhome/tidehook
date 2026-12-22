import { init, type Game } from './level.ts';
import { stepLocalRound, type LocalRoundAction } from './local-round.ts';
import type { ReplayV1 } from './replay.ts';

function snapshot(game: Game): Game {
  return {
    ...game,
    hooks: [{ ...game.hooks[0] }, { ...game.hooks[1] }],
    items: game.items.map((item) => ({ ...item })),
    ...(game.joint ? { joint: { ...game.joint } } : {}),
  };
}

/** Record one complete first-level round at a time using fixed simulation ticks. */
export function createLocalReplayRecorder() {
  let game = init();
  let readyFrames = 0;
  let frame = 0;
  let inputs: ReplayV1['inputs'][number][] = [];

  return {
    advance(actions: readonly LocalRoundAction[] = []): Game {
      let firstInput = 0;
      if (game.mode === 'ready' || game.mode === 'done') {
        const start = actions.findIndex((action) => action.type === 'start');
        if (start < 0) {
          if (game.mode === 'ready') readyFrames++;
          game = stepLocalRound(game, actions);
          return snapshot(game);
        }

        if (game.mode === 'done') {
          readyFrames = 0;
          frame = 0;
          inputs = [];
        }
        firstInput = start + 1;
      }

      for (let index = firstInput; index < actions.length; index++) {
        const action = actions[index]!;
        if (action.type === 'fire') inputs.push({ frame, player: action.player });
      }
      frame++;
      game = stepLocalRound(game, actions);
      return snapshot(game);
    },

    exportReplay(): ReplayV1 | undefined {
      if (game.mode !== 'done') return undefined;
      return { version: 1, readyFrames, inputs: inputs.map((input) => ({ ...input })) };
    },
  };
}
