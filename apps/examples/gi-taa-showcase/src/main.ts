import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { DEG_TO_RAD, Vector3, clamp } from '@ure/math';
import {
  type Material,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  createPointLight,
} from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { type GallerySceneData, buildCornellGalleryScene } from './gallery-scene';

interface CameraPreset {
  readonly label: string;
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
  readonly focusDist: number;
}

const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    label: '康奈尔画廊全景（左红右绿 SH 球谐溢色 + 16× TAA + 细金属栅格）',
    target: { x: -1.15, y: 2.35, z: -1.3 },
    yaw: 0.02,
    pitch: 0.04,
    distance: 11.8,
    focusDist: 10.6,
  },
  {
    label: '红/绿双侧间接色溢特写（观察纯白大理石球双面色光渐变）',
    target: { x: 0.0, y: 1.9, z: -1.1 },
    yaw: 0.16,
    pitch: 0.08,
    distance: 7.4,
    focusDist: 7.4,
  },
  {
    label: 'TAA 细金属栅格与旋转金环抗锯齿特写（按 T 对比开关 TAA）',
    target: { x: 0.0, y: 2.45, z: -4.8 },
    yaw: -0.22,
    pitch: 0.04,
    distance: 6.4,
    focusDist: 6.4,
  },
  {
    label: '光学景深（Bokeh DOF）微距焦点（前景滑动球清晰 · 背景柔和虚化）',
    target: { x: 0.0, y: 1.7, z: 1.1 },
    yaw: 0.28,
    pitch: 0.06,
    distance: 4.9,
    focusDist: 4.9,
  },
];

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
  const initialCanvas = getEl<HTMLCanvasElement>('viewport');
  const statFps = getEl<HTMLElement>('stat-fps');
  const statGi = getEl<HTMLElement>('stat-gi');
  const statTaa = getEl<HTMLElement>('stat-taa');
  const statGpu = getEl<HTMLElement>('stat-gpu');
  const statusLine = getEl<HTMLElement>('status-line');

  const btnGiToggle = getEl<HTMLButtonElement>('btn-gi-toggle');
  const btnProbesToggle = getEl<HTMLButtonElement>('btn-probes-toggle');
  const btnTaaToggle = getEl<HTMLButtonElement>('btn-taa-toggle');
  const btnMotionDebug = getEl<HTMLButtonElement>('btn-motion-debug');
  const btnDofToggle = getEl<HTMLButtonElement>('btn-dof-toggle');
  const btnOrbitToggle = getEl<HTMLButtonElement>('btn-orbit-toggle');

  const rangeGi = getEl<HTMLInputElement>('range-gi');
  const valGi = getEl<HTMLElement>('val-gi');
  const rangeSharpen = getEl<HTMLInputElement>('range-sharpen');
  const valSharpen = getEl<HTMLElement>('val-sharpen');
  const rangeFocus = getEl<HTMLInputElement>('range-focus');
  const valFocus = getEl<HTMLElement>('val-focus');
  const rangeTemp = getEl<HTMLInputElement>('range-temp');
  const rangeCa = getEl<HTMLInputElement>('range-ca');
  const valTemp = getEl<HTMLElement>('val-temp');
  const rangeAzimuth = getEl<HTMLInputElement>('range-azimuth');
  const valAzimuth = getEl<HTMLElement>('val-azimuth');

  const camBtns = [
    getEl<HTMLButtonElement>('btn-cam-0'),
    getEl<HTMLButtonElement>('btn-cam-1'),
    getEl<HTMLButtonElement>('btn-cam-2'),
    getEl<HTMLButtonElement>('btn-cam-3'),
  ];
  const btnCamCycle = getEl<HTMLButtonElement>('btn-cam-cycle');

  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  btnToggleHud.addEventListener('click', () => {
    hudTop.classList.toggle('collapsed');
    btnToggleHud.textContent = hudTop.classList.contains('collapsed') ? '+' : '−';
  });

  const initialVp = measureViewport(initialCanvas);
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

  const camera = new PerspectiveCamera({ fovY: 46 * DEG_TO_RAD, near: 0.15, far: 80 });
  let presetIdx = 0;
  let camYaw = CAMERA_PRESETS[0]?.yaw ?? 0;
  let camPitch = CAMERA_PRESETS[0]?.pitch ?? 0.05;
  let camDist = CAMERA_PRESETS[0]?.distance ?? 10.6;
  const camTarget = new Vector3(
    CAMERA_PRESETS[0]?.target.x ?? 0,
    CAMERA_PRESETS[0]?.target.y ?? 2.3,
    CAMERA_PRESETS[0]?.target.z ?? -1.4,
  );
  let autoOrbit = false;
  let probesVisible = false;
  let sunAzimuthDeg = 32;

  const materials = new Map<string, Material>();
  const submissions: RenderSubmissionItem[] = [];
  let gallery: GallerySceneData | null = null;
  let elapsed = 0;
  let lastDt = 0.016;
  let hudAccum = 0;

  engine
    .registerModule(new SceneModule())
    .registerModule(
      exampleBackend(
        initialCanvas,
        getEl('backend'),
        new URLSearchParams(location.search).get('backend') === 'webgpu',
      ),
    )
    .registerModule(new RendererModule())
    .registerModule(new DebugModule())
    .registerModule({
      name: 'gi-taa-showcase-app',
      requires: [SCENE_TOKEN, RENDERER_TOKEN, DEBUG_TOKEN, RENDER_BACKEND_TOKEN],
      initialize: (ctx) => {
        camera.setClipDepth(ctx.resolve(RENDER_BACKEND_TOKEN).clipDepth);
        const scene = ctx.resolve(SCENE_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        const env = renderer.environment;

        Object.assign(env.sun.color, { r: 1.0, g: 0.94, b: 0.84 });
        env.sun.intensity = 2.65;
        env.sun.castShadow = true;
        Object.assign(env.ambient.skyColor, { r: 0.48, g: 0.56, b: 0.68 });
        Object.assign(env.ambient.groundColor, { r: 0.18, g: 0.18, b: 0.2 });
        env.ambient.intensity = 0.34;
        env.ambient.iblIntensity = 0.65;
        env.sky.enabled = true;
        Object.assign(env.sky.zenithColor, { r: 0.14, g: 0.32, b: 0.68 });
        Object.assign(env.sky.horizonColor, { r: 0.72, g: 0.82, b: 0.96 });
        env.pointLights.length = 0;
        env.pointLights.push(
          createPointLight(
            { x: -6.1, y: 2.6, z: -1.2 },
            { r: 1.0, g: 0.26, b: 0.14, a: 1 },
            5.2,
            10.0,
          ),
          createPointLight(
            { x: 6.1, y: 2.6, z: -1.2 },
            { r: 0.12, g: 0.95, b: 0.78, a: 1 },
            5.2,
            10.0,
          ),
        );

        // Crisp Shadows + Contact Shadows
        env.shadows.enabled = true;
        env.shadows.technique = 'csm';
        env.shadows.cascadeCount = 3;
        env.shadows.resolution = 2048;
        env.shadows.csmMaxDistance = 28;
        env.shadows.bias = 0.0014;
        env.shadows.normalBias = 0.022;
        env.shadows.pcfEnabled = true;
        env.shadows.contactShadowsEnabled = true;
        env.shadows.contactShadowLength = 0.38;
        env.shadows.contactShadowIntensity = 0.55;

        // Subtle Polished Floor SSR
        env.ssr.enabled = true;
        env.ssr.halfResolution = false;
        env.ssr.intensity = 0.95;
        env.ssr.maxRoughness = 0.42;

        // Phase 3A: TAA (16x Halton + YCoCg Variance Clip + CAS)
        env.taa.enabled = true;
        env.taa.jitterScale = 1.0;
        env.taa.historyWeight = 0.88;
        env.taa.varianceGamma = 1.1;
        env.taa.sharpenStrength = 0.34;
        env.taa.jitterPeriod = 16;
        env.taa.debugView = 'final';

        // Phase 3C: Unified HDR Post-Processing + Cinematic Grading
        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'aces';
        env.postProcess.exposure = 1.0;
        env.postProcess.contrast = 1.04;
        env.postProcess.saturation = 1.08;
        env.postProcess.vignette = 0.2;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = 1.25;
        env.postProcess.bloomIntensity = 0.32;
        env.postProcess.fxaaEnabled = true;
        env.postProcess.chromaticAberration = 0.14;
        env.postProcess.filmGrain = 0.022;
        env.postProcess.temperature = 0.08;
        env.postProcess.tint = 0.0;
        env.postProcess.dofEnabled = false;
        env.postProcess.dofFocusDistance = 9.6;
        env.postProcess.dofFocusRange = 3.2;
        env.postProcess.dofMaxBlur = 7.5;

        // Phase 3B: Build Scene & Bake 108-Probe 3D L2 SH Irradiance Volume!
        gallery = buildCornellGalleryScene(scene, renderer, materials);
        env.gi.enabled = true;
        env.gi.intensity = 1.25;
        env.gi.specularOcclusion = 0.78;
        env.gi.volume = gallery.probeVolume;

        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const safeDt = Math.min(0.05, Math.max(0.001, dt));
        lastDt = safeDt;
        elapsed += safeDt;
        hudAccum += safeDt;
        if (autoOrbit) {
          camYaw += safeDt * 0.42;
        }
        gallery?.updateAnimatedObjects(safeDt, elapsed);
        const cosP = Math.cos(camPitch);
        camera.position.set(
          camTarget.x + Math.sin(camYaw) * cosP * camDist,
          camTarget.y + Math.sin(camPitch) * camDist,
          camTarget.z + Math.cos(camYaw) * cosP * camDist,
        );
        camera.lookAt(camTarget);
      },
      render: () => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        if (!gallery) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        const debug = engine.resolve(DEBUG_TOKEN);
        renderer.environment.postProcess.grainTime = elapsed;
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

        const stats = renderer.renderFrame(
          camera.getViewSnapshot(),
          engine.getViewport(),
          submissions,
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
          statGi.textContent = env.gi.enabled ? '6×3×6 SH · 108 探针' : '已关闭（平直环境光）';
          const taaTxt = !env.taa.enabled
            ? 'TAA 关 (FXAA)'
            : env.taa.debugView === 'motion-vectors'
              ? '运动向量视图'
              : 'TAA 16× · CAS';
          statTaa.textContent = `${taaTxt}${env.postProcess.dofEnabled ? ' · DOF' : ''}`;
          const gpuTxt = sum.avgGpuFrameMs !== null ? `${sum.avgGpuFrameMs.toFixed(2)}ms` : 'N/A';
          statGpu.textContent = `GPU ${gpuTxt} · ${stats.renderTargetSwitches} RT`;
        }
      },
      dispose: () => {},
    });

  await engine.initialize();
  const canvas = getEl<HTMLCanvasElement>('viewport');
  const renderer = engine.resolve(RENDERER_TOKEN);
  const env = renderer.environment;

  const applySunAndRebake = (): void => {
    const az = sunAzimuthDeg * DEG_TO_RAD;
    const el = 54 * DEG_TO_RAD;
    const cosEl = Math.cos(el);
    const sx = Math.sin(az) * cosEl;
    const sy = Math.sin(el);
    const sz = Math.cos(az) * cosEl * 0.45;
    const inv = 1 / Math.max(1e-5, Math.hypot(sx, sy, sz));
    Object.assign(env.sun.direction, { x: sx * inv, y: sy * inv, z: sz * inv });
    valAzimuth.textContent = `${sunAzimuthDeg}°`;
    gallery?.rebakeGi(renderer);
  };
  applySunAndRebake();

  const applyCameraPreset = (idx: number): void => {
    const p = CAMERA_PRESETS[idx % CAMERA_PRESETS.length];
    if (!p) return;
    presetIdx = idx % CAMERA_PRESETS.length;
    camYaw = p.yaw;
    camPitch = p.pitch;
    camDist = p.distance;
    camTarget.set(p.target.x, p.target.y, p.target.z);
    env.postProcess.dofFocusDistance = p.focusDist;
    rangeFocus.value = String(p.focusDist);
    valFocus.textContent = `${p.focusDist.toFixed(1)} m`;
    if (presetIdx === 3 && !env.postProcess.dofEnabled) {
      env.postProcess.dofEnabled = true;
      syncButtons();
    }
    statusLine.textContent = p.label;
    for (let i = 0; i < camBtns.length; i++) {
      camBtns[i]?.classList.toggle('active-cyan', i === presetIdx);
    }
  };

  const syncButtons = (): void => {
    btnGiToggle.classList.toggle('active-emerald', env.gi.enabled);
    btnGiToggle.innerHTML = `<kbd>G</kbd> 球谐 GI ${env.gi.enabled ? '开' : '关'}`;
    btnProbesToggle.classList.toggle('active-amber', probesVisible);
    btnTaaToggle.classList.toggle('active-cyan', env.taa.enabled);
    btnTaaToggle.innerHTML = `<kbd>T</kbd> TAA ${env.taa.enabled ? '开' : '关'}`;
    btnMotionDebug.classList.toggle('active-violet', env.taa.debugView === 'motion-vectors');
    btnDofToggle.classList.toggle('active-amber', Boolean(env.postProcess.dofEnabled));
    btnOrbitToggle.classList.toggle('active-violet', autoOrbit);
  };

  btnGiToggle.addEventListener('click', () => {
    env.gi.enabled = !env.gi.enabled;
    statusLine.textContent = env.gi.enabled
      ? '已开启 108 探针 L2 球谐 GI（观察左红右绿墙面间接溢色与室内天空遮蔽）。'
      : '已关闭 GI，回退至单半球平直环境光（对比溢色与暗角立体感）。';
    syncButtons();
  });
  btnProbesToggle.addEventListener('click', () => {
    probesVisible = !probesVisible;
    gallery?.setProbeVisualsVisible(probesVisible);
    syncButtons();
  });
  btnTaaToggle.addEventListener('click', () => {
    env.taa.enabled = !env.taa.enabled;
    syncButtons();
  });
  btnMotionDebug.addEventListener('click', () => {
    env.taa.enabled = true;
    env.taa.debugView = env.taa.debugView === 'motion-vectors' ? 'final' : 'motion-vectors';
    if (env.taa.debugView === 'motion-vectors') autoOrbit = true;
    syncButtons();
  });
  btnDofToggle.addEventListener('click', () => {
    env.postProcess.dofEnabled = !env.postProcess.dofEnabled;
    syncButtons();
  });
  btnOrbitToggle.addEventListener('click', () => {
    autoOrbit = !autoOrbit;
    syncButtons();
  });

  rangeGi.addEventListener('input', () => {
    env.gi.intensity = Number(rangeGi.value);
    valGi.textContent = env.gi.intensity.toFixed(2);
  });
  rangeSharpen.addEventListener('input', () => {
    env.taa.sharpenStrength = Number(rangeSharpen.value);
    valSharpen.textContent = env.taa.sharpenStrength.toFixed(2);
  });
  rangeFocus.addEventListener('input', () => {
    env.postProcess.dofFocusDistance = Number(rangeFocus.value);
    valFocus.textContent = `${env.postProcess.dofFocusDistance.toFixed(1)} m`;
  });
  const syncTempCa = (): void => {
    env.postProcess.temperature = Number(rangeTemp.value);
    env.postProcess.chromaticAberration = Number(rangeCa.value);
    valTemp.textContent = `${env.postProcess.temperature.toFixed(2)} · ${env.postProcess.chromaticAberration.toFixed(2)}`;
  };
  rangeTemp.addEventListener('input', syncTempCa);
  rangeCa.addEventListener('input', syncTempCa);
  rangeAzimuth.addEventListener('input', () => {
    sunAzimuthDeg = Number(rangeAzimuth.value);
    applySunAndRebake();
  });

  for (let i = 0; i < camBtns.length; i++) {
    camBtns[i]?.addEventListener('click', () => applyCameraPreset(i));
  }
  btnCamCycle.addEventListener('click', () => applyCameraPreset(presetIdx + 1));

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    autoOrbit = false;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    syncButtons();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    camYaw -= (e.clientX - lastX) * 0.0055;
    camPitch = clamp(camPitch + (e.clientY - lastY) * 0.0045, -0.18, 0.85);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  canvas.addEventListener('pointerup', () => {
    dragging = false;
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camDist = clamp(camDist * (1 + e.deltaY * 0.001), 3.4, 18);
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'g') btnGiToggle.click();
    else if (k === 'p') btnProbesToggle.click();
    else if (k === 't') btnTaaToggle.click();
    else if (k === 'm') btnMotionDebug.click();
    else if (k === 'd') btnDofToggle.click();
    else if (k === 'o') btnOrbitToggle.click();
    else if (k === '1') applyCameraPreset(0);
    else if (k === '2') applyCameraPreset(1);
    else if (k === '3') applyCameraPreset(2);
    else if (k === '4') applyCameraPreset(3);
    else if (k === 'q') applyCameraPreset(presetIdx + 1);
  });

  window.addEventListener('resize', () => engine.resizeViewport(measureViewport(canvas)));
  syncButtons();
  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
