/**
 * Architecture guardrail checker for Universal Realtime Engine (URE).
 *
 * Enforces ADR-0002 & ADR-0003 invariants:
 * 1. Every package has package.json, README.md, and src/index.ts.
 * 2. Package dependency DAG matches the strict whitelist (zero cycles, zero unauthorized deps).
 * 3. Zero third-party runtime dependencies in core foundation packages (@ure/math, @ure/core).
 * 4. No cross-package deep imports (must import from package root `@ure/*`).
 * 5. No intra-package circular imports in `src/`.
 * 6. No WebGL/DOM platform type leakage into @ure/math or @ure/core.
 * 7. AI-friendly single-file size limits (warn > 350 lines, error > 450 lines).
 */

import fs from 'node:fs';
import ts from 'typescript';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagesDir = path.join(rootDir, 'packages');

/** Allowed internal package dependencies per package (strict unidirectional DAG). */
const ALLOWED_INTERNAL_DEPS = {
  '@ure/math': [],
  '@ure/core': [],
  '@ure/ecs': ['@ure/math', '@ure/core'],
  '@ure/geometry': ['@ure/math'],
  '@ure/scene': ['@ure/math', '@ure/core'],
  '@ure/camera': ['@ure/math', '@ure/core'],
  '@ure/input': ['@ure/math', '@ure/core'],
  '@ure/physics': ['@ure/math', '@ure/core'],
  '@ure/nav': ['@ure/math', '@ure/core'],
  '@ure/animation': ['@ure/math', '@ure/core'],
  '@ure/terrain': ['@ure/math', '@ure/core', '@ure/geometry'],
  '@ure/water': ['@ure/math', '@ure/core', '@ure/geometry'],
  '@ure/dynamics': ['@ure/math', '@ure/core', '@ure/geometry'],
  '@ure/particles': ['@ure/math', '@ure/core'],
  '@ure/audio': ['@ure/math', '@ure/core'],
  '@ure/debug': ['@ure/math', '@ure/core'],
  '@ure/assets': ['@ure/math', '@ure/core', '@ure/geometry'],
  '@ure/renderer-core': ['@ure/math', '@ure/core', '@ure/geometry'],
  '@ure/vfx': ['@ure/math', '@ure/core', '@ure/geometry', '@ure/renderer-core'],
  '@ure/renderer-webgl2': ['@ure/core', '@ure/renderer-core'],
  '@ure/renderer-webgpu': ['@ure/core', '@ure/renderer-core'],
  '@ure/graphics': [
    '@ure/math',
    '@ure/core',
    '@ure/geometry',
    '@ure/camera',
    '@ure/assets',
    '@ure/renderer-core',
    '@ure/renderer-webgl2',
    '@ure/renderer-webgpu',
  ],
};

/** Packages forbidden from having external runtime dependencies. */
const ZERO_EXTERNAL_RUNTIME_DEPS = new Set([
  '@ure/math',
  '@ure/core',
  '@ure/ecs',
  '@ure/geometry',
  '@ure/scene',
  '@ure/camera',
  '@ure/input',
  '@ure/physics',
  '@ure/nav',
  '@ure/animation',
  '@ure/terrain',
  '@ure/water',
  '@ure/dynamics',
  '@ure/particles',
  '@ure/audio',
  '@ure/debug',
  '@ure/assets',
  '@ure/renderer-core',
  '@ure/vfx',
  '@ure/renderer-webgl2',
  '@ure/renderer-webgpu',
  '@ure/graphics',
]);

/** Packages forbidden from referencing browser/WebGL concrete platform globals or types. */
const PLATFORM_AGNOSTIC_PACKAGES = new Set([
  '@ure/math',
  '@ure/core',
  '@ure/ecs',
  '@ure/geometry',
  '@ure/scene',
  '@ure/camera',
  '@ure/input',
  '@ure/physics',
  '@ure/nav',
  '@ure/animation',
  '@ure/terrain',
  '@ure/water',
  '@ure/dynamics',
  '@ure/particles',
  '@ure/audio',
  '@ure/debug',
  '@ure/assets',
  '@ure/renderer-core',
  '@ure/vfx',
]);

const FORBIDDEN_PLATFORM_TOKENS = [
  'WebGL2RenderingContext',
  'WebGLRenderingContext',
  'HTMLCanvasElement',
  'HTMLElement',
  'OffscreenCanvas',
];

