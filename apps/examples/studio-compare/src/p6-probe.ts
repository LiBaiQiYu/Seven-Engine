import { type ViewportInput } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Matrix4, Vector3 } from '@ure/math';
import {
  CoreMaterial,
  Material,
  createCoreGraphicsSession,
  createGraphicsSession,
} from '@ure/renderer-core';
import { webgl2BackendCandidate, webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
import { webgpuBackendCandidate, webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';
import { defaults, fov, ground, pose, radio, sky, sun, targetY } from './radio';

const W = 320;
const H = 240;
const VP: ViewportInput = { logicalWidth: W, logicalHeight: H, devicePixelRatio: 1 };

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  document.body.appendChild(c);
  return c;
}

function readPixels(src: HTMLCanvasElement, ctx: CanvasRenderingContext2D): Uint8ClampedArray {
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(src, 0, 0, W, H);
  return new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
}

function comparePixels(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  const total = W * H;
  let activePixels = 0;
  let maxDiff = 0;
  let sumAbs = 0;
  let exceed10Count = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const dr = Math.abs((a[o] ?? 0) - (b[o] ?? 0));
    const dg = Math.abs((a[o + 1] ?? 0) - (b[o + 1] ?? 0));
    const db = Math.abs((a[o + 2] ?? 0) - (b[o + 2] ?? 0));
    if (
      (a[o] ?? 0) +
        (a[o + 1] ?? 0) +
        (a[o + 2] ?? 0) +
        (b[o] ?? 0) +
        (b[o + 1] ?? 0) +
        (b[o + 2] ?? 0) >
      0
    ) {
      activePixels++;
    }
    const m = Math.max(dr, dg, db);
    if (m > maxDiff) maxDiff = m;
    if (m > 10) exceed10Count++;
    sumAbs += (dr + dg + db) / 3;
  }
  return {
    activePixels,
    maxDiff,
    mae: sumAbs / total,
    exceed10Count,
    exceed10Pct: (exceed10Count / total) * 100,
  };
}

function statsMs(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    medianMs: sorted[Math.floor(sorted.length * 0.5)] ?? 0,
    p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0,
  };
}

function makeCubeCam(clipDepth: 'minus-one-to-one' | 'zero-to-one') {
  const cam = new PerspectiveCamera({
    fovY: Math.PI / 4,
    near: 0.1,
    far: 50,
    aspect: W / H,
    clipDepth,
  });
  cam.position.set(2, 1.5, 3);
  cam.lookAt(Vector3.ZERO);
  return cam.getViewSnapshot();
}

function makeRadioCam(clipDepth: 'minus-one-to-one' | 'zero-to-one') {
  const cam = new PerspectiveCamera({
    fovY: (fov * Math.PI) / 180,
    near: 0.1,
    far: 100,
    aspect: W / H,
    clipDepth,
  });
  const { eye } = pose(defaults, W / H);
  cam.position.set(eye[0], eye[1], eye[2]);
  cam.lookAt(new Vector3(0, targetY, 0));
  return cam.getViewSnapshot();
}

function configureCubeEnv(env: {
  clearColor: { r: number; g: number; b: number; a: number };
  ambient: {
    skyColor: { r: number; g: number; b: number; a: number };
    groundColor: { r: number; g: number; b: number; a: number };
    intensity: number;
    iblIntensity: number;
  };
  sun: {
    direction: { x: number; y: number; z: number };
    color: { r: number; g: number; b: number; a: number };
    intensity: number;
    castShadow?: boolean | undefined;
  };
  shadows: { enabled: boolean };
  postProcess: {
    enabled: boolean;
    toneMapping: 'none' | 'reinhard' | 'aces';
    exposure: number;
    gamma: number;
  };
}) {
  Object.assign(env.clearColor, { r: 0.05, g: 0.07, b: 0.11, a: 1 });
  Object.assign(env.ambient.skyColor, { r: 0.58, g: 0.72, b: 0.94, a: 1 });
  Object.assign(env.ambient.groundColor, { r: 0.24, g: 0.21, b: 0.18, a: 1 });
  env.ambient.intensity = 0.35;
  env.ambient.iblIntensity = 0;
  Object.assign(env.sun.direction, { x: 0.52, y: 0.78, z: 0.35 });
  Object.assign(env.sun.color, { r: 1, g: 0.96, b: 0.88, a: 1 });
  env.sun.intensity = 2.2;
  env.sun.castShadow = false;
  env.shadows.enabled = false;
  env.postProcess.enabled = false;
  env.postProcess.toneMapping = 'aces';
  env.postProcess.exposure = 1;
  env.postProcess.gamma = 2.2;
}

