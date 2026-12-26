import { LOCAL_TICK_RATE } from './fixed-step-clock.ts';
import { fire, type SwingSpeed } from './aiming.ts';
import { init, type Game } from './level.ts';
import { step } from './round.ts';

export type LocalRoundAction = { type: 'start' } | { type: 'fire'; player: 0 | 1 };

/**
 * Apply actions in order, then advance one 60 Hz tick. Keep the returned game:
 * a start action on a settled round replaces it with a fresh game.
 */
export function stepLocalRound(
  game: Game,
  actions: readonly LocalRoundAction[] = [],
  speed: SwingSpeed = 1,
): Game {
  let current = game;
  for (const action of actions) {
    if (action.type === 'fire') {
      fire(current, action.player);
      continue;
    }

    if (current.mode === 'done') current = init();
    if (current.mode === 'ready') current.mode = 'play';
  }

  step(current, 1 / LOCAL_TICK_RATE, speed);
  return current;
}
