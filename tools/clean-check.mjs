import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const pnpm = process.env.npm_execpath;
if (!pnpm || !process.env.npm_config_user_agent?.startsWith('pnpm/'))
  throw Error('Run pnpm check:clean');
const runner = /\.[cm]?js$/i.test(pnpm) ? [process.execPath, pnpm] : [pnpm];
const cwd = mkdtempSync(join(tmpdir(), 'ure-clean-'));
const env = { ...process.env, INIT_CWD: cwd };
delete env.NODE_PATH;
for (const key of Object.keys(env)) {
  if (key.toLowerCase() === 'path')
    env[key] = env[key]
      .split(delimiter)
      .filter((p) => !p.includes('node_modules' + sep + '.bin'))
      .join(delimiter);
}

function snapshot() {
  // Include current edits and new sources without changing the index or reusing ignored output.
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8' },
  );
  let count = 0;
  for (const file of new Set(files.split('\0'))) {
    if (!file || /(^|\/)(node_modules|dist|coverage)\/|\.tsbuildinfo$/.test(file)) continue;
    const src = join(root, file),
      dest = resolve(cwd, file);
    if (!existsSync(src)) continue;
    if (!dest.startsWith(cwd + sep) || !lstatSync(src).isFile())
      throw Error('Unsupported snapshot path ' + file);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    count++;
  }
  console.log('Snapshot', count, 'files', process.version, process.env.npm_config_user_agent);
}

function run(...args) {
  console.log('\n>>> pnpm', ...args);
  const result = spawnSync(runner[0], [...runner.slice(1), ...args], {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
  return result.status === 0 ? 'PASS' : 'FAIL';
}

const results = {
  install: 'PENDING',
  verify: 'PENDING',
  'check:plan': 'PENDING',
  'check:compat': 'PENDING',
  'build:apps': 'PENDING',
  GPU: '待验（未运行浏览器和真机测试）',
};
try {
  snapshot();
  results.install = run('install', '--frozen-lockfile', '--prefer-offline');
  if (results.install === 'PASS') {
    for (const name of ['verify', 'check:plan', 'check:compat', 'build:apps'])
      results[name] = run(name);
  }
} finally {
  console.table(results);
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
}
