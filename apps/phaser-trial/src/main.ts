import Phaser from 'phaser';
import { cast, type Game, type Hook } from '@tidehook/core';
import { createArt } from './art.ts';
import lagoon from './lagoon.svg?url';
import { carriesItem, expected, Trial } from './trial.ts';
import './style.css';

const el = (id: string) => document.getElementById(id)!;
const control = el('control') as HTMLButtonElement;
const reset = el('reset') as HTMLButtonElement;
let trial = new Trial();
let playing = false;
let visible = !document.hidden && document.hasFocus();

function syncVisibility() {
  visible = !document.hidden && document.hasFocus();
  trial.suspend();
  panel();
}

function panel() {
  const { game, frame, sampleMs, intervals, fps } = trial;
  const done = game.mode === 'done';
  control.disabled = trial.contextLost;
  reset.disabled = trial.contextLost || (!playing && game.mode === 'ready');
  if (trial.contextLost) {
    el('status').textContent = '渲染暂停';
    el('notice').textContent = 'WebGL 中断，等待恢复';
    document.body.dataset.state = 'error';
    return;
  }
  el('score').textContent = String(game.score);
  el('seconds').textContent = String(Math.ceil(game.time)).padStart(2, '0');
  el('fps').textContent = intervals ? fps.toFixed(1) : '—';
  el('sample').textContent = (sampleMs / 1000).toFixed(1);
  el('count').textContent = String(intervals);
  el('tick').textContent = String(frame);
  el('status').textContent = done
    ? trial.matches
      ? '回放一致'
      : '结果不一致'
    : !playing
      ? game.mode === 'ready'
        ? '准备就绪'
        : '已暂停'
      : visible
        ? '采样中'
        : '失焦暂停';
  el('action').textContent = done
    ? '再次试验'
    : playing
      ? '暂停'
      : game.mode === 'ready'
        ? '开始试验'
        : '继续试验';
  document.body.dataset.state = done
    ? trial.matches
      ? 'done'
      : 'error'
    : playing && visible
      ? 'run'
      : 'idle';
  el('notice').textContent = done
    ? trial.matches
      ? '结算一致  ·  2,990 分'
      : '结算结果与基准不一致'
    : game.t < game.until
      ? game.notice
      : game.fast > game.t
        ? '快卷  ×1.6'
        : game.guide
          ? '双人瞄准'
          : '';
}

function tip(game: Game, h: Hook, distance = h.d) {
  if (h.s === 'pair' && game.joint)
    return { x: 640, y: 521 - (370 * (game.t - game.joint.start)) / 1.35 };
  return { x: h.x + Math.sin(h.a) * distance, y: 142 + Math.cos(h.a) * distance };
}

class Bay extends Phaser.Scene {
  private items: Phaser.GameObjects.Image[] = [];
  private claws: Phaser.GameObjects.Image[] = [];
  private bubbles: Phaser.GameObjects.Image[] = [];
  private lines!: Phaser.GameObjects.Graphics;
  private nextPanel = 0;

  preload() {
    this.load.svg('bay', lagoon);
  }

  create() {
    createArt(this);
    this.add.image(640, 360, 'bay');
    for (let i = 0; i < 65; i++) {
      this.bubbles.push(
        this.add
          .image((i * 179) % 1280, 0, 'bubble')
          .setScale(0.08 + (i % 8) * 0.032)
          .setAlpha(0.25 + (i % 4) * 0.13),
      );
    }
    this.lines = this.add.graphics();
    for (const m of trial.game.items) {
      const size = m.k === 'heart' ? 144 : m.r * 2.56;
      this.items.push(this.add.image(m.x, m.y, m.k).setDisplaySize(size, size));
    }
    for (const [i, h] of trial.game.hooks.entries()) {
      this.claws.push(this.add.image(h.x, 188, 'hook' + i).setScale(0.5));
      this.add.image(h.x, 142, 'winch' + i).setScale(0.5);
    }
    el('engine').textContent = 'Phaser ' + Phaser.VERSION;
    el('backend').textContent = this.game.renderer.type === Phaser.WEBGL ? 'WebGL' : 'Canvas';
    el('total').textContent = String(expected.frames);
    const renderer = this.game.renderer;
    const contextLost = () => {
      trial.setContextLost(true);
      panel();
    };
    const contextRestored = () => {
      trial.setContextLost(false);
      panel();
    };
    renderer.on(Phaser.Renderer.Events.LOSE_WEBGL, contextLost);
    renderer.on(Phaser.Renderer.Events.RESTORE_WEBGL, contextRestored);
    if ('contextLost' in renderer && renderer.contextLost) contextLost();
    control.onclick = () => {
      if (trial.game.mode === 'done') trial = new Trial();
      playing = !playing;
      syncVisibility();
    };
    reset.onclick = () => {
      trial = new Trial();
      playing = false;
      panel();
    };
    window.addEventListener('blur', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    document.addEventListener('visibilitychange', syncVisibility);
    this.game.events.on(Phaser.Core.Events.POST_RENDER, this.sample, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      renderer.off(Phaser.Renderer.Events.LOSE_WEBGL, contextLost);
      renderer.off(Phaser.Renderer.Events.RESTORE_WEBGL, contextRestored);
      window.removeEventListener('blur', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
      document.removeEventListener('visibilitychange', syncVisibility);
      this.game.events.off(Phaser.Core.Events.POST_RENDER, this.sample, this);
    });
    panel();
  }

  private sample() {
    if (!playing || !visible || trial.contextLost) return;
    const now = performance.now();
    trial.rendered(now);
    if (trial.game.mode === 'done') playing = false;
    if (!playing || now >= this.nextPanel) {
      this.nextPanel = now + 100;
      panel();
    }
  }

  override update(time: number) {
    if (playing && visible) trial.update(performance.now());
    const game = trial.game;
    this.bubbles.forEach(
      (b, i) => (b.y = 715 - ((time * (0.011 + (i % 3) * 0.006) + i * 91) % 553)),
    );
    this.lines.clear();
    for (const item of game.items) {
      const sprite = this.items[item.id]!;
      sprite.setVisible(item.state !== 'gone');
      if (item.state === 'free' || item.state === 'wait') sprite.setPosition(item.x, item.y);
    }
    game.hooks.forEach((h, i) => {
      const end = tip(game, h);
      const color = i === 0 ? 0x57ffe1 : 0xff9956;
      if (game.guide && h.s === 'aim') {
        const range = cast(game, h).dist;
        this.lines.fillStyle(color, 0.8);
        for (let d = h.d + 14; d < range; d += 15) {
          const p = tip(game, h, d);
          this.lines.fillCircle(p.x, p.y, 2);
        }
      }
      this.lines.lineStyle(6, 0x072139).lineBetween(h.x, 142, end.x, end.y);
      this.lines.lineStyle(3, color).lineBetween(h.x, 142, end.x, end.y);
      const loaded = carriesItem(h);
      if (loaded) this.items[h.id]!.setPosition(end.x, end.y);
      const angle = Math.atan2(end.x - h.x, end.y - 142);
      const offset = loaded ? game.items[h.id]!.r * 0.8 : 0;
      this.claws[i]!.setPosition(
        end.x - Math.sin(angle) * offset,
        end.y - Math.cos(angle) * offset,
      ).setRotation(-angle);
    });
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  width: 1280,
  height: 720,
  parent: 'game',
  backgroundColor: '#073e56',
  scene: Bay,
  banner: false,
  audio: { noAudio: true },
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
});
