import type { Hook, Item } from '@tidehook/core';

type Brush = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const fish = new Path2D('M-11 0Q-3 -8 10 0Q-3 8 -11 0');
const spark = new Path2D('M0 -1Q.08 -.1 .8 0Q.08 .1 0 1Q-.08 .1 -.8 0Q-.08 -.1 0 -1');

function glow(c: Brush, x: number, y: number, r: number, color: string) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  const light = c.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, color);
  light.addColorStop(1, '#fff4be00');
  c.fillStyle = light;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  c.restore();
}

function glint(c: Brush, x: number, y: number, r: number) {
  c.save();
  c.translate(x, y);
  c.scale(r, r);
  c.fillStyle = '#fffbd4';
  c.fill(spark);
  c.restore();
}

function arc(
  c: Brush,
  x: number,
  y: number,
  r: number,
  start: number,
  length: number,
  color: string,
  width: number,
) {
  c.beginPath();
  c.arc(x, y, r, start, start + length);
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke();
}

// Foreground light, wildlife and currents share the game's paused timeline.
export function drawSea(c: Brush, time: number, bubble: HTMLCanvasElement) {
  const phase = (time * tau) / 8;
  c.save();
  c.lineCap = 'round';
  c.globalCompositeOperation = 'lighter';
  const beam = Math.cos(phase * 2);
  c.save();
  c.translate(104, 32);
  c.scale(beam, 1);
  const light = c.createLinearGradient(0, 0, 340, 0);
  light.addColorStop(0, '#ffe282a6');
  light.addColorStop(1, '#ffda7600');
  c.fillStyle = light;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(340, -28);
  c.lineTo(340, 45);
  c.fill();
  c.restore();
  glow(c, 104, 32, 20 + 12 * Math.abs(beam), '#ffda78');
  for (let i = 0; i < 7; i++) {
    const x = 155 + i * 173 + 26 * Math.sin(phase + i);
    const rays = c.createLinearGradient(x, 148, x - 100, 485);
    rays.addColorStop(0, '#89fff41b');
    rays.addColorStop(1, '#60def900');
    c.fillStyle = rays;
    c.beginPath();
    c.moveTo(x, 145);
    c.lineTo(x + 35, 145);
    c.lineTo(x - 82, 490);
    c.lineTo(x - 239, 490);
    c.fill();
  }
  for (let i = 0; i < 84; i++) {
    const a = phase * (3 + (i % 4)) + i * 3.7;
    const x = ((i * 137) % 1280) + 10 * Math.sin(a);
    const y = 142 + ((i * 17) % 25) + 1.8 * Math.cos(a);
    c.globalAlpha = 0.29 + 0.24 * Math.sin(a);
    c.fillStyle = '#adfff8';
    c.beginPath();
    c.ellipse(x, y, 9 + 7 * Math.sin(a), 1.1, 0, 0, tau);
    c.fill();
  }
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  for (let i = 0; i < 16; i++) {
    const row = i % 8;
    const direction = i < 8 ? 1 : -1;
    const distance = (time * 39 + row * 27 + Math.floor(i / 8) * 760) % 1560;
    c.save();
    c.translate(
      direction === 1 ? distance - 130 : 1410 - distance,
      (i < 8 ? 221 : 462) + Math.sin(row * 9) * 22 + 6 * Math.sin(phase * 2 + i),
    );
    const size = 0.55 + 0.13 * (row % 4);
    c.scale(size * direction, size);
    c.fillStyle = '#00283b55';
    c.fill(fish);
    const fin = 3 + 2 * Math.sin(phase * 12 + i);
    c.beginPath();
    c.moveTo(-9, 0);
    c.lineTo(-16, -fin);
    c.lineTo(-16, fin);
    c.fill();
    c.restore();
  }
  for (let i = 0; i < 58; i++) {
    const travel = (time * (12 + (i % 5) * 4) + i * 79) % 531;
    const x = ((i * 373) % 1280) + 8 * Math.sin(i + phase * 2);
    const y = 680 - travel;
    const diameter = 3 + (i % 6) * 1.45;
    c.globalAlpha = 0.62 * Math.min(1, travel / 32, (531 - travel) / 32);
    c.drawImage(bubble, x, y, diameter, diameter);
  }
  c.restore();
}

