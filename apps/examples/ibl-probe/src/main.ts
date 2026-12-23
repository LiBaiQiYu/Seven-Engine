import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEG_TO_RAD, Vector3, clamp } from '@ure/math';
import {
  type CubemapHandle,
  type Material,
  type RenderEnvironment,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  RendererModule,
  type RenderSubmissionItem,
  type Texture3DHandle,
  type TextureHandle,
  createPointLight,
  createStudioHdr,
  voxelizeMeshesToTexture3D,
} from '@ure/renderer-core';
import { WebGPUBackend, bakeHdrEnvironmentAuto } from '@ure/renderer-webgpu';
import { exampleBackend } from '../../example-backend';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { PROBE_ROWS, type ProbeRow, mountProbePanel } from './probe-panel';
import { type StudioSceneHandle, buildStudioScene } from './studio-scene';

/**
 * URE · IBL Probe
 *
 * **Made by DeepSeek** — this probe app was generated end-to-end by an AI agent (DeepSeek) as a
 * capability check, not hand-authored product code. Treat it as a demo, not as an API contract.
 *
 * A no-engine-change attempt at reproducing https://playground.babylonjs.com/#8R5SSE#587
 * (Babylon `IblShadowsRenderPipeline`: HDR-cubemap-lit product shot on an infinite-looking ground).
 *
 * The reference look is carried by an HDR cubemap plus voxel/screen-space IBL shadows. Neither
 * exists in URE, so this stage leans on the built-in analytic IBL, directional shadows, contact
 * shadows, GTAO, Hi-Z SSR, TAA and volumetric far haze instead — and the right-hand panel records
 * exactly which part is native, approximated, or missing.
 */

interface ProbeState {
  azimuthDeg: number;
  elevationDeg: number;
  sunIntensity: number;
  ambientIntensity: number;
  iblIntensity: number;
  groundRoughness: number;
  exposure: number;
  bloom: number;
  shadows: boolean;
  contactShadows: boolean;
  gtao: boolean;
  ssr: boolean;
  taa: boolean;
  fog: boolean;
  csm: boolean;
  hdrEnv: boolean;
  voxelIbl: boolean;
  autoRotate: boolean;
}

const DEFAULT_STATE: ProbeState = {
  azimuthDeg: 38,
  elevationDeg: 42,
  sunIntensity: 2.6,
  ambientIntensity: 0.32,
  iblIntensity: 1.05,
  groundRoughness: 0.22,
  exposure: 1.05,
  bloom: 0.42,
  shadows: true,
  contactShadows: true,
  gtao: true,
  ssr: true,
  taa: true,
  fog: true,
  csm: false,
  hdrEnv: true,
  voxelIbl: true,
  autoRotate: false,
};

const CAMERA_HOME: { readonly yaw: number; readonly pitch: number; readonly distance: number } = {
  yaw: 0.62,
  pitch: 0.17,
  distance: 3.5,
};
const CAMERA_TARGET = { x: 0, y: 0.62, z: 0 } as const;

/** Rim/fill lights standing in for what an HDR cubemap would contribute. */
const RIM_LIGHTS = [
  {
    angle: -140,
    height: 2.1,
    radius: 2.6,
    color: { r: 0.24, g: 0.72, b: 1.0, a: 1 },
    i: 13,
    range: 9,
  },
  {
    angle: 116,
    height: 1.3,
    radius: 2.5,
    color: { r: 1.0, g: 0.62, b: 0.26, a: 1 },
    i: 8,
    range: 8,
  },
  {
    angle: 20,
    height: 3.4,
    radius: 1.1,
    color: { r: 0.86, g: 0.91, b: 1.0, a: 1 },
    i: 7,
    range: 10,
  },
] as const;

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

/** Sun direction pointing FROM the surface TOWARD the light (engine convention). */
function sunDirection(
  azimuthDeg: number,
  elevationDeg: number,
): { x: number; y: number; z: number } {
  const az = azimuthDeg * DEG_TO_RAD;
  const el = elevationDeg * DEG_TO_RAD;
  const c = Math.cos(el);
  return { x: Math.sin(az) * c, y: Math.sin(el), z: Math.cos(az) * c };
}

