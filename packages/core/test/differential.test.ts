import assert from 'node:assert/strict';
import { it } from 'vitest';
import prototype from '../../../prototype/game.js';
import { playReplay, type ReplayV1 } from '@tidehook/core';

// Independent seeds let Vitest rerun a single failing round by name.
const cases = Array.from({ length: 1000 }, (_, index) => ({
  round: index + 1,
  seed: 12345 + 104729 * index,
}));

it.each(cases)('round $round seed $seed matches the prototype every tick', ({ round, seed }) => {
  let state = seed;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const rate = 0.01 + random() * 0.1;
  const readyFrames = Math.floor(random() * 216);
  // Keep a dense stream for the reference. It never reads the replay cursor.
  // Allow 60 seconds of play, one extra clock and time to reel in the last item.
  const buttons = new Uint8Array(4500);
  const inputs: ReplayV1['inputs'][number][] = [];
  for (let frame = 0; frame < buttons.length; frame++) {
    let mask = 0;
    for (const player of [0, 1] as const) {
      if (random() < rate) {
        mask |= 1 << player;
        inputs.push({ frame, player });
      }
    }
    buttons[frame] = mask;
  }

  const reference = prototype.init();
  let expected = 0 - readyFrames;
  const game = playReplay({ version: 1, readyFrames, inputs }, (actual, frame) => {
    const where = 'round ' + round + ' seed ' + seed + ' frame ' + frame;
    assert.equal(frame, expected++, where);
    assert.ok(frame < buttons.length, where);
    if (frame === 0) reference.mode = 'play';
    const mask = buttons[frame] ?? 0;
    if (mask & 1) prototype.fire(reference, 0);
    if (mask & 2) prototype.fire(reference, 1);
    prototype.step(reference, 1 / 60);
    assert.deepStrictEqual(actual, reference, where);
  });
  assert.equal(reference.mode, 'done');
  assert.equal(game.mode, 'done');
  assert.equal(game.score, reference.score);
});
