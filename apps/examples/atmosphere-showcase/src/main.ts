import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import {
  Engine,
  LogLevel,
  QUALITY_PRESETS,
  type QualityTier,
  ScheduledFrameDriver,
  type ViewportInput,
} from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { DEG_TO_RAD, Ray, Vector3, clamp } from '@ure/math';
import {
  type DecalDesc,
  type DecalPattern,
  type Material,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  createLocalFogVolume,
  createPointLight,
} from '@ure/renderer-core';
import { WebGL2BackendModule } from '@ure/renderer-webgl2';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { type SanctuarySceneData, buildSanctuaryScene } from './sanctuary-scene';

interface CameraPreset {
  readonly label: string;
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
}

const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    label: '圣殿中殿全景（天窗体积光柱 + 符文台阶贴花 + 反光水洼）',
    target: { x: 0.4, y: 2.15, z: -1.8 },
    yaw: -0.34,
    pitch: 0.14,
    distance: 13.8,
  },
  {
    label: '祭坛台阶与贴花特写（深度贴花折弯投影 + 接触阴影）',
    target: { x: 0.0, y: 0.95, z: -2.2 },
    yaw: -0.42,
    pitch: 0.36,
    distance: 6.4,
  },
  {
    label: '远景俯瞰（CSM 3 级联阴影覆盖 68m 遗迹 + 高度雾）',
    target: { x: 0.0, y: 2.4, z: -14.0 },
    yaw: -0.45,
    pitch: 0.3,
    distance: 31.0,
  },
];

const QUALITY_TIERS: readonly QualityTier[] = ['performance', 'balanced', 'quality', 'ultra'];

