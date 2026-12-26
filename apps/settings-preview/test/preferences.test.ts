import { expect, it } from 'vitest';
import {
  bindKey,
  defaults,
  readPreferences,
  serializePreferences,
  systemLanguage,
} from '../src/preferences.ts';

it('uses the first supported system language', () => {
  expect(systemLanguage(['fr-FR', 'ja-JP', 'en'])).toBe('ja');
  expect(systemLanguage(['zh-TW', 'zh-Hans-CN'])).toBe('zh-CN');
  expect(systemLanguage(['fr', 'de'])).toBe('en');
});

it('uses the required audio and keyboard defaults', () => {
  expect(defaults('ja')).toEqual({
    language: 'ja',
    swingSpeed: 1,
    audio: { master: 80, music: 50, effects: 80, jointCue: true, muteInBackground: true },
    keys: { left: 'KeyF', right: 'KeyJ' },
  });
});

it('updates only the selected player and rejects collisions and reserved keys', () => {
  const settings = defaults('en');
  expect(bindKey(settings, 'left', 'KeyJ')).toEqual({ error: 'duplicateKey' });
  expect(bindKey(settings, 'right', 'Enter')).toEqual({ error: 'unsupportedKey' });
  expect(bindKey(settings, 'right', 'Escape')).toEqual({ error: 'unsupportedKey' });
  expect(bindKey(settings, 'left', 'ArrowLeft')).toEqual({
    settings: { ...settings, keys: { left: 'ArrowLeft', right: 'KeyJ' } },
  });
  expect(settings.keys).toEqual({ left: 'KeyF', right: 'KeyJ' });
});

it('round-trips a versioned preference record independently of the next system language', () => {
  const original = defaults('ja');
  const settings = {
    ...original,
    audio: { ...original.audio, music: 0, master: 100, jointCue: false },
    keys: { left: 'Space', right: 'Digit3' },
  };
  const encoded = serializePreferences(settings);
  expect(JSON.parse(encoded).version).toBe(1);
  expect(readPreferences(encoded, 'en')).toEqual(settings);
});

it('falls back from invalid fields and unknown versions', () => {
  expect(readPreferences('{', 'ja')).toEqual(defaults('ja'));
  expect(readPreferences('{"version":2,"language":"en"}', 'ja')).toEqual(defaults('ja'));
  const raw =
    '{"version":1,"language":"en","audio":{"master":101,"music":12,"effects":false},"keys":{"left":"Space","right":"Space"}}';
  expect(readPreferences(raw, 'ja')).toEqual({
    ...defaults('en'),
    audio: { ...defaults('en').audio, music: 12 },
  });
});

it('restores swing preferences and defaults legacy or invalid records to normal', () => {
  expect(
    readPreferences(serializePreferences({ ...defaults('ja'), swingSpeed: 0.8 }), 'en').swingSpeed,
  ).toBe(0.8);
  for (const swingSpeed of [undefined, null, 0, 42, '1.2']) {
    expect(
      readPreferences(JSON.stringify({ version: 1, swingSpeed, language: 'ja' }), 'en'),
    ).toEqual(defaults('ja'));
  }
});
