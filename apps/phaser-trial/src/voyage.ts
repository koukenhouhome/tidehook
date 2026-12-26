import { dialog, settings, keyLabel, openSettings } from '../../settings-preview/src/main.ts';
import { voyageTextures } from './art.ts';
import { createLocalInput } from '@tidehook/client-input';
import { cast, createFixedStepClock, createLocalVoyage } from '@tidehook/core';
import './voyage.css';

const strings = {
  en: {
    title: 'Tidehook',
    short: '3 stages',
    full: '10 stages',
    controls: 'Left {left} · Right {right} · Tap either side · Enter to start',
    start: 'Start',
    next: 'Next stage',
    retry: 'Retry',
    finish: 'Voyage complete',
    goal: 'Quota',
    ring: 'Twin ring',
    drill: 'Rock drill',
    boost: 'Winch boost',
    lens: 'Scope',
    closing: 'Retrieving',
    bronze: 'Bronze',
    silver: 'Silver',
    gold: 'Gold',
    miss: 'Below quota',
    names: [
      'Low Tide Dock',
      'Lighthouse Reef',
      'Twin Veins',
      'Crosscurrent',
      'Goldsand Bay',
      'Split Rock',
      'Deep Trench',
      'Clock Bay',
      'Reef Gate',
      'Homeward Light',
    ],
    hints: [
      'Hook the same heart together.',
      'Clear both sides. A twin ring buys time for the next joint lift.',
      'Pick a heart together. A drill pierces one rock.',
      'Clear the left side before the right hook goes for the heart.',
      'Deliver a boost while your partner hauls a heavy load.',
      'Drill through the rock and wait for the other hook.',
      'Save the ring for the deep heart.',
      'Bring the clock home before time runs out.',
      'Clear the reef to open a path for your partner.',
      'Agree on the order before collecting tools.',
    ],
  },
  zh: {
    title: '潮汐矿湾',
    short: '三关航程',
    full: '十关航程',
    controls: '左 {left} · 右 {right}，或点击各自半边。Enter 开始。',
    start: '开始',
    next: '下一关',
    retry: '重试本关',
    finish: '航程完成',
    goal: '配额',
    ring: '双环扣',
    drill: '碎岩锥',
    boost: '快卷',
    lens: '测距镜',
    closing: '回收中',
    bronze: '铜章',
    silver: '银章',
    gold: '金章',
    miss: '未达标',
    names: [
      '退潮码头',
      '灯塔暗礁',
      '双生矿脉',
      '偏潮水道',
      '金砂回湾',
      '断岩峡',
      '错层海沟',
      '回潮钟湾',
      '交叉礁门',
      '归航灯塔',
    ],
    hints: [
      '两人瞄准同一颗矿心即可合拉。',
      '各清一侧岩石。取得双环扣可延长下一次等待。',
      '先约好同一颗矿心。碎岩锥可穿过一块岩石。',
      '右侧等左侧清障，再挂矿心。',
      '搭档拖重物时交付快卷。',
      '一人穿石，另一人等钩子回位后接应。',
      '双环扣可以留给深处的矿心。',
      '时钟要在倒计时归零前回仓。',
      '清理礁石能扩大对侧的接钩角度。',
      '先约好矿心顺序，再分头取道具。',
    ],
  },
  ja: {
    title: '潮汐鉱湾',
    short: '全3面',
    full: '全10面',
    controls: '左は {left}、右は {right}、または画面の左右をタップ。Enter で開始。',
    start: '開始',
    next: '次の面',
    retry: '再挑戦',
    finish: '航海完了',
    goal: '目標',
    ring: '連結リング',
    drill: '岩砕き',
    boost: '高速巻き取り',
    lens: '照準器',
    closing: '回収中',
    bronze: '銅',
    silver: '銀',
    gold: '金',
    miss: '目標未達',
    names: [
      '干潮の波止場',
      '灯台の暗礁',
      '双子の鉱脈',
      '片潮の水路',
      '砂金の入り江',
      '砕岩峡',
      '段差の海溝',
      '潮時計の湾',
      '交差する礁門',
      '帰航の灯台',
    ],
    hints: [
      '同じ鉱核に二人のフックを掛けよう。',
      '両側の岩を片付けよう。リングは次の待ち時間を延ばす。',
      '先に狙う鉱核を決めよう。岩砕きは岩を一つ貫通する。',
      '左が岩を片付けてから右が鉱核を狙おう。',
      '相方が重い鉱石を引いている間に加速を取ろう。',
      '相方のフックが戻ってから岩を貫通しよう。',
      'リングを深い鉱核まで取っておこう。',
      '時計は時間切れ前に回収しよう。',
      '岩を片付けると反対側の狙える角度が広がる。',
      '鉱核の順番を決め、手分けして道具を取ろう。',
    ],
  },
};
const textures = voyageTextures();
const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
const context = canvas.getContext('2d')!;
const title = document.querySelector<HTMLElement>('h1')!;
const timing = document.querySelector<HTMLElement>('#timing')!;
const quota = document.querySelector<HTMLElement>('#quota')!;
const hint = document.querySelector<HTMLElement>('#hint')!;
const feedback = document.querySelector<HTMLElement>('#feedback')!;
const medals = document.querySelector<HTMLOListElement>('#medals')!;
const confirm = document.querySelector<HTMLButtonElement>('#action')!;
const short = document.querySelector<HTMLButtonElement>('#short')!;
const full = document.querySelector<HTMLButtonElement>('#full')!;
const controls = document.querySelector<HTMLElement>('#controls')!;
const input = createLocalInput(() => settings.keys);
const clock = createFixedStepClock();
let voyage = createLocalVoyage(3, settings.swingSpeed);
let lastLevel: 3 | 10 = 3;
let tick = 0;
let confirmRequested = false;
let summaryKey = '';

