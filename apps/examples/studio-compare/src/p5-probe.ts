import { Engine, LifecycleStateError, LogLevel, type ViewportInput } from '@ure/core';
import { PerspectiveCamera } from '@ure/camera';
import { Mesh, MeshPrimitive, createInterleavedVertexBuffer } from '@ure/geometry';
import { Matrix4, Vector3 } from '@ure/math';
import {
  type ForwardRenderer,
  type GraphicsSession,
  type GraphicsStatusEvent,
  Material,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  createGraphicsSession,
} from '@ure/renderer-core';
import { WebGL2BackendModule, webgl2BackendCandidate } from '@ure/renderer-webgl2';
import { WebGPUBackend, webgpuBackendCandidate } from '@ure/renderer-webgpu';
import { defaults, fov, ground, pose, radio, sky, sun, targetY, type Parts } from './radio';

const WIDTH = 320;
const HEIGHT = 240;
const VIEWPORT: ViewportInput = {
  logicalWidth: WIDTH,
  logicalHeight: HEIGHT,
  devicePixelRatio: 1,
};

interface DiffSummary {
  readonly width: number;
  readonly height: number;
  readonly activePixels: number;
  readonly maxDiff: number;
  readonly mae: number;
  readonly rmse: number;
  readonly exceed10Count: number;
  readonly exceed10Pct: number;
}

function rgb(c: { r: number; g: number; b: number }) {
  return { r: c.r, g: c.g, b: c.b, a: 1 };
}

function configureRadioEnv(renderer: ForwardRenderer) {
  const env = renderer.environment;
  const { light } = pose(defaults, WIDTH / HEIGHT);
  const lightLen = Math.hypot(light[0], light[1], light[2]) || 1;
  env.sky.enabled = false;
  Object.assign(env.postProcess, {
    enabled: true,
    toneMapping: 'none',
    exposure: 1,
    contrast: 1,
    saturation: 1,
    vignette: 0,
    bloomEnabled: false,
    fxaaEnabled: false,
  });
  env.gtao.enabled = env.ssr.enabled = env.taa.enabled = env.volumetricFog.enabled = false;
  Object.assign(env.shadows, {
    enabled: defaults.shadow,
    technique: 'single-map',
    resolution: 2048,
    near: 0.1,
    far: 18,
    orthoExtent: 4,
    normalBias: 0.004,
    bias: 0.00028,
    pcfEnabled: true,
    contactShadowsEnabled: false,
  });
  env.shadows.target.set(0, 1, 0);
  Object.assign(env.sun.color, rgb(sun));
  Object.assign(env.sun.direction, {
    x: light[0] / lightLen,
    y: light[1] / lightLen,
    z: light[2] / lightLen,
  });
  env.sun.intensity = defaults.power;
  env.sun.castShadow = true;
  Object.assign(env.ambient.skyColor, rgb(sky));
  Object.assign(env.ambient.groundColor, rgb(ground));
  env.ambient.intensity = defaults.fill;
  env.ambient.iblIntensity = 0;
}

function buildRadioMeshes(parts: Parts) {
  return parts.map(({ geometry: g, name: id, color, metal, rough }) => {
    const vertices = createInterleavedVertexBuffer(
      g.getAttribute('position').array,
      g.getAttribute('normal').array,
      g.getAttribute('uv').array,
    );
    const indices = Uint32Array.from({ length: vertices.vertexCount }, (_, i) => i);
    const mesh = new Mesh(id, id, [new MeshPrimitive({ id, vertices, indices })]);
    const material = new Material({
      id,
      shadingModel: 'pbr',
      baseColor: rgb(color),
      metallic: metal,
      roughness: id === 'shell' ? defaults.rough : rough,
      castShadow: id !== 'floor',
      receiveShadow: true,
    });
    return { mesh, material, worldMatrix: new Matrix4() };
  });
}

function makeCamera(clipDepth: 'minus-one-to-one' | 'zero-to-one') {
  const camera = new PerspectiveCamera({
    fovY: (fov * Math.PI) / 180,
    near: 0.1,
    far: 100,
    aspect: WIDTH / HEIGHT,
    clipDepth,
  });
  const { eye } = pose(defaults, WIDTH / HEIGHT);
  camera.position.set(eye[0], eye[1], eye[2]);
  camera.lookAt(new Vector3(0, targetY, 0));
  return camera.getViewSnapshot();
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = WIDTH;
  c.height = HEIGHT;
  document.body.appendChild(c);
  return c;
}

function readPixels(src: HTMLCanvasElement, ctx: CanvasRenderingContext2D): Uint8ClampedArray {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  ctx.drawImage(src, 0, 0, WIDTH, HEIGHT);
  return new Uint8ClampedArray(ctx.getImageData(0, 0, WIDTH, HEIGHT).data);
}

