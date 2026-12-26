import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rolldownOptions: { input: { trial: 'index.html', voyage: 'voyage.html' } },
  },
});
