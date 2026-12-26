import type { Scene } from 'phaser';

type Brush = CanvasRenderingContext2D;

// Cache the same original paintings for the benchmark and the playable voyage.
type TextureSink = (key: string, canvas: HTMLCanvasElement) => void;
function texture(add: TextureSink, key: string, size: number, draw: (c: Brush) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * 2;
  const c = canvas.getContext('2d')!;
  c.scale(2, 2);
  c.translate(size / 2, size / 2);
  c.lineJoin = c.lineCap = 'round';
  draw(c);
  add(key, canvas);
}

function paint(c: Brush, d: string, fill: string, border?: string, width = 2) {
  const p = new Path2D(d);
  c.fillStyle = fill;
  c.fill(p);
  if (border) {
    c.strokeStyle = border;
    c.lineWidth = width;
    c.stroke(p);
  }
}

function disc(c: Brush, x: number, y: number, r: number, fill: string, border?: string, width = 2) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
  if (border) {
    c.lineWidth = width;
    c.strokeStyle = border;
    c.stroke();
  }
}

function glint(c: Brush, x: number, y: number) {
  c.save();
  c.translate(x, y);
  paint(c, 'M0-10L2-2 8 0 2 2 0 10 -2 2 -8 0 -2 -2Z', '#ffffeb');
  c.restore();
}

const ink = '#08293e';
const brass = '#ffce63';
const cream = '#fff2b9';

function mineral(c: Brush, light: string, top: string, face: string, shade: string, base: string) {
  const outline = 'M-31-7L-20-24 1-30 21-22 32-4 24 14 5 27 -16 24 -29 14Z';
  paint(c, outline, base, ink, 5);
  paint(c, 'M-31-7L-20-24 1-30 21-22 14-8 -13-3Z', top);
  paint(c, 'M-13-3L14-8 19 10 3 22 -12 14Z', face);
  paint(c, 'M-31-7L-13-3 -12 14 -19 21 -29 14Z', shade);
  paint(c, 'M14-8L21-22 32-4 24 14 19 10Z', shade);
  paint(c, 'M-20-24L-13-3 -31-7Z', light);
  paint(c, 'M-13-3L1-30 21-22Z', light);
  paint(c, 'M-13-3L-3 1 14-8Z', top);
  paint(c, 'M-12 14L3 22 5 27 -16 24Z', shade);
}

function token(c: Brush, color: string) {
  disc(c, 0, 0, 25, '#a45828', ink, 3);
  disc(c, 0, -2, 23, brass, cream, 2);
  disc(c, 0, -2, 19, color, '#904528');
}

function winch(c: Brush, color: string, dark: string) {
  paint(c, 'M-67-2H67L55 12H-52Z', '#163b54', ink, 4);
  paint(c, 'M-66-4H65L61 3H-63Z', color);
  paint(c, 'M-55-5V-18H-40V-29H-19L-11-6Z', dark, ink, 4);
  paint(c, 'M-51-16H-38V-9H-51Z', brass);
  paint(c, 'M22-4L36-28H47L50-4Z', color, ink, 4);
  paint(c, 'M-30-10L-20-46H20L30-10Z', ink);
  disc(c, 0, -25, 27, color, ink, 4);
  disc(c, 0, -25, 19, dark, ink, 3);
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4;
    disc(c, 15 * Math.cos(a), -25 + 15 * Math.sin(a), 2, cream);
  }
  disc(c, 0, -25, 10, brass, ink, 3);
  disc(c, 0, -25, 4, ink);
  paint(c, 'M-18-48L-9-55H9L18-48Z', cream, ink, 3);
  paint(c, 'M-57-13V-66H-53V-13Z', ink);
  paint(c, 'M-54-66H-13L-22-54 -13-41H-54Z', color, ink, 3);
  c.fillStyle = ink;
  c.font = 'bold 16px Arial';
  c.fillText(color === teal ? 'P1' : 'P2', -49, -48);
  for (const x of [-46, 46]) disc(c, x, 5, 8, '#10273d', ink, 2);
  for (const x of [-46, 46]) disc(c, x, 5, 4, '#a1edeb');
}

const teal = '#57ffe1';
const amber = '#ff9956';

export function createArt(scene: Scene) {
  paintTextures((key, canvas) => scene.textures.addCanvas(key, canvas));
}

