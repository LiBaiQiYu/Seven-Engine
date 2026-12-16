import * as T from 'three';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createSphereGeometry, type Mesh } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import { WebGL2Backend } from '@ure/renderer-webgl2';
import { openWebGpuSession } from '@ure/renderer-webgpu';
import {
  buildDiffImage,
  computeLabPose,
  computePairDiff,
  getLabPreset,
  renderCpuReference,
  resolveSpheres,
  type LabParams,
  type PairDiffMetrics,
} from './lab-core';

export type EngineKey = 'cpu' | 'three' | 'webgl2' | 'webgpu';
export type DiffPairKey = 'gl2-gpu' | 'gl2-cpu' | 'gpu-cpu' | 'three-cpu' | 'gl2-three';

export interface BackendMeta {
  readonly available: boolean;
  readonly device: string;
  readonly fallback: boolean;
  readonly error: string | null;
}

export interface LabFrameReport {
  readonly width: number;
  readonly height: number;
  readonly buffers: Readonly<Record<EngineKey, Uint8ClampedArray | null>>;
  readonly metrics: Readonly<Record<DiffPairKey, PairDiffMetrics | null>>;
  readonly threeVsCpuSrgb: PairDiffMetrics | null;
}

function buildThreeSphereFromUre(ureMesh: Mesh): T.BufferGeometry {
  const prim = ureMesh.primitives[0];
  if (!prim) throw new Error('Missing sphere primitive');
  const vbuf = prim.vertices;
  const posAttr = vbuf.attributes.find((a) => a.semantic === 'POSITION');
  const normAttr = vbuf.attributes.find((a) => a.semantic === 'NORMAL');
  if (!posAttr || !normAttr) throw new Error('Missing POSITION or NORMAL attributes');
  const strideF = vbuf.strideBytes / 4;
  const posOff = posAttr.offsetBytes / 4;
  const normOff = normAttr.offsetBytes / 4;
  const positions = new Float32Array(vbuf.vertexCount * 3);
  const normals = new Float32Array(vbuf.vertexCount * 3);
  for (let i = 0; i < vbuf.vertexCount; i++) {
    const base = i * strideF;
    positions[i * 3] = vbuf.data[base + posOff] ?? 0;
    positions[i * 3 + 1] = vbuf.data[base + posOff + 1] ?? 0;
    positions[i * 3 + 2] = vbuf.data[base + posOff + 2] ?? 0;
    normals[i * 3] = vbuf.data[base + normOff] ?? 0;
    normals[i * 3 + 1] = vbuf.data[base + normOff + 1] ?? 0;
    normals[i * 3 + 2] = vbuf.data[base + normOff + 2] ?? 0;
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new T.BufferAttribute(normals, 3));
  if (prim.indices) {
    geo.setIndex(new T.BufferAttribute(new Uint32Array(prim.indices), 1));
  }
  return geo;
}

function makeSevenCamera(
  eyeTuple: readonly [number, number, number],
  targetTuple: readonly [number, number, number],
  fovDeg: number,
  aspect: number,
  clipDepth: 'minus-one-to-one' | 'zero-to-one',
) {
  const eye = new Vector3(eyeTuple[0], eyeTuple[1], eyeTuple[2]);
  const target = new Vector3(targetTuple[0], targetTuple[1], targetTuple[2]);
  const view = new Matrix4().lookAt(eye, target, Vector3.UP);
  const proj = new Matrix4().perspective((fovDeg * Math.PI) / 180, aspect, 0.1, 50, clipDepth);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.1,
    far: 50,
  };
}

