import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(rootDir, 'dist', 'graphics-sdk');
mkdirSync(outDir, { recursive: true });

const req = createRequire(path.join(rootDir, 'apps/examples/studio-compare/package.json'));
const { build } = await import(pathToFileURL(req.resolve('vite')).href);

const alias = {
  '@ure/math': path.join(rootDir, 'packages/math/src/index.ts'),
  '@ure/core': path.join(rootDir, 'packages/core/src/index.ts'),
  '@ure/geometry': path.join(rootDir, 'packages/geometry/src/index.ts'),
  '@ure/camera': path.join(rootDir, 'packages/camera/src/index.ts'),
  '@ure/assets': path.join(rootDir, 'packages/assets/src/index.ts'),
  '@ure/renderer-core/contract': path.join(
    rootDir,
    'packages/renderer-core/src/entries/contract.ts',
  ),
  '@ure/renderer-core/material': path.join(
    rootDir,
    'packages/renderer-core/src/entries/material.ts',
  ),
  '@ure/renderer-core/pipeline': path.join(
    rootDir,
    'packages/renderer-core/src/entries/pipeline.ts',
  ),
  '@ure/renderer-core/session': path.join(rootDir, 'packages/renderer-core/src/entries/session.ts'),
  '@ure/renderer-core/procedural': path.join(
    rootDir,
    'packages/renderer-core/src/entries/procedural.ts',
  ),
  '@ure/renderer-core/experimental': path.join(
    rootDir,
    'packages/renderer-core/src/entries/experimental.ts',
  ),
  '@ure/renderer-core': path.join(rootDir, 'packages/renderer-core/src/index.ts'),
  '@ure/renderer-webgl2': path.join(rootDir, 'packages/renderer-webgl2/src/index.ts'),
  '@ure/renderer-webgpu': path.join(rootDir, 'packages/renderer-webgpu/src/index.ts'),
  '@ure/graphics': path.join(rootDir, 'packages/graphics/src/index.ts'),
};

export async function buildGraphicsBundles() {
  const targets = [
    { key: 'dual', entry: 'packages/graphics/src/index.ts', fileName: 'seven-graphics.min.js' },
    {
      key: 'webgl2',
      entry: 'packages/graphics/src/webgl2.ts',
      fileName: 'seven-graphics-webgl2.min.js',
    },
    {
      key: 'webgpu',
      entry: 'packages/graphics/src/webgpu.ts',
      fileName: 'seven-graphics-webgpu.min.js',
    },
    {
      key: 'ibl',
      entry: 'packages/graphics/src/ibl.ts',
      fileName: 'seven-graphics-ibl.min.js',
    },
    {
      key: 'textures',
      entry: 'packages/graphics/src/textures.ts',
      fileName: 'seven-graphics-textures.min.js',
    },
  ];

  const stats = {};
  for (const t of targets) {
    await build({
      configFile: false,
      root: rootDir,
      logLevel: 'warn',
      resolve: { alias },
      esbuild: {
        drop: ['debugger'],
        legalComments: 'none',
      },
      build: {
        outDir,
        emptyOutDir: false,
        target: 'es2022',
        minify: 'esbuild',
        lib: {
          entry: path.join(rootDir, t.entry),
          formats: ['es'],
          fileName: () => t.fileName,
        },
      },
    });
    const fullPath = path.join(outDir, t.fileName);
    const rawBytes = statSync(fullPath).size;
    const gzipBytes = gzipSync(readFileSync(fullPath), { level: 9 }).byteLength;
    stats[t.key] = { fileName: t.fileName, rawBytes, gzipBytes };
  }
  return stats;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const stats = await buildGraphicsBundles();
  for (const [k, s] of Object.entries(stats)) {
    console.log(`[${k}] ${s.fileName}: ${s.rawBytes} B raw / ${s.gzipBytes} B gzip-9`);
  }
}
