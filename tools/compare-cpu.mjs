import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { order } from './cpu-report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const options = { cwd: root, windowsHide: true, maxBuffer: 32 * 1024 * 1024 };
const git = (...args) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    ...options,
    encoding: 'utf8',
  }).trim();
const cliArgs = process.argv.slice(2);
const useWorkspaceHarness = cliArgs.includes('--workspace-harness');
const positional = cliArgs.filter((arg) => arg !== '--workspace-harness');
const ref = positional[0] ?? 'HEAD';
const commit = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
const parent = join(root, 'dist');
mkdirSync(parent, { recursive: true });
const dir = mkdtempSync(join(parent, 'cpu-'));
console.log(dir);
const paths = ['packages', 'tests/performance', 'vitest.config.ts', 'tsconfig.base.json'];
const include = (p) =>
  /^packages\/[^/]+\/src\/.+\.ts$/.test(p) ||
  p.startsWith('tests/performance/') ||
  p.endsWith('vitest.config.ts') ||
  p === 'tsconfig.base.json';
const base = git('ls-tree', '-r', '--name-only', commit, '--', ...paths)
  .split('\n')
  .filter(include)
  .sort();
const data = execFileSync('git', ['cat-file', '--batch'], {
  ...options,
  input: base.map((p) => commit + ':' + p + '\n').join(''),
});
const snapshot = new Map();
let cursor = 0;
for (const p of base) {
  const end = data.indexOf(10, cursor);
  const size = Number(data.toString('utf8', cursor, end).split(' ')[2]);
  if (!Number.isInteger(size)) throw Error('Missing ' + p);
  snapshot.set(p, data.toString('utf8', end + 1, end + 1 + size));
  cursor = end + 2 + size;
}
const source = (p) => p.startsWith('packages/');
// Freeze both inputs before starting. Default uses the reference harness; --workspace-harness
// freezes the workspace benchmark harness for both sides when measuring newly added workloads.
const workspace = git('ls-files', '--cached', '--others', '--exclude-standard', '--', 'packages')
  .split('\n')
  .filter((p) => include(p) && existsSync(join(root, p)));
const harnessFiles = useWorkspaceHarness
  ? git(
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'tests/performance',
      'vitest.config.ts',
      'tsconfig.base.json',
    )
      .split('\n')
      .filter((p) => include(p) && existsSync(join(root, p)))
  : base.filter((p) => !source(p));
const baseline = [...harnessFiles, ...base.filter(source)].sort();
const candidate = [...harnessFiles, ...workspace].sort();
function materialize(label, files) {
  const digest = createHash('sha256');
  for (const p of files) {
    const fromWorkspace = (label === 'B' && source(p)) || (useWorkspaceHarness && !source(p));
    const contents = (
      fromWorkspace ? readFileSync(join(root, p), 'utf8') : snapshot.get(p)
    ).replaceAll('\r\n', '\n');
    const dest = join(dir, label, p);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, contents);
    digest.update(p + '\0' + contents + '\0');
  }
  return digest.digest('hex');
}
function power() {
  if (process.platform !== 'win32') return process.env.URE_POWER_STATE;
  const plan = execFileSync('powercfg', ['/getactivescheme'], options)
    .toString()
    .match(/[0-9a-f-]{36}/i)?.[0];
  const line = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus',
    ],
    options,
  )
    .toString()
    .trim();
  return plan && line === 'Online' ? plan + ' ' + line : undefined;
}
const pattern = positional[1];
const meta = {
  pattern,
  harness: useWorkspaceHarness ? 'workspace' : 'reference',
  commit,
  A: materialize('A', baseline),
  B: materialize('B', candidate),
  lock: createHash('sha256')
    .update(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8').replaceAll('\r\n', '\n'))
    .digest('hex'),
  node: process.version,
  vitest: JSON.parse(readFileSync(join(root, 'node_modules/vitest/package.json'), 'utf8')).version,
  os: process.platform + ' ' + release(),
  cpu: cpus()[0].model.trim(),
  threads: cpus().length,
  power: power(),
};
if (!meta.power) throw Error('Confirm AC power or set URE_POWER_STATE on non-Windows hosts');
const patch = spawnSync(
  'git',
  [
    '-c',
    'core.autocrlf=false',
    'diff',
    '--no-index',
    '--no-prefix',
    '--',
    'A/packages',
    'B/packages',
  ],
  { ...options, cwd: dir },
);
if (patch.status !== 0 && patch.status !== 1)
  throw Error('Could not capture the candidate source diff');
writeFileSync(join(dir, 'candidate.patch'), patch.stdout);
writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
for (const [i, label] of order.entries()) {
  const file = String(i + 1).padStart(2, '0') + label;
  const cwd = join(dir, label);
  const log = execFileSync(
    process.execPath,
    [
      resolve(root, 'node_modules/vitest/vitest.mjs'),
      'bench',
      '--run',
      '--no-file-parallelism',
      ...(pattern ? ['-t', pattern] : []),
      '--outputJson',
      join(dir, file + '.json'),
    ],
    { ...options, cwd },
  );
  writeFileSync(join(dir, file + '.log'), log);
  if (power() !== meta.power) {
    writeFileSync(join(dir, 'invalid-power'), file);
    throw Error('Power state changed at ' + file);
  }
  console.log(file, 'complete');
}

execFileSync(process.execPath, [join(root, 'tools/cpu-report.mjs'), dir], {
  ...options,
  stdio: 'inherit',
});