function configureSevenEnv(renderer: ForwardRenderer, params: LabParams) {
  const preset = getLabPreset(params.sampleId);
  const env = renderer.environment;
  Object.assign(env.clearColor, { r: 0, g: 0, b: 0, a: 1 });
  env.sky.enabled =
    env.shadows.enabled =
    env.taa.enabled =
    env.ssr.enabled =
    env.gtao.enabled =
    env.volumetricFog.enabled =
      false;
  env.ambient.intensity = 0;
  env.ambient.iblIntensity = 0;
  Object.assign(env.sun.color, {
    r: preset.sunColor[0],
    g: preset.sunColor[1],
    b: preset.sunColor[2],
    a: 1,
  });
  env.sun.intensity = params.sunIntensity;
  Object.assign(env.postProcess, {
    enabled: true,
    bloomEnabled: false,
    fxaaEnabled: false,
    dofEnabled: false,
    toneMapping: preset.toneMapping,
    exposure: 1,
    gamma: 2.2,
    contrast: 1,
    saturation: 1,
    vignette: 0,
  });
}

function makeSphereMatrix(center: readonly [number, number, number], radius: number): Matrix4 {
  const m = new Matrix4();
  const e = m.elements;
  e[0] = radius;
  e[5] = radius;
  e[10] = radius;
  e[12] = center[0];
  e[13] = center[1];
  e[14] = center[2];
  return m;
}

function readCanvasPixels(
  src: HTMLCanvasElement,
  scratch: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): Uint8ClampedArray {
  if (scratch.width !== width || scratch.height !== height) {
    scratch.width = width;
    scratch.height = height;
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(src, 0, 0, width, height);
  return new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data);
}

