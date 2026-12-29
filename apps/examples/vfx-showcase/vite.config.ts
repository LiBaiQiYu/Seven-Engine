import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';

const appDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(appDir, '../../..');

export default defineConfig({
  root: appDir,
  publicDir: resolve(rootDir, 'assets'),
  resolve: {
    alias: {
      '@ure/math': resolve(rootDir, 'packages/math/src/index.ts'),
      '@ure/core': resolve(rootDir, 'packages/core/src/index.ts'),
      '@ure/debug': resolve(rootDir, 'packages/debug/src/index.ts'),
      '@ure/geometry': resolve(rootDir, 'packages/geometry/src/index.ts'),
      '@ure/scene': resolve(rootDir, 'packages/scene/src/index.ts'),
      '@ure/camera': resolve(rootDir, 'packages/camera/src/index.ts'),
      '@ure/particles': resolve(rootDir, 'packages/particles/src/index.ts'),
      '@ure/renderer-core/contract': resolve(
        rootDir,
        'packages/renderer-core/src/entries/contract.ts',
      ),
      '@ure/renderer-core/material': resolve(
        rootDir,
        'packages/renderer-core/src/entries/material.ts',
      ),
      '@ure/renderer-core/pipeline': resolve(
        rootDir,
        'packages/renderer-core/src/entries/pipeline.ts',
      ),
      '@ure/renderer-core/session': resolve(
        rootDir,
        'packages/renderer-core/src/entries/session.ts',
      ),
      '@ure/renderer-core/procedural': resolve(
        rootDir,
        'packages/renderer-core/src/entries/procedural.ts',
      ),
      '@ure/renderer-core/experimental': resolve(
        rootDir,
        'packages/renderer-core/src/entries/experimental.ts',
      ),
      '@ure/renderer-core': resolve(rootDir, 'packages/renderer-core/src/index.ts'),
      '@ure/renderer-webgl2': resolve(rootDir, 'packages/renderer-webgl2/src/index.ts'),
      '@ure/renderer-webgpu': resolve(rootDir, 'packages/renderer-webgpu/src/index.ts'),
      '@ure/vfx': resolve(rootDir, 'packages/vfx/src/index.ts'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5179,
    strictPort: true,
  },
  build: {
    outDir: resolve(appDir, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(appDir, 'index.html'),
        sun: resolve(appDir, 'sun.html'),
      },
    },
  },
});
