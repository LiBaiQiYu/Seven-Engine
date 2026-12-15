import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { WindField } from '@ure/dynamics';
import { INPUT_TOKEN, InputModule, bindDomInput } from '@ure/input';
import { DEG_TO_RAD, Ray, Vector3, clamp } from '@ure/math';
import {
  type Material,
  type GrassBatch,
  MAX_WIND_IMPULSES,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  bakeIrradianceVolume,
  createIrradianceVolume,
} from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { VFX_TOKEN, VfxModule, createShockwaveNovaRecipe } from '@ure/vfx';
import { type MeadowSceneData, buildMeadowScene } from './meadow-scene';

interface CameraPreset {
  readonly label: string;
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
}

const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    label: '风场全景（实例化草叶 · 3 块 PBD 物理布料 · 4 棵三层级风动树木）',
    target: { x: 0.1, y: 2.4, z: -1.1 },
    yaw: -0.02,
    pitch: 0.16,
    distance: 16.4,
  },
  {
    label: '交互踏草特写（镜头自动跟随金铜球，展示实时分浪与弹性草迹回弹）',
    target: { x: 2.2, y: 1.0, z: 1.6 },
    yaw: 0.14,
    pitch: 0.26,
    distance: 6.4,
  },
  {
    label: 'PBD 物理布料特写（气动风阻波浪 + 球体实时碰撞 + 丝绸 SSS 透光）',
    target: { x: -0.1, y: 2.85, z: -0.5 },
    yaw: -0.1,
    pitch: 0.1,
    distance: 8.6,
  },
  {
    label: '动态树木逆光特写（主干/枝干/叶颤三层级风动 + 同步摇曳 CSM 阴影）',
    target: { x: 5.6, y: 3.3, z: -3.0 },
    yaw: 0.22,
    pitch: 0.1,
    distance: 11.4,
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
  const statGrass = getEl<HTMLElement>('stat-grass');
  const statCloth = getEl<HTMLElement>('stat-cloth');
  const statGpu = getEl<HTMLElement>('stat-gpu');
  const statusLine = getEl<HTMLElement>('status-line');

  const btnStorm = getEl<HTMLButtonElement>('btn-storm');
  const btnPatrol = getEl<HTMLButtonElement>('btn-patrol');
  const btnClouds = getEl<HTMLButtonElement>('btn-clouds');
  const btnGust = getEl<HTMLButtonElement>('btn-gust');
  const camButtons = [
    getEl<HTMLButtonElement>('btn-cam-0'),
    getEl<HTMLButtonElement>('btn-cam-1'),
    getEl<HTMLButtonElement>('btn-cam-2'),
    getEl<HTMLButtonElement>('btn-cam-3'),
  ];

  const rangeWindSpeed = getEl<HTMLInputElement>('range-wind-speed');
  const valWindSpeed = getEl<HTMLElement>('val-wind-speed');
  const rangeWindDir = getEl<HTMLInputElement>('range-wind-dir');
  const valWindDir = getEl<HTMLElement>('val-wind-dir');
  const rangeStiff = getEl<HTMLInputElement>('range-stiff');
  const valStiff = getEl<HTMLElement>('val-stiff');
  const rangeSun = getEl<HTMLInputElement>('range-sun');
  const valSun = getEl<HTMLElement>('val-sun');

  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  btnToggleHud.addEventListener('click', () => {
    hudTop.classList.toggle('collapsed');
    btnToggleHud.textContent = hudTop.classList.contains('collapsed') ? '+' : '−';
  });

  const initialVp = measureViewport(initialCanvas);
  const isCompact = initialVp.logicalWidth < 768;
  const grassBladeCount = isCompact ? 11000 : 20000;

  const engine = new Engine({
    config: {
      logLevel: LogLevel.Warn,
      qualityTier: isCompact ? 'balanced' : 'quality',
      initialViewport: initialVp,
    },
    frameDriver: new ScheduledFrameDriver(
      (cb) => window.requestAnimationFrame(cb),
      (id) => window.cancelAnimationFrame(id),
    ),
  });

  const camera = new PerspectiveCamera({ fovY: 47 * DEG_TO_RAD, near: 0.2, far: 160 });
  let presetIdx = 0;
  let camYaw = CAMERA_PRESETS[0]?.yaw ?? -0.05;
  let camPitch = CAMERA_PRESETS[0]?.pitch ?? 0.17;
  let camDist = CAMERA_PRESETS[0]?.distance ?? 14.4;
  const camTarget = new Vector3(
    CAMERA_PRESETS[0]?.target.x ?? 0.4,
    CAMERA_PRESETS[0]?.target.y ?? 2.1,
    CAMERA_PRESETS[0]?.target.z ?? -0.9,
  );

  const wind = new WindField({
    direction: { x: Math.cos(32 * DEG_TO_RAD), y: 0, z: Math.sin(32 * DEG_TO_RAD) },
    speed: 5.2,
    gustStrength: 0.72,
    gustFrequency: 0.72,
    turbulence: 0.52,
  });

  const giVolume = createIrradianceVolume({
    id: 'meadow:sh-gi',
    boundsMin: { x: -16, y: 0.2, z: -14 },
    boundsMax: { x: 16, y: 7.5, z: 14 },
    gridX: 6,
    gridY: 2,
    gridZ: 6,
  });

  const gustVfxRecipe = createShockwaveNovaRecipe({
    id: 'meadow.vfx.wind-gust',
    color: { r: 0.78, g: 0.96, b: 0.88, a: 1 },
    maxRadius: 7.2,
  });

  const materials = new Map<string, Material>();
  const submissions: RenderSubmissionItem[] = [];
  const fixedItems: RenderSubmissionItem[] = [];
  const grassBatches: GrassBatch[] = [];
  const impulses = Array.from({ length: MAX_WIND_IMPULSES }, () => ({
    x: 0,
    y: 0,
    z: 0,
    radius: 0,
    strength: 0,
    progress: 0,
  }));
  let unbindInput: (() => void) | undefined;
  const pickRay = new Ray();
  let meadow: MeadowSceneData | null = null;
  let stormMode = false;
  let autoPatrol = true;
  let manualTarget: { x: number; z: number } | null = null;
  let elapsed = 0;
  let lastDt = 0.016;
  let hudAccum = 0;

  const updateSunAndGi = (elevDeg: number): void => {
    const renderer = engine.resolve(RENDERER_TOKEN);
    const env = renderer.environment;
    const az = -132 * DEG_TO_RAD; // Golden-hour backlit sun behind the trees so SSS grass & leaves glow!
    const el = elevDeg * DEG_TO_RAD;
    const cosE = Math.cos(el);
    Object.assign(env.sun.direction, {
      x: Math.cos(az) * cosE,
      y: Math.sin(el),
      z: Math.sin(az) * cosE,
    });
    valSun.textContent = `${Math.round(elevDeg)}°`;

    bakeIrradianceVolume(giVolume, {
      sunDirection: env.sun.direction,
      sunColor: env.sun.color,
      sunIntensity: env.sun.intensity * 0.7,
      skyColor: env.ambient.skyColor,
      groundColor: env.ambient.groundColor,
      ambientIntensity: env.ambient.intensity * 0.65,
      bounceSurfaces: [
        {
          position: { x: 0, y: 0.3, z: 0 },
          normal: { x: 0, y: 1, z: 0 },
          albedo: { r: 0.26, g: 0.56, b: 0.18, a: 1 },
          radius: 16,
          strength: 1.0,
          sunCoupled: true,
        },
        {
          position: { x: -5.4, y: 4.0, z: -3.5 },
          normal: { x: 0.6, y: -0.6, z: 0.5 },
          albedo: { r: 0.96, g: 0.58, b: 0.7, a: 1 },
          radius: 9,
          strength: 0.85,
          sunCoupled: true,
        },
      ],
    });
  };

  engine
    .registerModule(new SceneModule('WindMeadowScene'))
    .registerModule(new InputModule())
    .registerModule(
      exampleBackend(
        initialCanvas,
        getEl('backend'),
        new URLSearchParams(location.search).get('backend') === 'webgpu',
      ),
    )
    .registerModule(new RendererModule())
    .registerModule(new VfxModule())
    .registerModule(new DebugModule())
    .registerModule({
      name: 'nature-meadow-loop',
      requires: [
        SCENE_TOKEN,
        INPUT_TOKEN,
        RENDERER_TOKEN,
        VFX_TOKEN,
        DEBUG_TOKEN,
        RENDER_BACKEND_TOKEN,
      ],
      initialize: (ctx) => {
        const scene = ctx.resolve(SCENE_TOKEN);
        const input = ctx.resolve(INPUT_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        camera.setClipDepth(ctx.resolve(RENDER_BACKEND_TOKEN).clipDepth);
        unbindInput = bindDomInput(getEl<HTMLCanvasElement>('viewport'), window, input);

        const env = renderer.environment;
        Object.assign(env.sun.color, { r: 1.0, g: 0.91, b: 0.74 });
        env.sun.intensity = 2.85;
        env.sun.castShadow = true;

        Object.assign(env.ambient.skyColor, { r: 0.42, g: 0.64, b: 0.94 });
        Object.assign(env.ambient.groundColor, { r: 0.14, g: 0.22, b: 0.12 });
        env.ambient.intensity = 0.42;
        env.ambient.iblIntensity = 0.68;

        // Cerulean golden-hour sky + sculpted volumetric cumulus clouds + gliding meadow cloud shadows!
        env.sky.enabled = true;
        Object.assign(env.sky.zenithColor, { r: 0.05, g: 0.18, b: 0.54 });
        Object.assign(env.sky.horizonColor, { r: 0.44, g: 0.64, b: 0.88 });
        Object.assign(env.sky.groundColor, { r: 0.14, g: 0.2, b: 0.12 });
        env.sky.sunDiscSize = 0.032;
        env.sky.sunHaloIntensity = 0.88;
        env.sky.cloudsEnabled = true;
        env.sky.cloudCoverage = 0.56;
        env.sky.cloudDensity = 1.18;
        env.sky.cloudSpeed = 0.48;
        env.sky.cloudShadowStrength = 0.3;

        env.shadows.enabled = true;
        env.shadows.technique = 'csm';
        env.shadows.cascadeCount = isCompact ? 2 : 3;
        env.shadows.resolution = isCompact ? 1024 : 2048;
        env.shadows.csmMaxDistance = 52;
        env.shadows.bias = 0.0012;
        env.shadows.normalBias = 0.044;
        env.shadows.contactShadowsEnabled = true;
        env.shadows.contactShadowLength = 0.36;
        env.shadows.contactShadowIntensity = 0.42;

        env.gi.enabled = true;
        env.gi.volume = giVolume;
        env.gi.intensity = 0.88;

        env.wind.enabled = true;
        env.volumetricFog.enabled = true;
        env.volumetricFog.density = 0.0014;
        env.volumetricFog.sunScattering = 0.34;
        env.volumetricFog.steps = isCompact ? 10 : 14;

        env.taa.enabled = true;
        env.taa.sharpenStrength = 0.34;

        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'aces';
        env.postProcess.exposure = 1.02;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = 1.2;
        env.postProcess.bloomIntensity = 0.3;
        env.postProcess.temperature = 0.06;
        env.postProcess.saturation = 1.08;
        env.postProcess.vignette = 0.14;
        env.postProcess.fxaaEnabled = true;

        meadow = buildMeadowScene(scene, renderer, materials, grassBladeCount);
        grassBatches.push(meadow.grassBatch);
        // The meadow's node set is fixed. World matrices and cloth buffers update in place.
        scene.root.traverse((node: SceneNode) => {
          if (!node.activeInHierarchy || !node.visibleInHierarchy || !node.renderable) return;
          const mesh = renderer.getMeshHandle(node.renderable.meshId);
          const mat = materials.get(node.renderable.materialId);
          if (!mesh || !mat) return;
          fixedItems.push({
            mesh,
            material: mat,
            worldMatrix: node.worldMatrix,
            castShadow: node.renderable.castShadow,
          });
        });

        for (const cloth of meadow.cloths) {
          fixedItems.push({
            mesh: cloth.meshHandle,
            material: cloth.material,
            worldMatrix: cloth.worldMatrix,
            castShadow: true,
          });
        }

        statCloth.textContent = `${meadow.cloths.length} 块布料 · ${meadow.treeCount} 棵树`;

        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        if (!meadow) return;
        const safeDt = Math.min(0.04, Math.max(0.001, dt));
        lastDt = safeDt;
        elapsed += safeDt;
        hudAccum += safeDt;

        const input = engine.resolve(INPUT_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        wind.update(safeDt);

        // Sync unified WindField -> RenderEnvironment.wind (for GPU Grass & Dynamic Trees!)
        const ew = renderer.environment.wind;
        ew.enabled = true;
        ew.direction.x = wind.direction.x;
        ew.direction.y = wind.direction.y;
        ew.direction.z = wind.direction.z;
        ew.speed = wind.speed;
        ew.gustStrength = wind.gustStrength;
        ew.gustFrequency = wind.gustFrequency;
        ew.turbulence = wind.turbulence;
        ew.time = wind.time;
        ew.impulses.length = 0;
        for (let i = 0; i < MAX_WIND_IMPULSES; i++) {
          const imp = wind.activeImpulses[i],
            slot = impulses[i];
          if (!imp || !slot) break;
          slot.x = imp.position.x;
          slot.y = imp.position.y;
          slot.z = imp.position.z;
          slot.radius = imp.radius;
          slot.strength = imp.strength;
          slot.progress = clamp(imp.age / imp.duration, 0, 1);
          ew.impulses.push(slot);
        }
        renderer.environment.sky.cloudTime = (renderer.environment.sky.cloudTime ?? 0) + safeDt;

        // Drive Interactive Brass Sphere: WASD manual control, click-to-move, or graceful figure-8 patrol through grass & banner!
        const moveX =
          (input.isKeyDown('KeyD') || input.isKeyDown('ArrowRight') ? 1 : 0) -
          (input.isKeyDown('KeyA') || input.isKeyDown('ArrowLeft') ? 1 : 0);
        const moveZ =
          (input.isKeyDown('KeyS') || input.isKeyDown('ArrowDown') ? 1 : 0) -
          (input.isKeyDown('KeyW') || input.isKeyDown('ArrowUp') ? 1 : 0);

        if (moveX !== 0 || moveZ !== 0) {
          if (autoPatrol) {
            autoPatrol = false;
            syncButtons();
          }
          manualTarget = null;
          const len = Math.hypot(moveX, moveZ);
          const spd = 5.4;
          meadow.orbPosition.x = clamp(
            meadow.orbPosition.x + (moveX / len) * spd * safeDt,
            -12,
            12,
          );
          meadow.orbPosition.z = clamp(
            meadow.orbPosition.z + (moveZ / len) * spd * safeDt,
            -10,
            10,
          );
        } else if (manualTarget) {
          const dx = manualTarget.x - meadow.orbPosition.x;
          const dz = manualTarget.z - meadow.orbPosition.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.15) {
            const step = Math.min(dist, 5.2 * safeDt);
            meadow.orbPosition.x += (dx / dist) * step;
            meadow.orbPosition.z += (dz / dist) * step;
          } else {
            manualTarget = null;
          }
        } else if (autoPatrol) {
          // Smooth patrol figure-8 sweeping through foreground grass AND straight through the Azure Silk Banner at (2.2, 0.7)!
          const t = elapsed * 0.72;
          meadow.orbPosition.x = meadow.bannerTarget.x + Math.sin(t) * 1.15;
          meadow.orbPosition.z = meadow.bannerTarget.z + Math.cos(t) * 2.15 + 0.45;
        }

        const gy = meadow.heightmap.getHeightAt(meadow.orbPosition.x, meadow.orbPosition.z);
        meadow.orbPosition.y = gy + meadow.orbRadius;
        meadow.orbNode.transform.setPosition(
          meadow.orbPosition.x,
          meadow.orbPosition.y,
          meadow.orbPosition.z,
        );

        meadow.stepDynamics(safeDt, wind);

        if (presetIdx === 1) {
          camTarget.x += (meadow.orbPosition.x - camTarget.x) * Math.min(1, safeDt * 6);
          camTarget.y += (meadow.orbPosition.y - 0.15 - camTarget.y) * Math.min(1, safeDt * 6);
          camTarget.z += (meadow.orbPosition.z - camTarget.z) * Math.min(1, safeDt * 6);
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
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        if (!meadow) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        const vfx = engine.resolve(VFX_TOKEN);
        const debug = engine.resolve(DEBUG_TOKEN);

        scene.updateWorldMatrices();
        const camView = camera.getViewSnapshot();
        submissions.length = 0;
        meadow.appendTerrainSubmissions(camera.position, camView.frustum, submissions);
        for (const item of fixedItems) submissions.push(item);

        const vfxOut = vfx.collectOutputs();
        for (const s of vfxOut.submissions) submissions.push(s);

        const stats = renderer.renderFrame(
          camView,
          engine.getViewport(),
          submissions,
          undefined,
          0xffffffff,
          vfxOut.billboards,
          vfxOut.beamLines,
          vfxOut.decals,
          grassBatches,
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
          statGrass.textContent = `${stats.grassBlades.toLocaleString()} 根 · ${stats.grassCalls} DC`;
          statFps.textContent = `${Math.round(sum.fps)} FPS · ${sum.avgFrameMs.toFixed(1)} ms`;
          const gpuTxt = sum.avgGpuFrameMs !== null ? `${sum.avgGpuFrameMs.toFixed(2)}ms` : 'N/A';
          statGpu.textContent = `GPU ${gpuTxt} · ${stats.renderTargetSwitches} RT`;
        }
      },
      dispose: () => {
        unbindInput?.();
        meadow?.terrain.dispose();
      },
    });

  await engine.initialize();
  // WebGPU replaces the original canvas only after successful setup.
  const canvas = getEl<HTMLCanvasElement>('viewport');
  updateSunAndGi(Number(rangeSun.value));

  const applyPreset = (idx: number): void => {
    presetIdx = ((idx % CAMERA_PRESETS.length) + CAMERA_PRESETS.length) % CAMERA_PRESETS.length;
    const p = CAMERA_PRESETS[presetIdx];
    if (!p) return;
    camTarget.set(p.target.x, p.target.y, p.target.z);
    camYaw = p.yaw;
    camPitch = p.pitch;
    camDist = p.distance;
    statusLine.textContent = p.label;
    camButtons.forEach((b, i) => b.classList.toggle('active-cyan', i === presetIdx));
  };

  const triggerWindBurst = (): void => {
    if (!meadow) return;
    const vfx = engine.resolve(VFX_TOKEN);
    const pos = meadow.orbPosition;
    wind.addImpulse({ position: pos, radius: 11.5, strength: 22, duration: 1.55 });
    meadow.trampleTrail.stampImpulse(pos, 2.8);
    vfx.spawn(gustVfxRecipe, {
      position: { x: pos.x, y: pos.y - meadow.orbRadius + 0.08, z: pos.z },
    });
    statusLine.textContent =
      '🌪 径向风爆冲击已释放！草海同步倒伏波纹、PBD 旗帜骤烈翻涌、树冠随风震颤！';
  };

  const syncButtons = (): void => {
    const env = engine.resolve(RENDERER_TOKEN).environment;
    btnStorm.classList.toggle('active-amber', stormMode);
    btnStorm.innerHTML = `<kbd>B</kbd> 暴风模式 ${stormMode ? '开' : '关'}`;
    btnPatrol.classList.toggle('active-emerald', autoPatrol);
    btnPatrol.innerHTML = `<kbd>P</kbd> 自动踏草 ${autoPatrol ? '开' : '关'}`;
    btnClouds.classList.toggle('active-cyan', Boolean(env.sky.cloudsEnabled));
    btnClouds.innerHTML = `<kbd>C</kbd> 体积云 ${env.sky.cloudsEnabled ? '开' : '关'}`;
  };

  btnStorm.addEventListener('click', () => {
    stormMode = !stormMode;
    wind.speed = stormMode ? 14.5 : 5.2;
    wind.gustStrength = stormMode ? 1.35 : 0.72;
    wind.turbulence = stormMode ? 1.25 : 0.52;
    rangeWindSpeed.value = wind.speed.toFixed(1);
    valWindSpeed.textContent = `${wind.speed.toFixed(1)} m/s`;
    syncButtons();
    statusLine.textContent = stormMode
      ? '⛈ 暴风模式已开启（14.5 m/s 狂风阵风横扫草地、布料与树冠）！'
      : '🍃 已恢复和煦微风（5.2 m/s 晴日草场）。';
  });

  btnPatrol.addEventListener('click', () => {
    autoPatrol = !autoPatrol;
    if (autoPatrol) manualTarget = null;
    syncButtons();
  });

  btnClouds.addEventListener('click', () => {
    const sky = engine.resolve(RENDERER_TOKEN).environment.sky;
    sky.cloudsEnabled = !sky.cloudsEnabled;
    sky.cloudShadowStrength = sky.cloudsEnabled ? 0.3 : 0;
    syncButtons();
  });

  btnGust.addEventListener('click', triggerWindBurst);
  camButtons.forEach((btn, idx) => btn.addEventListener('click', () => applyPreset(idx)));

  rangeWindSpeed.addEventListener('input', () => {
    wind.speed = Number(rangeWindSpeed.value);
    valWindSpeed.textContent = `${wind.speed.toFixed(1)} m/s`;
  });
  rangeWindDir.addEventListener('input', () => {
    const deg = Number(rangeWindDir.value);
    wind.setDirectionAngle(deg * DEG_TO_RAD);
    valWindDir.textContent = `${Math.round(deg)}°`;
  });
  rangeStiff.addEventListener('input', () => {
    const s = Number(rangeStiff.value);
    valStiff.textContent = s.toFixed(2);
    meadow?.setClothStiffness(s);
  });
  rangeSun.addEventListener('input', () => updateSunAndGi(Number(rangeSun.value)));

  // Orbit drag + click-on-meadow to guide interactive brass sphere!
  let activePointer: number | null = null;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (activePointer !== null) return;
    activePointer = e.pointerId;
    downX = lastX = e.clientX;
    downY = lastY = e.clientY;
    // bindDomInput already captures this pointer.
  });
  canvas.addEventListener('pointercancel', (e) => {
    if (activePointer === e.pointerId) activePointer = null;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (activePointer !== e.pointerId) return;
    camYaw -= (e.clientX - lastX) * 0.006;
    camPitch = clamp(camPitch + (e.clientY - lastY) * 0.005, 0.04, 1.15);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  canvas.addEventListener('pointerup', (e) => {
    if (activePointer !== e.pointerId) return;
    activePointer = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (meadow && Math.hypot(e.clientX - downX, e.clientY - downY) < 6) {
      const rect = canvas.getBoundingClientRect();
      camera.screenToRay(
        e.clientX - rect.left,
        e.clientY - rect.top,
        engine.getViewport(),
        pickRay,
      );
      const hit = meadow.terrain.raycast(pickRay, 120);
      if (hit) {
        autoPatrol = false;
        manualTarget = { x: clamp(hit.point.x, -12, 12), z: clamp(hit.point.z, -10, 10) };
        syncButtons();
        statusLine.textContent = `🟡 金铜球正滚向 (${manualTarget.x.toFixed(1)}, ${manualTarget.z.toFixed(1)}) 踏草分浪！`;
      }
    }
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camDist = clamp(camDist + (e.deltaY > 0 ? 1.1 : -1.1), 4.2, 26);
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Space') {
      e.preventDefault();
      triggerWindBurst();
    } else if (e.code === 'KeyB') btnStorm.click();
    else if (e.code === 'KeyP') btnPatrol.click();
    else if (e.code === 'KeyC') btnClouds.click();
    else if (e.code === 'KeyQ') applyPreset(presetIdx + 1);
    else if (e.code === 'Digit1') applyPreset(0);
    else if (e.code === 'Digit2') applyPreset(1);
    else if (e.code === 'Digit3') applyPreset(2);
    else if (e.code === 'Digit4') applyPreset(3);
  });

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(canvas));
  });

  syncButtons();
  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