export function voyageTextures() {
  const textures = new Map<string, HTMLCanvasElement>();
  paintTextures((key, canvas) => textures.set(key, canvas));
  texture(
    (key, canvas) => textures.set(key, canvas),
    'ring',
    64,
    (c) => {
      token(c, '#922c62');
      for (const x of [-7, 7]) disc(c, x, -2, 9, 'transparent', cream, 4);
      glint(c, 11, -13);
    },
  );
  texture(
    (key, canvas) => textures.set(key, canvas),
    'drill',
    64,
    (c) => {
      token(c, '#374886');
      paint(c, 'M-12 11L-4 -11 10 3Z', '#b6f4ff', ink, 2);
      paint(c, 'M-7 -10L1 -17 16 -2 9 5Z', brass, ink, 2);
      paint(c, 'M-8 2L2 5 M-5 -4L7 0', 'transparent', '#396980', 2);
    },
  );
  return textures;
}

function paintTextures(add: TextureSink) {
  texture(add, 'ore', 80, (c) => mineral(c, '#ffcc95', '#ffa36a', '#e2804a', '#bc5034', '#7e342d'));
  texture(add, 'gold', 80, (c) => {
    mineral(c, '#fff7ab', '#ffe259', '#ffb31d', '#ed8213', '#b34a16');
    glint(c, 16, -19);
  });
  texture(add, 'rock', 80, (c) =>
    mineral(c, '#98aaba', '#667b95', '#435370', '#35415c', '#202b47'),
  );
  texture(add, 'gem', 64, (c) => {
    paint(c, 'M-25-6L-14-20H14L25-6 0 22Z', '#069ae8', ink, 4);
    paint(c, 'M-25-6L-14-20 -9-6 0 22Z', '#82efff');
    paint(c, 'M-9-6H9L0 22Z', '#21dfff');
    paint(c, 'M-14-20H14L-9-6Z', '#ddffff');
    paint(c, 'M14-20L25-6H-9Z', '#59f2fd');
    glint(c, -11, -13);
  });
  texture(add, 'heart', 144, (c) => {
    c.shadowColor = '#ff405e';
    c.shadowBlur = 38;
    paint(
      c,
      'M0-36L14-47 35-44 52-26 52-5 43 12 0 53 -43 12 -52-5 -52-26 -35-44 -14-47Z',
      '#c42250',
      '#501b43',
      7,
    );
    c.shadowBlur = 0;
    paint(c, 'M0-36L14-47 35-44 52-26 39-15 0-8 -39-15 -52-26 -35-44 -14-47Z', '#ff8581');
    paint(c, 'M0-36L20-33 35-44 39-15 0-8 -39-15 -35-44 -20-33Z', '#ff4a5b');
    paint(c, 'M-39-15L0-26 39-15 27 9 0 42 -27 9Z', '#ed2448');
    paint(c, 'M0 42L27 9 0 2 -27 9Z', '#ff5b62');
    paint(c, 'M39-15L52-26 52-5 43 12 0 53 27 9Z', '#9d1346');
    paint(c, 'M-39-15L-52-26 -52-5 -43 12 0 53 -27 9Z', '#ff5363');
    for (const x of [-17, 17]) {
      disc(c, x, -5, 11, brass, '#882540', 3);
      disc(c, x, -5, 6, '#671d40');
    }
    glint(c, -33, -34);
  });
  texture(add, 'boost', 64, (c) => {
    token(c, '#c74a31');
    paint(c, 'M1-19L-12 1H-3L-6 16 12-6H3L9-19Z', '#fff99c', '#8d2f30');
  });
  texture(add, 'lens', 64, (c) => {
    token(c, '#087e8b');
    paint(c, 'M1 1L12 12', '#fff', cream, 5);
    disc(c, -4, -6, 10, '#91f8ea', cream, 3);
    disc(c, -7, -9, 3, '#fff');
  });
  texture(add, 'clock', 64, (c) => {
    token(c, '#456297');
    disc(c, 0, -2, 15, cream);
    paint(c, 'M0-13V-2L8 3', 'transparent', ink, 4);
  });
  for (const [id, color, dark] of [
    [0, teal, '#0498a3'],
    [1, amber, '#c45135'],
  ] as const) {
    texture(add, 'winch' + id, 160, (c) => winch(c, color, dark));
    texture(add, 'hook' + id, 56, (c) => {
      paint(c, 'M-6-23H6V-9H-6Z', brass, ink, 3);
      paint(c, 'M0-11L-16 2 -15 14 -5 19 -9 6 0-1 9 6 5 19 15 14 16 2Z', color, ink, 3);
      disc(c, 0, -9, 7, cream, ink, 3);
      disc(c, 0, -9, 3, dark);
    });
  }
  texture(add, 'bubble', 24, (c) => {
    disc(c, 0, 0, 8, '#c5ffff1a', '#bcffffa0', 1);
    disc(c, -3, -4, 2, '#fff');
  });
}
