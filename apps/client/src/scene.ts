import { cast, pointsFor, type Item } from '@tidehook/core';
import { voyageTextures } from '../../phaser-trial/src/art.ts';
import { drawRig, drawSea, drawTreasure } from '../../phaser-trial/src/motion.ts';
import { jointLift, type Frame, type News } from './round-view.ts';

const pivotY = 142;
const noteLastsMs = 1300;
const colors = ['#6ce8ce', '#ffc97e'];

export interface Labels {
  readonly you: string;
  readonly partner: string;
  /** Shown instead of points for items that are worth none. */
  readonly effects: Partial<Record<Item['k'], string>>;
}

/** Draws one round on a 1280 by 720 canvas, in the style of the same-screen voyage. */
export function createScene(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')!;
  const textures = voyageTextures();
  let notes: { text: string; x: number; y: number; color: string; from: number }[] = [];

  function text(value: string, x: number, y: number, color: string, size: number) {
    context.font = `700 ${size}px system-ui`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineWidth = 6;
    context.strokeStyle = '#062133';
    context.strokeText(value, x, y);
    context.fillStyle = color;
    context.fillText(value, x, y);
  }

  return {
    reset() {
      notes = [];
    },

    draw(frame: Frame, news: News[], seat: 0 | 1, labels: Labels, now: number, reduced: boolean) {
      const { game, poses } = frame;
      const time = now / 1000;
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (!reduced) drawSea(context, time, textures.get('bubble')!);

      const tips = poses.map(({ angle, length }, side) => ({
        x: game.hooks[side]!.x + Math.sin(angle) * length,
        y: pivotY + Math.cos(angle) * length,
      }));
      for (const [side, hook] of game.hooks.entries()) {
        const tip = tips[side]!;
        if (game.guide && hook.s === 'aim') {
          const hit = cast(game, hook);
          // A drill goes on through the first rock.
          const through = game.drill && game.items[hit.id]?.k === 'rock';
          const { dist } = through ? cast(game, hook, hit.id) : hit;
          context.strokeStyle = '#9be8ed8c';
          context.lineWidth = 2;
          context.beginPath();
          context.moveTo(hook.x, pivotY);
          context.lineTo(hook.x + Math.sin(hook.a) * dist, pivotY + Math.cos(hook.a) * dist);
          context.stroke();
          if (through) {
            context.fillStyle = '#ffe093';
            context.beginPath();
            context.arc(
              hook.x + Math.sin(hook.a) * hit.dist,
              pivotY + Math.cos(hook.a) * hit.dist,
              6,
              0,
              Math.PI * 2,
            );
            context.fill();
          }
        }
        drawRig(context, textures, side, hook, tip.x, tip.y, time, reduced);
        text(side === seat ? labels.you : labels.partner, hook.x, 30, colors[side]!, 26);
      }

      const lift = jointLift(game);
      for (const item of game.items) {
        if (item.state === 'gone') continue;
        const side = game.hooks.findIndex((hook) => hook.id === item.id);
        let { x, y } = item;
        if (item.state === 'lift' && side !== -1) {
          ({ x, y } = tips[side]!);
          y += item.r * 0.5;
        } else if (item.state === 'pair' && lift) ({ x, y } = lift);
        drawTreasure(
          context,
          textures.get(item.k)!,
          item,
          x,
          y,
          time,
          reduced,
          side === -1 ? undefined : side,
        );
        if (item.state === 'wait' && side !== -1) {
          const left = Math.max(0, game.hooks[side]!.hold - game.t);
          text(left.toFixed(1), x, y + 19, '#ffefb8', 24);
        }
      }

      for (const { kind, item, seat: by } of news) {
        if (kind !== 'score' || item === undefined) continue;
        const { k } = game.items[item]!;
        const points = pointsFor(k, by === undefined);
        notes.push({
          text: points ? `+${points}` : (labels.effects[k] ?? ''),
          x: by === undefined ? 640 : game.hooks[by].x,
          y: 225,
          color: by === undefined ? '#ffda73' : colors[by]!,
          from: now,
        });
      }
      notes = notes.filter(({ from }) => now - from < noteLastsMs);
      for (const note of notes) {
        const age = (now - note.from) / noteLastsMs;
        context.globalAlpha = 1 - age * age;
        text(note.text, note.x, note.y - (reduced ? 0 : age * 50), note.color, 34);
        context.globalAlpha = 1;
      }
    },
  };
}
