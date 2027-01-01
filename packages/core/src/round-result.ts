import { firstLevel, type Game } from './level.ts';

export type RoundMedal = 'bronze' | 'silver' | 'gold';

export interface PlayerRoundStats {
  readonly shots: number;
  readonly hits: number;
}

export interface FirstRoundResult {
  readonly score: number;
  readonly goal: number;
  readonly medal: RoundMedal | null;
  readonly jointLifts: 0 | 1;
  readonly players: readonly [PlayerRoundStats, PlayerRoundStats];
}

/** The best medal that a score earns, or null below the quota. */
export function medalFor(
  medals: Readonly<Record<RoundMedal, number>>,
  score: number,
): RoundMedal | null {
  if (score >= medals.gold) return 'gold';
  if (score >= medals.silver) return 'silver';
  if (score >= medals.bronze) return 'bronze';
  return null;
}

/** Read an independent result once all pending deliveries have settled. */
export function getFirstRoundResult(game: Readonly<Game>): FirstRoundResult | undefined {
  if (game.mode !== 'done') return undefined;
  const [left, right] = game.hooks;
  return {
    score: game.score,
    goal: firstLevel.medals.bronze,
    medal: medalFor(firstLevel.medals, game.score),
    jointLifts: game.paired ? 1 : 0,
    players: [
      { shots: left.shots, hits: left.hits },
      { shots: right.shots, hits: right.hits },
    ],
  };
}