function comparePixels(a: Uint8ClampedArray, b: Uint8ClampedArray): DiffSummary {
  const total = WIDTH * HEIGHT;
  let activePixels = 0;
  let maxDiff = 0;
  let sumAbs = 0;
  let sumSq = 0;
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
    const chMax = Math.max(dr, dg, db);
    if (chMax > maxDiff) maxDiff = chMax;
    if (chMax > 10) exceed10Count++;
    sumAbs += (dr + dg + db) / 3;
    sumSq += (dr * dr + dg * dg + db * db) / 3;
  }
  return {
    width: WIDTH,
    height: HEIGHT,
    activePixels,
    maxDiff,
    mae: sumAbs / total,
    rmse: Math.sqrt(sumSq / total),
    exceed10Count,
    exceed10Pct: (exceed10Count / total) * 100,
  };
}

function waitForSessionState(
  session: GraphicsSession,
  target: GraphicsStatusEvent['state'],
  timeoutMs = 15000,
): Promise<void> {
  if (session.state === target) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(
        new Error(`Timed out waiting for session state "${target}" (actual: "${session.state}")`),
      );
    }, timeoutMs);
    const off = session.onStatusChange((ev) => {
      if (ev.state === target) {
        clearTimeout(timer);
        off();
        resolve();
      } else if (ev.state === 'failed' && target === 'ready') {
        clearTimeout(timer);
        off();
        reject(new Error(`Recovery failed: ${String(ev.error ?? 'unknown')}`));
      }
    });
  });
}

function verifyDisposeContract(session: GraphicsSession, probeMesh: Mesh): boolean {
  session.dispose();
  session.dispose(); // idempotent
  if (!session.isDisposed || session.state !== 'disposed') return false;
  let threwLifecycle = false;
  try {
    session.uploadMesh(probeMesh);
  } catch (err) {
    threwLifecycle = err instanceof LifecycleStateError;
  }
  return threwLifecycle;
}

