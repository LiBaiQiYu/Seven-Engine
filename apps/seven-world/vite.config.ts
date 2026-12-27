import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const packages = [
  'audio',
  'camera',
  'core',
  'dynamics',
  'geometry',
  'math',
  'nav',
  'renderer-core',
  'renderer-webgl2',
  'renderer-webgpu',
  'terrain',
  'water',
];

export default defineConfig({
  base: './',
  resolve: {
    alias: Object.fromEntries(
      packages.map((name) => [
        '@ure/' + name,
        fileURLToPath(new URL('../../packages/' + name + '/src/index.ts', import.meta.url)),
      ]),
    ),
  },
  server: { host: '127.0.0.1', port: 5190, strictPort: true },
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