const WARN_LINE_LIMIT = 350;
const HARD_LINE_LIMIT = 450;

const errors = [];
const warnings = [];

function listFilesRecursive(dir, ext) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, ext));
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      results.push(full);
    }
  }
  return results;
}

function extractImportSpecifiers(source) {
  const specifiers = [];
  const file = ts.createSourceFile('module.ts', source, ts.ScriptTarget.Latest);
  function visit(node) {
    let spec;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
    else if (ts.isExternalModuleReference(node)) spec = node.expression;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      spec = node.argument.literal;
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    )
      spec = node.arguments[0];
    if (spec && ts.isStringLiteralLike(spec)) specifiers.push(spec.text);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return specifiers;
}

function stripCommentsAndStringsForTokenCheck(source) {
  // Remove comments and string literals so JSDoc and feature-detection strings do not trigger false positives.
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""');
}

function detectCycles(graph, label) {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const stack = [];

  for (const node of graph.keys()) {
    color.set(node, WHITE);
  }

  function dfs(node) {
    color.set(node, GRAY);
    stack.push(node);
    const neighbors = graph.get(node) ?? [];
    for (const next of neighbors) {
      const nextColor = color.get(next);
      if (nextColor === GRAY) {
        const cycleStart = stack.indexOf(next);
        const cyclePath = [...stack.slice(cycleStart), next].join(' -> ');
        errors.push(`[Cycle:${label}] Circular dependency detected: ${cyclePath}`);
      } else if (nextColor === WHITE) {
        dfs(next);
      }
    }
    stack.pop();
    color.set(node, BLACK);
  }

  for (const node of graph.keys()) {
    if (color.get(node) === WHITE) {
      dfs(node);
    }
  }
}

