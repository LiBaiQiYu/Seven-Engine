import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { resolveQualityProfile } from '@ure/core';
import { createPlaneGeometry, Mesh } from '@ure/geometry';
import { DEG_TO_RAD, Matrix4, Ray, Vector3 } from '@ure/math';
import {
  type CubemapHandle,
  type InstancedMeshBatch,
  Material,
  type RenderCameraView,
  type RenderSubmissionItem,
  type RibbonBatch,
  type ScenePickHit,
  type ScenePickInput,
  type TextureHandle,
  createDefaultEnvironment,
  createGraphicsSession,
  createShadowMaterial,
} from '@ure/renderer-core';
import { webgl2BackendCandidate } from '@ure/renderer-webgl2';
import { webgpuBackendCandidate } from '@ure/renderer-webgpu';
import { AirflowVisual } from './airflow';
import { OrbitRig } from './camera';
import { CAMERAS, PART_BY_ID, PARTS, STATES } from './data';
import { type GeoNode, H } from './geo';
import {
  createEngineeringGridTexture,
  createMaterials,
  createStudioHdrEnvironment,
} from './materials';
import { Model, pathAt } from './model';
import { type AppState, createUI } from './ui';

const STORE_KEY = 'nuc13-extreme-explorer.seven.v1';
const CAM_BY_ID = Object.fromEntries(CAMERAS.map((c) => [c.id, c]));
const STATE_BY_ID = Object.fromEntries(STATES.map((s) => [s.id, s]));

const srgbToLin = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const hexLin = (hex: number) => ({
  r: srgbToLin(((hex >> 16) & 0xff) / 255),
  g: srgbToLin(((hex >> 8) & 0xff) / 255),
  b: srgbToLin((hex & 0xff) / 255),
  a: 1,
});

function readRequestedBackend(): 'auto' | 'webgpu' | 'webgl2' {
  const param = new URLSearchParams(location.search).get('backend')?.toLowerCase();
  if (param === 'webgl2') return 'webgl2';
  if (param === 'webgpu') return 'webgpu';
  return 'auto';
}

