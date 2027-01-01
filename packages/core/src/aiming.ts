import type { Game, Hook } from './level.ts';

export type SwingSpeed = 0.8 | 1 | 1.2;
const swingPeriod = 3.6;
const maxAngle = (68 * Math.PI) / 180;
const pivotY = 142;
const hookRadius = 10;

export function angle(phase: number): number {
  return maxAngle * Math.sin(phase);
}

/** How far the swing moves in `dt` seconds, in radians of phase. */
export function swingBy(dt: number, speed: SwingSpeed = 1): number {
  return ((dt * 2 * Math.PI) / swingPeriod) * speed;
}

/** Advance elapsed time and aiming only. The round countdown is separate. */
export function advanceAiming(game: Game, dt: number, speed: SwingSpeed = 1): void {
  if (game.mode === 'done') return;
  game.t += dt;
  for (const hook of game.hooks) {
    if (hook.s !== 'aim') continue;
    hook.p += swingBy(dt, speed);
    hook.a = angle(hook.p);
  }
}

export function fire(game: Game, player: 0 | 1): boolean {
  const hook = game.hooks[player];
  if (game.mode !== 'play' || hook.s !== 'aim') return false;
  hook.a = angle(hook.p);
  hook.s = 'out';
  hook.shots++;
  return true;
}

/** Predict the first contact from the pivot. An id of -1 means the boundary wins. */
export function cast(game: Game, hook: Hook, ignoredId = -1): { id: number; dist: number } {
  const dx = Math.sin(hook.a);
  const dy = Math.cos(hook.a);
  const wallX = dx < 0 ? 12 : 1268;
  const wall = Math.abs(dx) < 1e-8 ? Infinity : (wallX - hook.x) / dx;
  let dist = Math.min((658 - pivotY) / dy, wall);
  let id = -1;

  for (const item of game.items) {
    if (item.id === ignoredId || (item.state !== 'free' && item.state !== 'wait')) continue;
    // Project the center onto the ray and its perpendicular. Expand the circle
    // by the hook radius so the entry point is where the two edges touch.
    const x = item.x - hook.x;
    const y = item.y - pivotY;
    const radius = item.r + hookRadius;
    const along = x * dx + y * dy;
    const across = x * dy - y * dx;
    if (along < 0 || Math.abs(across) > radius) continue;
    const entry = along - Math.sqrt(Math.max(0, radius * radius - across * across));
    if (entry < dist) {
      dist = entry;
      id = item.id;
    }
  }
  return { dist, id };
}