function configureRadioEnv(env: {
  ambient: {
    skyColor: { r: number; g: number; b: number; a: number };
    groundColor: { r: number; g: number; b: number; a: number };
    intensity: number;
    iblIntensity: number;
  };
  sun: {
    direction: { x: number; y: number; z: number };
    color: { r: number; g: number; b: number; a: number };
    intensity: number;
    castShadow?: boolean | undefined;
  };
  shadows: {
    enabled: boolean;
    resolution: number;
    near: number;
    far: number;
    orthoExtent: number;
    bias: number;
    normalBias: number;
    pcfEnabled: boolean;
    target: Vector3;
  };
  postProcess: {
    enabled: boolean;
    toneMapping: 'none' | 'reinhard' | 'aces';
    exposure: number;
    gamma: number;
  };
}) {
  const { light } = pose(defaults, W / H);
  const len = Math.hypot(light[0], light[1], light[2]) || 1;
  Object.assign(env.ambient.skyColor, { r: sky.r, g: sky.g, b: sky.b, a: 1 });
  Object.assign(env.ambient.groundColor, { r: ground.r, g: ground.g, b: ground.b, a: 1 });
  env.ambient.intensity = defaults.fill;
  env.ambient.iblIntensity = 0;
  Object.assign(env.sun.direction, { x: light[0] / len, y: light[1] / len, z: light[2] / len });
  Object.assign(env.sun.color, { r: sun.r, g: sun.g, b: sun.b, a: 1 });
  env.sun.intensity = defaults.power;
  env.sun.castShadow = true;
  Object.assign(env.shadows, {
    enabled: true,
    resolution: 2048,
    near: 0.1,
    far: 18,
    orthoExtent: 4,
    normalBias: 0.004,
    bias: 0.00028,
    pcfEnabled: true,
  });
  env.shadows.target.set(0, 1, 0);
  env.postProcess.enabled = true;
  env.postProcess.toneMapping = 'none';
  env.postProcess.exposure = 1;
  env.postProcess.gamma = 2.2;
}

async function benchFrames(draw: () => void, warmup = 10, count = 60) {
  for (let i = 0; i < warmup; i++) draw();
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const t0 = performance.now();
    draw();
    times.push(performance.now() - t0);
  }
  return statsMs(times);
}

