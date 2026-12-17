import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = path.join(rootDir, 'site');
const req = createRequire(path.join(rootDir, 'apps/examples/studio-compare/package.json'));
const { build } = await import(pathToFileURL(req.resolve('vite')).href);

await build({
  configFile: false,
  root: siteDir,
  logLevel: 'warn',
  resolve: {
    alias: {
      '@ure/core': path.join(rootDir, 'packages/core/src/index.ts'),
      '@ure/math': path.join(rootDir, 'packages/math/src/index.ts'),
    },
  },
  build: {
    outDir: siteDir,
    emptyOutDir: false,
    target: 'es2022',
    minify: 'esbuild',
    lib: {
      entry: path.join(siteDir, 'src/hero-blackhole.ts'),
      formats: ['es'],
      fileName: () => 'hero-blackhole.js',
    },
  },
});

const outFile = path.join(siteDir, 'hero-blackhole.js');
const raw = statSync(outFile).size;
const gz = gzipSync(readFileSync(outFile), { level: 9 }).byteLength;
console.log(`Built site/hero-blackhole.js: ${raw} B raw / ${gz} B gzip-9`);