async function boot(): Promise<void> {
  const host = document.getElementById('app');
  const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
  if (!host || !canvas) throw new Error('Missing #app or #canvas element');
  const loadingEl = document.getElementById('loading');

  const initW = Math.max(1, host.clientWidth || window.innerWidth);
  const initH = Math.max(1, host.clientHeight || window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const req = readRequestedBackend();
  const gl2 = webgl2BackendCandidate({
    canvas,
    contextAttributes: { alpha: false, antialias: true, depth: true, preserveDrawingBuffer: false },
  });
  const gpu = webgpuBackendCandidate({
    canvas,
    gpuTiming: true,
    onError: (msg: string) => console.warn('[WebGPU validation]', msg),
  });
  const candidates = req === 'webgl2' ? [gl2] : req === 'webgpu' ? [gpu] : [gpu, gl2];

  const baseEnv = createDefaultEnvironment();
  const sunDir = new Vector3(-380, 520, 430).normalize();
  const env = {
    ...baseEnv,
    sun: {
      ...baseEnv.sun,
      direction: { x: sunDir.x, y: sunDir.y, z: sunDir.z },
      color: hexLin(0xffffff),
      intensity: 2.1,
      castShadow: true,
    },
    ambient: {
      ...baseEnv.ambient,
      skyColor: hexLin(0xd2d6dc),
      groundColor: hexLin(0x23262b),
      intensity: 0.5,
      iblIntensity: 0.95,
      multiScatterEnabled: true,
    },
    pointLights: [
      {
        position: new Vector3(760, 460, -780),
        color: hexLin(0xdce6f5),
        intensity: 280000,
        range: 3200,
        enabled: true,
      },
      {
        position: new Vector3(-200, 180, -820),
        color: hexLin(0xf0ece6),
        intensity: 190000,
        range: 3000,
        enabled: true,
      },
    ],
  };
  env.sky.enabled = false;
  env.shadows.enabled = true;
  env.shadows.technique = 'single-map';
  env.shadows.resolution = 2048;
  env.shadows.orthoExtent = 540;
  env.shadows.near = 100;
  env.shadows.far = 2200;
  env.shadows.bias = 0.0006;
  env.shadows.normalBias = 1.4;
  env.shadows.pcfEnabled = true;
  env.postProcess.enabled = true;
  env.postProcess.toneMapping = 'aces';
  env.postProcess.exposure = 1.12;
  env.postProcess.gamma = 2.2;
  env.postProcess.bloomEnabled = true;
  env.postProcess.bloomThreshold = 1.35;
  env.postProcess.bloomIntensity = 0.22;
  env.postProcess.bloomRadius = 0.4;
  env.postProcess.msaaSamples = 4;
  env.postProcess.fxaaEnabled = false;
  env.postProcess.dofEnabled = false;
  env.postProcess.dofFocusDistance = 980;
  env.postProcess.dofFocusRange = 320;
  env.postProcess.dofMaxBlur = 7;

  const session = await createGraphicsSession({
    backends: candidates,
    viewport: { logicalWidth: initW, logicalHeight: initH, devicePixelRatio: dpr },
    quality: resolveQualityProfile('ultra', { minRenderScale: 0.5, maxRenderScale: 1 }),
    environment: env,
    adaptiveResolution: true,
    autoRecover: true,
  });

  const camera = new PerspectiveCamera({
    fovY: 32 * DEG_TO_RAD,
    aspect: initW / initH,
    near: 5,
    far: 6000,
    clipDepth: session.clipDepth,
  });
  const rig = new OrbitRig(camera, canvas);

  // Build materials & capability-gated HDR studio IBL environments (WebGPU Compute IBL + CPU fallback)
  const materials = createMaterials((desc) => session.uploadTexture(desc));
  interface BakedEntry {
    cube: CubemapHandle;
    lut: TextureHandle;
    sh: Float32Array;
    baker: string;
  }
  const bakedCache = new Map<'product' | 'engineer', BakedEntry>();
  const bakingInflight = new Map<'product' | 'engineer', Promise<BakedEntry>>();
  const applyBakedEntry = (entry: BakedEntry): void => {
    env.ambient.envMap = entry.cube;
    env.ambient.brdfLut = entry.lut;
    env.ambient.irradianceSh = entry.sh;
    state.iblBackend = entry.baker;
  };
  const ensureStudioIbl = (kind: 'product' | 'engineer'): Promise<BakedEntry> => {
    const cached = bakedCache.get(kind);
    if (cached) {
      applyBakedEntry(cached);
      return Promise.resolve(cached);
    }
    const existing = bakingInflight.get(kind);
    if (existing) return existing;
    const highRes = session.backendId === 'webgpu';
    const promise = session
      .bakeEnvironment(createStudioHdrEnvironment(kind), {
        id: `nuc13_studio_${kind}`,
        cubemapSize: highRes ? 128 : 64,
        mipLevels: highRes ? 6 : 5,
        prefilterSamples: highRes ? 64 : 32,
        brdfLutSize: highRes ? 128 : 64,
        brdfLutSamples: highRes ? 64 : 48,
      })
      .then((res) => {
        const entry: BakedEntry = {
          cube: res.envMap,
          lut: res.brdfLut,
          sh: res.irradianceSh,
          baker: res.backendUsed,
        };
        bakedCache.set(kind, entry);
        bakingInflight.delete(kind);
        if (state.mode === kind && !disposed) {
          applyBakedEntry(entry);
          notify();
        }
        return entry;
      })
      .catch((err: unknown) => {
        bakingInflight.delete(kind);
        throw err;
      });
    bakingInflight.set(kind, promise);
    return promise;
  };

  // Floor stage (transparent shadow-receiving catcher in product mode + grid texture in engineer mode)
  const engGridTex = createEngineeringGridTexture((desc) => session.uploadTexture(desc));
  const floorMesh = session.uploadMesh(
    createPlaneGeometry({ width: 2800, depth: 2800, facing: 'up' }),
  );
  const floorMat = createShadowMaterial('nuc13_floor_mat', 0.32);
  const floorMatEng = new Material({
    id: 'nuc13_floor_eng_mat',
    baseColor: hexLin(0xffffff),
    baseColorTexture: engGridTex,
    uvScale: [14, 14],
    metallic: 0.0,
    roughness: 0.94,
    castShadow: false,
    receiveShadow: true,
  });
  const floorWorld = new Matrix4();

  // Build NUC 13 model and upload all primitives
  let meshUploadSeq = 1;
  const model = new Model(materials, (node: GeoNode) => {
    const prim = node.mesh ? node.mesh.primitive : node.instanced?.primitive;
    if (!prim) throw new Error(`Node ${node.id} has no primitive`);
    return session.uploadMesh(new Mesh(`nuc_m_${meshUploadSeq++}`, node.id, [prim]));
  });
  const airflow = new AirflowVisual();

  const state: AppState = {
    stateId: 1,
    camId: 'frontR',
    out: [],
    explode: false,
    isolate: null,
    selected: null,
    hover: null,
    mode: 'product',
    speed: 0,
    airflow: false,
    xray: false,
    dof: false,
    backend: session.backendId,
    iblBackend: 'pending',
  };

  let disposed = false;
  let rafId = 0;

  let dirty = true;
  const listeners: (() => void)[] = [];
  const notify = (): void => {
    for (const f of listeners) f();
    dirty = true;
  };

  const clearColor = { r: 0.0033, g: 0.0037, b: 0.0044, a: 1 };
  const applyMode = (mode: 'product' | 'engineer'): void => {
    state.mode = mode;
    const prod = mode === 'product';
    const bg = hexLin(prod ? 0x363a42 : 0x22262e);
    clearColor.r = bg.r;
    clearColor.g = bg.g;
    clearColor.b = bg.b;
    env.ambient.iblIntensity = prod ? 0.95 : 1.05;
    env.postProcess.exposure = prod ? 1.1 : 1.05;
    env.sun.intensity = prod ? 2.1 : 1.85;
    void ensureStudioIbl(mode).catch((err: unknown) => {
      console.warn('[nuc13-explorer] Studio IBL bake failed:', err);
      state.iblBackend = 'failed';
      dirty = true;
    });
    notify();
  };

  const setCamera = (id: string, animate = true): void => {
    const c = CAM_BY_ID[id];
    if (!c) return;
    state.camId = id;
    rig.setView({ az: c.az, el: c.el, dist: c.dist, target: c.target }, animate);
    notify();
  };

  const select = (id: string | null): void => {
    state.selected = id || null;
    model.setSelected(state.selected);
    notify();
  };

  const applyOut = (ids: readonly string[]): void => {
    state.out = [...new Set(ids)];
    model.setOut(state.out);
  };

  const setState = (id: number, animate = true): void => {
    const st = STATE_BY_ID[id];
    if (!st) return;
    state.stateId = id;
    state.isolate = st.isolate ? [...st.isolate] : null;
    state.explode = Boolean(st.explode);
    applyOut(st.out);
    model.setExplode(state.explode);
    model.setIsolate(state.isolate);
    select(st.select ?? null);
    if (st.cam) setCamera(st.cam, animate);
    notify();
  };

  const toggleOut = (id: string): void => {
    const def = PART_BY_ID[id];
    if (!def || def.fixed) return;
    state.stateId = 0;
    const set = new Set(state.out);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    applyOut([...set]);
    select(id);
  };

  const isolate = (ids: string[] | null): void => {
    state.stateId = 0;
    state.isolate = ids && ids.length ? [...ids] : null;
    model.setIsolate(state.isolate);
    notify();
  };

  const setExplode = (on: boolean): void => {
    state.stateId = 0;
    state.explode = Boolean(on);
    model.setExplode(state.explode);
    notify();
  };

  const setSpeed = (v: number): void => {
    state.speed = Math.min(1, Math.max(0, v));
    notify();
  };

  const setAirflow = (v: boolean): void => {
    state.airflow = Boolean(v);
    airflow.visible = state.airflow;
    notify();
  };

  const setXray = (v: boolean): void => {
    state.xray = Boolean(v);
    model.setXray(state.xray);
    notify();
  };

  const setDof = (v: boolean): void => {
    state.dof = Boolean(v);
    env.postProcess.dofEnabled = state.dof;
    notify();
  };

  const switchBackend = (target: 'webgpu' | 'webgl2'): void => {
    const url = new URL(location.href);
    url.searchParams.set('backend', target);
    location.href = url.toString();
  };

  /* ---------- exact ray picking ---------- */
  const invVP = new Matrix4();
  const nearP = new Vector3();
  const farP = new Vector3();
  const pickDir = new Vector3();
  const pickRay = new Ray();
  const pickItems: RenderSubmissionItem[] = [];
  const pickBatches: InstancedMeshBatch[] = [];
  const pickInput: ScenePickInput = { items: pickItems, instancedMeshBatches: pickBatches };
  const pickHit: ScenePickHit = {
    mesh: floorMesh,
    material: floorMat,
    primitiveIndex: 0,
    triangleIndex: 0,
    distance: 0,
    instanceIndex: null,
    batchId: null,
  };
  const pickAt = (clientX: number, clientY: number): string | null => {
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const nx = ((clientX - r.left) / r.width) * 2 - 1;
    const ny = -((clientY - r.top) / r.height) * 2 + 1;
    invVP.copy(camera.viewProjectionMatrix);
    if (!invVP.invert()) return null;
    const zNear = session.clipDepth === 'zero-to-one' ? 0 : -1;
    nearP.set(nx, ny, zNear);
    farP.set(nx, ny, 1);
    invVP.transformPoint(nearP, nearP);
    invVP.transformPoint(farP, farP);
    pickDir.set(farP.x - nearP.x, farP.y - nearP.y, farP.z - nearP.z).normalize();
    pickRay.set(nearP, pickDir);
    model.collectSubmissions(pickItems, pickBatches, 0.3);
    const hit = session.pick(pickInput, pickRay, pickHit);
    return hit ? model.partForPick(hit) : null;
  };

  let down: { x: number; y: number; t: number } | null = null;
  let lastHover = 0;
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 600;
    down = null;
    if (moved > 5 || !quick || e.button !== 0) return;
    select(pickAt(e.clientX, e.clientY));
  });
  canvas.addEventListener('pointermove', (e) => {
    if (down) return;
    const now = performance.now();
    if (now - lastHover < 70) return;
    lastHover = now;
    const id = pickAt(e.clientX, e.clientY);
    if (id !== state.hover) {
      state.hover = id;
      model.setHover(id);
      canvas.style.cursor = id ? 'pointer' : 'grab';
      dirty = true;
    }
  });
  canvas.addEventListener('pointerleave', () => {
    if (state.hover) {
      state.hover = null;
      model.setHover(null);
      dirty = true;
    }
  });
  rig.onUserInput = () => {
    state.camId = '';
    dirty = true;
  };

  /* ---------- render & resize ---------- */
  const items: RenderSubmissionItem[] = [];
  const instanced: InstancedMeshBatch[] = [];
  const ribbonBuf: RibbonBatch[] = [];

  const renderNow = (): void => {
    const y = -H * 0.5 - model.lift - 2.3;
    floorWorld.makeTranslation(0, y, 0);
    env.postProcess.dofFocusDistance = rig.dist;

    model.collectSubmissions(items, instanced);
    items.push({
      mesh: floorMesh,
      material: state.mode === 'product' ? floorMat : floorMatEng,
      worldMatrix: floorWorld,
      castShadow: false,
    });

    ribbonBuf.length = 0;
    const rb = airflow.getRibbonBatch();
    if (rb) ribbonBuf.push(rb);
    const debugLines = airflow.getGuideLines();

    const view: RenderCameraView = camera.getViewSnapshot();
    session.render({
      camera: view,
      items,
      instancedMeshBatches: instanced,
      ribbonBatches: ribbonBuf.length ? ribbonBuf : undefined,
      debugLines,
      clear: { clearColor: true, clearDepth: true, color: clearColor, depth: 1 },
    });
  };

  const resize = (): void => {
    const w = Math.max(1, host.clientWidth || window.innerWidth);
    const h = Math.max(1, host.clientHeight || window.innerHeight);
    session.resize({ logicalWidth: w, logicalHeight: h, devicePixelRatio: dpr });
    camera.applyViewport(session.viewport);
    camera.updateMatrices();
    dirty = true;
  };
  const disposeApp = (): void => {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener('resize', resize);
    session.dispose();
  };
  window.addEventListener('resize', resize);
  window.addEventListener('pagehide', disposeApp);

  /* ---------- persistence ---------- */
  const save = (): void => {
    try {
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({
          out: state.out,
          explode: state.explode,
          isolate: state.isolate,
          selected: state.selected,
          mode: state.mode,
          speed: state.speed,
          airflow: state.airflow,
          xray: state.xray,
          dof: state.dof,
          cam: rig.serialize(),
        }),
      );
    } catch {
      /* ignore private-mode storage errors */
    }
  };
  const load = (): Record<string, unknown> | null => {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  const ui = createUI(document.body, {
    setMode: applyMode,
    setCamera,
    setState,
    toggleOut,
    select,
    isolate,
    setExplode,
    resetView: () => setCamera(state.camId || 'frontR'),
    setSpeed,
    setAirflow,
    setXray,
    setDof,
    switchBackend,
  });
  listeners.push(() => ui.refresh(state));
  listeners.push(save);

  const saved = load();
  resize();
  const initialMode =
    saved && (saved.mode === 'engineer' || saved.mode === 'product') ? saved.mode : 'product';
  applyMode(initialMode);
  try {
    await ensureStudioIbl(initialMode);
  } catch (err) {
    console.warn('[nuc13-explorer] Initial IBL bake failed:', err);
    state.iblBackend = 'failed';
  }
  if (saved && Array.isArray(saved.out)) {
    state.stateId = 0;
    applyOut(saved.out as string[]);
    state.explode = Boolean(saved.explode);
    state.isolate = Array.isArray(saved.isolate) ? (saved.isolate as string[]) : null;
    model.setExplode(state.explode);
    model.setIsolate(state.isolate);
    setSpeed(Number(saved.speed) || 0);
    setAirflow(Boolean(saved.airflow));
    setXray(Boolean(saved.xray));
    setDof(Boolean(saved.dof));
    select(typeof saved.selected === 'string' ? saved.selected : null);
    if (saved.cam && typeof saved.cam === 'object') {
      rig.restore(
        saved.cam as { az: number; el: number; dist: number; target: [number, number, number] },
      );
    }
    notify();
  } else {
    setState(1, false);
  }
  model.applyAll(1);
  renderNow();
  dirty = false;
  loadingEl?.remove();

  let last = performance.now();
  const frame = (now: number): void => {
    if (disposed) return;
    const frameMs = Math.min(100, Math.max(0, now - last));
    const dt = frameMs / 1000;
    last = now;
    rig.update(dt);
    model.updateCables();
    model.update(dt);

    const active = rig.moving || model.busy || state.speed > 0.001 || state.airflow || dirty;
    if (active) {
      if (state.speed > 0.001) {
        const w = dt * state.speed * 12.6;
        for (const r of model.rotors) r.rotation[2] += w;
      }
      if (state.airflow) airflow.update(dt, state.speed);
      if (session.sampleFrameTime(frameMs)) {
        camera.applyViewport(session.viewport);
        camera.updateMatrices();
      }
      renderNow();
      dirty = false;
    }
    rafId = requestAnimationFrame(frame);
  };
  rafId = requestAnimationFrame(frame);

  // Diagnostics & parity verification API compatible with original nuc13 acceptance suite
  const win = window as unknown as Record<string, unknown>;
  win.__NUC = {
    ready: true,
    backend: session.backendId,
    iblBackend: () => state.iblBackend,
    clipDepth: session.clipDepth,
    dispose: disposeApp,
    states: STATES.map((s) => ({ id: s.id, name: s.name })),
    cameras: CAMERAS.filter((c) => !c.extra).map((c) => ({ id: c.id, name: c.name })),
    parts: () =>
      PARTS.map((p) => ({
        id: p.id,
        name: p.name,
        cat: p.cat,
        fixed: Boolean(p.fixed),
        schematic: Boolean(p.schematic || p.note),
      })),
    getState: () => JSON.parse(JSON.stringify(state)),
    setState,
    setCamera,
    toggleOut,
    select,
    isolate,
    setExplode,
    setMode: applyMode,
    setSpeed,
    setAirflow,
    setXray,
    setDof,
    settle: () =>
      new Promise<boolean>((res) => {
        const t0 = performance.now();
        const t = window.setInterval(() => {
          if ((!rig.moving && !model.busy) || performance.now() - t0 > 45000) {
            window.clearInterval(t);
            res(!rig.moving && !model.busy);
          }
        }, 40);
      }),
    snapshot: () => model.snapshot(),
    collisions: () => model.collisions(),
    rotorAngles: () => model.rotors.map((r) => +r.rotation[2].toFixed(4)),
    rotorCount: () => model.rotors.length,
    pathOffset: (id: string, s: number) => {
      const p = model.parts.get(id);
      if (!p) return null;
      const v = new Vector3();
      pathAt(p.info, s, v);
      return [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)];
    },
    pick: pickAt,
    view: (az: number, el: number, dist: number, tg?: readonly [number, number, number]) => {
      state.camId = '';
      rig.setView({ az, el, dist, target: tg }, false);
      dirty = true;
    },
    renderNow,
    meshCount: () => model.meshCount,
    finCount: () => model.finCount,
    stats: () => ({ ...session.stats }),
  };
}

void boot().catch((err: unknown) => {
  console.error('[nuc13-explorer] Boot failed:', err);
  const el = document.getElementById('loading');
  if (el) el.textContent = `初始化失败：${err instanceof Error ? err.message : String(err)}`;
});
