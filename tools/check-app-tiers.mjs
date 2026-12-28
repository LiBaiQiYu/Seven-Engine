import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultManifestPath = path.join(rootDir, 'docs', 'development', 'app-tiers.json');

const VALID_TIERS = new Set(['flagship', 'showcase', 'lab', 'archived', 'portal']);
const VALID_CI_POLICIES = new Set(['required', 'advisory', 'excluded', 'static-check']);

function expectedPolicyForTier(tier) {
  if (tier === 'flagship' || tier === 'showcase') return 'required';
  if (tier === 'lab') return 'advisory';
  if (tier === 'archived') return 'excluded';
  return 'static-check';
}

/** Validate app-tiers manifest against discovered workspace apps. */
export function inspectAppTiers(manifest, discoveredApps, pathExists) {
  const errors = [];
  if (manifest?.version !== 1 || !Array.isArray(manifest.targets)) {
    return { errors: ['[AppTiers:Schema] Expected version 1 and targets array'], counts: {} };
  }

  const seenIds = new Set();
  const seenPaths = new Set();
  const registeredByPath = new Map();
  const counts = { flagship: 0, showcase: 0, lab: 0, archived: 0, portal: 0 };

  for (const target of manifest.targets) {
    const id = target?.id;
    if (typeof id !== 'string' || !id.trim()) {
      errors.push('[AppTiers:Schema] Target missing id');
      continue;
    }
    if (seenIds.has(id)) errors.push(`[AppTiers:Duplicate] Duplicate id "${id}"`);
    seenIds.add(id);

    if (typeof target.path !== 'string' || !target.path.trim()) {
      errors.push(`[AppTiers:Schema] ${id} missing path`);
      continue;
    }
    if (seenPaths.has(target.path)) {
      errors.push(`[AppTiers:Duplicate] Duplicate path "${target.path}"`);
    }
    seenPaths.add(target.path);
    registeredByPath.set(target.path, target);

    if (!VALID_TIERS.has(target.tier)) {
      errors.push(`[AppTiers:Tier] ${id} has invalid tier "${target.tier}"`);
      continue;
    }
    counts[target.tier] += 1;

    if (!VALID_CI_POLICIES.has(target.ciPolicy)) {
      errors.push(`[AppTiers:Policy] ${id} has invalid ciPolicy "${target.ciPolicy}"`);
    } else if (target.ciPolicy !== expectedPolicyForTier(target.tier)) {
      errors.push(
        `[AppTiers:PolicyMismatch] ${id} tier "${target.tier}" expects ciPolicy "${expectedPolicyForTier(target.tier)}", got "${target.ciPolicy}"`,
      );
    }

    if (!pathExists(target.path)) {
      errors.push(`[AppTiers:MissingPath] ${id} path does not exist: ${target.path}`);
    }

    if (target.tier === 'portal') {
      if (target.packageName !== null) {
        errors.push(`[AppTiers:PortalPkg] ${id} portal target must have packageName: null`);
      }
      if (!pathExists(`${target.path}/index.html`)) {
        errors.push(`[AppTiers:PortalEntry] ${id} missing ${target.path}/index.html`);
      }
    } else if (typeof target.packageName !== 'string' || !target.packageName.trim()) {
      errors.push(`[AppTiers:PackageName] ${id} must specify packageName`);
    }
  }

  const discoveredPaths = new Set();
  for (const app of discoveredApps) {
    discoveredPaths.add(app.path);
    const entry = registeredByPath.get(app.path);
    if (!entry) {
      errors.push(
        `[AppTiers:Unregistered] Workspace app not registered: ${app.path} (${app.name})`,
      );
    } else if (entry.packageName !== app.name) {
      errors.push(
        `[AppTiers:NameMismatch] ${app.path} registered as "${entry.packageName}", package.json has "${app.name}"`,
      );
    }
  }

  for (const target of manifest.targets) {
    if (target.tier !== 'portal' && !discoveredPaths.has(target.path)) {
      errors.push(`[AppTiers:MissingPkg] Non-portal target lacks package.json: ${target.path}`);
    }
  }

  return { errors, counts };
}

function discoverWorkspaceApps(baseDir) {
  const apps = [];
  const scanDir = (relDir) => {
    const abs = path.join(baseDir, relDir);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgRel = `${relDir}/${entry.name}`;
      const pkgJsonPath = path.join(baseDir, pkgRel, 'package.json');
      if (!fs.existsSync(pkgJsonPath)) continue;
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      apps.push({ path: pkgRel, name: pkg.name });
    }
  };
  scanDir('apps');
  scanDir('apps/examples');
  return apps.sort((a, b) => a.path.localeCompare(b.path));
}

function runCli() {
  const manifest = JSON.parse(fs.readFileSync(defaultManifestPath, 'utf8'));
  const discovered = discoverWorkspaceApps(rootDir);
  const { errors, counts } = inspectAppTiers(manifest, discovered, (rel) =>
    fs.existsSync(path.join(rootDir, rel)),
  );
  if (errors.length > 0) {
    for (const err of errors) console.error(err);
    process.exitCode = 1;
    return;
  }
  console.log(
    `App tiers valid (${manifest.targets.length} targets: flagship=${counts.flagship}, showcase=${counts.showcase}, lab=${counts.lab}, archived=${counts.archived}, portal=${counts.portal}).`,
  );
}

if (
  process.argv[1] &&
  path.relative(fileURLToPath(import.meta.url), path.resolve(process.argv[1])) === ''
) {
  runCli();
}
