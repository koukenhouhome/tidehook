// Preserve the prototype's state keys and item order for frame-by-frame comparisons.
const radii = {
  ore: 25,
  gold: 36,
  gem: 20,
  rock: 30,
  heart: 53,
  clock: 24,
  lens: 24,
  boost: 24,
};

type ItemKind = keyof typeof radii;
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
  mode: 'ready' | 'play' | 'closing' | 'done';
  notice: string;
  until: number;
  items: Item[];
  hooks: [Hook, Hook];
}

function hook(x: number, p: number): Hook {
  return { x, p, a: 0, s: 'aim', d: 46, id: -1, hold: 0, shots: 0, hits: 0, flash: '', until: 0 };
}

function firstLevel(): Item[] {
  const items: Item[] = [];
  function add(k: ItemKind, x: number, y: number) {
    items.push({ id: items.length, k, x, y, r: radii[k], state: 'free' });
  }

  add('heart', 640, 521);
  add('boost', 640, 293);
  for (const right of [false, true]) {
    const side = (k: ItemKind, x: number, y: number) => add(k, right ? 1280 - x : x, y);
    side('ore', 182, 263);
    side('ore', 352, 276);
    side(right ? 'clock' : 'lens', 269, 337);
    side('rock', 118, 396);
    side('gem', 71, 510);
    side('gold', 438, 432);
    side('ore', 219, 485);
    side('gold', 117, 621);
    side('rock', 349, 550);
    side('gem', 512, 607);
    side('ore', 268, 620);
    side('gem', 556, 308);
  }
  return items;
}

export function init(): Game {
  return {
    time: 60,
    t: 0,
    score: 0,
    guide: false,
    fast: 0,
    paired: false,
    mode: 'ready',
    notice: '',
    until: 0,
    items: firstLevel(),
    hooks: [hook(320, 0), hook(960, Math.PI + 0.57)],
  };
}
