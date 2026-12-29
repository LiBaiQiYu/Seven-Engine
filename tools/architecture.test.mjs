import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

// Run the real CLI in a miniature workspace. Only development tools resolve from the host.
const root = fileURLToPath(new URL('../', import.meta.url));
for (const [name, source, expected, optionalDependencies] of [
  [
    'public root and local references',
    "import type { Clock } from '@ure/core'; export * from './local'; // import '@ure/core/private'",
  ],
  ['sibling with src prefix', "export * from '../src-other/data';", 'BoundaryEscape'],
  ['dynamic deep import', "void import('@ure/core/src/time');", 'DeepImport'],
  [
    'type-only reverse edge',
    "type Renderer = import('@ure/renderer-core').ForwardRenderer;",
    'DAG',
  ],
  ['optional reverse dependency', 'export {};', 'DAG', { '@ure/physics': 'workspace:*' }],
  ['static reverse edge', "export {Engine} from '@ure/physics';", 'DAG'],
]) {
  test(name, (t) => {
    const dir = mkdtempSync(join(root, 'node_modules', 'ure-arch-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const pkg = join(dir, 'packages', 'camera');
    mkdirSync(join(pkg, 'src'), { recursive: true });
    mkdirSync(join(dir, 'tools'));
    copyFileSync(
      join(root, 'tools/check-architecture.mjs'),
      join(dir, 'tools/check-architecture.mjs'),
    );
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: '@ure/camera',
        optionalDependencies,
        dependencies: { '@ure/core': 'workspace:*' },
      }),
    );
    writeFileSync(join(pkg, 'README.md'), '# Test');
    writeFileSync(join(pkg, 'src/local.ts'), 'export const value=1;');
    writeFileSync(join(pkg, 'src/index.ts'), source);
    const run = spawnSync(process.execPath, ['tools/check-architecture.mjs'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(run.status, expected ? 1 : 0, run.stderr || run.stdout);
    if (optionalDependencies)
      assert.match(run.stderr, /\[DAG\] @ure\/camera is not allowed to depend on @ure\/physics/);
    else if (expected)
      assert.ok(run.stderr.includes('[' + expected + '] packages/camera/src/index.ts'), run.stderr);
  });
}

for (const [name, source, expected] of [
  [
    'declared subpath on allowed dependency passes',
    "import { value } from '@ure/core/subpath'; export const out = value;",
  ],
  [
    'undeclared subpath on allowed dependency fails DeepImport',
    "import { value } from '@ure/core/private'; export const out = value;",
    'DeepImport',
  ],
  [
    'declared subpath on disallowed dependency fails DAG',
    "import { value } from '@ure/physics/subpath'; export const out = value;",
    'DAG',
  ],
]) {
  test(name, (t) => {
    const dir = mkdtempSync(join(root, 'node_modules', 'ure-arch-sub-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const cam = join(dir, 'packages', 'camera');
    const core = join(dir, 'packages', 'core');
    const phys = join(dir, 'packages', 'physics');
    mkdirSync(join(cam, 'src'), { recursive: true });
    mkdirSync(join(core, 'src'), { recursive: true });
    mkdirSync(join(phys, 'src'), { recursive: true });
    mkdirSync(join(dir, 'tools'));
    copyFileSync(
      join(root, 'tools/check-architecture.mjs'),
      join(dir, 'tools/check-architecture.mjs'),
    );
    writeFileSync(
      join(core, 'package.json'),
      JSON.stringify({
        name: '@ure/core',
        exports: {
          '.': { types: './dist/index.d.ts', import: './dist/index.js' },
          './subpath': { types: './dist/subpath.d.ts', import: './dist/subpath.js' },
        },
      }),
    );
    writeFileSync(join(core, 'README.md'), '# Core');
    writeFileSync(join(core, 'src/index.ts'), 'export const rootVal = 1;');
    writeFileSync(join(core, 'src/subpath.ts'), 'export const value = 2;');
    writeFileSync(
      join(phys, 'package.json'),
      JSON.stringify({
        name: '@ure/physics',
        exports: {
          '.': { types: './dist/index.d.ts', import: './dist/index.js' },
          './subpath': { types: './dist/subpath.d.ts', import: './dist/subpath.js' },
        },
      }),
    );
    writeFileSync(join(phys, 'README.md'), '# Physics');
    writeFileSync(join(phys, 'src/index.ts'), 'export const p = 1;');
    writeFileSync(join(phys, 'src/subpath.ts'), 'export const value = 3;');
    writeFileSync(
      join(cam, 'package.json'),
      JSON.stringify({
        name: '@ure/camera',
        dependencies: { '@ure/core': 'workspace:*' },
      }),
    );
    writeFileSync(join(cam, 'README.md'), '# Camera');
    writeFileSync(join(cam, 'src/index.ts'), source);
    const run = spawnSync(process.execPath, ['tools/check-architecture.mjs'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(run.status, expected ? 1 : 0, run.stderr || run.stdout);
    if (expected) {
      assert.ok(run.stderr.includes('[' + expected + '] packages/camera/src/index.ts'), run.stderr);
    }
  });
}