interface StampedDecal {
  readonly desc: DecalDesc;
  age: number;
  readonly lifetime: number;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function measureViewport(canvas: HTMLCanvasElement): ViewportInput {
  const rect = canvas.getBoundingClientRect();
  return {
    logicalWidth: Math.max(1, Math.round(rect.width || window.innerWidth)),
    logicalHeight: Math.max(1, Math.round(rect.height || window.innerHeight)),
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}

async function bootstrap(): Promise<void> {
  const canvas = getEl<HTMLCanvasElement>('viewport');
  const statFps = getEl<HTMLElement>('stat-fps');
  const statShadow = getEl<HTMLElement>('stat-shadow');
  const statVol = getEl<HTMLElement>('stat-vol');
  const statGpu = getEl<HTMLElement>('stat-gpu');
  const statusLine = getEl<HTMLElement>('status-line');

  const btnCsmToggle = getEl<HTMLButtonElement>('btn-csm-toggle');
  const btnContactToggle = getEl<HTMLButtonElement>('btn-contact-toggle');
  const btnVolToggle = getEl<HTMLButtonElement>('btn-vol-toggle');
  const btnVolDebug = getEl<HTMLButtonElement>('btn-vol-debug');
  const btnSsrToggle = getEl<HTMLButtonElement>('btn-ssr-toggle');
  const btnQuality = getEl<HTMLButtonElement>('btn-quality');

  const btnBrushRune = getEl<HTMLButtonElement>('btn-brush-rune');
  const btnBrushScorch = getEl<HTMLButtonElement>('btn-brush-scorch');
  const btnBrushCrack = getEl<HTMLButtonElement>('btn-brush-crack');
  const btnBrushPuddle = getEl<HTMLButtonElement>('btn-brush-puddle');
  const btnCamCycle = getEl<HTMLButtonElement>('btn-cam-cycle');

  const rangeAzimuth = getEl<HTMLInputElement>('range-azimuth');
  const valAzimuth = getEl<HTMLElement>('val-azimuth');
  const rangeElevation = getEl<HTMLInputElement>('range-elevation');
  const valElevation = getEl<HTMLElement>('val-elevation');
  const rangeDensity = getEl<HTMLInputElement>('range-density');
  const valDensity = getEl<HTMLElement>('val-density');
  const rangeScatter = getEl<HTMLInputElement>('range-scatter');
  const valScatter = getEl<HTMLElement>('val-scatter');

  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  btnToggleHud.addEventListener('click', () => {
    hudTop.classList.toggle('collapsed');
    btnToggleHud.textContent = hudTop.classList.contains('collapsed') ? '+' : '−';
  });

  const initialVp = measureViewport(canvas);
  const engine = new Engine({
    config: {
      logLevel: LogLevel.Warn,
      qualityTier: initialVp.logicalWidth < 768 ? 'balanced' : 'quality',
      initialViewport: initialVp,
    },
    frameDriver: new ScheduledFrameDriver(
      (cb) => window.requestAnimationFrame(cb),
      (id) => window.cancelAnimationFrame(id),
    ),
  });

  const camera = new PerspectiveCamera({ fovY: 48 * DEG_TO_RAD, near: 0.2, far: 180 });
  let presetIdx = 0;
  let camYaw = CAMERA_PRESETS[0]?.yaw ?? -0.34;
  let camPitch = CAMERA_PRESETS[0]?.pitch ?? 0.14;
  let camDist = CAMERA_PRESETS[0]?.distance ?? 13.8;
  const camTarget = new Vector3(
    CAMERA_PRESETS[0]?.target.x ?? 0.4,
    CAMERA_PRESETS[0]?.target.y ?? 2.15,
    CAMERA_PRESETS[0]?.target.z ?? -1.8,
  );

  const materials = new Map<string, Material>();
  const submissions: RenderSubmissionItem[] = [];
  const frameDecals: DecalDesc[] = [];
  const stampedDecals: StampedDecal[] = [];
  const scratchRay = new Ray();
  let sanctuary: SanctuarySceneData | null = null;
  let elapsed = 0;
  let lastDt = 0.016;
  let hudAccum = 0;

  let sunAzimuthDeg = 58;
  let sunElevationDeg = 27;

  engine
    .registerModule(new SceneModule())
    .registerModule(new WebGL2BackendModule({ canvas }))
    .registerModule(new RendererModule())
    .registerModule(new DebugModule())
    .registerModule({
      name: 'atmosphere-showcase-app',
      requires: [SCENE_TOKEN, RENDERER_TOKEN, DEBUG_TOKEN],
      initialize: (ctx) => {
        const scene = ctx.resolve(SCENE_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        const env = renderer.environment;

        Object.assign(env.sun.color, { r: 1.0, g: 0.87, b: 0.65 });
        env.sun.intensity = 2.85;
        env.sun.castShadow = true;
        Object.assign(env.ambient.skyColor, { r: 0.32, g: 0.44, b: 0.64 });
        Object.assign(env.ambient.groundColor, { r: 0.14, g: 0.11, b: 0.08 });
        env.ambient.intensity = 0.22;
        env.ambient.iblIntensity = 0.42;
        env.sky.enabled = true;
        Object.assign(env.sky.zenithColor, { r: 0.07, g: 0.15, b: 0.34 });
        Object.assign(env.sky.horizonColor, { r: 0.78, g: 0.52, b: 0.28 });
        Object.assign(env.sky.groundColor, { r: 0.12, g: 0.09, b: 0.07 });
        env.sky.sunDiscSize = 0.032;
        env.sky.sunHaloIntensity = 0.7;
        env.pointLights.length = 0;
        env.pointLights.push(
          createPointLight(
            { x: -3.9, y: 1.75, z: -1.2 },
            { r: 1.0, g: 0.52, b: 0.18, a: 1 },
            6.5,
            9.5,
          ),
          createPointLight(
            { x: 3.9, y: 1.75, z: -1.2 },
            { r: 1.0, g: 0.52, b: 0.18, a: 1 },
            6.5,
            9.5,
          ),
        );

        // Phase 2A: 3-Cascade CSM 2x2 Atlas + Screen-Space Contact Shadows
        env.shadows.enabled = true;
        env.shadows.technique = 'csm';
        env.shadows.cascadeCount = 3;
        env.shadows.resolution = 2048;
        env.shadows.csmMaxDistance = 68;
        env.shadows.csmBlendFraction = 0.14;
        env.shadows.bias = 0.0018;
        env.shadows.normalBias = 0.032;
        env.shadows.pcfEnabled = true;
        env.shadows.contactShadowsEnabled = true;
        env.shadows.contactShadowLength = 0.52;
        env.shadows.contactShadowIntensity = 0.68;

        // Phase 2B: Shadow-Coupled Volumetric Sun Shafts + Local Sanctuary Dust Volume
        env.volumetricFog.enabled = true;
        env.volumetricFog.density = 0.0055;
        env.volumetricFog.baseHeight = 0.0;
        env.volumetricFog.heightFalloff = 5.8;
        env.volumetricFog.heightFloor = 0.18;
        env.volumetricFog.maxDistance = 76;
        env.volumetricFog.farHazeDensity = 0.36;
        env.volumetricFog.sunScattering = 0.72;
        env.volumetricFog.ambientIntensity = 0.08;
        env.volumetricFog.anisotropyForward = 0.76;
        env.volumetricFog.anisotropyBack = 0.22;
        env.volumetricFog.phaseClamp = 1.15;
        env.volumetricFog.nearBoost = 1.65;
        env.volumetricFog.steps = 24;
        Object.assign(env.volumetricFog.fogColor, { r: 0.44, g: 0.46, b: 0.54 });
        env.volumetricFog.volumes.push(
          createLocalFogVolume(
            { x: 0.0, y: 4.1, z: 0.0 },
            { x: 9.2, y: 4.8, z: 12.6 },
            {
              id: 'sanctuary-dust-hall',
              shape: 'box',
              densityMultiplier: 3.1,
              ambientScale: 0.16,
              tint: { r: 1.0, g: 0.84, b: 0.58, a: 1 },
              edgeSoftness: 0.26,
            },
          ),
        );

        // Glossy Puddle Hi-Z SSR + Filmic HDR Post-Process
        env.ssr.enabled = true;
        env.ssr.halfResolution = false;
        env.ssr.intensity = 1.35;
        env.ssr.maxRoughness = 0.48;
        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'aces';
        env.postProcess.exposure = 0.96;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = 1.3;
        env.postProcess.bloomIntensity = 0.26;
        env.postProcess.fxaaEnabled = true;

        sanctuary = buildSanctuaryScene(scene, renderer, materials);
        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });
      },
      update: (dt) => {
        const safeDt = Math.min(0.05, Math.max(0.001, dt));
        lastDt = safeDt;
        elapsed += safeDt;
        hudAccum += safeDt;

        sanctuary?.updateAnimatedObjects(safeDt, elapsed);
        for (let i = stampedDecals.length - 1; i >= 0; i--) {
          const item = stampedDecals[i];
          if (!item) continue;
          item.age += safeDt;
          if (item.age >= item.lifetime) {
            stampedDecals.splice(i, 1);
          }
        }

        const cosP = Math.cos(camPitch);
        camera.position.set(
          camTarget.x + Math.sin(camYaw) * cosP * camDist,
          camTarget.y + Math.sin(camPitch) * camDist,
          camTarget.z + Math.cos(camYaw) * cosP * camDist,
        );
        camera.lookAt(camTarget);
      },
      render: () => {
        if (!sanctuary) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        const debug = engine.resolve(DEBUG_TOKEN);
        scene.updateWorldMatrices();

        submissions.length = 0;
        scene.root.traverse((node: SceneNode) => {
          if (!node.activeInHierarchy || !node.visibleInHierarchy || !node.renderable) return;
          const r = node.renderable;
          const mesh = renderer.getMeshHandle(r.meshId);
          const material = materials.get(r.materialId);
          if (!mesh || !material) return;
          submissions.push({
            mesh,
            material,
            worldMatrix: node.worldMatrix,
            worldBounds: node.worldBounds.isEmpty() ? undefined : node.worldBounds,
            layerMask: node.layerMask,
            castShadow: r.castShadow,
          });
        });

        frameDecals.length = 0;
        for (let i = 0; i < sanctuary.initialDecals.length; i++) {
          const d = sanctuary.initialDecals[i];
          if (d) frameDecals.push({ ...d, phase: elapsed });
        }
        for (let i = 0; i < stampedDecals.length; i++) {
          const item = stampedDecals[i];
          if (item) frameDecals.push({ ...item.desc, age: item.age, phase: elapsed });
        }

        const stats = renderer.renderFrame(
          camera.getViewSnapshot(),
          engine.getViewport(),
          submissions,
          undefined,
          0xffffffff,
          [sanctuary.dustBatch],
          null,
          frameDecals,
        );

        debug.profiler.record({
          frameTimeMs: lastDt * 1000,
          renderSubmitMs: stats.renderSubmitTimeMs,
          gpuFrameTimeMs: stats.gpuFrameTimeMs,
          drawCalls: stats.drawCalls,
          triangles: stats.triangles,
          renderTargetSwitches: stats.renderTargetSwitches,
          framebufferCopies: stats.framebufferCopies,
          activeRenderTargets: stats.activeRenderTargets,
          geometryMemoryBytes: stats.geometryMemoryBytes,
          textureMemoryBytes: stats.textureMemoryBytes,
          passTimings: stats.passTimings,
        });

        if (hudAccum >= 0.2) {
          hudAccum = 0;
          const sum = debug.profiler.getSummary();
          const env = renderer.environment;
          statFps.textContent = `${Math.round(sum.fps)} FPS · ${sum.avgFrameMs.toFixed(1)} ms`;
          statShadow.textContent = `${stats.shadowCascades > 1 ? `CSM ${stats.shadowCascades}×` : '单图 PCF'}${env.shadows.contactShadowsEnabled ? ' · 接触阴影' : ''}`;
          statVol.textContent = `${env.volumetricFog.enabled ? `${env.volumetricFog.steps} 步` : '关闭'} · ${stats.decalCalls} 贴花`;
          const gpuTxt = sum.avgGpuFrameMs !== null ? `${sum.avgGpuFrameMs.toFixed(2)}ms` : 'N/A';
          statGpu.textContent = `GPU ${gpuTxt} · ${stats.renderTargetSwitches} RT`;
        }
      },
      dispose: () => {},
    });

  await engine.initialize();
  const renderer = engine.resolve(RENDERER_TOKEN);
  const env = renderer.environment;

  const applySunAngles = (): void => {
    const az = sunAzimuthDeg * DEG_TO_RAD;
    const el = sunElevationDeg * DEG_TO_RAD;
    const cosEl = Math.cos(el);
    const sx = Math.sin(az) * cosEl;
    const sy = Math.sin(el);
    const sz = -Math.cos(az) * cosEl;
    const inv = 1 / Math.max(1e-5, Math.hypot(sx, sy, sz));
    Object.assign(env.sun.direction, { x: sx * inv, y: sy * inv, z: sz * inv });
    valAzimuth.textContent = `${sunAzimuthDeg}°`;
    valElevation.textContent = `${sunElevationDeg}°`;
  };
  applySunAngles();

  const applyCameraPreset = (idx: number): void => {
    const p = CAMERA_PRESETS[idx % CAMERA_PRESETS.length];
    if (!p) return;
    presetIdx = idx % CAMERA_PRESETS.length;
    camYaw = p.yaw;
    camPitch = p.pitch;
    camDist = p.distance;
    camTarget.set(p.target.x, p.target.y, p.target.z);
    statusLine.textContent = p.label;
  };

  let activeBrush: DecalPattern = 'rune-circle';
  let stampCounter = 0;
  const updateBrushButtons = (): void => {
    btnBrushRune.classList.toggle('active-cyan', activeBrush === 'rune-circle');
    btnBrushScorch.classList.toggle('active-cyan', activeBrush === 'scorch');
    btnBrushCrack.classList.toggle('active-cyan', activeBrush === 'crack');
    btnBrushPuddle.classList.toggle('active-cyan', activeBrush === 'puddle');
  };

  const stampDecalAt = (wx: number, wy: number, wz: number): void => {
    stampCounter++;
    let desc: DecalDesc;
    if (activeBrush === 'rune-circle') {
      desc = {
        id: `stamp-rune-${stampCounter}`,
        position: { x: wx, y: wy + 0.1, z: wz },
        size: { x: 3.6, y: 1.8, z: 3.6 },
        pattern: 'rune-circle',
        color: { r: 0.1, g: 0.14, b: 0.22, a: 1 },
        emissiveColor: { r: 0.32, g: 0.85, b: 1.0, a: 1 },
        emissiveIntensity: 2.5,
        opacity: 0.95,
        roughnessOverride: 0.12,
        wetnessBoost: 0.35,
        angleFade: 0.22,
        lifetime: 26,
        layerOrder: 12 + (stampCounter % 8),
      };
    } else if (activeBrush === 'scorch') {
      desc = {
        id: `stamp-scorch-${stampCounter}`,
        position: { x: wx, y: wy + 0.1, z: wz },
        size: { x: 3.0, y: 1.6, z: 3.0 },
        pattern: 'scorch',
        color: { r: 0.07, g: 0.05, b: 0.05, a: 1 },
        emissiveColor: { r: 1.0, g: 0.34, b: 0.06, a: 1 },
        emissiveIntensity: 2.4,
        opacity: 0.95,
        angleFade: 0.28,
        lifetime: 26,
        layerOrder: 12 + (stampCounter % 8),
      };
    } else if (activeBrush === 'crack') {
      desc = {
        id: `stamp-crack-${stampCounter}`,
        position: { x: wx, y: wy + 0.1, z: wz },
        size: { x: 2.8, y: 1.6, z: 2.8 },
        pattern: 'crack',
        color: { r: 0.07, g: 0.06, b: 0.05, a: 1 },
        opacity: 0.92,
        angleFade: 0.26,
        lifetime: 26,
        layerOrder: 12 + (stampCounter % 8),
      };
    } else {
      desc = {
        id: `stamp-puddle-${stampCounter}`,
        position: { x: wx, y: wy + 0.08, z: wz },
        size: { x: 4.0, y: 1.4, z: 3.6 },
        pattern: 'puddle',
        color: { r: 0.1, g: 0.12, b: 0.15, a: 1 },
        opacity: 0.84,
        roughnessOverride: 0.045,
        wetnessBoost: 0.82,
        angleFade: 0.5,
        lifetime: 26,
        layerOrder: 3,
      };
    }
    stampedDecals.push({ desc, age: 0, lifetime: 26 });
    if (stampedDecals.length > 24) stampedDecals.shift();
    statusLine.textContent = `已投射 [${activeBrush}] 贴花 @ (${wx.toFixed(1)}, ${wy.toFixed(2)}, ${wz.toFixed(1)})`;
  };

  let dragging = false;
  let movedPx = 0;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    movedPx = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    movedPx += Math.hypot(dx, dy);
    lastX = e.clientX;
    lastY = e.clientY;
    camYaw -= dx * 0.0055;
    camPitch = clamp(camPitch + dy * 0.0045, -0.05, 1.15);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (movedPx < 6 && sanctuary) {
      const rect = canvas.getBoundingClientRect();
      const vp = engine.getViewport();
      const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * vp.logicalWidth;
      const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * vp.logicalHeight;
      camera.screenToRay(sx, sy, vp, scratchRay);
      if (Math.abs(scratchRay.direction.y) > 1e-4) {
        let t = -scratchRay.origin.y / scratchRay.direction.y;
        if (t > 0.2 && t < 85) {
          let hx = scratchRay.origin.x + scratchRay.direction.x * t;
          let hz = scratchRay.origin.z + scratchRay.direction.z * t;
          const hy = sanctuary.sampleWalkableHeight(hx, hz);
          if (hy > 0.01) {
            t = (hy - scratchRay.origin.y) / scratchRay.direction.y;
            hx = scratchRay.origin.x + scratchRay.direction.x * t;
            hz = scratchRay.origin.z + scratchRay.direction.z * t;
          }
          stampDecalAt(hx, sanctuary.sampleWalkableHeight(hx, hz), hz);
        }
      }
    }
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camDist = clamp(camDist * (1 + e.deltaY * 0.001), 4.2, 46);
    },
    { passive: false },
  );

  let qualityIdx = 2;
  const syncToggleButtons = (): void => {
    const isCsm = env.shadows.technique === 'csm';
    btnCsmToggle.classList.toggle('active-amber', isCsm);
    btnCsmToggle.innerHTML = `<kbd>C</kbd> ${isCsm ? 'CSM 3级' : '单图阴影'}`;
    btnContactToggle.classList.toggle('active-amber', Boolean(env.shadows.contactShadowsEnabled));
    btnVolToggle.classList.toggle('active-cyan', env.volumetricFog.enabled);
    const dbg = env.volumetricFog.debugView === 'volumetric-only';
    btnVolDebug.classList.toggle('active-violet', dbg);
    btnSsrToggle.classList.toggle('active-cyan', env.ssr.enabled);
    const tier = QUALITY_TIERS[qualityIdx] ?? 'quality';
    btnQuality.textContent = tier.charAt(0).toUpperCase() + tier.slice(1);
  };

  btnCsmToggle.addEventListener('click', () => {
    env.shadows.technique = env.shadows.technique === 'csm' ? 'single-map' : 'csm';
    syncToggleButtons();
  });
  btnContactToggle.addEventListener('click', () => {
    env.shadows.contactShadowsEnabled = !env.shadows.contactShadowsEnabled;
    syncToggleButtons();
  });
  btnVolToggle.addEventListener('click', () => {
    env.volumetricFog.enabled = !env.volumetricFog.enabled;
    syncToggleButtons();
  });
  btnVolDebug.addEventListener('click', () => {
    env.volumetricFog.debugView =
      env.volumetricFog.debugView === 'volumetric-only' ? 'final' : 'volumetric-only';
    syncToggleButtons();
  });
  btnSsrToggle.addEventListener('click', () => {
    env.ssr.enabled = !env.ssr.enabled;
    syncToggleButtons();
  });
  btnQuality.addEventListener('click', () => {
    qualityIdx = (qualityIdx + 1) % QUALITY_TIERS.length;
    const tier = QUALITY_TIERS[qualityIdx] ?? 'quality';
    const profile = QUALITY_PRESETS[tier];
    renderer.applyQualityProfile(profile);
    env.ssr.enabled = profile.ssrEnabled;
    syncToggleButtons();
  });

  btnBrushRune.addEventListener('click', () => {
    activeBrush = 'rune-circle';
    updateBrushButtons();
  });
  btnBrushScorch.addEventListener('click', () => {
    activeBrush = 'scorch';
    updateBrushButtons();
  });
  btnBrushCrack.addEventListener('click', () => {
    activeBrush = 'crack';
    updateBrushButtons();
  });
  btnBrushPuddle.addEventListener('click', () => {
    activeBrush = 'puddle';
    updateBrushButtons();
  });
  btnCamCycle.addEventListener('click', () => applyCameraPreset(presetIdx + 1));

  rangeAzimuth.addEventListener('input', () => {
    sunAzimuthDeg = Number(rangeAzimuth.value);
    applySunAngles();
  });
  rangeElevation.addEventListener('input', () => {
    sunElevationDeg = Number(rangeElevation.value);
    applySunAngles();
  });
  rangeDensity.addEventListener('input', () => {
    env.volumetricFog.density = Number(rangeDensity.value);
    valDensity.textContent = env.volumetricFog.density.toFixed(3);
  });
  rangeScatter.addEventListener('input', () => {
    env.volumetricFog.sunScattering = Number(rangeScatter.value);
    valScatter.textContent = env.volumetricFog.sunScattering.toFixed(2);
  });

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === '1') {
      activeBrush = 'rune-circle';
      updateBrushButtons();
    } else if (k === '2') {
      activeBrush = 'scorch';
      updateBrushButtons();
    } else if (k === '3') {
      activeBrush = 'crack';
      updateBrushButtons();
    } else if (k === '4') {
      activeBrush = 'puddle';
      updateBrushButtons();
    } else if (k === 'c') btnCsmToggle.click();
    else if (k === 'x') btnContactToggle.click();
    else if (k === 'v') btnVolToggle.click();
    else if (k === 'b') btnVolDebug.click();
    else if (k === 'r') btnSsrToggle.click();
    else if (k === 'q') applyCameraPreset(presetIdx + 1);
  });

  window.addEventListener('resize', () => engine.resizeViewport(measureViewport(canvas)));
  syncToggleButtons();
  updateBrushButtons();
  engine.start();
}

void bootstrap();
