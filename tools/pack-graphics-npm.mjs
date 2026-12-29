import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';
import { buildGraphicsBundles } from './build-graphics-bundle.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagesDir = path.join(rootDir, 'packages');
const npmOutRoot = path.join(rootDir, 'dist', 'npm');
export const PUBLISH_PACKAGE_NAME = '@seven-engine/graphics';
const pkgOutDir = path.join(npmOutRoot, 'seven-engine-graphics');
const cdnSrcDir = path.join(rootDir, 'dist', 'graphics-sdk');

const INTERNAL_DEPS = {
  '@ure/math': 'math',
  '@ure/core': 'core',
  '@ure/geometry': 'geometry',
  '@ure/camera': 'camera',
  '@ure/assets': 'assets',
  '@ure/renderer-core': 'renderer-core',
  '@ure/renderer-webgl2': 'renderer-webgl2',
  '@ure/renderer-webgpu': 'renderer-webgpu',
};

const SUBPATHS = ['index', 'webgl2', 'webgpu', 'ibl', 'textures', 'advanced'];

const CDN_FILES = [
  'seven-graphics.min.js',
  'seven-graphics-webgl2.min.js',
  'seven-graphics-webgpu.min.js',
  'seven-graphics-ibl.min.js',
  'seven-graphics-textures.min.js',
];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

const RENDERER_CORE_SUBPATHS = [
  'contract',
  'material',
  'pipeline',
  'session',
  'procedural',
  'experimental',
];

function resolveDtsTarget(spec, fromAbs) {
  if (Object.hasOwn(INTERNAL_DEPS, spec)) {
    const depFolder = INTERNAL_DEPS[spec];
    const target = path.join(packagesDir, depFolder, 'dist', 'index.d.ts');
    if (!fs.existsSync(target)) {
      throw new Error(`Missing built declaration for ${spec}: ${target}. Run pnpm build first.`);
    }
    return { absSrc: target, depFolder };
  }
  if (spec.startsWith('@ure/')) {
    const parts = spec.split('/');
    const pkgName = `${parts[0]}/${parts[1]}`;
    if (parts.length > 2 && Object.hasOwn(INTERNAL_DEPS, pkgName)) {
      const depFolder = INTERNAL_DEPS[pkgName];
      const subpath = `./${parts.slice(2).join('/')}`;
      const depPkgJson = JSON.parse(
        fs.readFileSync(path.join(packagesDir, depFolder, 'package.json'), 'utf8'),
      );
      const exportEntry = depPkgJson.exports?.[subpath];
      const typesRel =
        typeof exportEntry === 'object' && exportEntry !== null ? exportEntry.types : null;
      if (typeof typesRel !== 'string') {
        throw new Error(`Undeclared internal subpath "${spec}" referenced from ${fromAbs}`);
      }
      const target = path.resolve(packagesDir, depFolder, typesRel);
      if (!fs.existsSync(target)) {
        throw new Error(`Missing built declaration for ${spec}: ${target}. Run pnpm build first.`);
      }
      return { absSrc: target, depFolder };
    }
    throw new Error(`Disallowed internal package reference in .d.ts: "${spec}" from ${fromAbs}`);
  }
  if (!spec.startsWith('.')) {
    return null;
  }

  const base = path.resolve(path.dirname(fromAbs), spec.replace(/\.(?:js|mjs|cjs)$/, ''));
  const candidates = [`${base}.d.ts`, path.join(base, 'index.d.ts')];
  for (const cand of candidates) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
      return { absSrc: cand, depFolder: null };
    }
  }
  throw new Error(`Cannot resolve relative declaration "${spec}" from ${fromAbs}`);
}

function destPathForAbsDts(absSrc) {
  const graphicsDist = path.join(packagesDir, 'graphics', 'dist') + path.sep;
  if (absSrc.startsWith(graphicsDist)) {
    const rel = absSrc.slice(graphicsDist.length);
    return path.join(pkgOutDir, 'types', rel);
  }
  for (const depFolder of Object.values(INTERNAL_DEPS)) {
    const depDist = path.join(packagesDir, depFolder, 'dist') + path.sep;
    if (absSrc.startsWith(depDist)) {
      const rel = absSrc.slice(depDist.length);
      return path.join(pkgOutDir, 'types', '_deps', depFolder, rel);
    }
  }
  throw new Error(`Unexpected declaration outside allowed packages: ${absSrc}`);
}