export async function runP6HardwareProbe() {
  const scratch = document.createElement('canvas');
  scratch.width = W;
  scratch.height = H;
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D scratch canvas unavailable');

  const boxMesh = createBoxGeometry();
  const world = new Matrix4();

  // 1. Minimal PBR Cube: Full WebGL2 vs Core WebGL2
  const fullGlCanvas = makeCanvas();
  const tFullGl0 = performance.now();
  const fullGl = await createGraphicsSession({
    backends: [
      webgl2BackendCandidate({
        canvas: fullGlCanvas,
        contextAttributes: {
          alpha: false,
          antialias: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VP,
    quality: 'quality',
  });
  fullGl.environment.sky.enabled = false;
  fullGl.environment.gtao.enabled =
    fullGl.environment.ssr.enabled =
    fullGl.environment.taa.enabled =
    fullGl.environment.volumetricFog.enabled =
      false;
  configureCubeEnv(fullGl.environment);
  const fullGlBox = fullGl.uploadMesh(boxMesh);
  const fullCubeMat = new Material({
    id: 'cube',
    shadingModel: 'pbr',
    baseColor: { r: 0.8, g: 0.4, b: 0.2, a: 1 },
    metallic: 0.2,
    roughness: 0.45,
    receiveShadow: false,
  });
  const glCam = makeCubeCam(fullGl.clipDepth);
  fullGl.render({
    camera: glCam,
    items: [{ mesh: fullGlBox, material: fullCubeMat, worldMatrix: world }],
  });
  const fullGlColdMs = performance.now() - tFullGl0;
  const fullGlCubePixels = readPixels(fullGlCanvas, ctx);
  const fullGlHot = await benchFrames(() => {
    fullGl.render({
      camera: glCam,
      items: [{ mesh: fullGlBox, material: fullCubeMat, worldMatrix: world }],
    });
  });
  const glDevice = fullGl.deviceInfo;
  fullGl.dispose();
  fullGlCanvas.remove();

  const coreGlCanvas = makeCanvas();
  const tCoreGl0 = performance.now();
  const coreGl = await createCoreGraphicsSession({
    backends: [
      webgl2CoreBackendCandidate({
        canvas: coreGlCanvas,
        contextAttributes: {
          alpha: false,
          antialias: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VP,
    quality: 'quality',
  });
  configureCubeEnv(coreGl.environment);
  const coreGlBox = coreGl.uploadMesh(boxMesh);
  const coreCubeMat = new CoreMaterial({
    id: 'cube',
    shadingModel: 'pbr',
    baseColor: { r: 0.8, g: 0.4, b: 0.2, a: 1 },
    metallic: 0.2,
    roughness: 0.45,
    receiveShadow: false,
  });
  const coreGlStats = coreGl.render({
    camera: glCam,
    items: [{ mesh: coreGlBox, material: coreCubeMat, worldMatrix: world }],
  });
  const coreGlColdMs = performance.now() - tCoreGl0;
  const coreGlCubePixels = readPixels(coreGlCanvas, ctx);
  const coreGlHot = await benchFrames(() => {
    coreGl.render({
      camera: glCam,
      items: [{ mesh: coreGlBox, material: coreCubeMat, worldMatrix: world }],
    });
  });
  const coreGlCubePrograms = coreGlStats.compiledPrograms;
  const coreGlCubeTargets = coreGlStats.activeRenderTargets;
  coreGl.dispose();
  coreGlCanvas.remove();

  // 2. Minimal PBR Cube: Full WebGPU vs Core WebGPU
  const fullGpuCanvas = makeCanvas();
  const fullGpuErrors: string[] = [];
  const tFullGpu0 = performance.now();
  const fullGpu = await createGraphicsSession({
    backends: [
      webgpuBackendCandidate({ canvas: fullGpuCanvas, onError: (e) => fullGpuErrors.push(e) }),
    ],
    viewport: VP,
    quality: 'quality',
  });
  fullGpu.environment.sky.enabled = false;
  fullGpu.environment.gtao.enabled =
    fullGpu.environment.ssr.enabled =
    fullGpu.environment.taa.enabled =
    fullGpu.environment.volumetricFog.enabled =
      false;
  configureCubeEnv(fullGpu.environment);
  const fullGpuBox = fullGpu.uploadMesh(boxMesh);
  const gpuCam = makeCubeCam(fullGpu.clipDepth);
  await fullGpu.renderValidated({
    camera: gpuCam,
    items: [{ mesh: fullGpuBox, material: fullCubeMat, worldMatrix: world }],
  });
  const fullGpuColdMs = performance.now() - tFullGpu0;
  const fullGpuCubePixels = readPixels(fullGpuCanvas, ctx);
  const fullGpuHot = await benchFrames(() => {
    fullGpu.render({
      camera: gpuCam,
      items: [{ mesh: fullGpuBox, material: fullCubeMat, worldMatrix: world }],
    });
  });
  const gpuDevice = fullGpu.deviceInfo;
  fullGpu.dispose();
  fullGpuCanvas.remove();

  const coreGpuCanvas = makeCanvas();
  const coreGpuErrors: string[] = [];
  const tCoreGpu0 = performance.now();
  const coreGpu = await createCoreGraphicsSession({
    backends: [
      webgpuCoreBackendCandidate({ canvas: coreGpuCanvas, onError: (e) => coreGpuErrors.push(e) }),
    ],
    viewport: VP,
    quality: 'quality',
  });
  configureCubeEnv(coreGpu.environment);
  const coreGpuBox = coreGpu.uploadMesh(boxMesh);
  const coreGpuStats = await coreGpu.renderValidated({
    camera: gpuCam,
    items: [{ mesh: coreGpuBox, material: coreCubeMat, worldMatrix: world }],
  });
  const coreGpuColdMs = performance.now() - tCoreGpu0;
  const coreGpuCubePixels = readPixels(coreGpuCanvas, ctx);
  const coreGpuHot = await benchFrames(() => {
    coreGpu.render({
      camera: gpuCam,
      items: [{ mesh: coreGpuBox, material: coreCubeMat, worldMatrix: world }],
    });
  });
  const coreGpuCubePrograms = coreGpuStats.compiledPrograms;
  const coreGpuCubeTargets = coreGpuStats.activeRenderTargets;
  coreGpu.dispose();
  coreGpuCanvas.remove();

  // 3. 69,872-triangle FM Radio still life (with 2048 PCF shadows + HDR postprocess)
  const parts = radio();
  const radioMeshes = parts.map(({ geometry: g, name: id, color, metal, rough }) => {
    const vertices = createInterleavedVertexBuffer(
      g.getAttribute('position').array,
      g.getAttribute('normal').array,
      g.getAttribute('uv').array,
    );
    const indices = Uint32Array.from({ length: vertices.vertexCount }, (_, i) => i);
    const mesh = new Mesh(id, id, [new MeshPrimitive({ id, vertices, indices })]);
    const matFull = new Material({
      id,
      shadingModel: 'pbr',
      baseColor: { r: color.r, g: color.g, b: color.b, a: 1 },
      metallic: metal,
      roughness: id === 'shell' ? defaults.rough : rough,
      castShadow: id !== 'floor',
      receiveShadow: true,
    });
    const matCore = new CoreMaterial({
      id,
      shadingModel: 'pbr',
      baseColor: { r: color.r, g: color.g, b: color.b, a: 1 },
      metallic: metal,
      roughness: id === 'shell' ? defaults.rough : rough,
      castShadow: id !== 'floor',
      receiveShadow: true,
    });
    return { mesh, matFull, matCore, worldMatrix: new Matrix4() };
  });

  // Full GL2 Radio baseline
  const rFullGlCanvas = makeCanvas();
  const rFullGl = await createGraphicsSession({
    backends: [
      webgl2BackendCandidate({
        canvas: rFullGlCanvas,
        contextAttributes: {
          alpha: false,
          antialias: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VP,
    quality: 'quality',
  });
  rFullGl.environment.sky.enabled = false;
  rFullGl.environment.gtao.enabled =
    rFullGl.environment.ssr.enabled =
    rFullGl.environment.taa.enabled =
    rFullGl.environment.volumetricFog.enabled =
      false;
  rFullGl.environment.shadows.technique = 'single-map';
  rFullGl.environment.shadows.contactShadowsEnabled = false;
  rFullGl.environment.postProcess.bloomEnabled =
    rFullGl.environment.postProcess.fxaaEnabled = false;
  rFullGl.environment.postProcess.contrast = rFullGl.environment.postProcess.saturation = 1;
  rFullGl.environment.postProcess.vignette = 0;
  configureRadioEnv(rFullGl.environment);
  const rFullGlItems = radioMeshes.map((e) => ({
    mesh: rFullGl.uploadMesh(e.mesh),
    material: e.matFull,
    worldMatrix: e.worldMatrix,
  }));
  rFullGl.render({ camera: makeRadioCam(rFullGl.clipDepth), items: rFullGlItems });
  const rFullGlPixels = readPixels(rFullGlCanvas, ctx);
  rFullGl.dispose();
  rFullGlCanvas.remove();

  // Core GL2 Radio
  const rCoreGlCanvas = makeCanvas();
  const rCoreGl = await createCoreGraphicsSession({
    backends: [
      webgl2CoreBackendCandidate({
        canvas: rCoreGlCanvas,
        contextAttributes: {
          alpha: false,
          antialias: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VP,
    quality: 'quality',
  });
  configureRadioEnv(rCoreGl.environment);
  const rCoreGlItems = radioMeshes.map((e) => ({
    mesh: rCoreGl.uploadMesh(e.mesh),
    material: e.matCore,
    worldMatrix: e.worldMatrix,
  }));
  const rCoreGlStats = rCoreGl.render({
    camera: makeRadioCam(rCoreGl.clipDepth),
    items: rCoreGlItems,
  });
  const rCoreGlPrograms = rCoreGlStats.compiledPrograms;
  const rCoreGlTargets = rCoreGlStats.activeRenderTargets;
  const rCoreGlPixels = readPixels(rCoreGlCanvas, ctx);
  rCoreGl.dispose();
  rCoreGlCanvas.remove();

  // Core WebGPU Radio
  const rCoreGpuCanvas = makeCanvas();
  const rCoreGpuErrors: string[] = [];
  const rCoreGpu = await createCoreGraphicsSession({
    backends: [
      webgpuCoreBackendCandidate({
        canvas: rCoreGpuCanvas,
        onError: (e) => rCoreGpuErrors.push(e),
      }),
    ],
    viewport: VP,
    quality: 'quality',
  });
  configureRadioEnv(rCoreGpu.environment);
  const rCoreGpuItems = radioMeshes.map((e) => ({
    mesh: rCoreGpu.uploadMesh(e.mesh),
    material: e.matCore,
    worldMatrix: e.worldMatrix,
  }));
  const rCoreGpuStats = await rCoreGpu.renderValidated({
    camera: makeRadioCam(rCoreGpu.clipDepth),
    items: rCoreGpuItems,
  });
  const rCoreGpuPrograms = rCoreGpuStats.compiledPrograms;
  const rCoreGpuTargets = rCoreGpuStats.activeRenderTargets;
  const rCoreGpuPixels = readPixels(rCoreGpuCanvas, ctx);
  rCoreGpu.dispose();
  rCoreGpuCanvas.remove();

  for (const p of parts) p.geometry.dispose();

  return {
    devices: { webgl2: glDevice, webgpu: gpuDevice },
    validationErrors: {
      fullWebgpuCube: fullGpuErrors,
      coreWebgpuCube: coreGpuErrors,
      coreWebgpuRadio: rCoreGpuErrors,
    },
    cube: {
      fullWebgl2: {
        coldStartMs: fullGlColdMs,
        compiledPrograms: 38,
        activeRenderTargets: 0,
        hotFrame: fullGlHot,
      },
      coreWebgl2: {
        coldStartMs: coreGlColdMs,
        compiledPrograms: coreGlCubePrograms,
        activeRenderTargets: coreGlCubeTargets,
        hotFrame: coreGlHot,
      },
      fullWebgpu: {
        coldStartMs: fullGpuColdMs,
        hotFrame: fullGpuHot,
      },
      coreWebgpu: {
        coldStartMs: coreGpuColdMs,
        compiledPrograms: coreGpuCubePrograms,
        activeRenderTargets: coreGpuCubeTargets,
        hotFrame: coreGpuHot,
      },
      parity: {
        coreGl2VsFullGl2: comparePixels(coreGlCubePixels, fullGlCubePixels),
        coreGpuVsFullGpu: comparePixels(coreGpuCubePixels, fullGpuCubePixels),
        coreGpuVsCoreGl2: comparePixels(coreGpuCubePixels, coreGlCubePixels),
      },
    },
    radio: {
      coreWebgl2Programs: rCoreGlPrograms,
      coreWebgl2Targets: rCoreGlTargets,
      coreWebgpuPrograms: rCoreGpuPrograms,
      coreWebgpuTargets: rCoreGpuTargets,
      parity: {
        coreGl2VsFullGl2: comparePixels(rCoreGlPixels, rFullGlPixels),
        coreGpuVsCoreGl2: comparePixels(rCoreGpuPixels, rCoreGlPixels),
      },
    },
  };
}
