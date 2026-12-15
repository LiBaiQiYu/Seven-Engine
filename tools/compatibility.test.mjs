import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));

test('0.1 consumer uses built public types and runtime, and detects a removed export', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ure-consumer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pkg = join(dir, 'node_modules/@ure/core');
  for (const name of ['package.json', 'dist']) {
    cpSync(join(root, 'packages/core', name), join(pkg, name), { recursive: true });
  }
  cpSync(join(root, 'tools/fixtures/core-0.1/consumer.ts'), join(dir, 'consumer.ts'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', private: true }));
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        types: [],
        lib: ['ES2022'],
        noEmit: true,
      },
      files: ['consumer.ts'],
    }),
  );
  function run(...args) {
    const result = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
    if (result.error) throw result.error;
    return { status: result.status, output: result.stdout + result.stderr };
  }
  const types = run(tsc, '--pretty', 'false');
  assert.equal(types.status, 0, types.output);
  const runtime = run('--import', import.meta.resolve('tsx'), 'consumer.ts');
  assert.equal(runtime.status, 0, runtime.output);

  // Mutate only the copy. A process failure without the compiler diagnostic is not evidence.
  const entry = join(pkg, 'dist/index.d.ts');
  const source = readFileSync(entry, 'utf8');
  const changed = source.replace(/\bManualFrameDriver\b\s*,/, '');
  assert.notEqual(changed, source);
  writeFileSync(entry, changed);
  const broken = run(tsc, '--pretty', 'false');
  assert.notEqual(broken.status, 0);
  assert.match(broken.output, /consumer\.ts.*TS(2305|2724).*ManualFrameDriver/);
  writeFileSync(entry, source);

  // Check the other direction too: declarations still advertise a missing runtime value.
  const js = join(pkg, 'dist/index.js');
  const original = readFileSync(js, 'utf8');
  const missing = original.replace(/\bManualFrameDriver\b\s*,/, '');
  assert.notEqual(missing, original);
  writeFileSync(js, missing);
  const absent = run('--import', import.meta.resolve('tsx'), 'consumer.ts');
  assert.notEqual(absent.status, 0);
  assert.match(absent.output, /does not provide an export named 'ManualFrameDriver'/);
});