function collectModuleSpecifiers(sourceFile) {
  const refs = [];
  function record(node) {
    if (node && ts.isStringLiteralLike(node)) {
      refs.push({
        spec: node.text,
        start: node.getStart(sourceFile) + 1,
        end: node.getEnd() - 1,
      });
    }
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      record(node.moduleSpecifier);
    } else if (ts.isExternalModuleReference(node)) {
      record(node.expression);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      record(node.argument.literal);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return refs;
}

function buildRewrittenDeclarations() {
  const queue = SUBPATHS.map((name) => path.join(packagesDir, 'graphics', 'dist', `${name}.d.ts`));
  for (const entry of queue) {
    if (!fs.existsSync(entry)) {
      throw new Error(`Missing built entry declaration: ${entry}. Run pnpm build first.`);
    }
  }

  const visited = new Set();
  const outputs = new Map();

  while (queue.length > 0) {
    const absSrc = queue.shift();
    if (visited.has(absSrc)) continue;
    visited.add(absSrc);

    const raw = fs.readFileSync(absSrc, 'utf8');
    const sourceFile = ts.createSourceFile(
      absSrc,
      raw,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const refs = collectModuleSpecifiers(sourceFile);
    const fromDest = destPathForAbsDts(absSrc);
    const edits = [];

    for (const ref of refs) {
      const resolved = resolveDtsTarget(ref.spec, absSrc);
      if (!resolved) continue;
      queue.push(resolved.absSrc);

      const targetDest = destPathForAbsDts(resolved.absSrc);
      let rel = toPosix(path.relative(path.dirname(fromDest), targetDest)).replace(
        /\.d\.ts$/,
        '.js',
      );
      if (!rel.startsWith('.')) rel = `./${rel}`;
      edits.push({ start: ref.start, end: ref.end, replacement: rel });
    }

    edits.sort((a, b) => b.start - a.start);
    let rewritten = raw;
    for (const edit of edits) {
      rewritten = rewritten.slice(0, edit.start) + edit.replacement + rewritten.slice(edit.end);
    }
    rewritten = rewritten.replace(/\r?\n?\/\/# sourceMappingURL=.*$/gm, '');
    if (!rewritten.endsWith('\n')) rewritten += '\n';

    outputs.set(fromDest, rewritten);
  }

  for (const [dest, content] of outputs) {
    if (/['"]@ure\//.test(content)) {
      throw new Error(`Unrewritten @ure/* reference remained in ${dest}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, 'utf8');
  }

  return outputs.size;
}

function createReleaseManifest(version) {
  const exportsMap = {};
  for (const sub of SUBPATHS) {
    const key = sub === 'index' ? '.' : `./${sub}`;
    exportsMap[key] = {
      types: `./types/${sub}.d.ts`,
      import: `./dist/${sub}.js`,
    };
  }
  exportsMap['./cdn/*'] = './dist/cdn/*';

  return {
    name: PUBLISH_PACKAGE_NAME,
    version,
    description:
      'Zero-dependency, WebGPU-first (with automatic WebGL2 fallback) 3D graphics library for plain JavaScript and TypeScript.',
    license: 'Apache-2.0',
    publishConfig: {
      access: 'public',
    },
    type: 'module',
    sideEffects: false,
    main: './dist/index.js',
    types: './types/index.d.ts',
    exports: exportsMap,
    files: ['dist', 'types', 'README.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE'],
    repository: {
      type: 'git',
      url: 'git+https://github.com/LiBaiQiYu/Seven-Engine.git',
      directory: 'packages/graphics',
    },
    homepage: 'https://github.com/LiBaiQiYu/Seven-Engine#readme',
    bugs: {
      url: 'https://github.com/LiBaiQiYu/Seven-Engine/issues',
    },
    keywords: ['webgl2', 'webgpu', '3d', 'graphics', 'pbr', 'gltf', 'zero-dependency'],
  };
}

function runIsolatedNpmPack(cwd, destDir) {
  const tmpCfg = path.join(destDir, '.npmrc-pack-empty');
  const tmpCache = path.join(destDir, '.npm-pack-cache');
  fs.writeFileSync(tmpCfg, '', 'utf8');
  fs.mkdirSync(tmpCache, { recursive: true });
  try {
    const res = spawnSync('npm', ['pack', '--pack-destination', destDir], {
      cwd,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        npm_config_cache: tmpCache,
        npm_config_userconfig: tmpCfg,
      },
    });
    if (res.error) throw res.error;
    if (res.status !== 0) {
      throw new Error(`npm pack failed (${res.status}):\n${res.stdout}\n${res.stderr}`);
    }
    const lines = (res.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    const tgzName = lines[lines.length - 1];
    if (!tgzName || !tgzName.endsWith('.tgz')) {
      throw new Error(`Unexpected npm pack output:\n${res.stdout}`);
    }
    return path.join(destDir, tgzName);
  } finally {
    fs.rmSync(tmpCfg, { force: true });
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
}

export async function packGraphicsNpm() {
  const srcPkg = JSON.parse(
    fs.readFileSync(path.join(packagesDir, 'graphics', 'package.json'), 'utf8'),
  );
  const version = srcPkg.version;

  fs.rmSync(npmOutRoot, { recursive: true, force: true });
  fs.mkdirSync(path.join(pkgOutDir, 'dist'), { recursive: true });

  const req = createRequire(path.join(rootDir, 'apps/examples/studio-compare/package.json'));
  const { build } = await import(pathToFileURL(req.resolve('vite')).href);

  const alias = {};
  for (const sub of RENDERER_CORE_SUBPATHS) {
    alias[`@ure/renderer-core/${sub}`] = path.join(
      packagesDir,
      'renderer-core',
      'src',
      'entries',
      `${sub}.ts`,
    );
  }
  for (const [pkgName, folder] of Object.entries(INTERNAL_DEPS)) {
    alias[pkgName] = path.join(packagesDir, folder, 'src', 'index.ts');
  }
  alias['@ure/graphics'] = path.join(packagesDir, 'graphics', 'src', 'index.ts');

  const entries = {};
  for (const sub of SUBPATHS) {
    entries[sub] = path.join(packagesDir, 'graphics', 'src', `${sub}.ts`);
  }

  await build({
    configFile: false,
    root: rootDir,
    logLevel: 'warn',
    resolve: { alias },
    esbuild: {
      drop: ['debugger'],
      legalComments: 'none',
    },
    build: {
      outDir: path.join(pkgOutDir, 'dist'),
      emptyOutDir: true,
      target: 'es2022',
      minify: 'esbuild',
      lib: {
        entry: entries,
        formats: ['es'],
      },
      rollupOptions: {
        output: {
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
        },
      },
    },
  });

  const cdnStats = await buildGraphicsBundles();
  const cdnDestDir = path.join(pkgOutDir, 'dist', 'cdn');
  fs.mkdirSync(cdnDestDir, { recursive: true });
  for (const fileName of CDN_FILES) {
    fs.copyFileSync(path.join(cdnSrcDir, fileName), path.join(cdnDestDir, fileName));
  }

  const dtsCount = buildRewrittenDeclarations();

  const manifest = createReleaseManifest(version);
  fs.writeFileSync(
    path.join(pkgOutDir, 'package.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );

  fs.copyFileSync(path.join(rootDir, 'LICENSE'), path.join(pkgOutDir, 'LICENSE'));
  fs.copyFileSync(path.join(rootDir, 'NOTICE'), path.join(pkgOutDir, 'NOTICE'));
  fs.copyFileSync(
    path.join(packagesDir, 'graphics', 'README.md'),
    path.join(pkgOutDir, 'README.md'),
  );
  fs.copyFileSync(
    path.join(packagesDir, 'graphics', 'CHANGELOG.md'),
    path.join(pkgOutDir, 'CHANGELOG.md'),
  );

  const tarballPath = runIsolatedNpmPack(pkgOutDir, npmOutRoot);
  const tarballBytes = fs.statSync(tarballPath).size;

  const entryStats = {};
  for (const sub of SUBPATHS) {
    const full = path.join(pkgOutDir, 'dist', `${sub}.js`);
    const buf = fs.readFileSync(full);
    entryStats[sub] = {
      rawBytes: buf.byteLength,
      gzipBytes: gzipSync(buf, { level: 9 }).byteLength,
    };
  }

  return { version, pkgOutDir, tarballPath, tarballBytes, dtsCount, entryStats, cdnStats };
}

if (
  process.argv[1] &&
  path.relative(fileURLToPath(import.meta.url), path.resolve(process.argv[1])) === ''
) {
  const result = await packGraphicsNpm();
  console.log(`Packed ${PUBLISH_PACKAGE_NAME}@${result.version}`);
  console.log(`Tarball: ${result.tarballPath} (${result.tarballBytes} B)`);
  console.log(`Declarations: ${result.dtsCount} .d.ts files (zero @ure/* refs)`);
  for (const [sub, st] of Object.entries(result.entryStats)) {
    console.log(`  [esm:${sub}] ${st.rawBytes} B raw / ${st.gzipBytes} B gzip-9`);
  }
  for (const [k, st] of Object.entries(result.cdnStats)) {
    console.log(`  [cdn:${k}] ${st.fileName}: ${st.rawBytes} B raw / ${st.gzipBytes} B gzip-9`);
  }
}