export async function createLabController(canvases: {
  cpu: HTMLCanvasElement;
  three: HTMLCanvasElement;
  webgl2: HTMLCanvasElement;
  webgpu: HTMLCanvasElement;
  diff: HTMLCanvasElement;
}) {
  const ureSphere = createSphereGeometry({ radius: 1, widthSegments: 96, heightSegments: 64 });
  const threeGeo = buildThreeSphereFromUre(ureSphere);

  // 1. CPU 2D context + shared readback scratch canvas
  const rawCpuCtx = canvases.cpu.getContext('2d');
  const rawDiffCtx = canvases.diff.getContext('2d');
  if (!rawCpuCtx || !rawDiffCtx) throw new Error('2D canvas unavailable');
  const cpuCtx: CanvasRenderingContext2D = rawCpuCtx;
  const diffCtx: CanvasRenderingContext2D = rawDiffCtx;
  const scratch = document.createElement('canvas');
  const rawScratchCtx = scratch.getContext('2d', { willReadFrequently: true });
  if (!rawScratchCtx) throw new Error('Scratch 2D canvas unavailable');
  const scratchCtx: CanvasRenderingContext2D = rawScratchCtx;

  // 2. Three.js r180 WebGLRenderer
  const threeRenderer = new T.WebGLRenderer({
    canvas: canvases.three,
    alpha: false,
    antialias: false,
    preserveDrawingBuffer: true,
  });
  threeRenderer.setClearColor(0x000000, 1);
  threeRenderer.outputColorSpace = T.SRGBColorSpace;
  threeRenderer.toneMappingExposure = 1;
  const threeScene = new T.Scene();
  const threeCam = new T.PerspectiveCamera(34, 1, 0.1, 50);
  const threeSun = new T.DirectionalLight(0xffffff, 1.5);
  threeSun.target.position.set(0, 0, 0);
  threeScene.add(threeSun, threeSun.target);
  const threeMeshes: T.Mesh[] = [];
  const threeGl = threeRenderer.getContext();
  const threeDebug = threeGl.getExtension('WEBGL_debug_renderer_info');
  const threeMeta: BackendMeta = {
    available: true,
    device: threeDebug
      ? String(threeGl.getParameter(threeDebug.UNMASKED_RENDERER_WEBGL))
      : 'webgl2',
    fallback: false,
    error: null,
  };

  // 3. Seven WebGL2
  const glBackend = new WebGL2Backend({
    canvas: canvases.webgl2,
    contextAttributes: { alpha: false, antialias: false, depth: true, preserveDrawingBuffer: true },
  });
  glBackend.initialize(new CapabilityRegistry());
  const glRenderer = new ForwardRenderer(glBackend);
  const glSphere: MeshHandle = glRenderer.uploadMesh(ureSphere);
  const glRaw = canvases.webgl2.getContext('webgl2');
  const glDebug = glRaw?.getExtension('WEBGL_debug_renderer_info');
  const glMeta: BackendMeta = {
    available: true,
    device:
      glRaw && glDebug ? String(glRaw.getParameter(glDebug.UNMASKED_RENDERER_WEBGL)) : 'unknown',
    fallback: false,
    error: null,
  };

  // 4. Seven WebGPU (strict: never fall back to WebGL2)
  const gpuErrors: string[] = [];
  let gpuSession: Awaited<ReturnType<typeof openWebGpuSession>> | null = null;
  let gpuRenderer: ForwardRenderer | null = null;
  let gpuSphere: MeshHandle | null = null;
  let gpuMeta: BackendMeta;
  try {
    gpuSession = await openWebGpuSession(canvases.webgpu, (e) => gpuErrors.push(e));
    gpuSession.backend.initialize(new CapabilityRegistry());
    gpuRenderer = new ForwardRenderer(gpuSession.backend);
    gpuSphere = gpuRenderer.uploadMesh(ureSphere);
    gpuMeta = {
      available: true,
      device: gpuSession.adapter || 'webgpu',
      fallback: false,
      error: null,
    };
  } catch (err) {
    gpuMeta = {
      available: false,
      device: 'unavailable',
      fallback: false,
      error: String(err),
    };
  }

  let currentWidth = 256;
  let currentHeight = 256;
  let lastReport: LabFrameReport | null = null;

  function resize(width: number, height: number) {
    currentWidth = Math.max(16, Math.round(width));
    currentHeight = Math.max(16, Math.round(height));
    for (const c of [
      canvases.cpu,
      canvases.three,
      canvases.webgl2,
      canvases.webgpu,
      canvases.diff,
    ]) {
      c.width = currentWidth;
      c.height = currentHeight;
    }
    threeCam.aspect = currentWidth / currentHeight;
    threeCam.updateProjectionMatrix();
    threeRenderer.setSize(currentWidth, currentHeight, false);
    glBackend.resize(currentWidth, currentHeight);
    gpuSession?.backend.resize(currentWidth, currentHeight);
  }

  function clearThreeSpheres() {
    for (const m of threeMeshes) {
      threeScene.remove(m);
      if (Array.isArray(m.material)) {
        for (const mat of m.material) mat.dispose();
      } else {
        m.material.dispose();
      }
    }
    threeMeshes.length = 0;
  }

  let lastDiffPair: DiffPairKey = 'gl2-gpu';
  let lastDiffGain = 10;

  function renderDiffView(pair: DiffPairKey, gain: number) {
    lastDiffPair = pair;
    lastDiffGain = gain;
    if (!lastReport) return;
    const [a, b] = selectPair(lastReport.buffers, pair);
    if (!a || !b) {
      diffCtx.fillStyle = '#181d1c';
      diffCtx.fillRect(0, 0, currentWidth, currentHeight);
      return;
    }
    const diffRgba = buildDiffImage(a, b, gain);
    const img = diffCtx.createImageData(currentWidth, currentHeight);
    img.data.set(diffRgba);
    diffCtx.putImageData(img, 0, 0);
  }

  async function render(
    params: LabParams,
    opts: { sppGrid?: number; diffPair?: DiffPairKey; diffGain?: number } = {},
  ): Promise<LabFrameReport> {
    const sppGrid = opts.sppGrid ?? 2;
    const preset = getLabPreset(params.sampleId);
    const spheres = resolveSpheres(params);
    const aspect = currentWidth / currentHeight;
    const pose = computeLabPose(params, aspect);
    const vp = computeViewportMetrics(
      { logicalWidth: currentWidth, logicalHeight: currentHeight, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );

    // 1. CPU Float64 Reference
    const cpuPixels = renderCpuReference(params, currentWidth, currentHeight, sppGrid);
    const cpuImg = cpuCtx.createImageData(currentWidth, currentHeight);
    cpuImg.data.set(cpuPixels);
    cpuCtx.putImageData(cpuImg, 0, 0);

    // 2. Three.js r180
    clearThreeSpheres();
    threeRenderer.toneMapping =
      preset.toneMapping === 'reinhard' ? T.ReinhardToneMapping : T.NoToneMapping;
    threeCam.fov = pose.fovDeg;
    threeCam.aspect = aspect;
    threeCam.position.set(pose.eye[0], pose.eye[1], pose.eye[2]);
    threeCam.lookAt(pose.target[0], pose.target[1], pose.target[2]);
    threeCam.updateProjectionMatrix();
    threeSun.color.setRGB(
      preset.sunColor[0],
      preset.sunColor[1],
      preset.sunColor[2],
      T.LinearSRGBColorSpace,
    );
    threeSun.intensity = params.sunIntensity;
    threeSun.position.set(pose.lightDir[0] * 10, pose.lightDir[1] * 10, pose.lightDir[2] * 10);
    for (const s of spheres) {
      const col = new T.Color().setRGB(
        s.baseColor[0],
        s.baseColor[1],
        s.baseColor[2],
        T.LinearSRGBColorSpace,
      );
      const mat =
        s.shadingModel === 'unlit'
          ? new T.MeshBasicMaterial({ color: col, toneMapped: false })
          : new T.MeshStandardMaterial({
              color: col,
              metalness: s.metallic,
              roughness: s.roughness,
            });
      const mesh = new T.Mesh(threeGeo, mat);
      mesh.position.set(s.center[0], s.center[1], s.center[2]);
      mesh.scale.setScalar(s.radius);
      threeScene.add(mesh);
      threeMeshes.push(mesh);
    }
    threeRenderer.render(threeScene, threeCam);
    const threePixels = readCanvasPixels(
      canvases.three,
      scratch,
      scratchCtx,
      currentWidth,
      currentHeight,
    );

    // 3. Seven WebGL2
    configureSevenEnv(glRenderer, params);
    Object.assign(glRenderer.environment.sun.direction, {
      x: pose.lightDir[0],
      y: pose.lightDir[1],
      z: pose.lightDir[2],
    });
    const glCam = makeSevenCamera(pose.eye, pose.target, pose.fovDeg, aspect, 'minus-one-to-one');
    const glItems: RenderSubmissionItem[] = spheres.map((s) => ({
      mesh: glSphere,
      material: new Material({
        id: s.id,
        shadingModel: s.shadingModel,
        baseColor: { r: s.baseColor[0], g: s.baseColor[1], b: s.baseColor[2], a: 1 },
        metallic: s.metallic,
        roughness: s.roughness,
      }),
      worldMatrix: makeSphereMatrix(s.center, s.radius),
    }));
    glRenderer.renderFrame(glCam, vp, glItems);
    const glPixels = readCanvasPixels(
      canvases.webgl2,
      scratch,
      scratchCtx,
      currentWidth,
      currentHeight,
    );

    // 4. Seven WebGPU
    let gpuPixels: Uint8ClampedArray | null = null;
    if (gpuSession && gpuRenderer && gpuSphere) {
      gpuErrors.length = 0;
      configureSevenEnv(gpuRenderer, params);
      Object.assign(gpuRenderer.environment.sun.direction, {
        x: pose.lightDir[0],
        y: pose.lightDir[1],
        z: pose.lightDir[2],
      });
      const gpuCam = makeSevenCamera(pose.eye, pose.target, pose.fovDeg, aspect, 'zero-to-one');
      const gpuItems: RenderSubmissionItem[] = spheres.map((s) => ({
        mesh: gpuSphere,
        material: new Material({
          id: s.id,
          shadingModel: s.shadingModel,
          baseColor: { r: s.baseColor[0], g: s.baseColor[1], b: s.baseColor[2], a: 1 },
          metallic: s.metallic,
          roughness: s.roughness,
        }),
        worldMatrix: makeSphereMatrix(s.center, s.radius),
      }));
      const activeRenderer = gpuRenderer;
      await gpuSession.validate(() => {
        activeRenderer.renderFrame(gpuCam, vp, gpuItems);
        gpuPixels = readCanvasPixels(
          canvases.webgpu,
          scratch,
          scratchCtx,
          currentWidth,
          currentHeight,
        );
      });
      if (gpuErrors.length > 0) {
        throw new Error('WebGPU validation error: ' + gpuErrors.join('; '));
      }
    }

    const buffers: Record<EngineKey, Uint8ClampedArray | null> = {
      cpu: cpuPixels,
      three: threePixels,
      webgl2: glPixels,
      webgpu: gpuPixels,
    };

    const metrics: Record<DiffPairKey, PairDiffMetrics | null> = {
      'gl2-gpu': gpuPixels ? computePairDiff(glPixels, gpuPixels) : null,
      'gl2-cpu': computePairDiff(glPixels, cpuPixels),
      'gpu-cpu': gpuPixels ? computePairDiff(gpuPixels, cpuPixels) : null,
      'three-cpu': computePairDiff(threePixels, cpuPixels),
      'gl2-three': computePairDiff(glPixels, threePixels),
    };

    // On encoding-greyscale, also evaluate Three.js against CPU piecewise sRGB reference
    // to cleanly separate encoding convention (gamma 2.2 vs sRGB) from rendering bugs.
    const threeVsCpuSrgb =
      params.sampleId === 'encoding-greyscale'
        ? computePairDiff(
            threePixels,
            renderCpuReference(
              { ...params, cpuEncoding: 'srgb' },
              currentWidth,
              currentHeight,
              sppGrid,
            ),
          )
        : null;

    lastReport = { width: currentWidth, height: currentHeight, buffers, metrics, threeVsCpuSrgb };
    renderDiffView(opts.diffPair ?? 'gl2-gpu', opts.diffGain ?? 10);
    return lastReport;
  }

  function exportStripDataUrl(): string {
    if (!lastReport) return '';
    const w = lastReport.width;
    const h = lastReport.height;
    const strip = document.createElement('canvas');
    strip.width = w * 5;
    strip.height = h;
    const ctx = strip.getContext('2d');
    if (!ctx) return '';
    const put = (buf: Uint8ClampedArray | null, slot: number) => {
      if (!buf) {
        ctx.fillStyle = '#241818';
        ctx.fillRect(slot * w, 0, w, h);
        return;
      }
      const img = ctx.createImageData(w, h);
      img.data.set(buf);
      ctx.putImageData(img, slot * w, 0);
    };
    put(lastReport.buffers.cpu, 0);
    put(lastReport.buffers.three, 1);
    put(lastReport.buffers.webgl2, 2);
    put(lastReport.buffers.webgpu, 3);
    const [da, db] = selectPair(lastReport.buffers, lastDiffPair);
    put(da && db ? buildDiffImage(da, db, lastDiffGain) : null, 4);
    return strip.toDataURL('image/png');
  }

  return {
    meta: {
      cpu: {
        available: true,
        device: 'Float64 Ray-Sphere Reference',
        fallback: false,
        error: null,
      },
      three: threeMeta,
      webgl2: glMeta,
      webgpu: gpuMeta,
    } satisfies Record<EngineKey, BackendMeta>,
    resize,
    render,
    renderDiffView,
    exportStripDataUrl,
    getLastReport: () => lastReport,
    dispose() {
      clearThreeSpheres();
      threeGeo.dispose();
      threeRenderer.dispose();
      glRenderer.dispose();
      glBackend.dispose();
      gpuRenderer?.dispose();
      gpuSession?.dispose();
    },
  };
}

function selectPair(
  buffers: Readonly<Record<EngineKey, Uint8ClampedArray | null>>,
  pair: DiffPairKey,
): [Uint8ClampedArray | null, Uint8ClampedArray | null] {
  switch (pair) {
    case 'gl2-gpu':
      return [buffers.webgl2, buffers.webgpu];
    case 'gl2-cpu':
      return [buffers.webgl2, buffers.cpu];
    case 'gpu-cpu':
      return [buffers.webgpu, buffers.cpu];
    case 'three-cpu':
      return [buffers.three, buffers.cpu];
    case 'gl2-three':
      return [buffers.webgl2, buffers.three];
  }
}
