import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEG_TO_RAD, Vector3, clamp } from '@ure/math';
import {
  type Material,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  type SsrDebugView,
  createPointLight,
} from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { type SsrCourtyardData, buildSsrCourtyardScene } from './courtyard-scene';

interface CameraPreset {
  readonly label: string;
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
}

const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    label: '全展厅全景（黑曜石 + 金属梯度 + 雨后积水 + 水池）',
    target: { x: -0.4, y: 1.25, z: -1.2 },
    yaw: -0.04,
    pitch: 0.18,
    distance: 14.2,
  },
  {
    label: '左侧金属粗糙度梯度特写（R = 0.05 → 0.46 模糊对比）',
    target: { x: -6.45, y: 1.15, z: -2.0 },
    yaw: 0.08,
    pitch: 0.19,
    distance: 9.2,
  },
  {
    label: '右侧雨后湿润石砖积水特写（干湿反射对比）',
    target: { x: 6.45, y: 1.15, z: -1.6 },
    yaw: -0.18,
    pitch: 0.2,
    distance: 9.2,
  },
  {
    label: '低角度掠射 Fresnel 与水面波浪倒影特写',
    target: { x: 0.0, y: 1.1, z: -2.4 },
    yaw: -0.14,
    pitch: 0.11,
    distance: 9.6,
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
  const statMode = getEl<HTMLElement>('stat-mode');
  const statView = getEl<HTMLElement>('stat-view');
  const statTemporal = getEl<HTMLElement>('stat-temporal');
  const statusLine = getEl<HTMLElement>('status-line');

  const btnSsrToggle = getEl<HTMLButtonElement>('btn-ssr-toggle');
  const btnHiZToggle = getEl<HTMLButtonElement>('btn-hiz-toggle');
  const btnTempToggle = getEl<HTMLButtonElement>('btn-temp-toggle');

  const btnViewFinal = getEl<HTMLButtonElement>('btn-view-final');
  const btnViewSsr = getEl<HTMLButtonElement>('btn-view-ssr');
  const btnViewHiZ = getEl<HTMLButtonElement>('btn-view-hiz');
  const btnViewSurf = getEl<HTMLButtonElement>('btn-view-surf');
  const btnCamCycle = getEl<HTMLButtonElement>('btn-cam-cycle');

  const rangeIntensity = getEl<HTMLInputElement>('range-intensity');
  const valIntensity = getEl<HTMLElement>('val-intensity');
  const rangeRoughness = getEl<HTMLInputElement>('range-roughness');
  const valRoughness = getEl<HTMLElement>('val-roughness');
  const rangeWetness = getEl<HTMLInputElement>('range-wetness');
  const valWetness = getEl<HTMLElement>('val-wetness');
  const rangeEdge = getEl<HTMLInputElement>('range-edge');
  const valEdge = getEl<HTMLElement>('val-edge');
  const rangeTemporal = getEl<HTMLInputElement>('range-temporal');
  const valTemporal = getEl<HTMLElement>('val-temporal');

  const frameDriver = new ScheduledFrameDriver(
    (cb) => window.requestAnimationFrame(cb),
    (id) => window.cancelAnimationFrame(id),
  );
  const initialVp = measureViewport(initialCanvas);

  const engine = new Engine({
    config: {
      logLevel: LogLevel.Warn,
      qualityTier: initialVp.logicalWidth < 768 ? 'balanced' : 'quality',
      initialViewport: initialVp,
    },
    frameDriver,
  });

  const camera = new PerspectiveCamera({
    fovY: 48 * DEG_TO_RAD,
    near: 0.15,
    far: 120,
  });

  const initialPreset = CAMERA_PRESETS[0];
  const camTarget = new Vector3(
    initialPreset?.target.x ?? 0,
    initialPreset?.target.y ?? 1.25,
    initialPreset?.target.z ?? -0.9,
  );
  const desiredTarget = camTarget.clone();
  let camYaw = initialPreset?.yaw ?? 0.04;
  let camPitch = initialPreset?.pitch ?? 0.24;
  let camDist = initialPreset?.distance ?? 13.8;
  let desiredYaw = camYaw;
  let desiredPitch = camPitch;
  let desiredDist = camDist;
  let camPresetIndex = 0;

  const materials = new Map<string, Material>();
  const renderItems: RenderSubmissionItem[] = [];
  let courtyard: SsrCourtyardData | null = null;
  let savedTemporalBlend = 0.84;

  let simTime = 0;
  let fpsSmooth = 60;
  let frameMsSmooth = 16.6;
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
    .registerModule({
      name: 'ssr-showcase-app',
      requires: [SCENE_TOKEN, RENDERER_TOKEN, RENDER_BACKEND_TOKEN],
      initialize: (ctx) => {
        const scene = ctx.resolve(SCENE_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        camera.setClipDepth(ctx.resolve(RENDER_BACKEND_TOKEN).clipDepth);

        // Moody cyberpunk twilight sky so HDR neon reflections shine vividly
        renderer.environment.sky.enabled = true;
        Object.assign(renderer.environment.sky.zenithColor, { r: 0.015, g: 0.03, b: 0.095 });
        Object.assign(renderer.environment.sky.horizonColor, { r: 0.06, g: 0.11, b: 0.24 });
        renderer.environment.sky.sunDiscSize = 0.028;
        renderer.environment.sky.sunHaloIntensity = 0.32;

        Object.assign(renderer.environment.sun.direction, { x: -0.35, y: 0.55, z: -0.75 });
        Object.assign(renderer.environment.sun.color, { r: 0.72, g: 0.84, b: 1.0 });
        renderer.environment.sun.intensity = 1.15;

        Object.assign(renderer.environment.ambient.skyColor, { r: 0.18, g: 0.28, b: 0.48 });
        Object.assign(renderer.environment.ambient.groundColor, { r: 0.05, g: 0.07, b: 0.12 });
        renderer.environment.ambient.intensity = 0.48;
        renderer.environment.ambient.iblIntensity = 0.55;

        renderer.environment.pointLights.length = 0;
        renderer.environment.pointLights.push(
          createPointLight(
            { x: 0.0, y: 3.6, z: -4.2 },
            { r: 0.2, g: 0.85, b: 1.0, a: 1 },
            14.0,
            18.0,
          ),
          createPointLight(
            { x: -6.4, y: 3.4, z: -3.2 },
            { r: 1.0, g: 0.24, b: 0.68, a: 1 },
            13.0,
            16.0,
          ),
          createPointLight(
            { x: 6.8, y: 3.6, z: -1.2 },
            { r: 1.0, g: 0.64, b: 0.18, a: 1 },
            14.0,
            17.0,
          ),
          createPointLight(
            { x: 0.0, y: 2.8, z: 3.6 },
            { r: 0.42, g: 0.72, b: 1.0, a: 1 },
            8.5,
            14.0,
          ),
        );

        renderer.environment.shadows.enabled = true;
        renderer.environment.shadows.orthoExtent = 16;
        renderer.environment.shadows.far = 42;
        renderer.environment.shadows.pcfEnabled = true;

        renderer.environment.postProcess.enabled = true;
        renderer.environment.postProcess.toneMapping = 'aces';
        renderer.environment.postProcess.exposure = 1.08;
        renderer.environment.postProcess.bloomEnabled = true;
        renderer.environment.postProcess.bloomThreshold = 1.15;
        renderer.environment.postProcess.bloomIntensity = 0.58;
        renderer.environment.postProcess.fxaaEnabled = true;

        renderer.environment.refraction.enabled = true;
        renderer.environment.refraction.quality = 'full';

        // Enable Hi-Z Accelerated Temporal SSR!
        renderer.environment.gtao.enabled =
          new URLSearchParams(location.search).get('gtao') === '1';
        renderer.environment.ssr.enabled = true;
        renderer.environment.ssr.halfResolution = initialVp.logicalWidth < 768;
        renderer.environment.ssr.hiZEnabled = true;
        renderer.environment.ssr.maxSteps = 48;
        renderer.environment.ssr.maxDistance = 38;
        renderer.environment.ssr.thickness = 0.45;
        renderer.environment.ssr.maxRoughness = 0.68;
        renderer.environment.ssr.intensity = 1.15;
        renderer.environment.ssr.edgeFade = 0.15;
        renderer.environment.ssr.blurRadius = 6.8;
        renderer.environment.ssr.temporalBlend = 0.84;
        renderer.environment.ssr.debugView = 'final';

        courtyard = buildSsrCourtyardScene(scene, renderer, materials);

        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const safeDt = Math.min(0.05, Math.max(0, dt));
        simTime += safeDt;

        const lerpAlpha = 1 - Math.exp(-safeDt * 7.5);
        camTarget.lerp(desiredTarget, lerpAlpha);
        camYaw += (desiredYaw - camYaw) * lerpAlpha;
        camPitch += (desiredPitch - camPitch) * lerpAlpha;
        camDist += (desiredDist - camDist) * lerpAlpha;

        const cosP = Math.cos(camPitch);
        camera.position.set(
          camTarget.x + Math.sin(camYaw) * cosP * camDist,
          camTarget.y + Math.sin(camPitch) * camDist,
          camTarget.z + Math.cos(camYaw) * cosP * camDist,
        );
        camera.lookAt(camTarget);

        courtyard?.updateAnimatedObjects(safeDt, simTime);

        hudAccum += safeDt;
        const invDt = Math.max(1e-4, safeDt);
        fpsSmooth = fpsSmooth * 0.9 + (1 / invDt) * 0.1;
        frameMsSmooth = frameMsSmooth * 0.9 + invDt * 1000 * 0.1;
        if (hudAccum >= 0.12) {
          hudAccum = 0;
          statFps.textContent = `${Math.round(fpsSmooth)} (${frameMsSmooth.toFixed(1)}ms)`;
        }
      },
      render: () => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        scene.updateWorldMatrices();

        const camView = camera.getViewSnapshot();
        renderItems.length = 0;
        scene.root.traverse((node: SceneNode) => {
          if (!node.activeInHierarchy || !node.visibleInHierarchy || !node.renderable) return;
          const r = node.renderable;
          const meshHandle = renderer.getMeshHandle(r.meshId);
          const material = materials.get(r.materialId);
          if (!meshHandle || !material) return;
          renderItems.push({
            mesh: meshHandle,
            material,
            worldMatrix: node.worldMatrix,
            worldBounds: node.worldBounds.isEmpty() ? undefined : node.worldBounds,
            layerMask: node.layerMask,
            castShadow: r.castShadow,
          });
        });

        renderer.renderFrame(camView, engine.getViewport(), renderItems);
      },
      dispose: () => {},
    });

  await engine.initialize();
  const canvas = getEl<HTMLCanvasElement>('viewport');

  const renderer = engine.resolve(RENDERER_TOKEN);
  const ssr = renderer.environment.ssr;

  const syncHudState = (): void => {
    btnSsrToggle.classList.toggle('active-cyan', ssr.enabled);
    btnSsrToggle.innerHTML = `<kbd>S</kbd> SSR ${ssr.enabled ? '开' : '关'}`;
    btnHiZToggle.classList.toggle('active-cyan', ssr.hiZEnabled);
    btnHiZToggle.innerHTML = `<kbd>H</kbd> Hi-Z ${ssr.hiZEnabled ? '开' : '关'}`;
    const tempOn = ssr.temporalBlend > 0.01;
    btnTempToggle.classList.toggle('active-violet', tempOn);

    statMode.textContent = !ssr.enabled
      ? '已关闭'
      : `${ssr.hiZEnabled ? 'Hi-Z' : '线性步进'} · ${ssr.halfResolution ? '半分辨率' : '全分辨率'}`;
    statTemporal.textContent = tempOn
      ? `${Math.round(ssr.temporalBlend * 100)}% AABB`
      : '关闭（单帧）';

    const viewNames: Readonly<Record<SsrDebugView, string>> = {
      final: '最终合成',
      'ssr-only': '仅 SSR 反射',
      'hiz-depth': 'Hi-Z 金字塔',
      'normals-roughness': '法线/粗糙度',
    };
    statView.textContent = viewNames[ssr.debugView];
    btnViewFinal.classList.toggle('active-cyan', ssr.debugView === 'final');
    btnViewSsr.classList.toggle('active-cyan', ssr.debugView === 'ssr-only');
    btnViewHiZ.classList.toggle('active-violet', ssr.debugView === 'hiz-depth');
    btnViewSurf.classList.toggle('active-violet', ssr.debugView === 'normals-roughness');
  };

  const setDebugView = (view: SsrDebugView): void => {
    ssr.debugView = view;
    if (!ssr.enabled && view !== 'final') ssr.enabled = true;
    syncHudState();
    const tips: Readonly<Record<SsrDebugView, string>> = {
      final: '左：金属粗糙度梯度（0.05→0.46）；中：黑曜石镜面 + 水池；右：雨后湿润石砖积水。',
      'ssr-only': '🔍 仅显示经过粗糙度双边模糊与历史帧时域稳态后的纯屏幕空间反射缓冲。',
      'hiz-depth':
        '🔺 Hi-Z 保守最小深度金字塔实时四宫格（左上 Mip0 · 右上 Mip1 · 左下 Mip2 · 右下 Mip3）。',
      'normals-roughness':
        '🧭 左半屏为八面体世界法线缓冲，右半屏为平滑度（绿）与反射遮罩（品红）。',
    };
    statusLine.textContent = tips[view];
  };

  const applyCameraPreset = (idx: number): void => {
    const preset = CAMERA_PRESETS[idx % CAMERA_PRESETS.length];
    if (!preset) return;
    camPresetIndex = idx % CAMERA_PRESETS.length;
    desiredTarget.set(preset.target.x, preset.target.y, preset.target.z);
    desiredYaw = preset.yaw;
    desiredPitch = preset.pitch;
    desiredDist = preset.distance;
    statusLine.textContent = `🎥 视角 ${camPresetIndex + 1}/${CAMERA_PRESETS.length}：${preset.label}`;
  };

  const toggleSsr = (): void => {
    ssr.enabled = !ssr.enabled;
    syncHudState();
    statusLine.textContent = ssr.enabled
      ? '✨ 已开启 Hi-Z Temporal SSR：黑曜石、金属、雨后积水与水面实时反射生效。'
      : '🚫 已关闭 SSR：仅保留基础 PBR 解析 IBL 与直接光照（方便前后对比）。';
  };

  const toggleHiZ = (): void => {
    ssr.hiZEnabled = !ssr.hiZEnabled;
    syncHudState();
    statusLine.textContent = ssr.hiZEnabled
      ? '⚡ Hi-Z 保守深度金字塔加速步进已开启：大跨度空白区域快速跃迁 + 5 步二分精炼。'
      : '📏 已切换为逐像素线性屏幕空间步进对照模式。';
  };

  const toggleTemporal = (): void => {
    if (ssr.temporalBlend > 0.01) {
      savedTemporalBlend = ssr.temporalBlend;
      ssr.temporalBlend = 0;
    } else {
      ssr.temporalBlend = savedTemporalBlend;
    }
    rangeTemporal.value = ssr.temporalBlend.toFixed(2);
    valTemporal.textContent = ssr.temporalBlend.toFixed(2);
    syncHudState();
  };

  // Pointer orbit & wheel zoom
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    desiredYaw -= dx * 0.0055;
    desiredPitch = clamp(desiredPitch + dy * 0.0045, 0.05, 1.15);
  });
  canvas.addEventListener('pointerup', () => {
    dragging = false;
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      desiredDist = clamp(desiredDist * (e.deltaY > 0 ? 1.08 : 0.92), 4.2, 26);
    },
    { passive: false },
  );

  // HUD controls
  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  btnToggleHud.addEventListener('click', () => {
    const collapsed = hudTop.classList.toggle('collapsed');
    btnToggleHud.textContent = collapsed ? '+' : '−';
  });

  btnSsrToggle.addEventListener('click', toggleSsr);
  btnHiZToggle.addEventListener('click', toggleHiZ);
  btnTempToggle.addEventListener('click', toggleTemporal);

  btnViewFinal.addEventListener('click', () => setDebugView('final'));
  btnViewSsr.addEventListener('click', () => setDebugView('ssr-only'));
  btnViewHiZ.addEventListener('click', () => setDebugView('hiz-depth'));
  btnViewSurf.addEventListener('click', () => setDebugView('normals-roughness'));
  btnCamCycle.addEventListener('click', () => applyCameraPreset(camPresetIndex + 1));

  rangeIntensity.addEventListener('input', () => {
    const v = Number(rangeIntensity.value);
    ssr.intensity = v;
    valIntensity.textContent = v.toFixed(2);
  });
  rangeRoughness.addEventListener('input', () => {
    const v = Number(rangeRoughness.value);
    ssr.maxRoughness = v;
    valRoughness.textContent = v.toFixed(2);
  });
  rangeWetness.addEventListener('input', () => {
    const v = Number(rangeWetness.value);
    if (courtyard) courtyard.wetPlazaMaterial.wetness = v;
    valWetness.textContent = v.toFixed(2);
  });
  rangeEdge.addEventListener('input', () => {
    const v = Number(rangeEdge.value);
    ssr.edgeFade = v;
    valEdge.textContent = v.toFixed(2);
  });
  rangeTemporal.addEventListener('input', () => {
    const v = Number(rangeTemporal.value);
    ssr.temporalBlend = v;
    if (v > 0.01) savedTemporalBlend = v;
    valTemporal.textContent = v.toFixed(2);
    syncHudState();
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Digit1') setDebugView('final');
    else if (e.code === 'Digit2') setDebugView('ssr-only');
    else if (e.code === 'Digit3') setDebugView('hiz-depth');
    else if (e.code === 'Digit4') setDebugView('normals-roughness');
    else if (e.code === 'KeyS') toggleSsr();
    else if (e.code === 'KeyH') toggleHiZ();
    else if (e.code === 'KeyT') toggleTemporal();
    else if (e.code === 'KeyQ') applyCameraPreset(camPresetIndex + 1);
  });

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(canvas));
  });

  syncHudState();
  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
