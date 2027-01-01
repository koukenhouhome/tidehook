import { advanceAiming, cast, type SwingSpeed } from './aiming.ts';
import { itemRules, restingLength, type Game, type Hook, type Item } from './level.ts';

const launchSpeed = 860;
const emptyReturnSpeed = 980;

function notify(game: Game, text: string) {
  game.notice = text;
  game.until = game.t + 1.8;
}

function reset(hook: Hook) {
  hook.s = 'aim';
  hook.d = restingLength;
  hook.id = -1;
}

/** Points for one item, lifted by one hook or by both. */
export function pointsFor(kind: Item['k'], joint = false): number {
  return joint ? 560 : itemRules[kind].points;
}

function bank(game: Game, hook: Hook, paired = false) {
  const item = game.items[hook.id];
  if (!item || item.state === 'gone') return;
  item.state = 'gone';
  const points = pointsFor(item.k, paired);
  game.score += points;
  hook.flash = '+' + points;
  hook.until = game.t + 1.1;

  // The prototype's messages are part of the observable frame state.
  switch (item.k) {
    case 'clock':
      if (game.mode === 'play') game.time += 6;
      hook.flash = game.mode === 'play' ? '+6 秒' : '已收工';
      break;
    case 'lens':
      game.guide = true;
      hook.flash = '双人瞄准';
      break;
    case 'boost':
      game.fast = game.t + 10;
      hook.flash = '快卷 10s';
      break;
    case 'ring':
      game.ring = true;
      break;
    case 'drill':
      game.drill = true;
      break;
    case 'heart':
      if (paired) {
        game.paired = true;
        if (game.jointLifts !== undefined) game.jointLifts++;
        notify(game, '双钩合拉成功！  +560');
      }
      break;
  }
}

interface Contact {
  hook: Hook;
  dist: number;
  id: number;
  fraction: number;
}

function resolveContact(game: Game, { hook, dist, id }: Contact) {
  hook.d = dist;
  const item = game.items[id];
  // An earlier contact in this frame may already have claimed the item.
  if (!item || (item.state !== 'free' && item.state !== 'wait')) {
    hook.s = 'back';
    return;
  }

  hook.hits++;
  hook.id = item.id;
  if (item.state === 'wait') {
    item.state = 'pair';
    game.joint = { start: game.t, id: item.id };
    for (const partner of game.hooks) partner.s = 'pair';
  } else if (item.k === 'heart') {
    hook.s = 'wait';
    item.state = 'wait';
    hook.hold = game.t + (game.ring ? 5 : 3);
    delete game.ring;
    notify(game, '矿心已锁定，另一钩快来！');
  } else {
    hook.s = 'back';
    item.state = 'lift';
  }
}

function moveHooks(game: Game, dt: number) {
  const contacts: Contact[] = [];
  for (const hook of game.hooks) {
    if (hook.s === 'out') {
      const { dist, id } = cast(game, hook);
      const travel = dt * launchSpeed;
      if (hook.d + travel >= dist) {
        contacts.push({ hook, dist, id, fraction: (dist - hook.d) / travel });
      }
      hook.d += travel;
    } else if (hook.s === 'wait' && game.t >= hook.hold) {
      game.items[hook.id]!.state = 'lift';
      hook.s = 'back';
    } else if (hook.s === 'back') {
      const item = game.items[hook.id];
      const speed = item
        ? itemRules[item.k].speed * (game.fast > game.t ? 1.6 : 1)
        : emptyReturnSpeed;
      hook.d -= dt * speed;
      if (hook.d <= restingLength) {
        if (item) bank(game, hook);
        reset(hook);
      }
    }
  }

  // Stable sorting preserves player order on an exact tie.
  contacts.sort((a, b) => a.fraction - b.fraction);
  let brokenRock = -1;
  for (const contact of contacts) {
    const item = game.items[contact.id];
    if (contact.id === brokenRock && brokenRock !== -1) continue;
    if (game.drill && item?.k === 'rock' && item.state === 'free') {
      delete game.drill;
      item.state = 'gone';
      brokenRock = item.id;
      // Resume the same shot on the next fixed tick, from the point of impact.
      contact.hook.d = contact.dist;
      continue;
    }
    resolveContact(game, contact);
  }
}

function closeRound(game: Game) {
  game.time = 0;
  game.mode = 'closing';
  for (const hook of game.hooks) {
    if (hook.s === 'out' || hook.s === 'wait') {
      hook.s = 'back';
      if (hook.id !== -1) game.items[hook.id]!.state = 'lift';
    }
  }
  if (game.hooks.every((hook) => hook.s === 'aim')) game.mode = 'done';
}

/** Advance one simulation tick in seconds, including aiming. Use 1/60 for the first level. */
export function step(game: Game, dt: number, speed: SwingSpeed = 1): void {
  if (game.mode === 'done') return;
  advanceAiming(game, dt, speed);
  if (game.mode === 'ready') return;

  moveHooks(game, dt);
  if (game.joint && game.t - game.joint.start >= 1.35) {
    bank(game, game.hooks[0], true);
    game.hooks.forEach(reset);
    delete game.joint;
  }

  // A clock banked in the last playable frame still extends the round.
  game.time = Math.max(0, game.time - dt);
  if (game.time < 1e-8 || game.items.every((item) => item.state === 'gone')) {
    closeRound(game);
  }
}