async function bootstrap(): Promise<void> {
  const initialCanvas = getEl<HTMLCanvasElement>('viewport');
  const statFps = getEl<HTMLElement>('stat-fps');
  const statDraws = getEl<HTMLElement>('stat-draws');
  const statTris = getEl<HTMLElement>('stat-tris');
  const statGpu = getEl<HTMLElement>('stat-gpu');
  const statusLine = getEl<HTMLElement>('status-line');
  const probeList = getEl<HTMLElement>('probe-list');
  const probeVerdict = getEl<HTMLElement>('probe-verdict');

  const hudParams = getEl<HTMLElement>('hud-params');
  const probePanel = getEl<HTMLElement>('probe-panel');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  const btnToggleProbe = getEl<HTMLButtonElement>('btn-toggle-probe');

  const btnShadows = getEl<HTMLButtonElement>('btn-shadows');
  const btnContact = getEl<HTMLButtonElement>('btn-contact');
  const btnGtao = getEl<HTMLButtonElement>('btn-gtao');
  const btnSsr = getEl<HTMLButtonElement>('btn-ssr');
  const btnTaa = getEl<HTMLButtonElement>('btn-taa');
  const btnFog = getEl<HTMLButtonElement>('btn-fog');
  const btnRotate = getEl<HTMLButtonElement>('btn-rotate');
  const btnReset = getEl<HTMLButtonElement>('btn-reset');

  const rangeAzimuth = getEl<HTMLInputElement>('range-azimuth');
  const rangeElevation = getEl<HTMLInputElement>('range-elevation');
  const rangeSun = getEl<HTMLInputElement>('range-sun');
  const rangeAmbient = getEl<HTMLInputElement>('range-ambient');
  const rangeIbl = getEl<HTMLInputElement>('range-ibl');
  const rangeGround = getEl<HTMLInputElement>('range-ground');
  const rangeExposure = getEl<HTMLInputElement>('range-exposure');
  const rangeBloom = getEl<HTMLInputElement>('range-bloom');

  const valAzimuth = getEl<HTMLElement>('val-azimuth');
  const valElevation = getEl<HTMLElement>('val-elevation');
  const valSun = getEl<HTMLElement>('val-sun');
  const valAmbient = getEl<HTMLElement>('val-ambient');
  const valIbl = getEl<HTMLElement>('val-ibl');
  const valGround = getEl<HTMLElement>('val-ground');
  const valExposure = getEl<HTMLElement>('val-exposure');
  const valBloom = getEl<HTMLElement>('val-bloom');

  let savedIbl = DEFAULT_STATE.iblIntensity;
  const state: ProbeState = { ...DEFAULT_STATE };
  const materials = new Map<string, Material>();
  const renderItems: RenderSubmissionItem[] = [];
  let studio: StudioSceneHandle | null = null;

  const frameDriver = new ScheduledFrameDriver(
    (cb) => window.requestAnimationFrame(cb),
    (id) => window.cancelAnimationFrame(id),
  );
  const initialVp = measureViewport(initialCanvas);

  const engine = new Engine({
    config: {
      logLevel: LogLevel.Warn,
      qualityTier: initialVp.logicalWidth < 900 ? 'balanced' : 'quality',
      initialViewport: initialVp,
    },
    frameDriver,
  });

  const camera = new PerspectiveCamera({ fovY: 32 * DEG_TO_RAD, near: 0.05, far: 700 });

  const camTarget = new Vector3(CAMERA_TARGET.x, CAMERA_TARGET.y, CAMERA_TARGET.z);
  const desiredTarget = camTarget.clone();
  let camYaw = CAMERA_HOME.yaw;
  let camPitch = CAMERA_HOME.pitch;
  let camDist = CAMERA_HOME.distance;
  let desiredYaw = camYaw;
  let desiredPitch = camPitch;
  let desiredDist = camDist;

  let simTime = 0;
  let fpsSmooth = 60;
  let frameMsSmooth = 16.6;
  let hudAccum = 0;
  let lastDrawCalls = 0;
  let lastTriangles = 0;
  let lastGpuMs: number | null = null;

  const applyLighting = (env: RenderEnvironment): void => {
    Object.assign(env.sun.direction, sunDirection(state.azimuthDeg, state.elevationDeg));
    env.sun.intensity = state.sunIntensity;
    env.ambient.intensity = state.ambientIntensity;
    env.ambient.iblIntensity = state.iblIntensity;

    env.pointLights.length = 0;
    const azRad = state.azimuthDeg * DEG_TO_RAD;
    for (const spec of RIM_LIGHTS) {
      const angle = spec.angle * DEG_TO_RAD + azRad;
      env.pointLights.push(
        createPointLight(
          {
            x: Math.sin(angle) * spec.radius,
            y: spec.height,
            z: Math.cos(angle) * spec.radius,
          },
          spec.color,
          spec.i,
          spec.range,
        ),
      );
    }
  };

  const applyShadows = (env: RenderEnvironment): void => {
    env.shadows.enabled = state.shadows;
    env.shadows.technique = state.csm ? 'csm' : 'single-map';
    env.shadows.cascadeCount = 3;
    env.shadows.cascadeLambda = 0.6;
    env.shadows.csmMaxDistance = 24;
    env.shadows.csmBlendFraction = 0.12;
    env.shadows.orthoExtent = state.csm ? 14 : 2.4;
    env.shadows.near = 0.4;
    env.shadows.far = state.csm ? 42 : 14;
    env.shadows.contactShadowsEnabled = state.contactShadows;
  };

  let hdrCubeHandle: CubemapHandle | null = null;
  let hdrBrdfHandle: TextureHandle | null = null;
  let hdrIrradianceSh: Float32Array | null = null;
  let voxelTexHandle: Texture3DHandle | null = null;

  const applyToggles = (env: RenderEnvironment, localStudio: StudioSceneHandle | null): void => {
    applyShadows(env);
    applyLighting(env);

    env.ambient.envMap = state.hdrEnv ? (hdrCubeHandle ?? undefined) : undefined;
    env.ambient.brdfLut = state.hdrEnv ? (hdrBrdfHandle ?? undefined) : undefined;
    env.ambient.irradianceSh = state.hdrEnv ? (hdrIrradianceSh ?? undefined) : undefined;
    env.ambient.multiScatterEnabled = true;
    if (env.iblShadows) {
      env.iblShadows.enabled = state.voxelIbl && voxelTexHandle !== null;
      env.iblShadows.voxelTexture = voxelTexHandle;
    }

    env.gtao.enabled = state.gtao;
    env.ssr.enabled = state.ssr;
    env.taa.enabled = state.taa;
    env.volumetricFog.enabled = state.fog;
    env.postProcess.exposure = state.exposure;
    env.postProcess.bloomIntensity = state.bloom;
    // TAA supersedes FXAA; only fall back to FXAA when temporal AA is off.
    env.postProcess.fxaaEnabled = !state.taa;

    if (localStudio) localStudio.groundMaterial.roughness = state.groundRoughness;
  };

  engine
    .registerModule(new SceneModule('IblProbeScene'))
    .registerModule(
      exampleBackend(
        initialCanvas,
        getEl('backend'),
        new URLSearchParams(location.search).get('backend') === 'webgpu',
      ),
    )
    .registerModule(new RendererModule())
    .registerModule({
      name: 'ibl-probe-app',
      requires: [SCENE_TOKEN, RENDERER_TOKEN, RENDER_BACKEND_TOKEN],
      initialize: async (ctx) => {
        const backend = ctx.resolve(RENDER_BACKEND_TOKEN);
        camera.setClipDepth(backend.clipDepth);
        const scene = ctx.resolve(SCENE_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        const env = renderer.environment;

        // P9: Capability-gated HDR IBL bake (WebGPU Compute Shader or CPU LKG fallback)
        const studioHdr = createStudioHdr(256, 128);
        const gpuDevice = backend instanceof WebGPUBackend ? backend.getDevice() : null;
        const bakeResult = await bakeHdrEnvironmentAuto(studioHdr, {
          id: 'ibl-probe-studio',
          cubemapSize: 128,
          mipLevels: 6,
          prefilterSamples: 32,
          brdfLutSize: 64,
          brdfLutSamples: 64,
          device: gpuDevice,
          deviceName: backend instanceof WebGPUBackend ? 'webgpu' : 'webgl2',
        });
        hdrCubeHandle = renderer.uploadCubemap(bakeResult.baked.prefilteredCubemap);
        hdrBrdfHandle = renderer.uploadTexture(bakeResult.baked.brdfLut);
        hdrIrradianceSh = bakeResult.baked.irradianceSh;
        statusLine.textContent = `HDR 立方体 IBL 就绪（${bakeResult.backendUsed}，${bakeResult.bakeMs.toFixed(1)} ms）。`;

        // ---------------------------------------------------------------- sky & sun
        env.sky.enabled = true;
        Object.assign(env.sky.zenithColor, { r: 0.008, g: 0.012, b: 0.022 });
        Object.assign(env.sky.horizonColor, { r: 0.052, g: 0.066, b: 0.088 });
        Object.assign(env.sky.groundColor, { r: 0.014, g: 0.016, b: 0.021 });
        env.sky.intensity = 0.85;
        env.sky.sunDiscSize = 0.022;
        env.sky.sunHaloIntensity = 0.5;
        env.sky.cloudsEnabled = false;

        Object.assign(env.sun.color, { r: 1.0, g: 0.94, b: 0.87 });
        env.sun.castShadow = true;

        Object.assign(env.ambient.skyColor, { r: 0.3, g: 0.37, b: 0.5 });
        Object.assign(env.ambient.groundColor, { r: 0.04, g: 0.042, b: 0.05 });

        // ---------------------------------------------------------------- shadows
        env.shadows.bias = 0.0006;
        env.shadows.normalBias = 0.008;
        env.shadows.pcfEnabled = true;
        env.shadows.contactShadowLength = 0.3;
        env.shadows.contactShadowIntensity = 0.6;
        env.shadows.target.set(0, 0.55, 0);

        // -------------------------------------------------------------- post processing
        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'aces';
        env.postProcess.contrast = 1.05;
        env.postProcess.saturation = 1.04;
        env.postProcess.vignette = 0.26;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = 1.0;
        env.postProcess.bloomRadius = 1.4;

        // ----------------------------------------------------------------------- SSR
        env.ssr.hiZEnabled = true;
        env.ssr.maxSteps = Math.min(ctx.getQualityProfile().ssrMaxSteps, 44);
        env.ssr.maxDistance = 22;
        env.ssr.thickness = 0.35;
        env.ssr.maxRoughness = 0.5;
        env.ssr.intensity = 0.95;
        env.ssr.edgeFade = 0.12;
        env.ssr.blurRadius = 5.5;
        env.ssr.temporalBlend = 0.82;
        env.ssr.debugView = 'final';

        // ---------------------------------------------------------------------- GTAO
        env.gtao.radius = 0.6;
        env.gtao.intensity = 0.85;
        env.gtao.bias = 0.05;
        env.gtao.steps = 4;
        env.gtao.bilateralSharpness = 30;
        env.gtao.multiBounce = true;
        env.gtao.debugView = 'final';

        // ----------------------------------------------------------------------- TAA
        env.taa.jitterScale = 1;
        env.taa.historyWeight = 0.86;
        env.taa.varianceGamma = 1.1;
        env.taa.sharpenStrength = 0.3;
        env.taa.jitterPeriod = 16;
        env.taa.debugView = 'final';

        // ------------------------------------------------------------ volumetric haze
        env.volumetricFog.density = 0.006;
        env.volumetricFog.baseHeight = 0;
        env.volumetricFog.heightFalloff = 4.5;
        env.volumetricFog.heightFloor = 0.2;
        env.volumetricFog.maxDistance = 55;
        env.volumetricFog.farHazeDensity = 0.5;
        env.volumetricFog.sunScattering = 1.1;
        env.volumetricFog.ambientIntensity = 0.22;

        studio = buildStudioScene(scene, renderer, materials);
        if (backend.createTexture3D) {
          const voxelDesc = voxelizeMeshesToTexture3D(studio.voxelMeshes, {
            id: 'ibl-probe-voxel-occ',
            width: 48,
            height: 32,
            depth: 48,
            boundsMin: { x: -1.6, y: 0, z: -1.6 },
            boundsMax: { x: 1.6, y: 1.8, z: 1.6 },
            blurPasses: 1,
          });
          voxelTexHandle = renderer.uploadTexture3D(voxelDesc);
          if (env.iblShadows) {
            env.iblShadows.boundsMin.set(-1.6, 0, -1.6);
            env.iblShadows.boundsMax.set(1.6, 1.8, 1.6);
            env.iblShadows.strength = 0.72;
            env.iblShadows.specularStrength = 0.55;
            env.iblShadows.maxSteps = 10;
            env.iblShadows.stepScale = 1.35;
            env.iblShadows.biasVoxels = 1.15;
          }
        }
        applyToggles(env, studio);
        // The studio animates a fixed set of nodes, updating matrices and bounds in place.
        scene.updateWorldMatrices();
        scene.root.traverse((node: SceneNode) => {
          const r = node.renderable;
          if (!node.activeInHierarchy || !node.visibleInHierarchy || !r) return;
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

        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const safeDt = Math.min(0.05, Math.max(0, dt));
        simTime += safeDt;

        if (state.autoRotate) desiredYaw += safeDt * 0.14;

        const lerpAlpha = 1 - Math.exp(-safeDt * 8);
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

        studio?.update(simTime);

        const invDt = Math.max(1e-4, safeDt);
        fpsSmooth = fpsSmooth * 0.9 + (1 / invDt) * 0.1;
        frameMsSmooth = frameMsSmooth * 0.9 + invDt * 1000 * 0.1;

        hudAccum += safeDt;
        if (hudAccum >= 0.15) {
          hudAccum = 0;
          const renderer = engine.resolve(RENDERER_TOKEN);
          const stats = renderer.stats;
          lastDrawCalls = stats.drawCalls;
          lastTriangles = stats.triangles;
          lastGpuMs = stats.gpuFrameTimeMs;
          statFps.textContent = `${Math.round(fpsSmooth)} (${frameMsSmooth.toFixed(1)}ms)`;
          statDraws.textContent = String(lastDrawCalls);
          statTris.textContent =
            lastTriangles >= 1000 ? `${(lastTriangles / 1000).toFixed(1)}k` : String(lastTriangles);
          statGpu.textContent = lastGpuMs === null ? '不可用' : `${lastGpuMs.toFixed(2)} ms`;
        }
      },
      render: () => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        scene.updateWorldMatrices();

        const camView = camera.getViewSnapshot();
        renderer.renderFrame(camView, engine.getViewport(), renderItems);
      },
      dispose: () => {
        materials.clear();
      },
    });

  await engine.initialize();
  const canvas = getEl<HTMLCanvasElement>('viewport');

  const renderer = engine.resolve(RENDERER_TOKEN);
  const env = renderer.environment;

  // ------------------------------------------------------------------ HUD sync
  const setButton = (btn: HTMLButtonElement, label: string, active: boolean): void => {
    btn.innerHTML = label;
    btn.classList.toggle('active-cyan', active);
  };

  const probeHandle = mountProbePanel(probeList, probeVerdict, PROBE_ROWS, (row: ProbeRow) => {
    applyProbeAction(row);
  });

  const syncHud = (): void => {
    setButton(btnShadows, `<kbd>S</kbd> 太阳阴影`, state.shadows);
    setButton(btnContact, `<kbd>C</kbd> 接触阴影`, state.contactShadows);
    setButton(btnGtao, `<kbd>G</kbd> GTAO`, state.gtao);
    setButton(btnSsr, `<kbd>R</kbd> SSR`, state.ssr);
    setButton(btnTaa, `<kbd>T</kbd> TAA`, state.taa);
    setButton(btnFog, `<kbd>F</kbd> 体积远雾`, state.fog);
    setButton(btnRotate, `<kbd>自动</kbd> 环绕`, state.autoRotate);

    valAzimuth.textContent = `${Math.round(state.azimuthDeg)}°`;
    valElevation.textContent = `${Math.round(state.elevationDeg)}°`;
    valSun.textContent = state.sunIntensity.toFixed(2);
    valAmbient.textContent = state.ambientIntensity.toFixed(2);
    valIbl.textContent = state.iblIntensity.toFixed(2);
    valGround.textContent = state.groundRoughness.toFixed(2);
    valExposure.textContent = state.exposure.toFixed(2);
    valBloom.textContent = state.bloom.toFixed(2);

    rangeAzimuth.value = String(Math.round(state.azimuthDeg));
    rangeElevation.value = String(Math.round(state.elevationDeg));
    rangeSun.value = state.sunIntensity.toFixed(2);
    rangeAmbient.value = state.ambientIntensity.toFixed(2);
    rangeIbl.value = state.iblIntensity.toFixed(2);
    rangeGround.value = state.groundRoughness.toFixed(2);
    rangeExposure.value = state.exposure.toFixed(2);
    rangeBloom.value = state.bloom.toFixed(2);

    probeHandle.setOff('env', state.iblIntensity <= 0.001);
    probeHandle.setOff('hdr', !state.hdrEnv);
    probeHandle.setOff('voxel', !state.voxelIbl);
    probeHandle.setOff('ssr', !state.ssr);
    probeHandle.setOff('taa', !state.taa);
    // `csm` 是本引擎的原生加分项（参考 demo 没有），开着 CSM 时不该被划掉：
    probeHandle.setOff('csm', !state.shadows);
    probeHandle.setShadowMode(state.shadows ? (state.csm ? '三级 CSM' : '单图 PCF') : '已关闭');
  };

  const refresh = (): void => {
    applyToggles(env, studio);
    syncHud();
  };

  const applyProbeAction = (row: ProbeRow): void => {
    switch (row.id) {
      case 'env': {
        if (state.iblIntensity > 0.001) {
          savedIbl = state.iblIntensity;
          state.iblIntensity = 0;
        } else state.iblIntensity = savedIbl;
        statusLine.textContent =
          state.iblIntensity > 0.001
            ? '已恢复环境光高光。'
            : '已关闭环境光高光，保留太阳、补光灯和环境漫反射。';
        break;
      }
      case 'hdr': {
        state.hdrEnv = !state.hdrEnv;
        statusLine.textContent = state.hdrEnv
          ? '已开启原生 HDR 立方体多次散射 IBL。'
          : '已切换至解析半球 IBL 回退路径（便于对照实景反射差异）。';
        break;
      }
      case 'voxel': {
        state.voxelIbl = !state.voxelIbl;
        statusLine.textContent = state.voxelIbl
          ? '已开启原生 3D 体素 IBL 方向遮蔽（48×32×48 r8 锥追踪）。'
          : '已关闭 3D 体素 IBL 方向遮蔽，便于对照漫反射/镜面遮蔽差异。';
        break;
      }
      case 'csm': {
        if (state.shadows) state.csm = !state.csm;
        state.shadows = true;
        statusLine.textContent = state.csm
          ? '阴影已切到 2×2 Atlas 3 级 CSM（远距离稳定，近处精度换覆盖）。'
          : '阴影已切回单图定向阴影（近处更锐利，适合产品特写）。';
        break;
      }
      case 'ssr': {
        state.ssr = !state.ssr;
        statusLine.textContent = state.ssr
          ? 'SSR 已开：地面开始真实反射核心与铜环。'
          : 'SSR 已关闭，地面不再显示屏幕空间倒影。';
        break;
      }
      case 'taa': {
        state.taa = !state.taa;
        statusLine.textContent = state.taa
          ? 'TAA 已开（同时接管抗锯齿）。'
          : 'TAA 已关，退回 FXAA：细边缘与高光会重新出现锯齿与闪烁。';
        break;
      }
      default:
        statusLine.textContent = '该项没有可切换的替代方案 —— 它标记的就是引擎当前不存在的部分。';
    }
    refresh();
  };

  // ------------------------------------------------------------------ controls
  const narrow = window.matchMedia('(max-width: 980px)');
  function collapse(panel: HTMLElement, button: HTMLButtonElement, closed: boolean) {
    panel.classList.toggle('collapsed', closed);
    button.textContent = closed ? '+' : '−';
    button.setAttribute('aria-expanded', String(!closed));
  }
  function layoutPanels() {
    collapse(hudParams, btnToggleHud, narrow.matches);
    collapse(probePanel, btnToggleProbe, narrow.matches);
  }
  layoutPanels();
  narrow.addEventListener('change', layoutPanels);
  btnToggleHud.addEventListener('click', () => {
    if (narrow.matches) collapse(probePanel, btnToggleProbe, true);
    collapse(hudParams, btnToggleHud, !hudParams.classList.contains('collapsed'));
  });
  btnToggleProbe.addEventListener('click', () => {
    if (narrow.matches) collapse(hudParams, btnToggleHud, true);
    collapse(probePanel, btnToggleProbe, !probePanel.classList.contains('collapsed'));
  });

  rangeAzimuth.addEventListener('input', () => {
    state.azimuthDeg = Number(rangeAzimuth.value);
    refresh();
  });
  rangeElevation.addEventListener('input', () => {
    state.elevationDeg = Number(rangeElevation.value);
    refresh();
  });
  rangeSun.addEventListener('input', () => {
    state.sunIntensity = Number(rangeSun.value);
    refresh();
  });
  rangeAmbient.addEventListener('input', () => {
    state.ambientIntensity = Number(rangeAmbient.value);
    refresh();
  });
  rangeIbl.addEventListener('input', () => {
    if (state.iblIntensity > 0.001) savedIbl = state.iblIntensity;
    state.iblIntensity = Number(rangeIbl.value);
    refresh();
  });
  rangeGround.addEventListener('input', () => {
    state.groundRoughness = Number(rangeGround.value);
    refresh();
  });
  rangeExposure.addEventListener('input', () => {
    state.exposure = Number(rangeExposure.value);
    refresh();
  });
  rangeBloom.addEventListener('input', () => {
    state.bloom = Number(rangeBloom.value);
    refresh();
  });

  const toggle = (key: 'shadows' | 'contactShadows' | 'gtao' | 'ssr' | 'taa' | 'fog'): void => {
    state[key] = !state[key];
    const labels: Record<typeof key, string> = {
      shadows: '太阳阴影',
      contactShadows: '接触阴影',
      gtao: 'GTAO',
      ssr: 'SSR',
      taa: 'TAA',
      fog: '体积远雾',
    };
    statusLine.textContent = `${state[key] ? '✅ 开启' : '🚫 关闭'} ${labels[key]}`;
    refresh();
  };

  btnShadows.addEventListener('click', () => toggle('shadows'));
  btnContact.addEventListener('click', () => toggle('contactShadows'));
  btnGtao.addEventListener('click', () => toggle('gtao'));
  btnSsr.addEventListener('click', () => toggle('ssr'));
  btnTaa.addEventListener('click', () => toggle('taa'));
  btnFog.addEventListener('click', () => toggle('fog'));

  btnRotate.addEventListener('click', () => {
    state.autoRotate = !state.autoRotate;
    syncHud();
  });

  const resetView = (): void => {
    state.autoRotate = false;
    syncHud();
    desiredYaw = CAMERA_HOME.yaw;
    desiredPitch = CAMERA_HOME.pitch;
    desiredDist = CAMERA_HOME.distance;
    desiredTarget.set(CAMERA_TARGET.x, CAMERA_TARGET.y, CAMERA_TARGET.z);
    statusLine.textContent = '已停止自动环绕并恢复产品特写机位。';
  };
  btnReset.addEventListener('click', resetView);

  // Pointer orbit & wheel zoom
  let pointer: number | null = null;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (pointer !== null || e.button !== 0) return;
    pointer = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (pointer !== e.pointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    desiredYaw -= dx * 0.0052;
    desiredPitch = clamp(desiredPitch + dy * 0.0042, 0.03, 1.1);
  });
  const endDrag = (e: PointerEvent): void => {
    if (pointer === e.pointerId) pointer = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      desiredDist = clamp(desiredDist * (e.deltaY > 0 ? 1.07 : 0.93), 1.35, 12);
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    switch (e.code) {
      case 'KeyS':
        toggle('shadows');
        break;
      case 'KeyC':
        toggle('contactShadows');
        break;
      case 'KeyG':
        toggle('gtao');
        break;
      case 'KeyR':
        toggle('ssr');
        break;
      case 'KeyT':
        toggle('taa');
        break;
      case 'KeyF':
        toggle('fog');
        break;
      case 'KeyQ':
        resetView();
        break;
      default:
        break;
    }
  });

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(canvas));
  });

  const touchOnly = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const mobileNote = getEl<HTMLElement>('mobile-note');
  if (touchOnly) {
    mobileNote.hidden = false;
    window.setTimeout(() => {
      mobileNote.hidden = true;
    }, 8000);
  }

  syncHud();
  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
