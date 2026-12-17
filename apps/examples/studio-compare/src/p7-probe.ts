import { encodeHdr, parseHdr } from '@ure/assets';
import { PerspectiveCamera } from '@ure/camera';
import { type ViewportInput } from '@ure/core';
import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createInterleavedVertexBuffer,
  createPlaneGeometry,
  createSphereGeometry,
} from '@ure/geometry';
import { Matrix4, Vector3 } from '@ure/math';
import {
  type BakedHdrEnvironment,
  type CoreEnvironment,
  CoreMaterial,
  Material,
  type RenderEnvironment,
  bakeHdrEnvironment,
  createCoastalHdr,
  createCoreGraphicsSession,
  createGraphicsSession,
  createStudioHdr,
  createWhiteFurnaceHdr,
} from '@ure/renderer-core';
import { webgl2BackendCandidate, webgl2CoreBackendCandidate } from '@ure/renderer-webgl2';
import { webgpuBackendCandidate, webgpuCoreBackendCandidate } from '@ure/renderer-webgpu';
import { defaults, fov, pose, radio, targetY } from './radio';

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

function centerLuma(px: Uint8ClampedArray): number {
  const cx = Math.floor(W / 2);
  const cy = Math.floor(H / 2);
  const o = (cy * W + cx) * 4;
  return ((px[o] ?? 0) + (px[o + 1] ?? 0) + (px[o + 2] ?? 0)) / 3;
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

function makeCam(
  pos: [number, number, number],
  target: [number, number, number],
  fovDeg: number,
  clipDepth: 'minus-one-to-one' | 'zero-to-one',
) {
  const cam = new PerspectiveCamera({
    fovY: (fovDeg * Math.PI) / 180,
    near: 0.1,
    far: 100,
    aspect: W / H,
    clipDepth,
  });
  cam.position.set(pos[0], pos[1], pos[2]);
  cam.lookAt(new Vector3(target[0], target[1], target[2]));
  return cam.getViewSnapshot();
}

function makeRadioCam(clipDepth: 'minus-one-to-one' | 'zero-to-one') {
  const { eye } = pose(defaults, W / H);
  return makeCam([eye[0], eye[1], eye[2]], [0, targetY, 0], fov, clipDepth);
}

function bindBakedEnv(
  env: CoreEnvironment | RenderEnvironment,
  session: {
    uploadCubemap: (
      d: BakedHdrEnvironment['prefilteredCubemap'],
    ) => NonNullable<CoreEnvironment['ambient']['envMap']>;
    uploadTexture: (
      d: BakedHdrEnvironment['brdfLut'],
    ) => NonNullable<CoreEnvironment['ambient']['brdfLut']>;
  },
  baked: BakedHdrEnvironment,
  opts: {
    rotation?: number;
    multiScatter?: boolean;
    ambientIntensity?: number;
    iblIntensity?: number;
    sunIntensity?: number;
    toneMapping?: 'none' | 'aces';
    gamma?: number;
    clear?: [number, number, number];
  } = {},
) {
  const cube = session.uploadCubemap(baked.prefilteredCubemap);
  const lut = session.uploadTexture(baked.brdfLut);
  env.ambient.envMap = cube;
  env.ambient.brdfLut = lut;
  env.ambient.irradianceSh = baked.irradianceSh;
  env.ambient.envRotation = opts.rotation ?? 0;
  env.ambient.multiScatterEnabled = opts.multiScatter ?? true;
  env.ambient.intensity = opts.ambientIntensity ?? 1.0;
  env.ambient.iblIntensity = opts.iblIntensity ?? 1.0;
  Object.assign(env.sun.direction, { x: 0.55, y: 0.82, z: 0.35 });
  Object.assign(env.sun.color, { r: 1, g: 0.96, b: 0.9, a: 1 });
  env.sun.intensity = opts.sunIntensity ?? 0.0;
  env.sun.castShadow = false;
  env.shadows.enabled = false;
  env.postProcess.enabled = false;
  env.postProcess.toneMapping = opts.toneMapping ?? 'aces';
  env.postProcess.exposure = 1.0;
  env.postProcess.gamma = opts.gamma ?? 2.2;
  if ('sky' in env) {
    env.sky.enabled = false;
    env.refraction.enabled = false;
    env.ssr.enabled = false;
    env.gtao.enabled = false;
    env.volumetricFog.enabled = false;
    env.taa.enabled = false;
    env.gi.enabled = false;
  }
  const c = opts.clear ?? [0.04, 0.06, 0.09];
  Object.assign(env.clearColor, { r: c[0], g: c[1], b: c[2], a: 1 });
}

export async function runP7HardwareProbe() {
  const readCanvas = document.createElement('canvas');
  readCanvas.width = W;
  readCanvas.height = H;
  const readCtx = readCanvas.getContext('2d', { willReadFrequently: true });
  if (!readCtx) throw new Error('2D readback context unavailable');

  const gl2CoreCanvas = makeCanvas();
  const gpuCoreCanvas = makeCanvas();
  const gl2FullCanvas = makeCanvas();
  const gpuFullCanvas = makeCanvas();

  const validationErrors: Record<string, string[]> = { coreWebgpu: [], fullWebgpu: [] };
  const recordErr = (key: string, err: unknown) => {
    validationErrors[key]?.push(String(err));
  };

  const gl2Core = await createCoreGraphicsSession({
    backends: [
      webgl2CoreBackendCandidate({
        canvas: gl2CoreCanvas,
        contextAttributes: {
          antialias: false,
          alpha: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VP,
  });
  const gpuCore = await createCoreGraphicsSession({
    backends: [webgpuCoreBackendCandidate({ canvas: gpuCoreCanvas })],
    viewport: VP,
  });
  const gl2Full = await createGraphicsSession({
    backends: [
      webgl2BackendCandidate({
        canvas: gl2FullCanvas,
        contextAttributes: {
          antialias: false,
          alpha: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VP,
  });
  const gpuFull = await createGraphicsSession({
    backends: [webgpuBackendCandidate({ canvas: gpuFullCanvas })],
    viewport: VP,
  });
  const runValidated = async (key: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      recordErr(key, err);
    }
  };

  // 1. Real .hdr RGBE binary round-trip -> CPU bake
  const bakeStart = performance.now();
  const studioSource = createStudioHdr(128, 64);
  const studioHdrBytes = encodeHdr(studioSource, { rle: true });
  const studioParsed = parseHdr(studioHdrBytes);
  const studioBaked = bakeHdrEnvironment(studioParsed, {
    id: 'p7-studio',
    cubemapSize: 64,
    mipLevels: 5,
    prefilterSamples: 32,
    brdfLutSize: 64,
    brdfLutSamples: 64,
  });
  const furnaceBaked = bakeHdrEnvironment(createWhiteFurnaceHdr(32, 16, 1.0), {
    id: 'p7-furnace',
    cubemapSize: 16,
    mipLevels: 4,
    prefilterSamples: 16,
    brdfLutSize: 64,
    brdfLutSamples: 64,
  });
  const coastalBaked = bakeHdrEnvironment(createCoastalHdr(128, 64), {
    id: 'p7-coastal',
    cubemapSize: 64,
    mipLevels: 5,
    prefilterSamples: 32,
    brdfLutSize: 64,
    brdfLutSamples: 64,
  });
  const bakeTimeMs = performance.now() - bakeStart;

  const sphereGeo = createSphereGeometry({ radius: 0.65, widthSegments: 32, heightSegments: 24 });
  const sphereGl2Core = gl2Core.uploadMesh(sphereGeo);
  const sphereGpuCore = gpuCore.uploadMesh(sphereGeo);
  const sphereGl2Full = gl2Full.uploadMesh(sphereGeo);
  const sphereGpuFull = gpuFull.uploadMesh(sphereGeo);

  // =========================================================================
  // Scene 1: White Furnace IBL (m=1, F0=1) across roughness 0.04, 0.5, 1.0
  // =========================================================================
  const furnaceRoughnesses = [0.04, 0.5, 1.0] as const;
  const furnaceResults: Record<
    string,
    {
      singleLuma: number;
      multiLuma: number;
      gpuMultiLuma: number;
      fullGl2Luma: number;
      fullGpuLuma: number;
      coreParityMaxDiff: number;
      fullParityMaxDiff: number;
    }
  > = {};

  for (const r of furnaceRoughnesses) {
    const coreMat = new CoreMaterial({
      id: `furnace-core-${r}`,
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      metallic: 1,
      roughness: r,
    });
    const fullMat = new Material({
      id: `furnace-full-${r}`,
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      metallic: 1,
      roughness: r,
    });
    const wm = new Matrix4();
    const gl2Cam = makeCam([0, 0, 2.2], [0, 0, 0], 40, gl2Core.clipDepth);
    const gpuCam = makeCam([0, 0, 2.2], [0, 0, 0], 40, gpuCore.clipDepth);

    // Single-scatter OFF
    bindBakedEnv(gl2Core.environment, gl2Core, furnaceBaked, {
      multiScatter: false,
      toneMapping: 'none',
      gamma: 1.0,
      clear: [0, 0, 0],
    });
    gl2Core.render({
      camera: gl2Cam,
      items: [{ mesh: sphereGl2Core, material: coreMat, worldMatrix: wm }],
    });
    const singlePx = readPixels(gl2CoreCanvas, readCtx);

    // Multi-scatter ON (Core WebGL2, Core WebGPU, Full WebGL2, Full WebGPU)
    const envCfg = {
      multiScatter: true,
      toneMapping: 'none' as const,
      gamma: 1.0,
      clear: [0, 0, 0] as [number, number, number],
    };
    bindBakedEnv(gl2Core.environment, gl2Core, furnaceBaked, envCfg);
    bindBakedEnv(gpuCore.environment, gpuCore, furnaceBaked, envCfg);
    bindBakedEnv(gl2Full.environment, gl2Full, furnaceBaked, envCfg);
    bindBakedEnv(gpuFull.environment, gpuFull, furnaceBaked, envCfg);

    gl2Core.render({
      camera: gl2Cam,
      items: [{ mesh: sphereGl2Core, material: coreMat, worldMatrix: wm }],
    });
    await runValidated('coreWebgpu', () =>
      gpuCore.renderValidated({
        camera: gpuCam,
        items: [{ mesh: sphereGpuCore, material: coreMat, worldMatrix: wm }],
      }),
    );
    gpuCore.render({
      camera: gpuCam,
      items: [{ mesh: sphereGpuCore, material: coreMat, worldMatrix: wm }],
    });
    gl2Full.render({
      camera: gl2Cam,
      items: [{ mesh: sphereGl2Full, material: fullMat, worldMatrix: wm }],
    });
    await runValidated('fullWebgpu', () =>
      gpuFull.renderValidated({
        camera: gpuCam,
        items: [{ mesh: sphereGpuFull, material: fullMat, worldMatrix: wm }],
      }),
    );
    gpuFull.render({
      camera: gpuCam,
      items: [{ mesh: sphereGpuFull, material: fullMat, worldMatrix: wm }],
    });

    const pxGl2Core = readPixels(gl2CoreCanvas, readCtx);
    const pxGpuCore = readPixels(gpuCoreCanvas, readCtx);
    const pxGl2Full = readPixels(gl2FullCanvas, readCtx);
    const pxGpuFull = readPixels(gpuFullCanvas, readCtx);

    furnaceResults[`r${r}`] = {
      singleLuma: Number(centerLuma(singlePx).toFixed(2)),
      multiLuma: Number(centerLuma(pxGl2Core).toFixed(2)),
      gpuMultiLuma: Number(centerLuma(pxGpuCore).toFixed(2)),
      fullGl2Luma: Number(centerLuma(pxGl2Full).toFixed(2)),
      fullGpuLuma: Number(centerLuma(pxGpuFull).toFixed(2)),
      coreParityMaxDiff: comparePixels(pxGl2Core, pxGpuCore).maxDiff,
      fullParityMaxDiff: comparePixels(pxGl2Full, pxGpuFull).maxDiff,
    };
  }

  // =========================================================================
  // Scene 2: Material Spheres (2 rows x 5 roughnesses) under Studio HDR
  // =========================================================================
  const ladderR = [0.06, 0.28, 0.5, 0.74, 0.96];
  const makeSphereItems = <M, H>(
    mesh: H,
    mkMat: (id: string, col: [number, number, number], m: number, r: number) => M,
  ) => {
    const items: { mesh: H; material: M; worldMatrix: Matrix4 }[] = [];
    for (let i = 0; i < ladderR.length; i++) {
      const x = (i - 2) * 1.45;
      const r = ladderR[i] ?? 0.5;
      // Top row: warm metallic brass/gold
      items.push({
        mesh,
        material: mkMat(`metal-${i}`, [0.95, 0.76, 0.38], 1.0, r),
        worldMatrix: new Matrix4().makeTranslation(x, 0.75, 0),
      });
      // Bottom row: deep teal dielectric ceramic
      items.push({
        mesh,
        material: mkMat(`diel-${i}`, [0.16, 0.48, 0.58], 0.0, r),
        worldMatrix: new Matrix4().makeTranslation(x, -0.75, 0),
      });
    }
    return items;
  };
  const coreSphereItemsGl2 = makeSphereItems(
    sphereGl2Core,
    (id, c, metallic, roughness) =>
      new CoreMaterial({ id, baseColor: { r: c[0], g: c[1], b: c[2], a: 1 }, metallic, roughness }),
  );
  const coreSphereItemsGpu = makeSphereItems(
    sphereGpuCore,
    (id, c, metallic, roughness) =>
      new CoreMaterial({ id, baseColor: { r: c[0], g: c[1], b: c[2], a: 1 }, metallic, roughness }),
  );
  const fullSphereItemsGl2 = makeSphereItems(
    sphereGl2Full,
    (id, c, metallic, roughness) =>
      new Material({
        id,
        shadingModel: 'pbr',
        baseColor: { r: c[0], g: c[1], b: c[2], a: 1 },
        metallic,
        roughness,
      }),
  );
  const fullSphereItemsGpu = makeSphereItems(
    sphereGpuFull,
    (id, c, metallic, roughness) =>
      new Material({
        id,
        shadingModel: 'pbr',
        baseColor: { r: c[0], g: c[1], b: c[2], a: 1 },
        metallic,
        roughness,
      }),
  );

  const sphereCamGl2 = makeCam([0, 0.1, 6.2], [0, 0, 0], 42, gl2Core.clipDepth);
  const sphereCamGpu = makeCam([0, 0.1, 6.2], [0, 0, 0], 42, gpuCore.clipDepth);
  const studioCfg = {
    multiScatter: true,
    ambientIntensity: 0.9,
    iblIntensity: 1.0,
    sunIntensity: 0.4,
    clear: [0.05, 0.06, 0.08] as [number, number, number],
  };
  bindBakedEnv(gl2Core.environment, gl2Core, studioBaked, studioCfg);
  bindBakedEnv(gpuCore.environment, gpuCore, studioBaked, studioCfg);
  bindBakedEnv(gl2Full.environment, gl2Full, studioBaked, studioCfg);
  bindBakedEnv(gpuFull.environment, gpuFull, studioBaked, studioCfg);

  gl2Core.render({ camera: sphereCamGl2, items: coreSphereItemsGl2 });
  await gpuCore.renderValidated({ camera: sphereCamGpu, items: coreSphereItemsGpu });
  gpuCore.render({ camera: sphereCamGpu, items: coreSphereItemsGpu });
  gl2Full.render({ camera: sphereCamGl2, items: fullSphereItemsGl2 });
  await gpuFull.renderValidated({ camera: sphereCamGpu, items: fullSphereItemsGpu });
  gpuFull.render({ camera: sphereCamGpu, items: fullSphereItemsGpu });

  const sphGl2Core = readPixels(gl2CoreCanvas, readCtx);
  const sphGpuCore = readPixels(gpuCoreCanvas, readCtx);
  const sphGl2Full = readPixels(gl2FullCanvas, readCtx);
  const sphGpuFull = readPixels(gpuFullCanvas, readCtx);

  // Environment rotation check (0 vs PI/2)
  gl2Core.environment.ambient.envRotation = Math.PI * 0.5;
  gl2Core.render({ camera: sphereCamGl2, items: coreSphereItemsGl2 });
  const sphRotated = readPixels(gl2CoreCanvas, readCtx);

  // Analytic fallback contrast check (envMap = null)
  gl2Core.environment.ambient.envMap = null;
  gl2Core.environment.ambient.envRotation = 0;
  gl2Core.render({ camera: sphereCamGl2, items: coreSphereItemsGl2 });
  const sphAnalytic = readPixels(gl2CoreCanvas, readCtx);

  const materialSpheres = {
    coreGl2Center: Number(centerLuma(sphGl2Core).toFixed(1)),
    fullGl2Center: Number(centerLuma(sphGl2Full).toFixed(1)),
    fullGpuCenter: Number(centerLuma(sphGpuFull).toFixed(1)),
    coreGpuVsCoreGl2: comparePixels(sphGpuCore, sphGl2Core),
    fullGpuVsFullGl2: comparePixels(sphGpuFull, sphGl2Full),
    coreGl2VsFullGl2: comparePixels(sphGl2Core, sphGl2Full),
    rotationDiffMax: comparePixels(sphGl2Core, sphRotated).maxDiff,
    hdrVsAnalyticDiffMax: comparePixels(sphGl2Core, sphAnalytic).maxDiff,
  };

  // =========================================================================
  // Scene 3: 69,872-triangle FM Radio Metal under Studio HDR
  // =========================================================================
  const parts = radio();
  let radioTriangles = 0;
  const radioMeshes = parts.map(({ geometry: g, name: id, color, metal, rough }) => {
    const vertices = createInterleavedVertexBuffer(
      g.getAttribute('position').array as Float32Array,
      g.getAttribute('normal').array as Float32Array,
      g.getAttribute('uv').array as Float32Array,
    );
    const indices = Uint32Array.from({ length: vertices.vertexCount }, (_, i) => i);
    radioTriangles += indices.length / 3;
    const mesh = new Mesh(id, id, [new MeshPrimitive({ id, vertices, indices })]);
    const matFull = new Material({
      id: `p7-radio-full-${id}`,
      shadingModel: 'pbr',
      baseColor: { r: color.r, g: color.g, b: color.b, a: 1 },
      metallic: metal,
      roughness: id === 'shell' ? defaults.rough : rough,
    });
    const matCore = new CoreMaterial({
      id: `p7-radio-core-${id}`,
      shadingModel: 'pbr',
      baseColor: { r: color.r, g: color.g, b: color.b, a: 1 },
      metallic: metal,
      roughness: id === 'shell' ? defaults.rough : rough,
    });
    return { mesh, matFull, matCore, worldMatrix: new Matrix4() };
  });

  const radioItemsGl2Core = radioMeshes.map((e) => ({
    mesh: gl2Core.uploadMesh(e.mesh),
    material: e.matCore,
    worldMatrix: e.worldMatrix,
  }));
  const radioItemsGpuCore = radioMeshes.map((e) => ({
    mesh: gpuCore.uploadMesh(e.mesh),
    material: e.matCore,
    worldMatrix: e.worldMatrix,
  }));
  const radioItemsGl2Full = radioMeshes.map((e) => ({
    mesh: gl2Full.uploadMesh(e.mesh),
    material: e.matFull,
    worldMatrix: e.worldMatrix,
  }));
  const radioItemsGpuFull = radioMeshes.map((e) => ({
    mesh: gpuFull.uploadMesh(e.mesh),
    material: e.matFull,
    worldMatrix: e.worldMatrix,
  }));
  const radioCamGl2 = makeRadioCam(gl2Core.clipDepth);
  const radioCamGpu = makeRadioCam(gpuCore.clipDepth);

  const radioEnvCfg = {
    multiScatter: true,
    ambientIntensity: 0.75,
    iblIntensity: 1.15,
    sunIntensity: 1.2,
    clear: [0.06, 0.07, 0.09] as [number, number, number],
  };
  bindBakedEnv(gl2Core.environment, gl2Core, studioBaked, radioEnvCfg);
  bindBakedEnv(gpuCore.environment, gpuCore, studioBaked, radioEnvCfg);
  bindBakedEnv(gl2Full.environment, gl2Full, studioBaked, radioEnvCfg);
  bindBakedEnv(gpuFull.environment, gpuFull, studioBaked, radioEnvCfg);

  gl2Core.render({ camera: radioCamGl2, items: radioItemsGl2Core });
  await gpuCore.renderValidated({ camera: radioCamGpu, items: radioItemsGpuCore });
  gpuCore.render({ camera: radioCamGpu, items: radioItemsGpuCore });
  gl2Full.render({ camera: radioCamGl2, items: radioItemsGl2Full });
  await gpuFull.renderValidated({ camera: radioCamGpu, items: radioItemsGpuFull });
  gpuFull.render({ camera: radioCamGpu, items: radioItemsGpuFull });

  const radGl2Core = readPixels(gl2CoreCanvas, readCtx);
  const radGpuCore = readPixels(gpuCoreCanvas, readCtx);
  const radGl2Full = readPixels(gl2FullCanvas, readCtx);
  const radGpuFull = readPixels(gpuFullCanvas, readCtx);

  const fmRadio = {
    triangles: radioTriangles,
    coreGpuVsCoreGl2: comparePixels(radGpuCore, radGl2Core),
    fullGpuVsFullGl2: comparePixels(radGpuFull, radGl2Full),
    coreGl2VsFullGl2: comparePixels(radGl2Core, radGl2Full),
  };

  // =========================================================================
  // Scene 4: Coastal Scene under Coastal HDR
  // =========================================================================
  const seaPlane = createPlaneGeometry({
    width: 18,
    depth: 18,
    widthSegments: 2,
    depthSegments: 2,
  });
  const pierBox = createBoxGeometry({ width: 1.1, height: 0.7, depth: 1.1 });
  const seaGl2Core = gl2Core.uploadMesh(seaPlane);
  const seaGpuCore = gpuCore.uploadMesh(seaPlane);
  const seaGl2Full = gl2Full.uploadMesh(seaPlane);
  const seaGpuFull = gpuFull.uploadMesh(seaPlane);
  const boxGl2Core = gl2Core.uploadMesh(pierBox);
  const boxGpuCore = gpuCore.uploadMesh(pierBox);
  const boxGl2Full = gl2Full.uploadMesh(pierBox);
  const boxGpuFull = gpuFull.uploadMesh(pierBox);

  const buildCoastal = <M, H>(
    sea: H,
    box: H,
    sphere: H,
    mkMat: (id: string, c: [number, number, number], metallic: number, roughness: number) => M,
  ) => [
    {
      mesh: sea,
      material: mkMat('coastal-sea', [0.06, 0.24, 0.34], 0.12, 0.14),
      worldMatrix: new Matrix4().makeTranslation(0, -0.5, 0),
    },
    {
      mesh: box,
      material: mkMat('coastal-pier', [0.68, 0.62, 0.54], 0.0, 0.72),
      worldMatrix: new Matrix4().makeTranslation(-0.9, -0.15, 0),
    },
    {
      mesh: sphere,
      material: mkMat('coastal-beacon', [0.92, 0.74, 0.32], 1.0, 0.22),
      worldMatrix: new Matrix4().makeTranslation(0.85, 0.2, 0),
    },
  ];

  const coastalCamGl2 = makeCam([0.2, 1.4, 4.4], [0, 0.0, 0], 44, gl2Core.clipDepth);
  const coastalCamGpu = makeCam([0.2, 1.4, 4.4], [0, 0.0, 0], 44, gpuCore.clipDepth);
  const coastalCfg = {
    multiScatter: true,
    ambientIntensity: 0.9,
    iblIntensity: 1.05,
    sunIntensity: 1.6,
    clear: [0.22, 0.45, 0.72] as [number, number, number],
  };
  bindBakedEnv(gl2Core.environment, gl2Core, coastalBaked, coastalCfg);
  bindBakedEnv(gpuCore.environment, gpuCore, coastalBaked, coastalCfg);
  bindBakedEnv(gl2Full.environment, gl2Full, coastalBaked, coastalCfg);
  bindBakedEnv(gpuFull.environment, gpuFull, coastalBaked, coastalCfg);

  gl2Core.render({
    camera: coastalCamGl2,
    items: buildCoastal(
      seaGl2Core,
      boxGl2Core,
      sphereGl2Core,
      (id, c, metallic, roughness) =>
        new CoreMaterial({
          id,
          baseColor: { r: c[0], g: c[1], b: c[2], a: 1 },
          metallic,
          roughness,
        }),
    ),
  });
  const coastalGpuCoreItems = buildCoastal(
    seaGpuCore,
    boxGpuCore,
    sphereGpuCore,
    (id, c, metallic, roughness) =>
      new CoreMaterial({ id, baseColor: { r: c[0], g: c[1], b: c[2], a: 1 }, metallic, roughness }),
  );
  await gpuCore.renderValidated({ camera: coastalCamGpu, items: coastalGpuCoreItems });
  gpuCore.render({ camera: coastalCamGpu, items: coastalGpuCoreItems });
  gl2Full.render({
    camera: coastalCamGl2,
    items: buildCoastal(
      seaGl2Full,
      boxGl2Full,
      sphereGl2Full,
      (id, c, metallic, roughness) =>
        new Material({
          id,
          shadingModel: 'pbr',
          baseColor: { r: c[0], g: c[1], b: c[2], a: 1 },
          metallic,
          roughness,
        }),
    ),
  });
  const coastalGpuFullItems = buildCoastal(
    seaGpuFull,
    boxGpuFull,
    sphereGpuFull,
    (id, c, metallic, roughness) =>
      new Material({
        id,
        shadingModel: 'pbr',
        baseColor: { r: c[0], g: c[1], b: c[2], a: 1 },
        metallic,
        roughness,
      }),
  );
  await gpuFull.renderValidated({ camera: coastalCamGpu, items: coastalGpuFullItems });
  gpuFull.render({ camera: coastalCamGpu, items: coastalGpuFullItems });

  const cstGl2Core = readPixels(gl2CoreCanvas, readCtx);
  const cstGpuCore = readPixels(gpuCoreCanvas, readCtx);
  const cstGl2Full = readPixels(gl2FullCanvas, readCtx);
  const cstGpuFull = readPixels(gpuFullCanvas, readCtx);

  const coastal = {
    coreGpuVsCoreGl2: comparePixels(cstGpuCore, cstGl2Core),
    fullGpuVsFullGl2: comparePixels(cstGpuFull, cstGl2Full),
    coreGl2VsFullGl2: comparePixels(cstGl2Core, cstGl2Full),
  };

  const report = {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    devices: {
      webgl2: gl2Core.deviceInfo,
      webgpu: gpuCore.deviceInfo,
    },
    hdrPipeline: {
      studioHdrBytes: studioHdrBytes.byteLength,
      studioWidth: studioParsed.width,
      studioHeight: studioParsed.height,
      cubemapSize: studioBaked.prefilteredCubemap.size,
      cubemapMips: studioBaked.prefilteredCubemap.mips.length,
      brdfLutSize: studioBaked.brdfLut.width,
      bakeTimeMs: Number(bakeTimeMs.toFixed(1)),
    },
    validationErrors,
    whiteFurnace: furnaceResults,
    materialSpheres,
    fmRadio,
    coastal,
  };

  gl2Core.dispose();
  gpuCore.dispose();
  gl2Full.dispose();
  gpuFull.dispose();
  return report;
}
