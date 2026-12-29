import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const serverPort = Number(process.env.WETLINE_PORT ?? 8790);

export default defineConfig({
  root: 'client',
  base: './',
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('./shared/src', import.meta.url)) },
  },
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/ws': { target: `ws://localhost:${serverPort}`, ws: true },
      '/api': { target: `http://localhost:${serverPort}` },
      '/office': { target: `http://localhost:${serverPort}` },
    },
  },
  build: { outDir: '../dist/client', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  test: { root: '.', include: ['tests/**/*.test.ts'], environment: 'node' },
});
