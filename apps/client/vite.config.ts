import { defineConfig } from 'vite';

// The page and its socket share one origin, as they do behind the gateway (ADR 0007).
const proxy = { '/ws': { target: 'ws://127.0.0.1:18059', ws: true } };

export default defineConfig({ server: { proxy }, preview: { proxy } });
