import { voyageLevels } from './voyage-levels.ts';

export const itemRules = {
  ore: { radius: 25, points: 80, speed: 360 },
  gold: { radius: 36, points: 160, speed: 210 },
  gem: { radius: 20, points: 200, speed: 420 },
  rock: { radius: 30, points: 10, speed: 136 },
  heart: { radius: 53, points: 260, speed: 104 },
  clock: { radius: 24, points: 0, speed: 420 },
  lens: { radius: 24, points: 0, speed: 420 },
  boost: { radius: 24, points: 0, speed: 420 },
  ring: { radius: 24, points: 0, speed: 420 },
  drill: { radius: 24, points: 0, speed: 420 },
} as const;

export const restingLength = 46;
type ItemKind = keyof typeof itemRules;

export interface LevelDefinition {
  readonly id: number;
  readonly version: number;
  readonly duration: number;
  readonly medals: Readonly<Record<'bronze' | 'silver' | 'gold', number>>;
  readonly items: readonly (readonly [kind: ItemKind, x: number, y: number])[];
}

// Preserve item order for frame comparisons with the frozen prototype.
export const firstLevel = {
  id: 1,
  version: 1,
  duration: 60,
  medals: { bronze: 2200, silver: 2500, gold: 2800 },
  items: [
    ['heart', 640, 521],
    ['boost', 640, 293],
    ['ore', 182, 263],
    ['ore', 352, 276],
    ['lens', 269, 337],
    ['rock', 118, 396],
    ['gem', 71, 510],
    ['gold', 438, 432],
    ['ore', 219, 485],
    ['gold', 117, 621],
    ['rock', 349, 550],
    ['gem', 512, 607],
    ['ore', 268, 620],
    ['gem', 556, 308],
    ['ore', 1098, 263],
    ['ore', 928, 276],
    ['clock', 1011, 337],
    ['rock', 1162, 396],
    ['gem', 1209, 510],
    ['gold', 842, 432],
    ['ore', 1061, 485],
    ['gold', 1163, 621],
    ['rock', 931, 550],
    ['gem', 768, 607],
    ['ore', 1012, 620],
    ['gem', 724, 308],
  ],
} as const satisfies LevelDefinition;

export const goal = firstLevel.medals.bronze;

// Keep each supported layout here, newest version first for each level ID.
const levels: readonly LevelDefinition[] = [firstLevel, ...voyageLevels];

export interface Item {
  id: number;
  k: ItemKind;
  x: number;
  y: number;
  r: number;
  state: 'free' | 'wait' | 'lift' | 'pair' | 'gone';
}

export interface Hook {
  x: number;
  p: number; // Swing phase in radians
  a: number; // Angle from vertical in radians
  s: 'aim' | 'out' | 'wait' | 'back' | 'pair';
  d: number; // Rope length in logical pixels
  id: number;
  hold: number;
  shots: number;
  hits: number;
  flash: string;
  until: number;
}

export interface Game {
  time: number;
  t: number;
  score: number;
  guide: boolean;
  fast: number;
  paired: boolean;
  jointLifts?: number;
  ring?: true;
  drill?: true;
  joint?: { start: number; id: number };
  mode: 'ready' | 'play' | 'closing' | 'done';
  notice: string;
  until: number;
  items: Item[];
  hooks: [Hook, Hook];
}

function hook(x: number, p: number): Hook {
  return {
    x,
    p,
    a: 0,
    s: 'aim',
    d: restingLength,
    id: -1,
    hold: 0,
    shots: 0,
    hits: 0,
    flash: '',
    until: 0,
  };
}

/** Start the original first-level layout used by ReplayV1. */
export function init(): Game {
  return createGame(firstLevel);
}

/** Start a registered level, optionally selecting an exact layout version. */
export function initLevel(levelId: number, levelVersion?: number): Game {
  return createGame(resolveLevel(levelId, levelVersion));
}

export function getLevelInfo(levelId: number, levelVersion?: number) {
  const { id, version, duration, medals } = resolveLevel(levelId, levelVersion);
  return { id, version, duration, medals: { ...medals } };
}

function resolveLevel(levelId: number, levelVersion?: number): LevelDefinition {
  const level = levels.find(
    (candidate) =>
      candidate.id === levelId &&
      (levelVersion === undefined || candidate.version === levelVersion),
  );
  if (level) return level;
  if (!levels.some((candidate) => candidate.id === levelId)) {
    throw new RangeError(`Unknown level ID: ${levelId}`);
  }
  throw new RangeError(`Unsupported layout version ${levelVersion} for level ${levelId}`);
}

function createGame(level: LevelDefinition): Game {
  return {
    time: level.duration,
    t: 0,
    score: 0,
    guide: false,
    fast: 0,
    paired: false,
    ...(level.id === 1 ? {} : { jointLifts: 0 }),
    mode: 'ready',
    notice: '',
    until: 0,
    items: level.items.map(([k, x, y], id) => ({
      id,
      k,
      x,
      y,
      r: itemRules[k].radius,
      state: 'free',
    })),
    hooks: [hook(320, 0), hook(960, Math.PI + 0.57)],
  };
}
