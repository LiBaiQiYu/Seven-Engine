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
