import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    // Online play while developing: run `npm run server` next to `npm run dev`, and
    // Vite passes the API and WebSocket requests on to it.
    proxy: {
      '/api': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
  build: {
    // three.js alone is ~600 kB (about 160 kB gzipped); with the 3D scene and the
    // pieces carved in code (Phase 7) its chunk is ~705 kB. It loads AFTER the 2D
    // board (see the import() in src/main.js), so the default 500 kB warning is
    // expected here - this line only catches unexpected growth.
    chunkSizeWarningLimit: 750,
  },
  test: {
    environment: 'node', // the controller, PieceSet and (later) the parser are plain JS - no browser needed
    include: ['tests/**/*.test.js'],
  },
});
