import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(rootDir, 'docs', 'development', 'app-tiers.json');
const VALID_TIERS = new Set(['flagship', 'showcase', 'lab', 'archived', 'required', 'portal']);

const tierArg = process.argv.find((arg) => arg.startsWith('--tier='));
const tier = tierArg ? tierArg.slice('--tier='.length) : 'required';

if (!VALID_TIERS.has(tier)) {
  console.error(`Invalid --tier=${tier}. Expected one of: ${[...VALID_TIERS].join(', ')}`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const targets =
  tier === 'required'
    ? manifest.targets.filter((t) => t.ciPolicy === 'required')
    : manifest.targets.filter((t) => t.tier === tier);

if (targets.length === 0) {
  console.error(`No app targets matched tier "${tier}".`);
  process.exit(1);
}

if (tier === 'portal') {
  for (const target of targets) {
    const entry = path.join(rootDir, target.path, 'index.html');
    if (!fs.existsSync(entry) || fs.statSync(entry).size === 0) {
      console.error(`Portal entry missing or empty: ${target.path}/index.html`);
      process.exit(1);
    }
    console.log(`Portal static check passed: ${target.path}/index.html`);
  }
  process.exit(0);
}

const filterArgs = targets.flatMap((t) => ['--filter', t.packageName]);
const pnpmExec = process.env.npm_execpath;
const isJsExec = pnpmExec && /\.[cm]?js$/i.test(pnpmExec);
const cmd = isJsExec ? process.execPath : pnpmExec || 'pnpm';
const args = [
  ...(isJsExec ? [pnpmExec] : []),
  ...filterArgs,
  '--workspace-concurrency=2',
  'run',
  'build',
];

console.log(`Building tier "${tier}" (${targets.length} app(s))...`);
const result = spawnSync(cmd, args, {
  cwd: rootDir,
  stdio: 'inherit',
  shell: !isJsExec && process.platform === 'win32',
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
