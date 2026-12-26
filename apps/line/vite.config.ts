import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { readBuild } from './config.ts';

export default defineConfig(({ isPreview }) => {
  const host = '127.0.0.1';
  const config = readBuild(process.env);
  const build = { outDir: 'dist/' + config.target };
  if (isPreview) {
    const cert = process.env.TIDEHOOK_PREVIEW_CERT,
      key = process.env.TIDEHOOK_PREVIEW_KEY;
    if (!cert || !key) throw Error('Set TIDEHOOK_PREVIEW_CERT and TIDEHOOK_PREVIEW_KEY');
    return {
      build,
      preview: {
        host,
        strictPort: true,
        https: { cert: readFileSync(cert), key: readFileSync(key) },
      },
    };
  }
  return {
    server: { host },
    envPrefix: 'TIDEHOOK_UNUSED_',
    define: { __LINE_BUILD__: JSON.stringify(config) },
    build,
  };
});
