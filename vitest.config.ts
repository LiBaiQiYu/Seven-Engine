import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@ure/math': resolve(rootDir, 'packages/math/src/index.ts'),
      '@ure/core': resolve(rootDir, 'packages/core/src/index.ts'),
      '@ure/ecs': resolve(rootDir, 'packages/ecs/src/index.ts'),
      '@ure/geometry': resolve(rootDir, 'packages/geometry/src/index.ts'),
      '@ure/scene': resolve(rootDir, 'packages/scene/src/index.ts'),
      '@ure/camera': resolve(rootDir, 'packages/camera/src/index.ts'),
      '@ure/input': resolve(rootDir, 'packages/input/src/index.ts'),
      '@ure/physics': resolve(rootDir, 'packages/physics/src/index.ts'),
      '@ure/nav': resolve(rootDir, 'packages/nav/src/index.ts'),
      '@ure/animation': resolve(rootDir, 'packages/animation/src/index.ts'),
      '@ure/terrain': resolve(rootDir, 'packages/terrain/src/index.ts'),
      '@ure/water': resolve(rootDir, 'packages/water/src/index.ts'),
      '@ure/dynamics': resolve(rootDir, 'packages/dynamics/src/index.ts'),
      '@ure/particles': resolve(rootDir, 'packages/particles/src/index.ts'),
      '@ure/audio': resolve(rootDir, 'packages/audio/src/index.ts'),
      '@ure/debug': resolve(rootDir, 'packages/debug/src/index.ts'),
      '@ure/assets': resolve(rootDir, 'packages/assets/src/index.ts'),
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
      '@ure/vfx': resolve(rootDir, 'packages/vfx/src/index.ts'),
      '@ure/renderer-webgl2': resolve(rootDir, 'packages/renderer-webgl2/src/index.ts'),
      '@ure/renderer-webgpu': resolve(rootDir, 'packages/renderer-webgpu/src/index.ts'),
      '@ure/graphics': resolve(rootDir, 'packages/graphics/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['packages/*/tests/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    benchmark: {
      include: ['tests/performance/**/*.bench.ts'],
    },
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['packages/*/src/index.ts'],
    },
  },
});
