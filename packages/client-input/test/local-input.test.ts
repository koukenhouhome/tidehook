import { expect, it } from 'vitest';
import { init, stepLocalRound } from '@tidehook/core';
import { createLocalInput } from '@tidehook/client-input';
import {
  bindKey,
  defaults,
  readPreferences,
  serializePreferences,
} from '../../../apps/settings-preview/src/preferences.ts';

const start = { type: 'start' };
const left = { type: 'fire', player: 0 };
const right = { type: 'fire', player: 1 };
const bounds = { left: 50, top: 25, width: 640, height: 360 };
const point = (pointerId: number, clientX: number, clientY = 100) => ({
  pointerId,
  clientX,
  clientY,
  button: 0,
  defaultPrevented: false,
});
const key = (code: string) => ({
  code,
  repeat: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  isComposing: false,
  defaultPrevented: false,
});
const initial = defaults('zh-CN');
const create = () => createLocalInput(() => initial.keys);

it('queues default physical keys in order and ignores repeats, shortcuts and handled input', () => {
  const input = create();
  for (const code of ['Enter', 'KeyF', 'KeyJ']) {
    expect(input.keyDown(key(code))).toBe(true);
    expect(input.keyDown({ ...key(code), repeat: true })).toBe(true);
    for (const flag of [
      'ctrlKey',
      'altKey',
      'metaKey',
      'shiftKey',
      'isComposing',
      'defaultPrevented',
    ]) {
      expect(input.keyDown({ ...key(code), [flag]: true })).toBe(false);
    }
  }
  expect(input.keyDown(key('Escape'))).toBe(false);
  expect(input.drain()).toEqual([start, left, right]);
});

it('suppresses scrolling for held bindings without firing again', () => {
  const input = createLocalInput(() => ({ left: 'Space', right: 'ArrowDown' }));
  for (const code of ['Space', 'ArrowDown']) {
    expect(input.keyDown(key(code))).toBe(true);
    expect(input.keyDown({ ...key(code), repeat: true })).toBe(true);
    expect(input.keyDown({ ...key(code), repeat: true, ctrlKey: true })).toBe(false);
  }
  expect(input.keyDown({ ...key('ArrowUp'), repeat: true })).toBe(false);
  expect(input.drain()).toEqual([left, right]);
});

it('reads live settings and restored preferences without rebuilding the input queue', () => {
  let preferences = initial;
  const input = createLocalInput(() => preferences.keys);
  input.keyDown(key('KeyF'));
  for (const [player, code] of [
    ['left', 'KeyA'],
    ['right', 'KeyL'],
  ] as const) {
    const result = bindKey(preferences, player, code);
    if ('error' in result) throw new Error(result.error);
    preferences = result.settings;
  }
  expect(input.keyDown(key('KeyF'))).toBe(false);
  expect(input.keyDown(key('KeyJ'))).toBe(false);
  input.keyDown(key('KeyA'));
  preferences = readPreferences(serializePreferences(preferences), 'en');
  input.keyDown(key('KeyL'));
  input.keyDown(key('Enter'));
  expect(input.drain()).toEqual([left, left, right, start]);
  const settled = init();
  settled.mode = 'done';
  input.keyDown(key('Enter'));
  expect(stepLocalRound(settled, input.drain()).mode).toBe('play');
});

it('tracks simultaneous contacts and allows reuse only after release or cancellation', () => {
  const input = create();
  expect(input.pointerDown(point(7, 50, 25), bounds)).toBe(true);
  expect(input.pointerDown(point(8, 370), bounds)).toBe(true);
  expect(input.pointerDown(point(7, 600), bounds)).toBe(false);
  expect(input.drain()).toEqual([left, right]);
  input.pointerUp(8);
  input.pointerCancel(7);
  expect(input.drain()).toEqual([]);
  input.pointerDown(point(8, 369.9), bounds);
  input.pointerDown(point(7, 689.9, 384.9), bounds);
  expect(input.drain()).toEqual([left, right]);
});

it('preserves quick taps and cancels only the pending shot for that contact', () => {
  const input = create();
  input.pointerDown(point(1, 80), bounds);
  input.pointerUp(1);
  input.pointerDown(point(1, 600), bounds);
  input.pointerDown(point(2, 600), bounds);
  input.pointerCancel(1);
  expect(input.drain()).toEqual([left, right]);
});

it('excludes letterboxing, empty areas, secondary clicks and handled pointers', () => {
  const input = create();
  for (const event of [
    point(1, 49),
    point(1, 690),
    point(1, 100, 24),
    point(1, 100, 385),
    { ...point(1, 110), button: 2 },
    { ...point(1, 110), defaultPrevented: true },
  ]) {
    expect(input.pointerDown(event, bounds)).toBe(false);
  }
  expect(input.pointerDown(point(1, 50), { ...bounds, width: 0 })).toBe(false);
  expect(input.drain()).toEqual([]);
});

it.each(['blur', 'settings'] as const)(
  'drops stale events on %s and respects overlapping blocks',
  (reason) => {
    const input = create();
    const other = reason === 'blur' ? 'settings' : 'blur';
    input.keyDown(key('KeyJ'));
    input.pointerDown(point(3, 60), bounds);
    input.setBlocked(reason, true);
    expect(input.drain()).toEqual([]);
    expect(input.keyDown(key('Enter'))).toBe(false);
    input.setBlocked(other, true);
    input.setBlocked(reason, false);
    expect(input.pointerDown(point(3, 60), bounds)).toBe(false);
    input.setBlocked(other, false);
    expect(input.drain()).toEqual([]);
    expect(input.pointerDown(point(3, 60), bounds)).toBe(true);
    expect(input.drain()).toEqual([left]);
  },
);

it('delivers mixed input once to the next local simulation tick', () => {
  const input = create();
  input.keyDown(key('Enter'));
  input.pointerDown(point(4, 600), bounds);
  input.keyDown(key('KeyF'));
  const actions = input.drain();
  expect(actions).toEqual([start, right, left]);
  const game = stepLocalRound(init(), actions);
  expect(game.hooks.map((hook) => hook.shots)).toEqual([1, 1]);
  expect(input.drain()).toEqual([]);
});