export async function runP5StandaloneProbe() {
  const scratch = document.createElement('canvas');
  scratch.width = WIDTH;
  scratch.height = HEIGHT;
  const scratchCtx = scratch.getContext('2d', { willReadFrequently: true });
  if (!scratchCtx) throw new Error('2D scratch canvas unavailable');

  const parts = radio();
  const triangleCount = parts.reduce(
    (sum, p) => sum + p.geometry.getAttribute('position').count / 3,
    0,
  );
  const radioMeshes = buildRadioMeshes(parts);
  const firstMesh = radioMeshes[0]?.mesh;
  if (!firstMesh) throw new Error('Radio mesh list is empty');

  // 1. Legacy Engine (WebGL2) baseline
  const engineCanvas = makeCanvas();
  const engine = new Engine({
    config: { logLevel: LogLevel.Silent, qualityTier: 'quality', initialViewport: VIEWPORT },
  });
  engine
    .registerModule(
      new WebGL2BackendModule({
        canvas: engineCanvas,
        contextAttributes: {
          alpha: false,
          antialias: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    )
    .registerModule(new RendererModule());
  await engine.initialize();
  const legacyRenderer = engine.resolve(RENDERER_TOKEN);
  configureRadioEnv(legacyRenderer);
  const legacyItems: RenderSubmissionItem[] = radioMeshes.map((entry) => ({
    mesh: legacyRenderer.uploadMesh(entry.mesh),
    material: entry.material,
    worldMatrix: entry.worldMatrix,
  }));
  legacyRenderer.renderFrame(makeCamera('minus-one-to-one'), engine.getViewport(), legacyItems);
  const engineGlPixels = readPixels(engineCanvas, scratchCtx);
  engine.dispose();
  engineCanvas.remove();

  // 2. Standalone GraphicsSession (WebGL2, zero Engine) + WebGL2 context loss & restore
  const glCanvas = makeCanvas();
  const glStates: string[] = [];
  const glSession = await createGraphicsSession({
    backends: [
      webgl2BackendCandidate({
        canvas: glCanvas,
        contextAttributes: {
          alpha: false,
          antialias: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VIEWPORT,
    quality: 'quality',
    onStatusChange: (ev) => glStates.push(ev.state),
  });
  configureRadioEnv(glSession.renderer);
  const glItems: RenderSubmissionItem[] = radioMeshes.map((entry) => ({
    mesh: glSession.uploadMesh(entry.mesh),
    material: entry.material,
    worldMatrix: entry.worldMatrix,
  }));
  const glCam = makeCamera(glSession.clipDepth);
  glSession.render({ camera: glCam, items: glItems });
  const glPixels = readPixels(glCanvas, scratchCtx);

  const rawGl = glCanvas.getContext('webgl2');
  const loseExt = rawGl?.getExtension('WEBGL_lose_context') ?? null;
  let glRecoveryDiff: DiffSummary | null = null;
  if (loseExt) {
    const lostP = waitForSessionState(glSession, 'lost');
    loseExt.loseContext();
    await lostP;
    // Allow Chromium's webglcontextlost event dispatch to observe preventDefault() before restoring.
    await new Promise((r) => setTimeout(r, 50));
    glSession.render({ camera: glCam, items: glItems }); // safe no-op while lost
    const readyP = waitForSessionState(glSession, 'ready');
    loseExt.restoreContext();
    await readyP;
    glSession.render({ camera: glCam, items: glItems });
    const glRestoredPixels = readPixels(glCanvas, scratchCtx);
    glRecoveryDiff = comparePixels(glPixels, glRestoredPixels);
  }
  const glDevice = glSession.deviceInfo;
  const glDisposeOk = verifyDisposeContract(glSession, firstMesh);
  glCanvas.remove();

  // 3. Standalone GraphicsSession (WebGPU, zero Engine) + real device loss & automatic recovery
  const gpuCanvas = makeCanvas();
  const gpuErrors: string[] = [];
  const gpuStates: string[] = [];
  const gpuSession = await createGraphicsSession({
    backends: [
      webgpuBackendCandidate({
        canvas: gpuCanvas,
        onError: (msg) => gpuErrors.push(msg),
      }),
    ],
    viewport: VIEWPORT,
    quality: 'quality',
    autoRecover: true,
    onStatusChange: (ev) => gpuStates.push(ev.state),
  });
  configureRadioEnv(gpuSession.renderer);
  const gpuItems: RenderSubmissionItem[] = radioMeshes.map((entry) => ({
    mesh: gpuSession.uploadMesh(entry.mesh),
    material: entry.material,
    worldMatrix: entry.worldMatrix,
  }));
  const gpuCam = makeCamera(gpuSession.clipDepth);
  await gpuSession.renderValidated({ camera: gpuCam, items: gpuItems });
  const gpuPixels = readPixels(gpuCanvas, scratchCtx);

  // Trigger device loss -> automatic fresh adapter/device acquisition -> rebuild 69,872 triangles -> re-render
  if (!(gpuSession.backend instanceof WebGPUBackend)) {
    throw new Error('Expected WebGPUBackend instance');
  }
  const gpuReadyAfterLoss = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`WebGPU recovery timeout (states=${gpuStates.join(',')})`));
    }, 15000);
    const off = gpuSession.onStatusChange((ev) => {
      if (ev.state === 'ready') {
        clearTimeout(timer);
        off();
        resolve();
      } else if (ev.state === 'failed') {
        clearTimeout(timer);
        off();
        reject(new Error(`WebGPU recovery failed: ${String(ev.error ?? 'unknown')}`));
      }
    });
  });
  gpuSession.backend.simulateDeviceLost();
  await gpuReadyAfterLoss;
  await gpuSession.renderValidated({ camera: gpuCam, items: gpuItems });
  const gpuRestoredPixels = readPixels(gpuCanvas, scratchCtx);
  const gpuRecoveryDiff = comparePixels(gpuPixels, gpuRestoredPixels);
  const gpuDevice = gpuSession.deviceInfo;
  const gpuDisposeOk = verifyDisposeContract(gpuSession, firstMesh);
  gpuCanvas.remove();

  // 4. Ordered candidate fallback on the SAME canvas (simulated WebGPU denial -> WebGL2)
  const fallbackCanvas = makeCanvas();
  const fallbackSession = await createGraphicsSession({
    backends: [
      {
        id: 'webgpu',
        async create() {
          throw new Error('Simulated WebGPU device denial');
        },
      },
      webgl2BackendCandidate({
        canvas: fallbackCanvas,
        contextAttributes: {
          alpha: false,
          antialias: false,
          depth: true,
          preserveDrawingBuffer: true,
        },
      }),
    ],
    viewport: VIEWPORT,
    quality: 'quality',
  });
  configureRadioEnv(fallbackSession.renderer);
  const fbItems: RenderSubmissionItem[] = radioMeshes.map((entry) => ({
    mesh: fallbackSession.uploadMesh(entry.mesh),
    material: entry.material,
    worldMatrix: entry.worldMatrix,
  }));
  fallbackSession.render({ camera: makeCamera(fallbackSession.clipDepth), items: fbItems });
  const fbPixels = readPixels(fallbackCanvas, scratchCtx);
  const fallbackSummary = {
    backendId: fallbackSession.backendId,
    fallbackUsed: fallbackSession.fallbackUsed,
    attempts: fallbackSession.attempts,
    vsStandaloneWebgl2: comparePixels(fbPixels, glPixels),
    disposeOk: verifyDisposeContract(fallbackSession, firstMesh),
  };
  fallbackCanvas.remove();

  for (const p of parts) p.geometry.dispose();

  return {
    schemaVersion: 1,
    stillLife: 'fm-radio',
    triangleCount,
    viewport: { width: WIDTH, height: HEIGHT, dpr: 1 },
    backends: {
      webgl2: { device: glDevice, states: glStates, disposeOk: glDisposeOk },
      webgpu: {
        device: gpuDevice,
        states: gpuStates,
        validationErrors: gpuErrors,
        disposeOk: gpuDisposeOk,
      },
    },
    comparisons: {
      standaloneGl2VsEngineGl2: comparePixels(glPixels, engineGlPixels),
      standaloneGpuVsStandaloneGl2: comparePixels(gpuPixels, glPixels),
      webgl2AfterContextRestoreVsPreLoss: glRecoveryDiff,
      webgpuAfterDeviceRecoverVsPreLoss: gpuRecoveryDiff,
    },
    fallback: fallbackSummary,
  };
}
