import type { SwingSpeed } from './aiming.ts';
import { getLevelInfo, initLevel } from './level.ts';
import { stepLocalRound, type LocalRoundAction } from './local-round.ts';
import type { RoundMedal } from './round-result.ts';

export interface VoyageResult {
  readonly levelId: number;
  readonly score: number;
  readonly goal: number;
  readonly medal: RoundMedal | null;
  readonly jointLifts: number;
}

export function createLocalVoyage(lastLevel: 3 | 10 = 3, initialSpeed: SwingSpeed = 1) {
  let speed = initialSpeed;
  let nextSpeed = initialSpeed;
  let levelId = 1;
  let level = getLevelInfo(levelId);
  let game = initLevel(levelId);
  const completed: VoyageResult[] = [];

  function result(): VoyageResult | undefined {
    if (game.mode !== 'done') return undefined;
    const { score } = game;
    const { bronze, silver, gold } = level.medals;
    let medal: RoundMedal | null = null;
    if (score >= gold) medal = 'gold';
    else if (score >= silver) medal = 'silver';
    else if (score >= bronze) medal = 'bronze';
    return {
      levelId,
      score,
      goal: bronze,
      medal,
      jointLifts: game.jointLifts ?? Number(game.paired),
    };
  }

  return {
    get swingSpeed() {
      return speed;
    },
    setSwingSpeed(value: SwingSpeed) {
      nextSpeed = value;
      if (game.mode === 'ready') speed = value;
    },
    get game() {
      return game;
    },
    get levelId() {
      return levelId;
    },
    get goal() {
      return level.medals.bronze;
    },
    get result() {
      return result();
    },
    get finished() {
      return levelId === lastLevel && Boolean(result()?.medal);
    },
    get results(): readonly VoyageResult[] {
      const final = result();
      return final?.medal ? [...completed, final] : [...completed];
    },
    advance(actions: readonly LocalRoundAction[] = []) {
      if (game.mode === 'done') {
        const final = result()!;
        if (!actions.some((action) => action.type === 'start')) return;
        if (final.medal) {
          if (levelId === lastLevel) return;
          completed.push(final);
          levelId++;
        }
        level = getLevelInfo(levelId);
        game = initLevel(levelId);
        speed = nextSpeed;
        return;
      }
      game = stepLocalRound(game, actions, speed);
    },
  };
}
