import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: 'public',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  server: { proxy: { '/api': 'http://localhost:8788' } },
  test: { include: ['tests/**/*.test.js'], environment: 'node' },
});
