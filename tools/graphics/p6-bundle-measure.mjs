import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STUDIO_DIR = resolve(ROOT, 'apps/examples/studio-compare');
const VITE_BIN = resolve(STUDIO_DIR, 'node_modules/vite/bin/vite.js');

const FORBIDDEN_MODULES = [
  'terrain',
  'water',
  'ocean',
  'waterfall',
  'singularity',
  'kerr',
  'blackhole',
  'black-hole',
  'paper',
  'grass',
  'foliage',
  'decal',
  'ssr',
  'gtao',
  'taa',
  'dof',
  'volumetric',
  'portal',
  'hologram',
  'dissolve',
  'ribbon',
  'billboard',
  'particle-fx',
  'probe-atlas',
  'procedural-materials',
  'sky-clouds',
  'seascape',
];

function buildFixedEntry(name, entrySource) {
  const workDir = mkdtempSync(join(tmpdir(), `ure-p6-bundle-${name}-`));
  const outDir = join(workDir, 'dist');
  const entryPath = join(workDir, 'entry.ts');
  const configPath = join(workDir, 'vite.config.mjs');
  writeFileSync(entryPath, entrySource, 'utf8');
  writeFileSync(
    configPath,
    `import { defineConfig } from ${JSON.stringify(resolve(STUDIO_DIR, 'node_modules/vite/dist/node/index.js').replace(/\\/g, '/'))};
export default defineConfig({
  root: ${JSON.stringify(workDir.replace(/\\/g, '/'))},
  resolve: {
    alias: {
      '@ure/math': ${JSON.stringify(resolve(ROOT, 'packages/math/src/index.ts').replace(/\\/g, '/'))},
      '@ure/core': ${JSON.stringify(resolve(ROOT, 'packages/core/src/index.ts').replace(/\\/g, '/'))},
      '@ure/geometry': ${JSON.stringify(resolve(ROOT, 'packages/geometry/src/index.ts').replace(/\\/g, '/'))},
      '@ure/camera': ${JSON.stringify(resolve(ROOT, 'packages/camera/src/index.ts').replace(/\\/g, '/'))},
      '@ure/renderer-core/contract': ${JSON.stringify(resolve(ROOT, 'packages/renderer-core/src/entries/contract.ts').replace(/\\/g, '/'))},
      '@ure/renderer-core/material': ${JSON.stringify(resolve(ROOT, 'packages/renderer-core/src/entries/material.ts').replace(/\\/g, '/'))},
      '@ure/renderer-core/pipeline': ${JSON.stringify(resolve(ROOT, 'packages/renderer-core/src/entries/pipeline.ts').replace(/\\/g, '/'))},
      '@ure/renderer-core/session': ${JSON.stringify(resolve(ROOT, 'packages/renderer-core/src/entries/session.ts').replace(/\\/g, '/'))},
      '@ure/renderer-core/procedural': ${JSON.stringify(resolve(ROOT, 'packages/renderer-core/src/entries/procedural.ts').replace(/\\/g, '/'))},
      '@ure/renderer-core/experimental': ${JSON.stringify(resolve(ROOT, 'packages/renderer-core/src/entries/experimental.ts').replace(/\\/g, '/'))},
      '@ure/renderer-core': ${JSON.stringify(resolve(ROOT, 'packages/renderer-core/src/index.ts').replace(/\\/g, '/'))},
      '@ure/renderer-webgl2': ${JSON.stringify(resolve(ROOT, 'packages/renderer-webgl2/src/index.ts').replace(/\\/g, '/'))},
      '@ure/renderer-webgpu': ${JSON.stringify(resolve(ROOT, 'packages/renderer-webgpu/src/index.ts').replace(/\\/g, '/'))},
      'three': ${JSON.stringify(resolve(STUDIO_DIR, 'node_modules/three/build/three.module.js').replace(/\\/g, '/'))},
    },
  },
  build: {
    outDir: ${JSON.stringify(outDir.replace(/\\/g, '/'))},
    emptyOutDir: true,
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      input: ${JSON.stringify(entryPath.replace(/\\/g, '/'))},
      output: {
        format: 'es',
        entryFileNames: 'bundle.js',
        inlineDynamicImports: true,
      },
    },
  },
});
`,
    'utf8',
  );

  try {
    execFileSync(
      process.execPath,
      [VITE_BIN, 'build', '--config', configPath, '--logLevel', 'error'],
      {
        cwd: STUDIO_DIR,
        stdio: 'pipe',
      },
    );
    const bundlePath = join(outDir, 'bundle.js');
    if (!existsSync(bundlePath)) throw new Error(`Missing output bundle for ${name}`);
    const code = readFileSync(bundlePath);
    const text = code.toString('utf8');
    const gzip = gzipSync(code, { level: 9 });
    const leaked = FORBIDDEN_MODULES.filter((kw) => new RegExp(kw, 'i').test(text));
    return {
      name,
      rawBytes: code.length,
      gzipBytes: gzip.length,
      leakedKeywords: leaked,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

const THREE_CUBE_ENTRY = `
import * as T from 'three';
const canvas = document.createElement('canvas');
const renderer = new T.WebGLRenderer({ canvas, alpha: false, antialias: false });
renderer.setSize(320, 240, false);
const scene = new T.Scene();
const cam = new T.PerspectiveCamera(45, 320 / 240, 0.1, 50);
cam.position.set(2, 1.5, 3);
cam.lookAt(0, 0, 0);
const light = new T.DirectionalLight(0xffffff, 2);
light.position.set(3, 5, 4);
scene.add(light, new T.HemisphereLight(0x88aaff, 0x332211, 0.4));
const mesh = new T.Mesh(
  new T.BoxGeometry(1, 1, 1),
  new T.MeshStandardMaterial({ color: 0xcc6633, metalness: 0.2, roughness: 0.45 }),
);
scene.add(mesh);
renderer.render(scene, cam);
export { renderer, scene, cam, mesh };
`;

const SEVEN_FULL_WEBGL2_ENTRY = `
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { Material, createGraphicsSession } from '@ure/renderer-core';
import { webgl2BackendCandidate } from '@ure/renderer-webgl2';
export async function run(canvas: HTMLCanvasElement) {
  const session = await createGraphicsSession({
    backends: [webgl2BackendCandidate({ canvas, contextAttributes: { alpha: false, antialias: false, depth: true } })],
    viewport: { logicalWidth: 320, logicalHeight: 240, devicePixelRatio: 1 },
    quality: 'quality',
  });
  const mesh = session.uploadMesh(createBoxGeometry());
  const mat = new Material({ id: 'cube', shadingModel: 'pbr', baseColor: { r: 0.8, g: 0.4, b: 0.2, a: 1 }, metallic: 0.2, roughness: 0.45 });
  const eye = new Vector3(2, 1.5, 3);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(Math.PI / 4, 320 / 240, 0.1, 50, session.clipDepth);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  session.render({ camera: { viewMatrix: view, projectionMatrix: proj, viewProjectionMatrix: vp, frustum: new Frustum().setFromViewProjection(vp), worldPosition: eye, near: 0.1, far: 50 }, items: [{ mesh, material: mat, worldMatrix: new Matrix4() }] });
  return session;
}
void run(document.createElement('canvas'));
`;

const SEVEN_FULL_WEBGPU_ENTRY = `
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { Material, createGraphicsSession } from '@ure/renderer-core';
import { webgpuBackendCandidate } from '@ure/renderer-webgpu';
export async function run(canvas: HTMLCanvasElement) {
  const session = await createGraphicsSession({
    backends: [webgpuBackendCandidate({ canvas })],
    viewport: { logicalWidth: 320, logicalHeight: 240, devicePixelRatio: 1 },
    quality: 'quality',
  });
  const mesh = session.uploadMesh(createBoxGeometry());
  const mat = new Material({ id: 'cube', shadingModel: 'pbr', baseColor: { r: 0.8, g: 0.4, b: 0.2, a: 1 }, metallic: 0.2, roughness: 0.45 });
  const eye = new Vector3(2, 1.5, 3);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(Math.PI / 4, 320 / 240, 0.1, 50, session.clipDepth);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  session.render({ camera: { viewMatrix: view, projectionMatrix: proj, viewProjectionMatrix: vp, frustum: new Frustum().setFromViewProjection(vp), worldPosition: eye, near: 0.1, far: 50 }, items: [{ mesh, material: mat, worldMatrix: new Matrix4() }] });
  return session;
}
void run(document.createElement('canvas'));
`;

const SEVEN_CORE_WEBGL2_ENTRY = `
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { CoreMaterial, createCoreGraphicsSession } from '@ure/renderer-core';
import { webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
export async function run(canvas: HTMLCanvasElement) {
  const session = await createCoreGraphicsSession({
    backends: [webgl2CoreBackendCandidate({ canvas, contextAttributes: { alpha: false, antialias: false, depth: true } })],
    viewport: { logicalWidth: 320, logicalHeight: 240, devicePixelRatio: 1 },
    quality: 'quality',
  });
  const mesh = session.uploadMesh(createBoxGeometry());
  const mat = new CoreMaterial({ id: 'cube', shadingModel: 'pbr', baseColor: { r: 0.8, g: 0.4, b: 0.2, a: 1 }, metallic: 0.2, roughness: 0.45 });
  const eye = new Vector3(2, 1.5, 3);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(Math.PI / 4, 320 / 240, 0.1, 50, session.clipDepth);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  session.render({ camera: { viewMatrix: view, projectionMatrix: proj, viewProjectionMatrix: vp, frustum: new Frustum().setFromViewProjection(vp), worldPosition: eye, near: 0.1, far: 50 }, items: [{ mesh, material: mat, worldMatrix: new Matrix4() }] });
  return session;
}
void run(document.createElement('canvas'));
`;

const SEVEN_CORE_WEBGPU_ENTRY = `
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { CoreMaterial, createCoreGraphicsSession } from '@ure/renderer-core';
import { webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';
export async function run(canvas: HTMLCanvasElement) {
  const session = await createCoreGraphicsSession({
    backends: [webgpuCoreBackendCandidate({ canvas })],
    viewport: { logicalWidth: 320, logicalHeight: 240, devicePixelRatio: 1 },
    quality: 'quality',
  });
  const mesh = session.uploadMesh(createBoxGeometry());
  const mat = new CoreMaterial({ id: 'cube', shadingModel: 'pbr', baseColor: { r: 0.8, g: 0.4, b: 0.2, a: 1 }, metallic: 0.2, roughness: 0.45 });
  const eye = new Vector3(2, 1.5, 3);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(Math.PI / 4, 320 / 240, 0.1, 50, session.clipDepth);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  session.render({ camera: { viewMatrix: view, projectionMatrix: proj, viewProjectionMatrix: vp, frustum: new Frustum().setFromViewProjection(vp), worldPosition: eye, near: 0.1, far: 50 }, items: [{ mesh, material: mat, worldMatrix: new Matrix4() }] });
  return session;
}
void run(document.createElement('canvas'));
`;

export const FORBIDDEN_DOMAIN_MODULES = [
  'terrain',
  'water',
  'ocean',
  'waterfall',
  'singularity',
  'kerr',
  'blackhole',
  'paper',
  'foliage',
  'decal',
  'gtao',
  'dof',
  'portal',
  'hologram',
  'dissolve',
  'ribbon',
  'billboard',
  'seascape',
];

export function measureP6Bundles() {
  return {
    bundler: 'vite-6.4.6-es2022-esbuild-gzip9',
    entries: {
      threeR180Cube: buildFixedEntry('three-r180-cube', THREE_CUBE_ENTRY),
      sevenFullWebgl2Cube: buildFixedEntry('seven-full-webgl2-cube', SEVEN_FULL_WEBGL2_ENTRY),
      sevenCoreWebgl2Cube: buildFixedEntry('seven-core-webgl2-cube', SEVEN_CORE_WEBGL2_ENTRY),
      sevenFullWebgpuCube: buildFixedEntry('seven-full-webgpu-cube', SEVEN_FULL_WEBGPU_ENTRY),
      sevenCoreWebgpuCube: buildFixedEntry('seven-core-webgpu-cube', SEVEN_CORE_WEBGPU_ENTRY),
    },
  };
}

const isCli = process.argv[1]?.endsWith('p6-bundle-measure.mjs');
if (isCli) {
  console.log(JSON.stringify(measureP6Bundles(), null, 2));
}
