// Rebuild the two historical benchmark inputs without checking out or changing the worktree.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const prefix = join(root, 'docs/performance/ure-0005-');
const meta = JSON.parse(readFileSync(prefix + 'meta.json', 'utf8'));
const git = (args, options = {}) =>
  execFileSync('git', args, { cwd: root, maxBuffer: 32 * 1024 * 1024, ...options });
const files = git([
  'ls-tree',
  '-r',
  '--name-only',
  meta.commit,
  '--',
  'packages',
  'tests/performance',
  'vitest.config.ts',
  'tsconfig.base.json',
])
  .toString()
  .trim()
  .split('\n')
  .filter((p) => /^packages\/[^/]+\/src\/.+\.ts$/.test(p) || !p.startsWith('packages/'));
const batch = git(['cat-file', '--batch'], {
  input: files.map((p) => meta.commit + ':' + p + '\n').join(''),
});
const normalize = (s) => s.replaceAll('\r\n', '\n');
const lock = git(['show', meta.commit + ':pnpm-lock.yaml']).toString();

const dir = mkdtempSync(join(tmpdir(), 'ure-replay-'));
function digest() {
  const hash = createHash('sha256');
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .replaceAll('\\', '/'),
    )
    .sort();
  for (const p of paths)
    hash.update(p + '\0' + normalize(readFileSync(join(dir, p), 'utf8')) + '\0');
  return hash.digest('hex');
}
try {
  const historicalLock = join(dir, 'pnpm-lock.yaml');
  writeFileSync(historicalLock, normalize(lock));
  git(['-c', 'core.autocrlf=false', 'apply', '--no-index', '-'], {
    cwd: dir,
    input: normalize(readFileSync(prefix + 'lock.patch', 'utf8')),
  });
  assert.equal(
    createHash('sha256')
      .update(normalize(readFileSync(historicalLock, 'utf8')))
      .digest('hex'),
    meta.lock,
    'Historical lockfile changed',
  );
  rmSync(historicalLock);
  let offset = 0;
  for (const file of files) {
    const end = batch.indexOf(10, offset);
    const [, type, size] = batch.toString('utf8', offset, end).split(' ');
    assert.equal(type, 'blob', file);
    const dest = join(dir, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, normalize(batch.toString('utf8', end + 1, end + 1 + Number(size))));
    offset = end + Number(size) + 2;
  }
  assert.equal(digest(), meta.A, 'Baseline mismatch');
  const patch = normalize(readFileSync(prefix + 'candidate.patch', 'utf8'));
  for (const reverse of [false, true]) {
    git(
      ['-c', 'core.autocrlf=false', 'apply', '--no-index', ...(reverse ? ['--reverse'] : []), '-'],
      { cwd: dir, input: patch },
    );
    assert.equal(
      digest(),
      reverse ? meta.A : meta.B,
      reverse ? 'Rollback mismatch' : 'Candidate mismatch',
    );
  }
  console.log('URE-0005 verified historical lockfile and SHA-256 of A → B → A');
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
