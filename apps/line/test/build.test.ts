import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { expect, it, vi, afterEach } from 'vitest';
import { readBuild } from '../config.ts';

const env = {
  TIDEHOOK_TARGET: 'development',
  TIDEHOOK_DEVELOPMENT_BUILD: 'trial-01',
  TIDEHOOK_DEVELOPMENT_LIFF_ID: '1234-test',
  TIDEHOOK_PRODUCTION_LIFF_ID: '5678-live',
};
afterEach(() => {
  vi.unstubAllEnvs();
});
it('never falls back to live settings', () => {
  expect(() => readBuild({})).toThrow('TIDEHOOK_TARGET');
  expect(() => readBuild({ ...env, TIDEHOOK_TARGET: 'review' })).toThrow('REVIEW_BUILD');
  expect(() => readBuild({ ...env, TIDEHOOK_DEVELOPMENT_LIFF_ID: '' })).toThrow(
    'DEVELOPMENT_LIFF_ID',
  );
  expect(() => readBuild({ ...env, TIDEHOOK_DEVELOPMENT_LIFF_ID: 'bad' })).toThrow('Invalid LIFF');
});
it('isolates each target', () => {
  for (const target of ['development', 'review', 'production']) {
    const prefix = 'TIDEHOOK_' + target.toUpperCase();
    expect(
      readBuild({
        TIDEHOOK_TARGET: target,
        [prefix + '_BUILD']: target,
        [prefix + '_LIFF_ID']: '123-test',
      }),
    ).toEqual({ target, build: target, liffId: '123-test' });
  }
});
it('builds an entry with root-relative assets and only the selected public config', async () => {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const result = await build({
    root: fileURLToPath(new URL('../', import.meta.url)),
    logLevel: 'silent',
    build: { write: false },
  });
  if (!('output' in result)) throw Error('Unexpected build output');
  const html = result.output.find((asset) => asset.fileName === 'index.html');
  expect(html?.type === 'asset' && html.source).toContain('src="/assets/');
  const js = result.output.map((asset) => (asset.type === 'chunk' ? asset.code : '')).join('');
  expect(js).toContain('trial-01');
  expect(js).not.toContain('5678-live');
});
