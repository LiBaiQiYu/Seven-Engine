import { PerspectiveCamera } from '@ure/camera';
import type { ViewportMetrics } from '@ure/core';
import { Matrix4, Ray, Vector3, clamp } from '@ure/math';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type MeshHandle,
  type PrewarmAbortSignal,
  type PrewarmResult,
  type RenderSubmissionItem,
  type SurfaceStrandBatch,
  SceneOverlayRenderPass,
  SubmissionOverrideBuilder,
  createClippingPlane,
  createDirectionalLight,
  createEmptyPrewarmResult,
  setClippingPlaneFromNormalAndPoint,
  Material,
} from '@ure/renderer-core';
import type { Mesh } from '@ure/geometry';
import { createBird, type BirdHandle, type BirdMeshEntry, type Food } from '../bird';
import type { HopLayer } from '../bird/motion/hop';
import type { GazeLayer } from '../bird/motion/gaze';
import { DEG, damp, noise1 } from '../bird/util';
import { colorHex } from '../mathx';
import { GRIP_X, PERCH_RANGE, buildBranchVisual, perchFrame, perchZ } from './branch';
import { createBranchFuzz } from './branch-extras';
import { createPerchSampler, loadBranchGlb } from './branch-glb';
import { buildForest } from './forest';
import { attachForestEnvironment } from './forest-env';
import { createAmbient, type Ambient } from './ambient';
import { createInsects, type Insects } from './insects';
import { createSeeds, type Seeds } from './seeds';
import {
  SKETCH_GRID_COLOR,
  SKETCH_INK_COLOR,
  SKETCH_INK_OPACITY,
  SKETCH_PAPER_COLOR,
  buildLineMesh,
  SketchLayer,
} from './sketch';
import { createSway } from './sway';

interface UploadedEntry {
  handle: MeshHandle;
  material: BirdMeshEntry['material'];
  castShadow: boolean;
  skinned: boolean;
  source: Mesh;
  name: string;
  isVisible?: (() => boolean) | undefined;
  featherKind?: 'contour' | 'flight' | 'fuzz' | undefined;
  matrix?: Matrix4 | undefined;
}

export type ToneMappingSetting = 'none' | 'reinhard' | 'aces';

export interface Stage {
  bird: BirdHandle;
  camera: PerspectiveCamera;
  readonly backendId: string;
  /** Resolves true when the reference `branch.glb` perch is active, false on fallback. */
  readonly branchReady: Promise<boolean>;
  readonly seeds: Seeds;
  readonly insects: Insects;
  readonly ambient: Ambient;
  readonly headWire: boolean;
  update(dt: number): void;
  render(): void;
  resize(vp: ViewportMetrics): void;
  resetCamera(): void;
  /** Freezes handheld drift while the wireframe is cross-faded from a still snapshot. */
  setCameraFrozen(frozen: boolean): void;
  /** Switches between the full colour scene and the engine-rendered depth-tested line sketch. */
  setSketchMode(on: boolean): void;
  /** Live dual-scene reveal blend (`0` = live wireframe on paper, `1` = full colour scene, ADR-0111). */
  setReveal(value: number): void;
  /** Whether post-process live dual-scene reveal is active (false under `?nopost`). */
  readonly hasLiveReveal: boolean;
  /** Async-precompiles colour-mode pipelines in the background (ADR-0110). */
  prewarmColorScene(signal?: PrewarmAbortSignal): Promise<PrewarmResult>;
  setShake(degrees: number): void;
  setFollowPointer(on: boolean): void;
  setTwigGive(give: number): void;
  setDofAperture(amount: number): void;
  setExposure(value: number): void;
  setContrast(value: number): void;
  setSaturation(value: number): void;
  setToneMapping(mode: ToneMappingSetting): void;
  setFuzzVisible(on: boolean): void;
  setHeadWire(on: boolean): void;
  setPaused(on: boolean): void;
  turnAround(): void;
  cyclePalette(): number;
  spawnSeedAhead(): void;
  letOneIn(): void;
  inReachPoint(out: Vector3): Vector3;
  getListenerFrame(pos: Vector3, forward: Vector3, up: Vector3): void;
  activeBug(outPos: Vector3, outVel: Vector3): boolean;
  dispose(): void;
}

export interface StageOptions {
  viewport: ViewportMetrics;
  debugView?: 'none' | 'normals' | 'depth';
  useProceduralBranch?: boolean;
  usePost?: boolean;
  still?: boolean;
  hideBirdFuzz?: boolean;
  hideFeathers?: boolean;
  onStatus?: (text: string) => void;
  onProgress?: (fraction: number, phase: 'geometry' | 'branch' | 'shaders' | 'ready') => void;
  onStats?: (stats: { fps: number; triangles: number; drawCalls: number }) => void;
  onPaletteChanged?: (index: number) => void;
}

const IDENTITY = new Matrix4();

function rayDistanceSq(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  px: number,
  py: number,
  pz: number,
): number {
  const t = Math.max(0, (px - ox) * dx + (py - oy) * dy + (pz - oz) * dz);
  const qx = ox + dx * t - px;
  const qy = oy + dy * t - py;
  const qz = oz + dz * t - pz;
  return qx * qx + qy * qy + qz * qz;
}

function raySegmentSq(origin: Vector3, dir: Vector3, a: Vector3, b: Vector3, out: Vector3): number {
  const ux = dir.x;
  const uy = dir.y;
  const uz = dir.z;
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const vz = b.z - a.z;
  const w0x = origin.x - a.x;
  const w0y = origin.y - a.y;
  const w0z = origin.z - a.z;
  const aa = ux * ux + uy * uy + uz * uz;
  const bb = ux * vx + uy * vy + uz * vz;
  const cc = vx * vx + vy * vy + vz * vz;
  const dd = ux * w0x + uy * w0y + uz * w0z;
  const ee = vx * w0x + vy * w0y + vz * w0z;
  const det = aa * cc - bb * bb;
  let s = det > 1e-12 ? (aa * ee - bb * dd) / det : 0;
  s = Math.max(0, Math.min(1, s));
  let t = aa > 1e-12 ? (bb * s - dd) / aa : 0;
  if (t < 0) {
    t = 0;
    s = cc > 1e-12 ? Math.max(0, Math.min(1, -ee / cc)) : 0;
  }
  const px = a.x + vx * s;
  const py = a.y + vy * s;
  const pz = a.z + vz * s;
  const qx = origin.x + ux * t - px;
  const qy = origin.y + uy * t - py;
  const qz = origin.z + uz * t - pz;
  out.set(px, py, pz);
  return qx * qx + qy * qy + qz * qz;
}

