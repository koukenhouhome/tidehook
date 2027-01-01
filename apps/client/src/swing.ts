import { advanceAiming, initLevel } from '@tidehook/core';
import type { Round } from './lobby-client.ts';

/** Both hook angles at a server time. Hooks hold their first position until `startsAt`. */
export function hookAngles(round: Round, serverNow: number): [number, number] {
  const game = initLevel(round.level, round.layout);
  for (const seat of [0, 1] as const) game.hooks[seat].p = round.phases[seat];
  advanceAiming(game, Math.max(0, serverNow - round.startsAt) / 1000, round.speed);
  return [game.hooks[0].a, game.hooks[1].a];
}
