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
    alias: Object.fromEntries([
      [
        '@ure/renderer-core/contract',
        fileURLToPath(
          new URL('../../../packages/renderer-core/src/entries/contract.ts', import.meta.url),
        ),
      ],
      [
        '@ure/renderer-core/material',
        fileURLToPath(
          new URL('../../../packages/renderer-core/src/entries/material.ts', import.meta.url),
        ),
      ],
      [
        '@ure/renderer-core/pipeline',
        fileURLToPath(
          new URL('../../../packages/renderer-core/src/entries/pipeline.ts', import.meta.url),
        ),
      ],
      [
        '@ure/renderer-core/session',
        fileURLToPath(
          new URL('../../../packages/renderer-core/src/entries/session.ts', import.meta.url),
        ),
      ],
      [
        '@ure/renderer-core/procedural',
        fileURLToPath(
          new URL('../../../packages/renderer-core/src/entries/procedural.ts', import.meta.url),
        ),
      ],
      [
        '@ure/renderer-core/experimental',
        fileURLToPath(
          new URL('../../../packages/renderer-core/src/entries/experimental.ts', import.meta.url),
        ),
      ],
      ...packages.map((name) => [
        '@ure/' + name,
        fileURLToPath(new URL('../../../packages/' + name + '/src/index.ts', import.meta.url)),
      ]),
    ]),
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