export function drawRig(
  c: Brush,
  textures: ReadonlyMap<string, HTMLCanvasElement>,
  seat: number,
  hook: Hook,
  x: number,
  y: number,
  time: number,
  reduced: boolean,
) {
  const length = Math.hypot(x - hook.x, y - 142);
  const angle = Math.atan2(x - hook.x, y - 142);
  const color = seat === 0 ? '#6ce8ce' : '#ffc97e';
  c.save();
  c.translate(hook.x, 142);
  c.rotate(-angle);
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(0, length);
  c.lineWidth = 7;
  c.strokeStyle = '#072638';
  c.stroke();
  c.lineWidth = 3;
  c.strokeStyle = color;
  c.stroke();
  c.setLineDash([4, 10]);
  c.lineDashOffset = reduced ? 0 : -length;
  c.strokeStyle = '#fff8cf';
  c.lineWidth = 2;
  c.stroke();
  c.setLineDash([]);
  if (!reduced && (hook.s === 'out' || hook.s === 'back')) {
    for (let i = 0; i < 6; i++) {
      const distance = (time * 132 + i * 11) % 66;
      if (distance > length - 12) continue;
      c.globalAlpha = (1 - distance / 66) * 0.8;
      arc(
        c,
        (i % 2 ? 1 : -1) * (6 + distance * 0.14),
        length + (hook.s === 'out' ? -distance : distance),
        2 + (i % 3),
        0,
        tau,
        '#b9faff',
        1,
      );
    }
  }
  c.restore();
  c.save();
  c.translate(hook.x, 142);
  c.drawImage(textures.get('winch' + seat)!, -78, -78, 156, 156);
  if (!reduced) {
    c.translate(0, -24.4);
    c.rotate((length - 46) / 16);
    arc(c, 0, 0, 15, 0, tau, seat ? '#c45135' : '#0498a3', 6);
    for (let i = 0; i < 8; i++) {
      c.rotate(tau / 8);
      c.fillStyle = i === 0 ? '#fff' : '#ffdf88';
      c.fillRect(-1.6, 12, 3.2, i === 0 ? 6 : 3);
    }
    glow(c, 0, 0, 11 + 4 * Math.sin(time * Math.PI), '#ffce6877');
  }
  c.restore();
  c.save();
  c.translate(x, y);
  c.rotate(-angle);
  const claw = textures.get('hook' + seat)!;
  const closed = hook.s === 'wait' || hook.s === 'pair' || (hook.s === 'back' && hook.id >= 0);
  const opening = closed
    ? -0.3
    : hook.s === 'out'
      ? 0.24
      : reduced
        ? 0
        : 0.09 * Math.sin(time * Math.PI + seat);
  // Hinge both halves about the brass pin, leaving the stem fixed.
  const scale = 46 / 56;
  c.scale(scale, scale);
  c.drawImage(claw, 0, 0, 112, 38, -28, -28, 56, 19);
  for (const side of [-1, 1]) {
    c.save();
    c.translate(0, -9);
    c.rotate(-side * opening);
    c.drawImage(claw, side === 1 ? 56 : 0, 38, 56, 74, side === 1 ? 0 : -28, 0, 28, 37);
    c.restore();
  }
  arc(c, 0, -9, 6, 0, tau, '#ffe9ad', 2);
  c.restore();
}

export function drawTreasure(
  c: Brush,
  image: HTMLCanvasElement,
  item: Item,
  x: number,
  y: number,
  time: number,
  reduced: boolean,
  seat?: number,
) {
  const { r, k, state } = item;
  const phase = reduced ? 0 : (time * tau) / 4 + item.id * 2.4;
  const size = r * (k === 'heart' ? 2.7 : 2.48);
  c.save();
  c.translate(x, y);
  c.lineCap = 'round';
  if (k === 'heart') {
    const beat = Math.pow((1 + Math.cos(phase * 3)) / 2, 5);
    glow(c, 0, 0, r * (1.45 + 0.4 * beat), '#ff48688c');
    if (state === 'pair' || state === 'wait') arc(c, 0, 0, r + 4, 0, tau, '#ffda73', 4);
    if (!reduced)
      arc(c, 0, 0, r * (1 + beat * 0.22), 0, tau, 'rgba(255,170,156,' + (1 - beat) * 0.38 + ')', 2);
  }
  c.drawImage(image, -size / 2, -size / 2, size, size);
  if (k === 'heart') {
    for (const index of [0, 1]) {
      const active = state === 'pair' || (state === 'wait' && index === seat);
      const socket = ((index ? 1 : -1) * size * 17) / 144;
      if (active) glow(c, socket, -5, 18, index ? '#ffbe4a' : '#67ffec');
      arc(c, socket, -5, 4, 0, tau, active ? '#fffad0' : '#ff8a82', active ? 6 : 1.5);
    }
  }
  if (reduced) {
    c.restore();
    return;
  }
  const pulse = (1 + Math.sin(phase * 2)) / 2;
  switch (k) {
    case 'ore':
    case 'gold':
    case 'gem':
    case 'rock':
    case 'heart': {
      const stone = k === 'rock';
      c.globalAlpha = stone ? 0.27 : 0.65;
      glint(c, -r * 0.45, r * -0.53, 1 + r * 0.36 * Math.pow(pulse, 4));
      c.globalAlpha = 1;
      if (stone) {
        const drift = (phase / tau) % 1;
        c.globalAlpha = Math.sin(drift * Math.PI);
        arc(
          c,
          r * 0.55 + Math.sin(phase) * 3,
          -r * (0.6 + drift),
          2 + drift,
          0,
          tau,
          '#99deea',
          1.2,
        );
      } else {
        arc(c, 0, 0, r * 0.81, phase, Math.PI * 0.39, '#fffad982', 1.8);
      }
      break;
    }
    case 'clock':
      c.translate(0, -2);
      c.rotate(phase * 2);
      c.strokeStyle = '#dc5534';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(0, 3);
      c.lineTo(0, -12);
      c.stroke();
      break;
    case 'lens':
      glint(c, -4 + Math.sin(phase) * 6, -6, 4 + 3 * pulse);
      break;
    case 'boost':
      glow(c, 0, -2, 22, 'rgba(255,252,125,' + pulse * 0.84 + ')');
      glint(c, 7, -12, 7 * pulse);
      break;
    case 'ring':
      for (const side of [-1, 1]) arc(c, side * 6.5, -2, 8.5, phase * side * 2, 2, 'white', 2.5);
      break;
    case 'drill':
      c.rotate(0.78);
      c.translate(0, 13);
      for (const side of [-1, 1]) {
        c.globalAlpha = 1 - pulse;
        arc(c, side * 6 * pulse, 9 * pulse, 2, 0, tau, '#ffe563', 2);
      }
      break;
  }
  c.restore();
}
