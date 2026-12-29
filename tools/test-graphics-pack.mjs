import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLISH_PACKAGE_NAME, packGraphicsNpm } from './pack-graphics-npm.mjs';

const tscBin = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));

function collectStaticImportClosure(entryFile) {
  const visited = new Set();
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);
    const code = fs.readFileSync(file, 'utf8');
    const re = /\b(?:from|import)\s*["'](\.[^"']+)["']/g;
    for (const match of code.matchAll(re)) {
      const target = path.resolve(path.dirname(file), match[1]);
      if (fs.existsSync(target) && fs.statSync(target).isFile()) queue.push(target);
    }
  }
  return [...visited];
}

function runCmd(cmd, args, cwd, env, label) {
  const res = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: 'utf8',
    shell: process.platform === 'win32' && cmd === 'npm',
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${label} failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
  return res.stdout;
}

export async function runCleanRoomGraphicsPackTest() {
  const packed = await packGraphicsNpm();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ure-graphics-cleanroom-'));
  const npmCache = path.join(tmpDir, '.npm-cache');
  const npmCfg = path.join(tmpDir, '.npmrc-empty');
  fs.mkdirSync(npmCache, { recursive: true });
  fs.writeFileSync(npmCfg, '', 'utf8');

  const isolatedEnv = {
    ...process.env,
    npm_config_cache: npmCache,
    npm_config_userconfig: npmCfg,
    HOME: tmpDir,
    USERPROFILE: tmpDir,
  };

  try {
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'clean-room-consumer', private: true, type: 'module' }, null, 2),
      'utf8',
    );

    // Real npm install from the packed tarball (zero alias, zero workspace protocol, offline).
    runCmd(
      'npm',
      ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', packed.tarballPath],
      tmpDir,
      isolatedEnv,
      'npm install tarball',
    );

    const installedPkgDir = path.join(tmpDir, 'node_modules', '@seven-engine', 'graphics');
    const manifestRaw = fs.readFileSync(path.join(installedPkgDir, 'package.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw);

    assert.equal(manifest.name, PUBLISH_PACKAGE_NAME);
    assert.equal(manifest.version, packed.version);
    assert.notEqual(manifest.private, true, 'Published manifest must not be private');
    assert.equal(manifest.publishConfig?.access, 'public');
    assert.equal(manifest.license, 'Apache-2.0');
    assert.ok(
      !manifestRaw.includes('workspace:'),
      'Published manifest must not contain workspace:',
    );
    assert.equal(Object.keys(manifest.dependencies ?? {}).length, 0);

    for (const required of ['LICENSE', 'NOTICE', 'README.md', 'CHANGELOG.md']) {
      assert.ok(fs.existsSync(path.join(installedPkgDir, required)), `Missing ${required}`);
    }

    // Ensure quarantined single-example contracts do not leak into published SDK declarations.
    for (const quarantined of [
      'types/_deps/renderer-core/feather.d.ts',
      'types/_deps/renderer-core/sky-backdrops.d.ts',
    ]) {
      assert.ok(
        !fs.existsSync(path.join(installedPkgDir, quarantined)),
        `Quarantined declaration leaked into tarball: ${quarantined}`,
      );
    }

    // Backend isolation check across static ESM chunk closures.
    const gl2Closure = collectStaticImportClosure(path.join(installedPkgDir, 'dist', 'webgl2.js'));
    for (const f of gl2Closure) {
      const text = fs.readFileSync(f, 'utf8');
      assert.ok(
        !text.includes('requestAdapter') && !text.includes('createRenderPipeline'),
        `WebGPU code leaked into webgl2 entry chunk: ${path.basename(f)}`,
      );
    }
    const gpuClosure = collectStaticImportClosure(path.join(installedPkgDir, 'dist', 'webgpu.js'));
    for (const f of gpuClosure) {
      const text = fs.readFileSync(f, 'utf8');
      assert.ok(
        !/getContext\s*\(\s*["']webgl2["']/.test(text),
        `WebGL2 code leaked into webgpu entry chunk: ${path.basename(f)}`,
      );
    }

    // Native Node ESM consumer script (zero bundler / zero tsx / zero alias).
    const consumerMjs = `
import assert from 'node:assert/strict';
import * as root from '@seven-engine/graphics';
import * as gl2 from '@seven-engine/graphics/webgl2';
import * as gpu from '@seven-engine/graphics/webgpu';
import * as ibl from '@seven-engine/graphics/ibl';
import * as textures from '@seven-engine/graphics/textures';
import * as adv from '@seven-engine/graphics/advanced';
import * as cdn from '@seven-engine/graphics/cdn/seven-graphics.min.js';

// Cross-subpath shared class identity.
assert.equal(root.Vector3, gl2.Vector3);
assert.equal(root.Vector3, gpu.Vector3);
assert.equal(root.Matrix4, gl2.Matrix4);
assert.equal(root.createMaterial({ color: '#d49a4a' }).shadingModel, 'pbr');
assert.equal(new adv.Material({ id: 'adv-mat' }) instanceof adv.Material, true);
assert.equal(typeof cdn.createGraphics, 'function');

// Quickstart minimal scene primitives & CPU/headless capabilities.
const box = root.createBox({ width: 1, height: 1, depth: 1 });
const sphere = root.createSphere({ radius: 0.75 });
const plane = root.createPlane({ width: 8, height: 8 });
assert.ok(
  box.primitives[0].vertices.data.length > 0 &&
    sphere.primitives[0].indices.length > 0 &&
    plane.primitives[0].vertices.data.length > 0,
);

const cam = root.createCamera({ fov: 45, position: [0, 1.5, 4.2], target: [0, 0.35, 0] });
const mat = root.createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 });
const group = new root.SceneGroup({ position: [0, 1, 0] });
assert.ok(cam && mat && group);

const hdr = ibl.createStudioHdr(8, 4);
const baked = ibl.bakeHdrEnvironment(hdr, {
  mipLevels: 2,
  cubemapSize: 4,
  brdfLutSize: 8,
  prefilterSamples: 4,
  brdfLutSamples: 4,
});
assert.ok(baked.prefilteredCubemap && baked.brdfLut && baked.irradianceSh);

const pbrTex = textures.createProceduralPbrTextures('cleanroom', 'stone-flagstone', 16);
assert.equal(pbrTex.albedo.width, 16);

const hud = new adv.WorldHudController();
assert.ok(hud);

// Plain-JS runtime input validation works cleanly without TypeScript.
await assert.rejects(() => root.createGraphics({ canvas: null }), TypeError);
await assert.rejects(() => gl2.createWebGL2Graphics({ canvas: null }), TypeError);
await assert.rejects(() => gpu.createWebGPUGraphics({ canvas: null }), TypeError);

console.log('NODE_ESM_CLEANROOM_OK');
`;
    fs.writeFileSync(path.join(tmpDir, 'consumer.mjs'), consumerMjs, 'utf8');
    const nodeOut = runCmd(
      process.execPath,
      ['consumer.mjs'],
      tmpDir,
      isolatedEnv,
      'node consumer',
    );
    assert.match(nodeOut, /NODE_ESM_CLEANROOM_OK/);

    // Strict TypeScript resolution checks (skipLibCheck: false) for both NodeNext & Bundler.
    const consumerTs = `
import {
  type CreateGraphicsOptions,
  SceneGroup,
  Vector3,
  createBox,
  createCamera,
  createGraphics,
  createMaterial,
  createPlane,
  createSphere,
} from '@seven-engine/graphics';
import { createWebGL2Graphics } from '@seven-engine/graphics/webgl2';
import { createWebGPUGraphics } from '@seven-engine/graphics/webgpu';
import { applyHdrEnvironment, bakeHdrEnvironment, createStudioHdr } from '@seven-engine/graphics/ibl';
import { createProceduralPbrTextures, selectCompressedTextureFormat } from '@seven-engine/graphics/textures';
import { ForwardRenderer, Material, WorldHudController, createGraphicsSession } from '@seven-engine/graphics/advanced';

export async function verifyTypes(canvas: HTMLCanvasElement): Promise<void> {
  const opts: CreateGraphicsOptions = { canvas, background: '#0d121a', backend: 'auto' };
  const gfx = await createGraphics(opts);
  const cam = createCamera({ fov: 45, position: [0, 1.5, 4.2], target: [0, 0.35, 0] });
  const mat = createMaterial({ color: '#d49a4a', metallic: 0.85, roughness: 0.22 });
  const mesh = gfx.createMesh(createBox(), mat);
  const grp = new SceneGroup();
  grp.add(mesh);
  void createSphere();
  void createPlane();
  void new Vector3(0, 1, 0);
  const baked = bakeHdrEnvironment(createStudioHdr(8, 4), {
    cubemapSize: 4,
    brdfLutSize: 8,
    mipLevels: 2,
    prefilterSamples: 4,
    brdfLutSamples: 4,
  });
  applyHdrEnvironment(gfx, baked, { intensity: 1 });
  void createProceduralPbrTextures('ts', 'moss-grass', 16);
  void selectCompressedTextureFormat;
  void new WorldHudController();
  void (mat instanceof Material);
  void ForwardRenderer;
  void createGraphicsSession;
  void createWebGL2Graphics;
  void createWebGPUGraphics;
  gfx.render(cam, [mesh]);
  gfx.dispose();
}
`;
    fs.writeFileSync(path.join(tmpDir, 'consumer.ts'), consumerTs, 'utf8');

    for (const mode of [
      { name: 'NodeNext', module: 'NodeNext', moduleResolution: 'NodeNext' },
      { name: 'Bundler', module: 'ESNext', moduleResolution: 'Bundler' },
    ]) {
      const tsconfigPath = path.join(tmpDir, `tsconfig.${mode.name}.json`);
      fs.writeFileSync(
        tsconfigPath,
        JSON.stringify(
          {
            compilerOptions: {
              target: 'ES2022',
              module: mode.module,
              moduleResolution: mode.moduleResolution,
              lib: ['ES2022', 'DOM'],
              types: [],
              strict: true,
              skipLibCheck: false,
              noEmit: true,
            },
            files: ['consumer.ts'],
          },
          null,
          2,
        ),
        'utf8',
      );
      runCmd(
        process.execPath,
        [tscBin, '-p', tsconfigPath, '--pretty', 'false'],
        tmpDir,
        isolatedEnv,
        `tsc (${mode.name}, skipLibCheck=false)`,
      );
    }

    console.log(
      `Clean-room pack check PASSED: ${PUBLISH_PACKAGE_NAME}@${packed.version} (${packed.tarballBytes} B tarball, ${packed.dtsCount} .d.ts, gl2 chunks=${gl2Closure.length}, gpu chunks=${gpuClosure.length}, Node ESM + NodeNext/Bundler strict types).`,
    );
    return packed;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (
  process.argv[1] &&
  path.relative(fileURLToPath(import.meta.url), path.resolve(process.argv[1])) === ''
) {
  await runCleanRoomGraphicsPackTest();
}