function wobble(t: number, f: number, seed: number): number {
  return (
    Math.sin(t * f + seed) * 0.6 +
    Math.sin(t * f * 2.31 + seed * 1.7) * 0.3 +
    Math.sin(t * f * 5.13 + seed * 2.9) * 0.1
  );
}

export function createStage(
  renderer: ForwardRenderer,
  canvas: HTMLCanvasElement,
  options: StageOptions,
): Stage {
  const env = renderer.environment;
  const onStatus = options.onStatus ?? (() => {});
  const onProgress = options.onProgress ?? (() => {});
  onStatus('生成羽毛几何中…');
  onProgress(0.08, 'geometry');

  // --- environment: forest daylight -------------------------------------------
  Object.assign(env.clearColor, { r: 0.02, g: 0.055, b: 0.03, a: 1 });
  // Full 360° procedural forest bokeh backdrop sphere replaces the flat sky pass in colour mode.
  env.sky.enabled = false;
  Object.assign(env.sky.zenithColor, { r: 0.014, g: 0.05, b: 0.028, a: 1 });
  Object.assign(env.sky.horizonColor, { r: 0.032, g: 0.118, b: 0.058, a: 1 });
  Object.assign(env.sky.groundColor, { r: 0.012, g: 0.042, b: 0.024, a: 1 });
  env.sky.intensity = 1;
  env.sky.sunDiscSize = 0;
  env.sky.sunHaloIntensity = 0;
  env.sky.cloudsEnabled = false;

  attachForestEnvironment(renderer);
  Object.assign(env.sun.direction, { x: -0.31, y: 0.86, z: 0.4 });
  Object.assign(env.sun.color, { r: 1, g: 0.92, b: 0.82 });
  env.sun.intensity = 1.7;
  env.sun.castShadow = true;
  Object.assign(env.ambient.skyColor, { r: 0.55, g: 0.68, b: 0.52 });
  Object.assign(env.ambient.groundColor, { r: 0.12, g: 0.16, b: 0.09 });
  env.ambient.intensity = 0.9;
  env.ambient.iblIntensity = 1.0;
  // Soft front fill and cool canopy rim as true directional lights (ADR-0123 / GAP-R07).
  env.directionalLights = [
    createDirectionalLight({ x: 1.7, y: 0.35, z: 2.4 }, { r: 1, g: 0.95, b: 0.86, a: 1 }, 0.77),
    createDirectionalLight({ x: 1.2, y: 0.5, z: -1.55 }, { r: 0.72, g: 0.95, b: 0.7, a: 1 }, 2.2),
  ];

  env.shadows.enabled = true;
  env.shadows.resolution = 2048;
  env.shadows.orthoExtent = 1.25;
  env.shadows.near = 0.5;
  env.shadows.far = 9;
  env.shadows.target.set(0.2, 0.55, 0);
  env.shadows.bias = 0.0016;
  env.shadows.normalBias = 0.022;
  env.shadows.pcfEnabled = true;
  env.debugViewMode = options.debugView ?? 'none';

  const postEnabled = options.usePost !== false;
  const post = env.postProcess;
  post.enabled = postEnabled;
  post.msaaSamples = 4;
  post.toneMapping = 'aces';
  post.exposure = 1.16;
  post.contrast = 1.03;
  post.saturation = 0.92;
  post.vignette = 0.34;
  post.filmGrain = 0.012;
  post.grainTime = 0;
  post.bloomEnabled = false;
  post.fxaaEnabled = true;
  post.dofEnabled = true;
  post.dofFocusRange = 0.48;
  post.dofMaxBlur = 14;

  const colorLook = {
    skyEnabled: env.sky.enabled,
    shadowsEnabled: env.shadows.enabled,
    debugView: env.debugViewMode,
    clear: { r: env.clearColor.r, g: env.clearColor.g, b: env.clearColor.b, a: env.clearColor.a },
    toneMapping: post.toneMapping as ToneMappingSetting,
    exposure: post.exposure,
    contrast: post.contrast,
    saturation: post.saturation,
    vignette: post.vignette,
    filmGrain: post.filmGrain,
    bloomEnabled: post.bloomEnabled,
    fxaaEnabled: post.fxaaEnabled,
    dofEnabled: post.dofEnabled,
    chromaticAberration: post.chromaticAberration ?? 0,
    temperature: post.temperature ?? 0,
    tint: post.tint ?? 0,
    paperSketch: post.paperSketch ?? 0,
    postEnabled,
  };
  const paperClear = colorHex(0xf1f0e8);
  let sketchMode = false;
  const applySketchMode = (on: boolean): void => {
    sketchMode = on;
    post.enabled = colorLook.postEnabled;
    if (on) {
      env.sky.enabled = false;
      env.shadows.enabled = false;
      env.debugViewMode = 'none';
      Object.assign(env.clearColor, {
        r: paperClear.r,
        g: paperClear.g,
        b: paperClear.b,
        a: 1,
      });
      post.toneMapping = 'none';
      post.exposure = 1;
      post.contrast = 1;
      post.saturation = 1;
      post.vignette = 0;
      post.filmGrain = 0;
      post.bloomEnabled = false;
      post.fxaaEnabled = false;
      post.dofEnabled = false;
      post.chromaticAberration = 0;
      post.temperature = 0;
      post.tint = 0;
      post.paperSketch = 0;
    } else {
      env.sky.enabled = colorLook.skyEnabled;
      env.shadows.enabled = colorLook.shadowsEnabled;
      env.debugViewMode = colorLook.debugView;
      Object.assign(env.clearColor, colorLook.clear);
      post.toneMapping = colorLook.toneMapping;
      post.exposure = colorLook.exposure;
      post.contrast = colorLook.contrast;
      post.saturation = colorLook.saturation;
      post.vignette = colorLook.vignette;
      post.filmGrain = colorLook.filmGrain;
      post.bloomEnabled = colorLook.bloomEnabled;
      post.fxaaEnabled = colorLook.fxaaEnabled;
      post.dofEnabled = colorLook.dofEnabled;
      post.chromaticAberration = colorLook.chromaticAberration;
      post.temperature = colorLook.temperature;
      post.tint = colorLook.tint;
      post.paperSketch = colorLook.paperSketch;
    }
  };

  // --- bird --------------------------------------------------------------------
  const bird = createBird();
  const wingBlurTexture = renderer.uploadTexture(bird.wingBlurTexture);
  bird.attachWingBlurTexture(wingBlurTexture);
  bird.attachEyeTexture(renderer.uploadTexture(bird.eyeTexture));
  const entries = bird.entries.map<UploadedEntry>((e, i) => ({
    handle: renderer.uploadMesh(e.mesh),
    material: e.material,
    castShadow: e.castShadow,
    skinned: true,
    source: e.mesh,
    name: e.mesh.name,
    isVisible: e.isVisible,
    featherKind: i === 0 ? 'contour' : i === 1 ? 'flight' : i === 2 ? 'fuzz' : undefined,
  }));
  const sketch = new SketchLayer(renderer);
  sketch.initBird(bird);
  onProgress(0.22, 'branch');

  // --- branch (procedural fallback, then the reference branch.glb) ---------------
  const branch = buildBranchVisual();
  let branchEntries: UploadedEntry[] = [
    {
      handle: renderer.uploadMesh(branch.perchMesh),
      material: branch.perchMaterial,
      castShadow: true,
      skinned: false,
      source: branch.perchMesh,
      name: 'perch',
      matrix: new Matrix4(),
    },
    {
      handle: renderer.uploadMesh(branch.detailMesh),
      material: branch.detailMaterial,
      castShadow: true,
      skinned: false,
      source: branch.detailMesh,
      name: 'detail',
      matrix: new Matrix4(),
    },
  ];
  let branchFuzzBatch: SurfaceStrandBatch | null = null;
  const strandBatches: SurfaceStrandBatch[] = [];
  sketch.setBranch(branchEntries.map((e) => e.source));
  const forest = buildForest();
  const forestEntry: UploadedEntry = {
    handle: renderer.uploadMesh(forest.mesh),
    material: forest.material,
    castShadow: false,
    skinned: false,
    source: forest.mesh,
    name: 'forest',
  };

  // --- camera ------------------------------------------------------------------
  const camera = new PerspectiveCamera({
    fovY: 30 * DEG,
    aspect: 1,
    near: 0.02,
    far: 120,
  });
  camera.setClipDepth(renderer.backend.clipDepth);

  // --- scene systems -----------------------------------------------------------
  const sway = createSway();
  const attachBranchSway = (items: UploadedEntry[]): void => {
    const used = new Set<Material>();
    for (const e of items) {
      if (used.has(e.material)) {
        e.material = e.material.clone();
      }
      e.material.shaderExtension = sway.createBranchSwayExtension(e.name);
      used.add(e.material);
    }
  };
  sway.attach(branchEntries.map((e) => ({ name: e.name, mesh: e.source })));
  attachBranchSway(branchEntries);
  const seeds: Seeds = createSeeds(renderer);
  const insects: Insects = createInsects(
    renderer,
    () => new Vector3(bird.rootPosition.x, bird.rootPosition.y + 0.85, bird.rootPosition.z),
  );
  const ambient: Ambient = createAmbient({
    renderer,
    center: new Vector3(GRIP_X, 0.55, 0),
    passSeed: (at, wind) => seeds.spawn(at, wind),
  });
  bird.rootPosition.set(GRIP_X, 0, perchZ(GRIP_X));
  bird.setPerch((x, out) => perchFrame(x, out), PERCH_RANGE);
  bird.mind.on('perch', (e) => {
    sway.push(e.x, e.push, e.side);
    sway.load(e.on ? e.x : null);
  });
  sway.load(GRIP_X);
  sway.settle();
  bird.layer<HopLayer>('hop').home = GRIP_X;
  bird.onPick = (id) => (insects.owns(id) ? insects.pick(id) : seeds.pick(id));
  bird.onSwallow = (id) => (insects.owns(id) ? insects.swallowed(id) : seeds.swallowed(id));
  bird.mind.on('strike', () => insects.strike());
  const shedAt = new Vector3();
  const shedOut = new Vector3();
  bird.mind.on('ruffle', (e) => {
    if (e.kind === 'throat' || bird.away) return;
    const a =
      Math.atan2(camera.position.x - bird.rootPosition.x, camera.position.z - bird.rootPosition.z) +
      (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 0.6);
    shedOut.set(Math.sin(a), 0, Math.cos(a));
    shedAt.copy(bird.rootPosition).addScaledVector(shedOut, 0.16);
    shedAt.y += 0.22 + Math.random() * 0.2;
    ambient.shed(shedAt, shedOut, Math.random() < 0.45);
  });

  // Real surgical neck-cutaway head wireframe (ADR-0113):
  // keepBodyPlane clips feathers + body/skin below the neck2 -> head cut;
  // keepHeadPlane clips the full 6-part white wireframe head above the cut.
  const keepBodyPlane = createClippingPlane(0, -1, 0, 0);
  const keepHeadPlane = createClippingPlane(0, 1, 0, 0);
  const bodyClipPlanes = [keepBodyPlane];
  const headWireMaterial = new Material({
    id: 'headWire.mat',
    shadingModel: 'unlit',
    baseColor: { r: 0.9, g: 0.94, b: 0.88, a: 0.72 },
    alphaMode: 'blend',
    blendMode: 'alpha',
    depthTest: true,
    depthWrite: false,
    doubleSided: true,
    castShadow: false,
    receiveShadow: false,
    clippingPlanes: [keepHeadPlane],
  });
  const headWireHandles: MeshHandle[] = [];
  const solidHeadPartMeshIds = new Set<string>();
  const bodyClippedMaterials: Material[] = [bird.featherMaterial];
  for (const part of bird.parts) {
    const line = buildLineMesh(part.mesh);
    headWireHandles.push(renderer.uploadMesh(line));
    if (/^bird\.(bill|tongue|eyes|nict)$/.test(part.mesh.id)) {
      const uploaded = entries.find((e) => e.source === part.mesh);
      if (uploaded) solidHeadPartMeshIds.add(uploaded.handle.id);
    } else if (!bodyClippedMaterials.includes(part.material)) {
      bodyClippedMaterials.push(part.material);
    }
  }
  const headWireOverrides = new SubmissionOverrideBuilder();
  const neck2Pos = new Vector3();
  const cutDir = new Vector3();
  const negCutDir = new Vector3();
  const cutPt = new Vector3();
  let headWire = false;

  // --- branch load -------------------------------------------------------------
  const branchReady = options.useProceduralBranch
    ? (onProgress(0.72, 'shaders'), Promise.resolve(false))
    : loadBranchGlb(renderer, new URL('branch.glb', document.baseURI).href, (frac) => {
        onProgress(0.22 + frac * 0.5, frac >= 1 ? 'shaders' : 'branch');
      })
        .then((loaded) => {
          const previous = branchEntries;
          branchEntries = loaded.entries.map<UploadedEntry>((e) => ({
            handle: renderer.uploadMesh(e.mesh),
            material: e.material,
            castShadow: e.castShadow,
            skinned: false,
            source: e.mesh,
            name: e.name,
            matrix: new Matrix4(),
          }));
          for (const e of previous) renderer.destroyMesh(e.handle.id);
          branchFuzzBatch = null;
          sketch.setBranch(branchEntries.map((e) => e.source));
          sway.attach(branchEntries.map((e) => ({ name: e.name, mesh: e.source })));
          attachBranchSway(branchEntries);
          sway.settle();
          const sampler = createPerchSampler(loaded.entries);
          if (sampler) bird.setPerch(sampler, PERCH_RANGE);
          branchFuzzBatch = createBranchFuzz(loaded.entries, sway);
          onProgress(0.72, 'shaders');
          return true;
        })
        .catch((error: unknown) => {
          console.warn('branch.glb unavailable; keeping procedural twig', error);
          onProgress(0.72, 'shaders');
          return false;
        });

  // --- camera state ------------------------------------------------------------
  const target = new Vector3(GRIP_X - 0.04, 0.5, 0.0);
  const DEFAULT_YAW = 0.434;
  const DEFAULT_PITCH = 0.106;
  const DEFAULT_DIST = 3.31;
  const PITCH_MIN = -0.21;
  const PITCH_MAX = 0.371;
  let yaw = DEFAULT_YAW;
  let pitch = DEFAULT_PITCH;
  let dist = DEFAULT_DIST;
  let driftYaw = 0;
  let driftPitch = 0;
  let cameraFrozen = false;
  let behind = false;
  let turnT = -1;
  let turnFrom = 0;
  let turnTo = 0;
  let shakeAmt = options.still ? 0 : 2.05;
  let paused = false;
  let time = 0;
  let colorFrames = 0;
  let colorPrewarmed = false;
  let reveal = 1;
  const branchMatrixByName = new Map<string, Matrix4>();
  const getBranchWireMatrix = (name: string): Matrix4 => {
    let m = branchMatrixByName.get(name);
    if (!m) {
      m = new Matrix4();
      branchMatrixByName.set(name, m);
    }
    sway.matrixFor(name, m);
    return m;
  };
  const overlayPass: SceneOverlayRenderPass | null = colorLook.postEnabled
    ? new SceneOverlayRenderPass({
        name: 'feather.sketch-overlay',
        reveal: 1,
        paperGrid: true,
        paperColor: SKETCH_PAPER_COLOR,
        gridColor: SKETCH_GRID_COLOR,
        inkColor: SKETCH_INK_COLOR,
        inkOpacity: SKETCH_INK_OPACITY,
        collectItems: (_ctx, out) => {
          sketch.submitWireframeOnly(out, birdWorld, bird.rig.jointMatrices, getBranchWireMatrix);
          seeds.appendSketchSubmissions(out, sketch.inkMaterial);
          insects.appendSketchSubmissions(out, sketch.inkMaterial);
          ambient.appendSketchSubmissions(out, sketch.inkMaterial);
        },
      })
    : null;
  if (overlayPass) renderer.insertPassBefore('postprocess', overlayPass);
  const applyReveal = (value: number): void => {
    reveal = clamp(value, 0, 1);
    if (overlayPass) {
      overlayPass.reveal = reveal;
      if (reveal <= 0.0001) {
        applySketchMode(true);
      } else {
        applySketchMode(false);
      }
    } else {
      applySketchMode(reveal <= 0.0001);
    }
  };
  const bump = { x: 0, y: 0, at: 3 };
  const camPos = new Vector3();
  const birdWorld = new Matrix4();
  const riderOffset = new Vector3();
  const rideAt = new Vector3();
  let ride = 1;
  const forward = new Vector3();
  const towardCam = new Vector3();
  const planePoint = new Vector3();
  const pointerTarget = new Vector3();
  const pointerRay = new Ray();
  const billA = new Vector3();
  const feetA = new Vector3();
  const feetB = new Vector3();
  const feetHit = new Vector3();
  const brushOn = new Vector3();
  const brushAt = new Vector3();
  const brushPrev = new Vector3();
  const brushV = new Vector3();
  const seedAt = new Vector3();
  const headWorld = new Vector3();
  const focusAt = new Vector3();
  const focusHold = new Vector3();
  let focusSet = false;
  const billTipVec = new Vector3();
  const billTipFn = (out: Vector3): Vector3 => bird.billTip(out);
  const flyLast = new Vector3();
  let flySeenAt = -1;
  let wasRecent = false;
  let followPointer = true;
  let fuzzVisible = true;
  const showFeathers = !options.hideFeathers;
  const showBirdFuzz = !options.hideBirdFuzz;
  let atBill = false;
  let feetNext = 0;
  let pointerActiveMs = -1e9;
  let brushT = -1;
  const gaze = bird.layer<GazeLayer>('gaze');
  const allFood: Food[] = [];

  const clampYaw = (v: number): number => {
    if (behind) {
      const lo = Math.PI - 0.6 - Math.PI * 2;
      const hi = -Math.PI + 0.55;
      return clamp(v, lo, hi);
    }
    return clamp(v, -0.45, 0.85);
  };

  // --- pointer / orbit / interactions -----------------------------------------
  const pointers = new Map<number, { x: number; y: number }>();
  let dragLast: { x: number; y: number } | null = null;
  let downMs = 0;
  let downX = 0;
  let downY = 0;

  const clientRay = (clientX: number, clientY: number, out: Ray): Ray => {
    const rect = canvas.getBoundingClientRect();
    return camera.screenToRay(clientX - rect.left, clientY - rect.top, viewport, out);
  };
  const pointerOnPlane = (
    clientX: number,
    clientY: number,
    ahead: number,
    out: Vector3,
  ): boolean => {
    clientRay(clientX, clientY, pointerRay);
    towardCam.copy(camera.position).sub(target).normalize();
    planePoint.set(bird.rootPosition.x, 0.8, 0).addScaledVector(towardCam, ahead);
    const denom = pointerRay.direction.dot(towardCam);
    if (Math.abs(denom) < 1e-5) return false;
    const t =
      (planePoint.x - pointerRay.origin.x) * towardCam.x +
      (planePoint.y - pointerRay.origin.y) * towardCam.y +
      (planePoint.z - pointerRay.origin.z) * towardCam.z;
    const tt = t / denom;
    if (tt < 0) return false;
    out.copy(pointerRay.origin).addScaledVector(pointerRay.direction, tt);
    return true;
  };
  const nearBill = (r: Ray): boolean => {
    if (bird.away || bird.fleeing) return false;
    bird.headPosition(billA);
    billA.y -= 0.05;
    const d = atBill ? 0.46 : 0.4;
    return (
      rayDistanceSq(
        r.origin.x,
        r.origin.y,
        r.origin.z,
        r.direction.x,
        r.direction.y,
        r.direction.z,
        billA.x,
        billA.y,
        billA.z,
      ) <
      d * d
    );
  };
  const nearFeet = (r: Ray): void => {
    if (bird.away || bird.fleeing) return;
    const now = performance.now() / 1000;
    if (now < feetNext) return;
    feetA.copy(bird.rootPosition);
    feetB.copy(feetA);
    feetA.x -= 0.06;
    feetB.x += 0.06;
    feetA.y = feetB.y = feetA.y + 0.02;
    if (raySegmentSq(r.origin, r.direction, feetA, feetB, feetHit) > 0.07 * 0.07) return;
    const away = feetHit.x < (feetA.x + feetB.x) / 2 ? 1 : -1;
    const d = 0.12 + Math.random() * 0.1;
    if (bird.hopBy(away * d) || bird.hopBy(-away * d)) feetNext = now + 3;
  };
  const brushFlowers = (r: Ray): void => {
    const now = performance.now();
    if (!sway.reach(r.origin, r.direction, brushOn)) {
      brushT = -1;
      return;
    }
    towardCam.copy(camera.position).sub(target).normalize();
    const denom = r.direction.dot(towardCam);
    if (Math.abs(denom) < 1e-5) return;
    const t =
      (brushOn.x - r.origin.x) * towardCam.x +
      (brushOn.y - r.origin.y) * towardCam.y +
      (brushOn.z - r.origin.z) * towardCam.z;
    const tt = t / denom;
    if (tt < 0) return;
    brushAt.copy(r.origin).addScaledVector(r.direction, tt);
    const dt = (now - brushT) / 1000;
    if (brushT > 0 && dt < 0.1) {
      brushV
        .copy(brushAt)
        .sub(brushPrev)
        .scale(1 / Math.max(dt, 1 / 240));
      sway.brush(brushOn, brushV, dt);
    }
    brushPrev.copy(brushAt);
    brushT = now;
  };
  const tapsBird = (clientX: number, clientY: number): boolean => {
    if (bird.away) return false;
    clientRay(clientX, clientY, pointerRay);
    feetA.copy(bird.rootPosition);
    feetA.y += 0.25;
    bird.headPosition(feetB);
    return (
      raySegmentSq(pointerRay.origin, pointerRay.direction, feetA, feetB, feetHit) < 0.22 * 0.22
    );
  };
  const isPhone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 640px)').matches &&
    window.matchMedia('(pointer: coarse)').matches;

  const onPointerMove = (ev: PointerEvent): void => {
    pointerActiveMs = performance.now();
    if (pointers.has(ev.pointerId)) {
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pointers.size === 1 && dragLast && turnT < 0) {
        const dx = ev.clientX - dragLast.x;
        const dy = ev.clientY - dragLast.y;
        yaw = clampYaw(yaw - dx * 0.006 * 0.6);
        pitch = clamp(pitch + dy * 0.005 * 0.6, PITCH_MIN, PITCH_MAX);
        dragLast = { x: ev.clientX, y: ev.clientY };
      }
    }
    clientRay(ev.clientX, ev.clientY, pointerRay);
    const bill = nearBill(pointerRay);
    if (bill && !atBill && !bird.singing) bird.sing(1.6);
    atBill = bill;
    if (ev.target === canvas) {
      nearFeet(pointerRay);
      brushFlowers(pointerRay);
    }
    if (!bill) {
      pointerOnPlane(ev.clientX, ev.clientY, 0.8, pointerTarget);
      pointerActiveMs = performance.now();
    }
  };
  const onPointerDown = (ev: PointerEvent): void => {
    canvas.setPointerCapture?.(ev.pointerId);
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) dragLast = { x: ev.clientX, y: ev.clientY };
    downMs = performance.now();
    downX = ev.clientX;
    downY = ev.clientY;
    pointerActiveMs = performance.now();
  };
  const onPointerUp = (ev: PointerEvent): void => {
    pointers.delete(ev.pointerId);
    if (pointers.size === 0) dragLast = null;
    if (
      performance.now() - downMs < 250 &&
      Math.hypot(ev.clientX - downX, ev.clientY - downY) < 6
    ) {
      if (isPhone && tapsBird(ev.clientX, ev.clientY)) {
        cyclePaletteInternal();
      } else if (pointerOnPlane(ev.clientX, ev.clientY, 0.6, seedAt)) {
        seeds.spawn(seedAt);
      }
    }
  };
  const onPointerCancel = (ev: PointerEvent): void => {
    pointers.delete(ev.pointerId);
    if (pointers.size === 0) dragLast = null;
  };
  const onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    dist = clamp(dist * Math.exp(ev.deltaY * 0.0008), 1.4, 4.4);
  };
  const resetCamera = (): void => {
    yaw = DEFAULT_YAW;
    pitch = DEFAULT_PITCH;
    dist = DEFAULT_DIST;
    behind = false;
    turnT = -1;
  };
  const onDoubleClick = (): void => resetCamera();
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDoubleClick);

  let viewport: ViewportMetrics = options.viewport;
  const upRolled = new Vector3();
  const forwardAxis = new Vector3();

  const updateTurn = (dt: number): void => {
    if (turnT < 0) return;
    turnT = Math.min(1, turnT + dt / 1.6);
    const t = turnT;
    const s = t * t * t * (t * (t * 6 - 15) + 10);
    yaw = turnFrom + (turnTo - turnFrom) * s;
    if (turnT >= 1) turnT = -1;
  };

  const updateCamera = (dt: number): void => {
    driftYaw = cameraFrozen ? 0 : damp(driftYaw, noise1(time * 0.11, 3) * 0.018, 1.4, dt);
    driftPitch = cameraFrozen ? 0 : damp(driftPitch, noise1(time * 0.09, 5) * 0.012, 1.4, dt);
    if (time > bump.at) {
      bump.x = (Math.random() - 0.5) * 0.12;
      bump.y = (Math.random() - 0.5) * 0.09;
      bump.at = time + 4 + Math.random() * 9;
    }
    bump.x *= Math.exp(-dt * 5);
    bump.y *= Math.exp(-dt * 5);
    const k = cameraFrozen ? 0 : shakeAmt * DEG;
    const yawShake = (wobble(time, 0.35, 1.3) * 0.16 + wobble(time, 7.3, 4.1) * 0.018 + bump.x) * k;
    const pitchShake =
      (wobble(time, 0.27, 2.7) * 0.12 + wobble(time, 8.1, 5.9) * 0.016 + bump.y) * k;
    const rollShake = wobble(time, 0.22, 0.4) * 0.1 * k;
    const cy = yaw + driftYaw + yawShake;
    const cp = clamp(pitch + driftPitch + pitchShake, PITCH_MIN - 0.05, PITCH_MAX + 0.05);
    const cpv = Math.cos(cp);
    camPos.set(
      target.x + Math.sin(cy) * cpv * dist,
      target.y + Math.sin(cp) * dist,
      target.z + Math.cos(cy) * cpv * dist,
    );
    camera.position.copy(camPos);
    // Roll around the view direction by tilting the camera's up vector.
    forwardAxis.copy(target).sub(camPos).normalize();
    const c = Math.cos(rollShake);
    const s = Math.sin(rollShake);
    const fy = forwardAxis.y;
    // u = (0,1,0); cross(f, u) = (fz*1 - 0, 0, -fx*1)? f x u = (-f.z, 0, f.x)
    const cx = -forwardAxis.z;
    const cz = forwardAxis.x;
    upRolled.set(
      cx * s + forwardAxis.x * fy * (1 - c),
      c + forwardAxis.y * fy * (1 - c),
      cz * s + forwardAxis.z * fy * (1 - c),
    );
    if (upRolled.lengthSq() < 1e-6) upRolled.set(0, 1, 0);
    else upRolled.normalize();
    camera.up.copy(upRolled);
    camera.lookAt(target);
    camera.applyViewport(viewport);
    camera.updateMatrices();
  };

  // --- palette cycle wrapper ----------------------------------------------------
  const cyclePaletteInternal = (): number => {
    const idx = bird.changePalette();
    options.onPaletteChanged?.(idx);
    return idx;
  };

  const submissions: RenderSubmissionItem[] = [];
  const billboards: InstancedBillboardBatch[] = [];
  const warmupMatrix = new Matrix4().makeScale(0, 0, 0);
  const forestMatrix = new Matrix4();
  let fpsSmooth = 60;
  let statsAt = 0;
  let disposed = false;

  const stage: Stage = {
    bird,
    camera,
    backendId: renderer.backend.backendId,
    hasLiveReveal: overlayPass !== null,
    branchReady,
    seeds,
    insects,
    ambient,
    get headWire() {
      return headWire;
    },
    update(dt: number): void {
      const rawDt = Math.min(Math.max(dt, 0), 0.05);
      const safeDt = paused ? 0 : rawDt;
      time += safeDt;
      if (rawDt > 0) fpsSmooth = fpsSmooth * 0.92 + (1 / rawDt) * 0.08;
      updateTurn(rawDt);
      updateCamera(safeDt);

      // gaze: pointer when recently moved, fly when it passes, else the camera
      const nowMs = performance.now();
      const recent = followPointer && !atBill && nowMs - pointerActiveMs < 300;
      if (wasRecent && !recent) gaze.moveOn(bird.mind);
      wasRecent = recent;
      gaze.interest = recent ? 0.95 : 0.35;
      gaze.billOn = recent ? 0.8 : 0.46;
      gaze.pursuit = recent ? 1 : 0;
      let fly: Vector3 | null = null;
      if (!recent) {
        const near = ambient.flyNear(headWorld, 1.1);
        if (near && safeDt > 0) {
          const flying = flyLast.distanceTo(near) / safeDt > 0.1;
          flyLast.copy(near);
          if (!flying) fly = null;
          else fly = near;
        }
      }
      if (!fly) flySeenAt = -1;
      else if (flySeenAt < 0) flySeenAt = time;
      if (fly && time - flySeenAt >= 0.8) fly = null;
      if (fly) gaze.interest = 0.95;
      bird.setAttention(recent ? pointerTarget : (fly ?? camPos));

      allFood.length = 0;
      for (const f of seeds.food()) allFood.push(f);
      for (const f of insects.food()) allFood.push(f);
      bird.setFood(allFood);

      sway.setFocusX(bird.rootPosition.x);
      sway.update(safeDt);
      ride = damp(ride, bird.perched ? 1 : 0, 25, safeDt);
      sway.at(bird.rootPosition.x, rideAt);
      riderOffset.copy(rideAt).scale(ride);

      bird.update(safeDt, riderOffset);
      bird.worldMatrix(birdWorld);
      bird.headPosition(headWorld);
      bird.billTip(billTipVec);
      if (bird.perched || !focusSet) focusHold.copy(headWorld);
      if (!focusSet) focusAt.copy(focusHold);
      focusSet = true;
      focusAt.lerp(focusHold, 1 - Math.exp(-safeDt * 8));
      post.dofFocusDistance = Math.max(0.2, camPos.distanceTo(focusAt));
      post.grainTime = time;

      seeds.update(safeDt, time, billTipFn, headWorld);
      insects.update(safeDt, time, billTipFn);
      ambient.update(safeDt);
      forest.setTime(time);
    },
    render(): void {
      if (disposed) return;
      camera.applyViewport(viewport);
      camera.updateMatrices();
      submissions.length = 0;
      billboards.length = 0;
      strandBatches.length = 0;
      if (sketchMode) {
        if (!overlayPass) {
          sketch.submit(submissions, camera, viewport, birdWorld, bird.rig.jointMatrices);
          seeds.appendSketchSubmissions(submissions, sketch.inkMaterial);
          insects.appendSketchSubmissions(submissions, sketch.inkMaterial);
          ambient.appendSketchSubmissions(submissions, sketch.inkMaterial);
        }
      } else {
        const warmup = !colorPrewarmed && colorFrames < 3;
        colorFrames++;
        forestMatrix.makeTranslation(camPos.x, camPos.y, camPos.z);
        submissions.push({
          mesh: forestEntry.handle,
          material: forestEntry.material,
          worldMatrix: forestMatrix,
          renderOrder: 1000,
          castShadow: false,
        });
        for (const e of branchEntries) {
          if (e.material.shaderExtension) {
            sway.writeUniforms(e.name, e.material.shaderExtension.uniforms);
          }
          submissions.push({
            mesh: e.handle,
            material: e.material,
            worldMatrix: IDENTITY,
            castShadow: e.castShadow,
          });
        }
        if (fuzzVisible && branchFuzzBatch) {
          if (branchFuzzBatch.shaderExtension) {
            sway.writeUniforms('branch.fuzz', branchFuzzBatch.shaderExtension.uniforms);
          }
          strandBatches.push(branchFuzzBatch);
        }
        if (bird.visible) {
          if (headWire) {
            bird.bonePosition('neck2', neck2Pos);
            cutDir.copy(headWorld).sub(neck2Pos);
            if (cutDir.lengthSq() < 1e-8) cutDir.set(0, 1, 0);
            else cutDir.normalize();
            negCutDir.copy(cutDir).scale(-1);
            cutPt.copy(neck2Pos).lerp(headWorld, 0.35);
            setClippingPlaneFromNormalAndPoint(keepBodyPlane, negCutDir, cutPt);
            setClippingPlaneFromNormalAndPoint(keepHeadPlane, cutDir, cutPt);
            for (const m of bodyClippedMaterials) m.clippingPlanes = bodyClipPlanes;
          } else {
            for (const m of bodyClippedMaterials) m.clippingPlanes = null;
          }
          for (const e of entries) {
            if (e.featherKind === 'contour' || e.featherKind === 'flight') {
              if (!showFeathers) continue;
            }
            if (e.featherKind === 'fuzz') {
              if (!showFeathers || !showBirdFuzz || !fuzzVisible) continue;
            }
            if (e.isVisible && !e.isVisible()) {
              if (warmup) {
                // draw hidden dynamic entries (wing blur) once with zero opacity to compile their pipeline
                submissions.push({
                  mesh: e.handle,
                  material: e.material,
                  worldMatrix: warmupMatrix,
                  jointMatrices: e.skinned ? bird.rig.jointMatrices : undefined,
                  castShadow: false,
                });
              }
              continue;
            }
            submissions.push({
              mesh: e.handle,
              material: e.material,
              worldMatrix: birdWorld,
              jointMatrices: e.skinned ? bird.rig.jointMatrices : undefined,
              castShadow: e.castShadow,
            });
          }
          if (headWire) {
            for (const h of headWireHandles) {
              submissions.push({
                mesh: h,
                material: headWireMaterial,
                worldMatrix: birdWorld,
                jointMatrices: bird.rig.jointMatrices,
                renderOrder: 10,
                castShadow: false,
              });
            }
          }
        }
        seeds.appendSubmissions(submissions, warmup);
        insects.appendSubmissions(submissions, warmup);
        ambient.appendSubmissions(submissions, warmup);
        ambient.appendBillboards(billboards, warmup);
      }
      const frameItems =
        !sketchMode && headWire
          ? headWireOverrides.apply(submissions, {
              filter: (it) => !solidHeadPartMeshIds.has(it.mesh.id),
            })
          : submissions;
      const stats = renderer.renderFrame(
        camera.getViewSnapshot(),
        viewport,
        frameItems,
        undefined,
        0xffffffff,
        billboards,
        null,
        [],
        [],
        [],
        [],
        strandBatches,
      );
      if (time - statsAt > 0.4) {
        statsAt = time;
        options.onStats?.({
          fps: Math.round(fpsSmooth),
          triangles: stats.triangles,
          drawCalls: stats.drawCalls,
        });
      }
    },
    resize(vp: ViewportMetrics): void {
      viewport = vp;
      camera.applyViewport(vp);
      camera.updateMatrices();
    },
    resetCamera,
    setCameraFrozen(frozen: boolean): void {
      cameraFrozen = frozen;
      if (frozen) {
        driftYaw = 0;
        driftPitch = 0;
      }
    },
    setSketchMode(on: boolean): void {
      applyReveal(on ? 0 : 1);
    },
    setReveal(value: number): void {
      applyReveal(value);
    },
    prewarmColorScene(signal?: PrewarmAbortSignal): Promise<PrewarmResult> {
      if (disposed) return Promise.resolve(createEmptyPrewarmResult({ cancelled: true }));
      const list: RenderSubmissionItem[] = [];
      const bbList: InstancedBillboardBatch[] = [];
      list.push({
        mesh: forestEntry.handle,
        material: forestEntry.material,
        worldMatrix: IDENTITY,
        renderOrder: -1000,
        castShadow: false,
      });
      for (const e of branchEntries) {
        list.push({
          mesh: e.handle,
          material: e.material,
          worldMatrix: IDENTITY,
          castShadow: e.castShadow,
        });
      }
      for (const e of entries) {
        if (
          (e.featherKind === 'contour' || e.featherKind === 'flight' || e.featherKind === 'fuzz') &&
          !showFeathers
        ) {
          continue;
        }
        if (e.featherKind === 'fuzz' && !showBirdFuzz) continue;
        list.push({
          mesh: e.handle,
          material: e.material,
          worldMatrix: birdWorld,
          jointMatrices: e.skinned ? bird.rig.jointMatrices : undefined,
          castShadow: e.castShadow,
        });
      }
      for (const h of headWireHandles) {
        list.push({
          mesh: h,
          material: headWireMaterial,
          worldMatrix: birdWorld,
          jointMatrices: bird.rig.jointMatrices,
          renderOrder: 10,
          castShadow: false,
        });
      }
      seeds.appendSubmissions(list, true);
      insects.appendSubmissions(list, true);
      ambient.appendSubmissions(list, true);
      ambient.appendBillboards(bbList, true);
      if (overlayPass) {
        sketch.submitWireframeOnly(list, birdWorld, bird.rig.jointMatrices);
        seeds.appendSketchSubmissions(list, sketch.inkMaterial);
        insects.appendSketchSubmissions(list, sketch.inkMaterial);
        ambient.appendSketchSubmissions(list, sketch.inkMaterial);
      }
      const colorEnv = {
        ...env,
        sky: { ...env.sky, enabled: colorLook.skyEnabled },
        shadows: { ...env.shadows, enabled: colorLook.shadowsEnabled },
        postProcess: {
          ...post,
          enabled: colorLook.postEnabled,
          bloomEnabled: colorLook.bloomEnabled,
          dofEnabled: colorLook.dofEnabled,
          fxaaEnabled: colorLook.fxaaEnabled,
        },
      };
      return renderer
        .prewarm({
          items: list,
          billboardBatches: bbList,
          environment: colorEnv,
          includeShadows: colorLook.shadowsEnabled,
          includePostProcess: colorLook.postEnabled,
          includeSky: colorLook.skyEnabled,
          ...(signal ? { signal } : {}),
        })
        .then((res) => {
          if (!res.cancelled && res.failedPipelines === 0) colorPrewarmed = true;
          return res;
        });
    },
    setShake(degrees: number): void {
      shakeAmt = Math.max(0, degrees);
    },
    setFollowPointer(on: boolean): void {
      followPointer = on;
    },
    setTwigGive(give: number): void {
      sway.give = Math.max(0, give);
    },
    setDofAperture(amount: number): void {
      const on = amount > 0.5;
      colorLook.dofEnabled = on;
      if (!sketchMode) post.dofEnabled = on;
      const blur = Math.max(1, Math.min(14, (amount / 85) * 14));
      post.dofMaxBlur = blur;
    },
    setExposure(value: number): void {
      colorLook.exposure = value;
      if (!sketchMode) post.exposure = value;
    },
    setContrast(value: number): void {
      colorLook.contrast = value;
      if (!sketchMode) post.contrast = value;
    },
    setSaturation(value: number): void {
      colorLook.saturation = value;
      if (!sketchMode) post.saturation = value;
    },
    setToneMapping(mode: ToneMappingSetting): void {
      colorLook.toneMapping = mode;
      if (!sketchMode) post.toneMapping = mode;
    },
    setFuzzVisible(on: boolean): void {
      fuzzVisible = on;
    },
    setHeadWire(on: boolean): void {
      headWire = on;
      if (!on) {
        for (const m of bodyClippedMaterials) m.clippingPlanes = null;
      }
    },
    setPaused(on: boolean): void {
      paused = on;
    },
    turnAround(): void {
      if (turnT >= 0) return;
      behind = !behind;
      turnFrom = yaw;
      const goal = behind ? Math.PI + 0.35 : 0.41;
      let d = (goal - turnFrom) % (Math.PI * 2);
      if (d < 0) d += Math.PI * 2;
      turnTo = turnFrom + (behind ? d - Math.PI * 2 : d);
      turnT = 0;
    },
    cyclePalette: cyclePaletteInternal,
    spawnSeedAhead(): void {
      towardCam.copy(camera.position).sub(target).normalize();
      const sideX = towardCam.z;
      const sideZ = -towardCam.x;
      seedAt.set(
        bird.rootPosition.x + towardCam.x * 0.6 + sideX * (Math.random() - 0.5) * 0.5,
        0.95 + Math.random() * 0.2 + towardCam.y * 0.6,
        towardCam.z * 0.6 + sideZ * (Math.random() - 0.5) * 0.5,
      );
      seeds.spawn(seedAt);
    },
    letOneIn(): void {
      if (Math.random() < 0.5) insects.spawn();
      else ambient.flyBy();
    },
    inReachPoint(out: Vector3): Vector3 {
      bird.headPosition(out);
      forward.copy(target).sub(camPos).normalize();
      out.addScaledVector(forward, 0.24);
      out.y -= 0.06;
      return out;
    },
    getListenerFrame(pos: Vector3, fwd: Vector3, up: Vector3): void {
      pos.copy(camPos);
      fwd.copy(forwardAxis);
      up.copy(upRolled);
    },
    activeBug(outPos: Vector3, outVel: Vector3): boolean {
      const gnats = insects.food();
      const first = gnats[0];
      if (first) {
        outPos.copy(first.position);
        outVel.copy(first.velocity);
        return true;
      }
      const flyPos = ambient.flyNear(headWorld, 6);
      if (flyPos) {
        outPos.copy(flyPos);
        outVel.set(0, 0, 0);
        return true;
      }
      return false;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDoubleClick);
      if (overlayPass) renderer.removePass(overlayPass.name);
      renderer.destroyMesh(forestEntry.handle.id);
      sketch.dispose();
      seeds.dispose();
      insects.dispose();
      ambient.dispose();
      bird.dispose();
    },
  };
  return stage;
}
