import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const packages = [
  'animation',
  'camera',
  'core',
  'geometry',
  'math',
  'physics',
  'water',
  'renderer-core',
  'renderer-webgl2',
  'renderer-webgpu',
];

export default defineConfig({
  base: './',
  resolve: {
    alias: Object.fromEntries(
      packages.map((name) => [
        '@ure/' + name,
        fileURLToPath(new URL('../../../packages/' + name + '/src/index.ts', import.meta.url)),
      ]),
    ),
  },
  server: { host: '127.0.0.1', port: 5184, strictPort: true },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/packages/renderer-webgl2/')) return 'webgl2';
          if (id.includes('/packages/renderer-webgpu/')) return 'webgpu';
          if (id.includes('/packages/')) return 'seven';
        },
      },
    },
  },
});