function resetVoyage(length: 3 | 10) {
  lastLevel = length;
  voyage = createLocalVoyage(length, settings.swingSpeed);
  input.drain();
  canvas.focus({ preventScroll: true });
  confirmRequested = false;
}

short.addEventListener('click', () => resetVoyage(3));
full.addEventListener('click', () => resetVoyage(10));
confirm.addEventListener('click', () => {
  confirmRequested = true;
  canvas.focus({ preventScroll: true });
});
const gear = document.querySelector<HTMLButtonElement>('#open')!;
function pauseForSettings() {
  input.setBlocked('settings', true);
  confirmRequested = false;
  clock.suspend();
}
gear.addEventListener('click', pauseForSettings);
dialog.addEventListener('close', () => {
  voyage.setSwingSpeed(settings.swingSpeed);
  input.setBlocked('settings', false);
  clock.suspend();
  canvas.focus({ preventScroll: true });
});
window.addEventListener('keydown', (event) => {
  if (dialog.open || event.defaultPrevented || document.hidden || !document.hasFocus()) return;
  if (event.code === 'Escape' && !event.repeat) {
    event.preventDefault();
    pauseForSettings();
    openSettings();
    return;
  }
  if (
    event.target instanceof HTMLButtonElement &&
    (event.code === 'Enter' || event.code === 'Space')
  )
    return;
  if (input.keyDown(event)) event.preventDefault();
});
canvas.addEventListener('pointerdown', (event) => {
  if (!input.pointerDown(event, canvas.getBoundingClientRect())) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', (event) => input.pointerUp(event.pointerId));
canvas.addEventListener('pointercancel', (event) => input.pointerCancel(event.pointerId));
function suspend() {
  const blocked = document.hidden || !document.hasFocus();
  input.setBlocked('blur', blocked);
  if (blocked) confirmRequested = false;
  clock.suspend();
}
document.addEventListener('visibilitychange', suspend);
window.addEventListener('focus', suspend);
window.addEventListener('blur', suspend);

function line(x: number, y: number, endX: number, endY: number, color: string, width: number) {
  context.strokeStyle = color;
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(endX, endY);
  context.stroke();
}

function disc(x: number, y: number, r: number, fill: string) {
  context.fillStyle = fill;
  context.beginPath();
  context.arc(x, y, r, 0, Math.PI * 2);
  context.fill();
}

function text(value: string, x: number, y: number, color: string, size: number) {
  context.font = '700 ' + size + 'px system-ui';
  context.textBaseline = 'middle';
  context.textAlign = 'center';
  context.fillStyle = color;
  context.fillText(value, x, y);
}

function sprite(key: string, x: number, y: number, size: number, angle = 0) {
  const image = textures.get(key)!;
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.drawImage(image, -size / 2, -size / 2, size, size);
  context.restore();
}
function draw() {
  context.clearRect(0, 0, canvas.width, canvas.height);
  const { game } = voyage;
  const heart = game.joint && game.items[game.joint.id];
  const progress = game.joint ? Math.min(1, (game.t - game.joint.start) / 1.35) : 0;
  const lift = heart && {
    x: heart.x + (640 - heart.x) * progress,
    y: heart.y + (142 - heart.y) * progress,
  };
  const palette = ['#6ce8ce', '#ffc97e'];
  for (const [seat, hook] of game.hooks.entries()) {
    const color = palette[seat]!;
    const x = lift ? lift.x + (seat ? 16 : -16) : hook.x + Math.sin(hook.a) * hook.d;
    const y = lift ? lift.y : 142 + Math.cos(hook.a) * hook.d;
    if (game.guide && hook.s === 'aim') {
      const hit = cast(game, hook);
      const drilling = game.drill && game.items[hit.id]?.k === 'rock';
      const target = drilling ? cast(game, hook, hit.id) : hit;
      line(
        hook.x,
        142,
        hook.x + Math.sin(hook.a) * target.dist,
        142 + Math.cos(hook.a) * target.dist,
        '#9be8ed8c',
        2,
      );
      if (drilling)
        disc(hook.x + Math.sin(hook.a) * hit.dist, 142 + Math.cos(hook.a) * hit.dist, 6, '#ffe093');
    }
    line(hook.x, 142, x, y, '#072638', 7);
    line(hook.x, 142, x, y, color, 3);
    sprite('winch' + seat, hook.x, 142, 156);
    sprite('hook' + seat, x, y, 46, -hook.a);
    const key = keyLabel(seat ? settings.keys.right : settings.keys.left);
    context.fillStyle = '#062133eb';
    context.beginPath();
    context.roundRect(hook.x - 52, 12, 104, 38, 12);
    context.fill();
    text(key, hook.x, 31, color, 24);
  }
  for (const item of game.items) {
    if (item.state === 'gone') continue;
    const carrier = game.hooks.find((hook) => hook.id === item.id);
    let { x, y } = item;
    if (carrier && item.state === 'lift') {
      x = carrier.x + Math.sin(carrier.a) * carrier.d;
      y = 142 + Math.cos(carrier.a) * carrier.d + item.r * 0.5;
    } else if (item.state === 'pair' && lift) {
      ({ x, y } = lift);
    }
    const active = item.state === 'wait' || item.state === 'pair';
    if (active) disc(x, y, item.r + 5, '#ffda73');
    sprite(item.k, x, y, item.r * (item.k === 'heart' ? 2.7 : 2.48));
    if (carrier && item.state === 'wait') {
      disc(x, y, 24, '#301c34eb');
      text(Math.max(0, carrier.hold - game.t).toFixed(1), x, y, '#ffefb8', 24);
    }
  }
}

function updateHud() {
  const locale = settings.language === 'zh-CN' ? 'zh' : settings.language;
  document.documentElement.lang = locale;
  const labels = strings[locale];
  const { game, levelId, result } = voyage;
  title.textContent = labels.title + ' · ' + labels.names[levelId - 1];
  short.textContent = labels.short;
  full.textContent = labels.full;
  short.setAttribute('aria-pressed', String(lastLevel === 3));
  full.setAttribute('aria-pressed', String(lastLevel === 10));
  controls.textContent = labels.controls
    .replace('{left}', keyLabel(settings.keys.left))
    .replace('{right}', keyLabel(settings.keys.right));
  timing.textContent = `${levelId}/${lastLevel} · ${Math.ceil(game.time)} s · ${voyage.swingSpeed.toFixed(1)}×`;
  quota.textContent = `${labels.goal} ${game.score} / ${voyage.goal}`;
  hint.textContent = labels.hints[levelId - 1]!;
  const powers = [
    game.ring && labels.ring,
    game.drill && labels.drill,
    game.guide && labels.lens,
    game.fast > game.t && labels.boost,
  ].filter(Boolean);
  feedback.textContent = result
    ? (result.medal ? labels[result.medal] : labels.miss) + ' · ' + result.score
    : game.mode === 'closing'
      ? labels.closing
      : powers.join(' · ');
  confirm.hidden = (game.mode !== 'ready' && game.mode !== 'done') || voyage.finished;
  confirm.textContent =
    game.mode !== 'done' ? labels.start : result?.medal ? labels.next : labels.retry;
  const results = voyage.results;
  const key = JSON.stringify([locale, lastLevel, voyage.finished, results]);
  if (key !== summaryKey) {
    summaryKey = key;
    medals.setAttribute('aria-label', voyage.finished ? labels.finish : labels.goal);
    medals.replaceChildren(
      ...results.map((entry) => {
        const item = document.createElement('li');
        item.textContent =
          labels.names[entry.levelId - 1] +
          ' · ' +
          (entry.medal ? labels[entry.medal] : labels.miss);
        return item;
      }),
    );
  }
  if (voyage.finished) feedback.textContent = labels.finish + ' · ' + feedback.textContent;
}

function frame(now: number) {
  if (dialog.open || document.hidden || !document.hasFocus()) {
    clock.suspend();
    requestAnimationFrame(frame);
    return;
  }
  const target = clock.update(now);
  while (tick < target) {
    const actions = input.drain();
    if (confirmRequested) {
      actions.unshift({ type: 'start' });
      confirmRequested = false;
    }
    voyage.advance(actions);
    tick++;
  }
  draw();
  updateHud();
  requestAnimationFrame(frame);
}
draw();
updateHud();
requestAnimationFrame(frame);