if (!fs.existsSync(packagesDir)) {
  errors.push('Missing packages/ directory.');
} else {
  const pkgFolders = fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  const packageDepGraph = new Map();
  const declaredSubpaths = new Map();

  // Pre-pass: collect declared package.json exports subpaths so cross-package imports
  // of declared subpaths are permitted while undeclared deep imports stay forbidden.
  for (const folder of pkgFolders) {
    const pkgDir = path.join(packagesDir, folder);
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) continue;
    const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    const pkgName = pkgJson.name;
    if (!pkgName) continue;
    const subpaths = new Set();
    const exportsField = pkgJson.exports;
    if (exportsField && typeof exportsField === 'object' && !Array.isArray(exportsField)) {
      for (const [key, entry] of Object.entries(exportsField)) {
        if (key === '.' || key.includes('*') || !key.startsWith('./')) continue;
        subpaths.add(key);
        const importTarget =
          typeof entry === 'string'
            ? entry
            : entry && typeof entry === 'object' && typeof entry.import === 'string'
              ? entry.import
              : null;
        if (importTarget && importTarget.startsWith('./dist/') && importTarget.endsWith('.js')) {
          const relTs = importTarget.slice('./dist/'.length, -'.js'.length) + '.ts';
          const srcTarget = path.join(pkgDir, 'src', relTs);
          if (!fs.existsSync(srcTarget)) {
            errors.push(
              `[Exports] ${pkgName} declares subpath "${key}" -> "${importTarget}", but missing source "${path.relative(rootDir, srcTarget).replace(/\\/g, '/')}".`,
            );
          }
        }
      }
    }
    declaredSubpaths.set(pkgName, subpaths);
  }

  for (const folder of pkgFolders) {
    const pkgDir = path.join(packagesDir, folder);
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    const readmePath = path.join(pkgDir, 'README.md');
    const entryPath = path.join(pkgDir, 'src', 'index.ts');

    if (!fs.existsSync(pkgJsonPath)) {
      errors.push(`[Structure] packages/${folder} is missing package.json`);
      continue;
    }
    if (!fs.existsSync(readmePath)) {
      errors.push(`[Structure] packages/${folder} is missing README.md`);
    }
    if (!fs.existsSync(entryPath)) {
      errors.push(`[Structure] packages/${folder} is missing src/index.ts`);
    }

    const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    const pkgName = pkgJson.name;

    if (!(pkgName in ALLOWED_INTERNAL_DEPS)) {
      errors.push(
        `[DAG] Package ${pkgName} is not registered in ALLOWED_INTERNAL_DEPS in tools/check-architecture.mjs (also update AGENTS.md).`,
      );
      continue;
    }

    const allowedInternal = new Set(ALLOWED_INTERNAL_DEPS[pkgName]);
    const runtimeDeps = {
      ...(pkgJson.dependencies ?? {}),
      ...(pkgJson.peerDependencies ?? {}),
      ...(pkgJson.optionalDependencies ?? {}),
    };

    const internalDeps = [];
    for (const depName of Object.keys(runtimeDeps)) {
      if (depName.startsWith('@ure/')) {
        internalDeps.push(depName);
        if (!allowedInternal.has(depName)) {
          errors.push(
            `[DAG] ${pkgName} is not allowed to depend on ${depName} (allowed: [${[...allowedInternal].join(', ')}]).`,
          );
        }
      } else if (ZERO_EXTERNAL_RUNTIME_DEPS.has(pkgName)) {
        errors.push(
          `[ZeroDeps] ${pkgName} must have zero third-party runtime dependencies, found: ${depName}`,
        );
      }
    }
    packageDepGraph.set(pkgName, internalDeps);

    // Scan source files
    const srcDir = path.join(pkgDir, 'src');
    const srcFiles = listFilesRecursive(srcDir, '.ts');
    const fileGraph = new Map();

    for (const file of srcFiles) {
      const relFile = path.relative(rootDir, file).replace(/\\/g, '/');
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/).length;

      if (lines > HARD_LINE_LIMIT) {
        errors.push(
          `[FileSize] ${relFile} has ${lines} lines (hard limit ${HARD_LINE_LIMIT}). Split into smaller focused modules.`,
        );
      } else if (lines > WARN_LINE_LIMIT) {
        warnings.push(
          `[FileSize] ${relFile} has ${lines} lines (recommended <= ${WARN_LINE_LIMIT}). Consider splitting.`,
        );
      }

      // Check forbidden platform types
      if (PLATFORM_AGNOSTIC_PACKAGES.has(pkgName)) {
        const codeOnly = stripCommentsAndStringsForTokenCheck(content);
        for (const token of FORBIDDEN_PLATFORM_TOKENS) {
          const tokenRegex = new RegExp(`\\b${token}\\b`);
          if (tokenRegex.test(codeOnly)) {
            errors.push(
              `[PlatformBoundary] ${relFile} references forbidden platform type "${token}".`,
            );
          }
        }
      }

      const specifiers = extractImportSpecifiers(content);
      const localEdges = [];

      for (const spec of specifiers) {
        if (spec.startsWith('@ure/')) {
          const parts = spec.split('/');
          const targetPkg = `${parts[0]}/${parts[1]}`;
          if (parts.length > 2) {
            const subpath = `./${parts.slice(2).join('/')}`;
            if (!declaredSubpaths.get(targetPkg)?.has(subpath)) {
              errors.push(
                `[DeepImport] ${relFile} imports internal path "${spec}". Use "${targetPkg}" or a declared subpath.`,
              );
            }
          }
          if (!allowedInternal.has(targetPkg)) {
            errors.push(`[DAG] ${relFile} imports disallowed package "${targetPkg}".`);
          }
        } else if (spec.startsWith('.')) {
          const resolvedTarget = path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts'));
          const normalizedTarget = resolvedTarget.endsWith('.ts')
            ? resolvedTarget
            : `${resolvedTarget}.ts`;

          if (!normalizedTarget.startsWith(srcDir + path.sep)) {
            errors.push(`[BoundaryEscape] ${relFile} imports outside its package src/: "${spec}".`);
          } else {
            localEdges.push(path.relative(srcDir, normalizedTarget).replace(/\\/g, '/'));
          }
        } else if (ZERO_EXTERNAL_RUNTIME_DEPS.has(pkgName)) {
          errors.push(
            `[ZeroDeps] ${relFile} imports external module "${spec}" inside zero-dependency package ${pkgName}.`,
          );
        }
      }

      fileGraph.set(path.relative(srcDir, file).replace(/\\/g, '/'), localEdges);
    }

    detectCycles(fileGraph, pkgName);
  }

  detectCycles(packageDepGraph, 'Packages');
}

for (const w of warnings) {
  console.warn(`WARN  ${w}`);
}

if (errors.length > 0) {
  for (const e of errors) {
    console.error(`ERROR ${e}`);
  }
  console.error(`\nArchitecture check failed with ${errors.length} error(s).`);
  process.exit(1);
}

console.log(
  `Architecture check passed (${warnings.length} warning${warnings.length === 1 ? '' : 's'}).`,
);
