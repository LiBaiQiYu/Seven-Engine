import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { createSphereGeometry } from '@ure/geometry';
import { DEG_TO_RAD, Matrix4, Quaternion, Ray, Vector3, clamp } from '@ure/math';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type InstancedMeshBatch,
  Material,
  type MeshHandle,
  type PointLightData,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  type RibbonBatch,
  RendererModule,
  type TextureHandle,
  createPointLight,
} from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import { TrisolarisHudCharts } from './hud-charts';
import {
  createBasaltSurfaceMaps,
  createCosmicSkyTexture,
  createHorizonGradientTexture,
  createMoltenShardSprite,
  createNebulaVaporSprite,
  createOpticalFlareSprite,
  createPinpointStarSprite,
  createPlanetCloudTexture,
  createStarPhotosphereTexture,
  createTrisolaranPlanetMaps,
} from './procedural-textures';
import {
  PLANET_INDEX,
  STAR_COUNT,
  type ThreeBodyPresetId,
  ThreeBodySimulation,
} from './simulation';
import {
  TrisolarisSurfaceView,
  createHorizonDomeMesh,
  createTrisolaranGroundMesh,
} from './surface-view';
import { ThreeBodySystemVisuals } from './system-visuals';
import { TidalDisruptionSystem } from './tidal-disruption';
import { TrisolarisComputeDust, createMoltenRockMesh } from './debris-and-dust';

type CameraMode = 'barycenter' | 'planet' | 'surface';

const PLANET_RADIUS = 0.3;

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function isMobileViewport(): boolean {
  const narrow = Math.min(window.innerWidth, window.innerHeight) <= 720;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return narrow || coarse;
}

function measureViewport(canvas: HTMLCanvasElement, mobile: boolean): ViewportInput {
  const rect = canvas.getBoundingClientRect();
  return {
    logicalWidth: Math.max(1, Math.round(rect.width || window.innerWidth)),
    logicalHeight: Math.max(1, Math.round(rect.height || window.innerHeight)),
    devicePixelRatio: Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2),
  };
}

function raySphereHitDistance(
  ray: Ray,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): number {
  const ocX = ray.origin.x - cx;
  const ocY = ray.origin.y - cy;
  const ocZ = ray.origin.z - cz;
  const b = ocX * ray.direction.x + ocY * ray.direction.y + ocZ * ray.direction.z;
  const c = ocX * ocX + ocY * ocY + ocZ * ocZ - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : -1;
}

async function boot(): Promise<void> {
  const canvas = getEl<HTMLCanvasElement>('tb-canvas');
  const telemetryEl = getEl<HTMLElement>('telemetry-panel');
  const badgeEl = getEl<HTMLElement>('backend-badge');
  const eraBannerEl = getEl<HTMLElement>('era-banner');
  const eraLabelEl = getEl<HTMLElement>('era-label');
  const eraDetailEl = getEl<HTMLElement>('era-detail');
  const tempEl = getEl<HTMLElement>('metric-temp');
  const gaugeTempEl = getEl<HTMLElement>('gauge-temp');
  const fluxEl = getEl<HTMLElement>('metric-flux');
  const tidalEl = getEl<HTMLElement>('metric-tidal');
  const gaugeTidalEl = getEl<HTMLElement>('gauge-tidal');
  const butterflyEl = getEl<HTMLElement>('metric-butterfly');
  const yearsEl = getEl<HTMLElement>('metric-years');
  const driftEl = getEl<HTMLElement>('metric-drift');
  const fpsEl = getEl<HTMLElement>('metric-fps');
  const presetMetricEl = getEl<HTMLElement>('metric-preset');
  const toastEl = getEl<HTMLElement>('toast');
  const consolePanel = getEl<HTMLElement>('console-panel');
  const massInput = getEl<HTMLInputElement>('ctrl-mass');
  const massValEl = getEl<HTMLElement>('val-mass');

  const mobile = isMobileViewport();
  const params = new URLSearchParams(window.location.search);
  const preferWebGPU = params.get('backend') !== 'webgl2';
  const initialPreset = (params.get('preset') as ThreeBodyPresetId | null) ?? 'chaotic-trisolaris';

  const sim = new ThreeBodySimulation(initialPreset);
  let ghostSim: ThreeBodySimulation | null = null;
  const visuals = new ThreeBodySystemVisuals();
  const tidal = new TidalDisruptionSystem(mobile);
  const computeDust = new TrisolarisComputeDust(mobile);
  let debrisMeshHandle: MeshHandle | null = null;
  let lastDebrisCount = 0;
  let lastDustDt = 0;
  const debrisMaterial = new Material({
    id: 'tb-debris-3d-mat',
    baseColor: { r: 0.52, g: 0.43, b: 0.38, a: 1 },
    metallic: 0.28,
    roughness: 0.58,
    castShadow: false,
    receiveShadow: false,
  });
  const surfaceView = new TrisolarisSurfaceView();
  const hudCharts = new TrisolarisHudCharts(
    getEl<HTMLCanvasElement>('telemetry-chart'),
    getEl<HTMLCanvasElement>('armillary-radar'),
  );
  visuals.resetTrails(sim);

  const initialVp = measureViewport(canvas, mobile);
  const engine = new Engine({
    config: {
      qualityTier: mobile ? 'balanced' : 'quality',
      logLevel: LogLevel.Warn,
      initialViewport: initialVp,
    },
    frameDriver: new ScheduledFrameDriver(
      (cb) => requestAnimationFrame(cb),
      (id) => cancelAnimationFrame(id),
    ),
  });

  const camera = new PerspectiveCamera({ fovY: 46 * DEG_TO_RAD, near: 0.005, far: 420 });
  const pickRay = new Ray();

  let cameraMode: CameraMode = 'barycenter';
  let yaw = 0.58;
  let pitch = 0.4;
  let surfaceYaw = 0;
  let surfacePitch = 0.16;
  let surfaceFovDeg = 88;
  let surfaceStarVis = 1.0;
  let distance = sim.currentPreset.defaultCameraDistance * (mobile ? 1.32 : 1.0);
  let targetDistance = distance;
  const camTarget = new Vector3(0, 0, 0);
  const desiredTarget = new Vector3(0, 0, 0);

  let selectedStarIdx = 0;
  let labOpen = false;
  let paused = false;
  let timeScale = 1.0;
  let showTrails = true;
  let showVectors = true;
  let elapsed = 0;
  let engulfTimer = 0;
  let engulfAnnounced = false;
  let fpsFrames = 0;
  let fpsAccum = 0;
  let hudAccum = 0;
  let toastTimer = 0;

  let dragging = false;
  let dragMovedPx = 0;
  let lastX = 0;
  let lastY = 0;
  const activePointers = new Map<number, { x: number; y: number }>();
  let prevPinchDist = 0;

  // Star photosphere PBR materials (self-emissive textured + Fresnel chromosphere rim)
  const starMaterials: Material[] = [];
  const starMatrices: Matrix4[] = [];
  const scratchPos = new Vector3();
  const scratchScale = new Vector3();
  const scratchQuat = new Quaternion();

  for (let i = 0; i < STAR_COUNT; i++) {
    const s = sim.currentPreset.stars[i];
    if (!s) continue;
    starMaterials.push(
      new Material({
        id: `tb-star-photo-${i}`,
        shadingModel: 'pbr',
        baseColor: { r: 0, g: 0, b: 0, a: 1 },
        emissiveColor: { r: 1.55, g: 1.55, b: 1.55, a: 1 },
        metallic: 0,
        roughness: 1,
        castShadow: false,
        receiveShadow: false,
        stylized: {
          rimColor: { r: s.rimColor.r, g: s.rimColor.g, b: s.rimColor.b, a: 1 },
          rimIntensity: 1.85,
          rimPower: 2.35,
          rimSkyBias: 0,
        },
      }),
    );
    starMatrices.push(new Matrix4());
  }

  // Hero Trisolaris 4-map PBR crust + independent rotating 3D cyclone cloud & Rayleigh atmosphere shell
  const planetMaterial = new Material({
    id: 'tb-trisolaris-crust',
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    emissiveColor: { r: 0.04, g: 0.03, b: 0.015, a: 1 },
    metallic: 1,
    roughness: 1,
    normalScale: 1.35,
    castShadow: false,
    receiveShadow: false,
  });
  const cloudMaterial = new Material({
    id: 'tb-trisolaris-clouds',
    shadingModel: 'pbr',
    alphaMode: 'blend',
    blendMode: 'alpha',
    depthWrite: false,
    baseColor: { r: 1, g: 1, b: 1, a: 0.78 },
    emissiveColor: { r: 0.008, g: 0.016, b: 0.032, a: 1 },
    metallic: 0,
    roughness: 0.85,
    castShadow: false,
    receiveShadow: false,
    stylized: {
      rimColor: { r: 0.36, g: 0.78, b: 1.35, a: 1 },
      rimIntensity: 1.55,
      rimPower: 2.8,
      rimSkyBias: 0,
    },
  });
  const atmoShellMaterial = new Material({
    id: 'tb-trisolaris-rayleigh-shell',
    shadingModel: 'pbr',
    alphaMode: 'blend',
    blendMode: 'additive',
    depthWrite: false,
    baseColor: { r: 0, g: 0, b: 0, a: 0.01 },
    emissiveColor: { r: 0, g: 0, b: 0, a: 1 },
    metallic: 0,
    roughness: 1,
    castShadow: false,
    receiveShadow: false,
    stylized: {
      rimColor: { r: 0.42, g: 0.82, b: 1.45, a: 1 },
      rimIntensity: 1.85,
      rimPower: 3.4,
      rimSkyBias: 0,
    },
  });

  // Surface Sky View dedicated smooth spherical planetary plain (zero mountain ridges, zero monolith)
  const groundMaterial = new Material({
    id: 'tb-basalt-ground',
    shadingModel: 'pbr',
    doubleSided: true,
    baseColor: { r: 0.72, g: 0.7, b: 0.74, a: 1 },
    emissiveColor: { r: 0.014, g: 0.016, b: 0.024, a: 1 },
    metallic: 0.12,
    roughness: 0.74,
    normalScale: 0.65,
    castShadow: false,
    receiveShadow: false,
  });
  const horizonDomeMaterial = new Material({
    id: 'tb-horizon-atmo-dome',
    shadingModel: 'unlit',
    alphaMode: 'blend',
    blendMode: 'additive',
    doubleSided: true,
    depthWrite: false,
    baseColor: { r: 0.14, g: 0.24, b: 0.48, a: 0.3 },
    castShadow: false,
    receiveShadow: false,
  });
  const cosmicSkyMaterial = new Material({
    id: 'tb-cosmic-sky-dome',
    shadingModel: 'unlit',
    alphaMode: 'blend',
    blendMode: 'additive',
    doubleSided: true,
    depthWrite: false,
    baseColor: { r: 1, g: 1, b: 1, a: 0.92 },
    castShadow: false,
    receiveShadow: false,
  });

  const planetMatrix = new Matrix4();
  const cloudMatrix = new Matrix4();
  const atmoMatrix = new Matrix4();
  const tidalAlignMatrix = new Matrix4();
  const spinMatrix = new Matrix4();
  const cosmicSkyMatrix = new Matrix4();
  const spaceMeshItems: RenderSubmissionItem[] = [];
  const surfaceMeshItems: RenderSubmissionItem[] = [];
  const starLights: PointLightData[] = [];

  let texOpticalFlare: TextureHandle | null = null;
  let texPinpointStar: TextureHandle | null = null;
  let texMoltenShard: TextureHandle | null = null;
  let texNebulaVapor: TextureHandle | null = null;

  const showToast = (msg: string): void => {
    toastEl.textContent = msg;
    toastEl.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('visible'), 2100);
  };

  const syncMassUi = (): void => {
    const m = sim.masses[selectedStarIdx] ?? 1.0;
    massInput.value = m.toFixed(2);
    massValEl.textContent = `${m.toFixed(2)} M☉`;
    document.querySelectorAll<HTMLButtonElement>('#star-picker .star-chip').forEach((btn) => {
      btn.classList.toggle('is-selected', Number(btn.dataset.star) === selectedStarIdx);
    });
  };

  const syncStarVisualMeta = (): void => {
    const stars = sim.currentPreset.stars;
    for (let i = 0; i < STAR_COUNT; i++) {
      const s = stars[i];
      const mat = starMaterials[i];
      if (!s || !mat) continue;
      if (mat.stylized) {
        mat.stylized.rimColor.set(s.rimColor.r, s.rimColor.g, s.rimColor.b, 1);
      }
      const light = starLights[i];
      if (light) {
        light.color.r = s.coreColor.r;
        light.color.g = s.coreColor.g;
        light.color.b = s.coreColor.b;
      }
    }
    presetMetricEl.textContent = sim.currentPreset.label;
    syncMassUi();
  };

  const spawnGhostIfNeeded = (): void => {
    if (!ghostSim) {
      ghostSim = sim.clone();
      visuals.resetGhostTrail(ghostSim);
    }
  };

  const selectPreset = (id: ThreeBodyPresetId, announce = true): void => {
    sim.loadPreset(id);
    ghostSim = null;
    visuals.resetTrails(sim);
    tidal.reset();
    hudCharts.reset(sim.getTelemetry().temperatureK);
    syncStarVisualMeta();
    if (cameraMode === 'barycenter') {
      targetDistance = sim.currentPreset.defaultCameraDistance * (mobile ? 1.32 : 1.0);
    } else if (cameraMode === 'surface') {
      surfaceYaw = surfaceView.orientTowardStars(sim);
      surfacePitch = 0.22;
    }
    document.querySelectorAll<HTMLButtonElement>('#preset-bar .chip').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.preset === id);
    });
    if (announce) showToast(`已加载：${sim.currentPreset.label}（${sim.currentPreset.subtitle}）`);
  };

  const btnCamera = getEl<HTMLButtonElement>('btn-camera');
  const setCameraMode = (nextMode: CameraMode, announce = true): void => {
    cameraMode = nextMode;
    if (nextMode === 'barycenter') {
      camera.up.set(0, 1, 0);
      targetDistance = sim.currentPreset.defaultCameraDistance * (mobile ? 1.32 : 1.0);
      btnCamera.textContent = '视角: 质心全景';
      if (announce) showToast('切换至三星质心全景视角');
    } else if (nextMode === 'planet') {
      camera.up.set(0, 1, 0);
      targetDistance = mobile ? 4.8 : 3.4;
      btnCamera.textContent = '视角: 行星跟随';
      if (announce) showToast('切换至三体行星近距视角 · 可观察三色海面反光与板块裂谷');
    } else {
      surfaceYaw = surfaceView.orientTowardStars(sim);
      surfacePitch = 0.16;
      camera.setFovY(surfaceFovDeg * DEG_TO_RAD);
      btnCamera.textContent = '视角: 地表仰望';
      if (announce)
        showToast(
          `已降落三体曲面地表（超广角 ${Math.round(surfaceFovDeg)}°）· 拖拽环视 · 滚轮调广角`,
        );
    }
  };

  const toggleGalleryHud = (): void => {
    const hidden = document.documentElement.dataset.hud === '0';
    if (hidden) {
      delete document.documentElement.dataset.hud;
    } else {
      document.documentElement.dataset.hud = '0';
    }
  };

  const updateHud = (force = false): void => {
    if (!force && hudAccum < 0.1) return;
    hudAccum = 0;
    const t = sim.getTelemetry();
    const celsius = Math.round(t.temperatureK - 273.15);
    telemetryEl.dataset.era = t.era;
    eraBannerEl.dataset.era = t.era;
    eraLabelEl.textContent = t.eraLabel;
    eraDetailEl.textContent = t.eraDetail;
    tempEl.textContent = `${Math.round(t.temperatureK)} K · ${celsius >= 0 ? '+' : ''}${celsius}°C`;
    const tempPct = clamp(((t.temperatureK - 140) / 520) * 100, 4, 100);
    gaugeTempEl.style.width = `${tempPct.toFixed(1)}%`;
    fluxEl.textContent = `${t.irradianceS0.toFixed(2)}× S₀`;

    const tidalPct = Math.round(t.tidalStress * 100);
    tidalEl.textContent = tidalPct >= 55 ? `${tidalPct}% 撕裂` : `${tidalPct}%`;
    tidalEl.classList.toggle('is-danger', tidalPct >= 55);
    gaugeTidalEl.style.width = `${clamp(tidalPct, 2, 100)}%`;
    gaugeTidalEl.classList.toggle('is-danger', tidalPct >= 55);

    if (ghostSim) {
      const dr = Math.hypot(
        (sim.pos[PLANET_INDEX * 3] ?? 0) - (ghostSim.pos[PLANET_INDEX * 3] ?? 0),
        (sim.pos[PLANET_INDEX * 3 + 1] ?? 0) - (ghostSim.pos[PLANET_INDEX * 3 + 1] ?? 0),
        (sim.pos[PLANET_INDEX * 3 + 2] ?? 0) - (ghostSim.pos[PLANET_INDEX * 3 + 2] ?? 0),
      );
      butterflyEl.textContent = `${dr.toFixed(2)} AU`;
      butterflyEl.classList.add('is-butterfly');
    } else {
      butterflyEl.textContent = '--';
      butterflyEl.classList.remove('is-butterfly');
    }

    yearsEl.textContent = `${t.simYears.toFixed(1)} 年`;
    driftEl.textContent = t.relativeEnergyDrift.toExponential(2);
    hudCharts.sampleAndRender(sim, t, elapsed);
  };

  engine
    .registerModule(exampleBackend(canvas, badgeEl, preferWebGPU))
    .registerModule(new RendererModule())
    .registerModule({
      name: 'trisolaris-observatory',
      requires: [RENDER_BACKEND_TOKEN, RENDERER_TOKEN],
      initialize: async (ctx) => {
        const backend = ctx.resolve(RENDER_BACKEND_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN) as ForwardRenderer;

        const uploadTex = (
          id: string,
          img: { width: number; height: number; data: Uint8Array },
          wrapS: 'clamp-to-edge' | 'repeat' = 'clamp-to-edge',
          wrapT: 'clamp-to-edge' | 'repeat' = 'clamp-to-edge',
        ): TextureHandle =>
          backend.createTexture({
            id,
            width: img.width,
            height: img.height,
            format: 'rgba8',
            minFilter: 'linear-mipmap-linear',
            magFilter: 'linear',
            wrapS,
            wrapT,
            generateMipmaps: true,
            data: img.data,
          });

        // 100% bespoke procedural textures (zero external image files, zero single-sun reuse)
        texOpticalFlare = uploadTex('tb-optical-flare', createOpticalFlareSprite(128));
        texPinpointStar = uploadTex('tb-pinpoint-star', createPinpointStarSprite(64));
        texMoltenShard = uploadTex('tb-molten-shard', createMoltenShardSprite(64));
        texNebulaVapor = uploadTex('tb-nebula-vapor', createNebulaVaporSprite(96));
        cosmicSkyMaterial.baseColorTexture = uploadTex(
          'tb-cosmic-sky-panorama',
          createCosmicSkyTexture(mobile ? 512 : 768, mobile ? 256 : 384),
          'repeat',
          'clamp-to-edge',
        );
        horizonDomeMaterial.baseColorTexture = uploadTex(
          'tb-horizon-grad',
          createHorizonGradientTexture(64),
          'repeat',
          'clamp-to-edge',
        );

        const stars = sim.currentPreset.stars;
        for (let i = 0; i < STAR_COUNT; i++) {
          const star = stars[i];
          const mat = starMaterials[i];
          if (!star || !mat) continue;
          mat.emissiveTexture = uploadTex(
            `tb-photo-tex-${i}`,
            createStarPhotosphereTexture(star.spectralKind, mobile ? 192 : 256, mobile ? 96 : 128),
            'repeat',
          );
        }

        const planetMaps = createTrisolaranPlanetMaps(mobile ? 256 : 384, mobile ? 128 : 192);
        planetMaterial.baseColorTexture = uploadTex(
          'tb-planet-albedo',
          planetMaps.albedo,
          'repeat',
        );
        planetMaterial.normalTexture = uploadTex('tb-planet-normal', planetMaps.normal, 'repeat');
        planetMaterial.metallicRoughnessTexture = uploadTex(
          'tb-planet-mr',
          planetMaps.metallicRoughness,
          'repeat',
        );
        planetMaterial.emissiveTexture = uploadTex(
          'tb-planet-emissive',
          planetMaps.emissive,
          'repeat',
        );
        cloudMaterial.baseColorTexture = uploadTex(
          'tb-planet-clouds',
          createPlanetCloudTexture(mobile ? 256 : 384, mobile ? 128 : 192),
          'repeat',
        );

        const basaltMaps = createBasaltSurfaceMaps(256);
        groundMaterial.baseColorTexture = uploadTex(
          'tb-basalt-albedo',
          basaltMaps.albedo,
          'repeat',
          'repeat',
        );
        groundMaterial.normalTexture = uploadTex(
          'tb-basalt-normal',
          basaltMaps.normal,
          'repeat',
          'repeat',
        );

        const unitSphere = renderer.uploadMesh(
          createSphereGeometry({
            radius: 1,
            widthSegments: mobile ? 36 : 52,
            heightSegments: mobile ? 24 : 36,
          }),
        );
        const groundMesh = renderer.uploadMesh(createTrisolaranGroundMesh());
        const horizonDomeMesh = renderer.uploadMesh(createHorizonDomeMesh());
        debrisMeshHandle = renderer.uploadMesh(createMoltenRockMesh());
        const hasComputeDust = await computeDust.attach(backend);
        if (hasComputeDust) {
          badgeEl.title = `${badgeEl.title} · Compute 粒子 ${computeDust.particleCount}`;
        }

        spaceMeshItems.length = 0;
        surfaceMeshItems.length = 0;
        const cosmicSkyItem: RenderSubmissionItem = {
          mesh: unitSphere,
          material: cosmicSkyMaterial,
          worldMatrix: cosmicSkyMatrix,
          castShadow: false,
        };
        spaceMeshItems.push(cosmicSkyItem);
        surfaceMeshItems.push(cosmicSkyItem);
        for (let i = 0; i < STAR_COUNT; i++) {
          const mat = starMaterials[i];
          const wm = starMatrices[i];
          if (!mat || !wm) continue;
          const starItem: RenderSubmissionItem = {
            mesh: unitSphere,
            material: mat,
            worldMatrix: wm,
            castShadow: false,
          };
          spaceMeshItems.push(starItem);
          surfaceMeshItems.push(starItem);
        }

        spaceMeshItems.push(
          {
            mesh: unitSphere,
            material: planetMaterial,
            worldMatrix: planetMatrix,
            castShadow: false,
          },
          {
            mesh: unitSphere,
            material: cloudMaterial,
            worldMatrix: cloudMatrix,
            castShadow: false,
          },
          {
            mesh: unitSphere,
            material: atmoShellMaterial,
            worldMatrix: atmoMatrix,
            castShadow: false,
          },
        );
        surfaceMeshItems.push(
          {
            mesh: groundMesh,
            material: groundMaterial,
            worldMatrix: surfaceView.groundMatrix,
            castShadow: false,
          },
          {
            mesh: horizonDomeMesh,
            material: horizonDomeMaterial,
            worldMatrix: surfaceView.groundMatrix,
            castShadow: false,
          },
        );

        const env = renderer.environment;
        Object.assign(env.clearColor, { r: 0.003, g: 0.005, b: 0.014, a: 1 });
        env.sky.enabled = false;
        env.shadows.enabled = false;
        env.sun.intensity = 0;
        Object.assign(env.ambient.skyColor, { r: 0.07, g: 0.1, b: 0.18, a: 1 });
        Object.assign(env.ambient.groundColor, { r: 0.03, g: 0.04, b: 0.08, a: 1 });
        env.ambient.intensity = 0.14;
        env.ambient.iblIntensity = 0;

        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'aces';
        env.postProcess.exposure = 1.06;
        env.postProcess.contrast = 1.06;
        env.postProcess.saturation = 1.08;
        env.postProcess.vignette = 0.16;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = 0.86;
        env.postProcess.bloomIntensity = 0.34;
        env.postProcess.bloomRadius = 1.45;
        env.postProcess.fxaaEnabled = true;

        env.pointLights.length = 0;
        starLights.length = 0;
        for (let i = 0; i < STAR_COUNT; i++) {
          const s = stars[i];
          if (!s) continue;
          const light = createPointLight(
            {
              x: sim.pos[i * 3] ?? 0,
              y: sim.pos[i * 3 + 1] ?? 0,
              z: sim.pos[i * 3 + 2] ?? 0,
            },
            { r: s.coreColor.r, g: s.coreColor.g, b: s.coreColor.b, a: 1 },
            16 * s.luminosity,
            90,
          );
          env.pointLights.push(light);
          starLights.push(light);
        }
        syncStarVisualMeta();
        updateHud(true);
      },
      update: (dt) => {
        const clampedDt = Math.min(dt, 0.05);
        elapsed += clampedDt;
        hudAccum += clampedDt;
        lastDustDt = paused ? 0 : clampedDt * timeScale;

        const simDt = clampedDt * timeScale;
        if (!paused) {
          sim.step(simDt);
          visuals.recordTrails(sim);
          if (ghostSim) {
            ghostSim.step(simDt);
            visuals.recordGhostTrail(ghostSim);
          }
        }

        const tel = sim.getTelemetry();
        if (tel.engulfedStarIndex >= 0) {
          if (!engulfAnnounced) {
            engulfAnnounced = true;
            engulfTimer = 0;
            const killer = sim.currentPreset.stars[tel.engulfedStarIndex]?.name ?? '恒星';
            showToast(
              `第 ${tel.civilizationNumber} 号文明坠入「${killer}」· 即将开启第 ${tel.civilizationNumber + 1} 号轮回`,
            );
          }
          engulfTimer += clampedDt;
          if (engulfTimer >= 1.6) {
            const nextCiv = sim.reincarnatePlanet();
            ghostSim = null;
            visuals.resetTrails(sim);
            tidal.reset();
            hudCharts.reset(sim.getTelemetry().temperatureK);
            engulfAnnounced = false;
            engulfTimer = 0;
            showToast(`第 ${nextCiv} 号三体文明已在新轨道苏醒`);
          }
        } else {
          engulfAnnounced = false;
          engulfTimer = 0;
        }
        if (!paused) {
          tidal.update(simDt, sim, tel);
        }

        if (!dragging && activePointers.size === 0 && cameraMode === 'barycenter') {
          yaw += clampedDt * 0.04;
        }

        const writeTidalEllipsoidBasis = (
          out: Matrix4,
          bx: number,
          by: number,
          bz: number,
          dx: number,
          dy: number,
          dz: number,
          stretch: number,
        ): void => {
          const squash = 1 / Math.sqrt(stretch);
          const gLen = Math.hypot(dx, dy, dz) || 1;
          const gx = dx / gLen;
          const gy = dy / gLen;
          const gz = dz / gLen;

          let ux = 0;
          let uy = 1;
          let uz = 0;
          if (Math.abs(gy) > 0.92) {
            ux = 1;
            uy = 0;
            uz = 0;
          }
          let t1x = uy * gz - uz * gy;
          let t1y = uz * gx - ux * gz;
          let t1z = ux * gy - uy * gx;
          const t1Len = Math.hypot(t1x, t1y, t1z) || 1;
          t1x /= t1Len;
          t1y /= t1Len;
          t1z /= t1Len;
          const t2x = gy * t1z - gz * t1y;
          const t2y = gz * t1x - gx * t1z;
          const t2z = gx * t1y - gy * t1x;

          const tm = out.elements;
          tm[0] = gx * stretch;
          tm[1] = gy * stretch;
          tm[2] = gz * stretch;
          tm[3] = 0;
          tm[4] = t1x * squash;
          tm[5] = t1y * squash;
          tm[6] = t1z * squash;
          tm[7] = 0;
          tm[8] = t2x * squash;
          tm[9] = t2y * squash;
          tm[10] = t2z * squash;
          tm[11] = 0;
          tm[12] = bx;
          tm[13] = by;
          tm[14] = bz;
          tm[15] = 1;
        };

        // Update 3 independent spectral stars (with volume-preserving mutual Roche tidal elongation) + 3 dynamic point lights
        const stars = sim.currentPreset.stars;
        for (let i = 0; i < STAR_COUNT; i++) {
          const s = stars[i];
          const wm = starMatrices[i];
          const mat = starMaterials[i];
          if (!s || !wm || !mat) continue;

          const x = sim.pos[i * 3] ?? 0;
          const y = sim.pos[i * 3 + 1] ?? 0;
          const z = sim.pos[i * 3 + 2] ?? 0;
          const rad = sim.radii[i] ?? s.radius;

          // Dominant companion star tidal pull proportional to M_comp * (R_star / d)^3
          let maxTidalPull = 0;
          let pullDx = 1;
          let pullDy = 0;
          let pullDz = 0;
          for (let j = 0; j < STAR_COUNT; j++) {
            if (j === i) continue;
            const dx = (sim.pos[j * 3] ?? 0) - x;
            const dy = (sim.pos[j * 3 + 1] ?? 0) - y;
            const dz = (sim.pos[j * 3 + 2] ?? 0) - z;
            const d = Math.max(rad * 1.15, Math.hypot(dx, dy, dz));
            const ratio = rad / d;
            const pull = (sim.masses[j] ?? 1) * ratio * ratio * ratio;
            if (pull > maxTidalPull) {
              maxTidalPull = pull;
              pullDx = dx;
              pullDy = dy;
              pullDz = dz;
            }
          }
          // Subtle, physically convincing volume-preserving stellar elongation (max ~1.16x -> ~1.25x aspect ratio)
          const starStretch = 1 + clamp((maxTidalPull - 0.008) * 1.9, 0, 0.16);
          if (starStretch > 1.003) {
            writeTidalEllipsoidBasis(
              tidalAlignMatrix,
              x,
              y,
              z,
              pullDx,
              pullDy,
              pullDz,
              starStretch,
            );
            scratchPos.set(0, 0, 0);
            scratchQuat.fromEuler(0.14 * (i - 1), elapsed * s.spinSpeed, 0.08 * i);
            scratchScale.set(rad, rad, rad);
            spinMatrix.compose(scratchPos, scratchQuat, scratchScale);
            wm.multiplyMatrices(tidalAlignMatrix, spinMatrix);
          } else {
            scratchPos.set(x, y, z);
            scratchScale.set(rad, rad, rad);
            scratchQuat.fromEuler(0.14 * (i - 1), elapsed * s.spinSpeed, 0.08 * i);
            wm.compose(scratchPos, scratchQuat, scratchScale);
          }

          mat.uvOffset[0] = (elapsed * (0.012 + i * 0.004)) % 1;
          mat.uvOffset[1] = Math.sin(elapsed * 0.18 + i) * 0.03;
          const emBoost =
            1.48 +
            tel.reconnectionEnergy * 0.35 +
            clamp(maxTidalPull * 3.5, 0, 0.25) +
            0.06 * Math.sin(elapsed * 1.4 + i);
          mat.emissiveColor.set(emBoost, emBoost, emBoost, 1);

          const light = starLights[i];
          if (light) {
            light.position.set(x, y, z);
            const occ = sim.starOccultation[i] ?? 0;
            const lum = sim.luminosities[i] ?? s.luminosity;
            light.intensity = (cameraMode === 'surface' ? 24 : 18) * lum * (1 - 0.85 * occ);
          }
        }

        // Hero Trisolaris planet crust + rotating 3D cyclone cloud + independent outer Rayleigh halo
        // Subtle, physically realistic Roche tidal elongation (max 1.14x -> ~1.22x aspect ratio only at breakup)
        const px = sim.pos[PLANET_INDEX * 3] ?? 0;
        const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
        const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;
        const stretch = 1 + tel.tidalStress * 0.14;

        const ns = clamp(tel.nearestStarIndex, 0, STAR_COUNT - 1);
        writeTidalEllipsoidBasis(
          tidalAlignMatrix,
          px,
          py,
          pz,
          (sim.pos[ns * 3] ?? 0) - px,
          (sim.pos[ns * 3 + 1] ?? 0) - py,
          (sim.pos[ns * 3 + 2] ?? 0) - pz,
          stretch,
        );

        scratchPos.set(0, 0, 0);
        scratchQuat.fromEuler(0.24, elapsed * 0.42, 0.08);
        scratchScale.set(PLANET_RADIUS, PLANET_RADIUS, PLANET_RADIUS);
        spinMatrix.compose(scratchPos, scratchQuat, scratchScale);
        planetMatrix.multiplyMatrices(tidalAlignMatrix, spinMatrix);

        scratchQuat.fromEuler(0.24, elapsed * 0.58 + 0.6, 0.08);
        const cloudR = PLANET_RADIUS * 1.036;
        scratchScale.set(cloudR, cloudR, cloudR);
        spinMatrix.compose(scratchPos, scratchQuat, scratchScale);
        cloudMatrix.multiplyMatrices(tidalAlignMatrix, spinMatrix);

        const atmoR = PLANET_RADIUS * 1.12;
        scratchQuat.identity();
        scratchScale.set(atmoR, atmoR, atmoR);
        spinMatrix.compose(scratchPos, scratchQuat, scratchScale);
        atmoMatrix.multiplyMatrices(tidalAlignMatrix, spinMatrix);

        // Compute dynamic 3-star spectral flux weights for live atmospheric Rayleigh rim color
        let fluxSum = 0.001;
        let rimR = 0;
        let rimG = 0;
        let rimB = 0;
        for (let i = 0; i < STAR_COUNT; i++) {
          const st = stars[i];
          if (!st) continue;
          const dx = (sim.pos[i * 3] ?? 0) - px;
          const dy = (sim.pos[i * 3 + 1] ?? 0) - py;
          const dz = (sim.pos[i * 3 + 2] ?? 0) - pz;
          const d2 = Math.max(1.0, dx * dx + dy * dy + dz * dz);
          const occ = sim.starOccultation[i] ?? 0;
          const w = ((sim.luminosities[i] ?? st.luminosity) * (1 - 0.85 * occ)) / d2;
          fluxSum += w;
          rimR += st.rimColor.r * w;
          rimG += st.rimColor.g * w;
          rimB += st.rimColor.b * w;
        }
        rimR /= fluxSum;
        rimG /= fluxSum;
        rimB /= fluxSum;

        const heat = clamp((tel.temperatureK - 355) / 260, 0, 1);
        const cold = clamp((238 - tel.temperatureK) / 110, 0, 1);
        const magma = clamp(Math.max(heat, tel.tidalStress * 0.95), 0, 1);

        // Blend natural nitrogen-oxygen cerulean scatter with live 3-star spectral tint & Era state
        const scatterR = clamp(0.24 + rimR * 0.65 + magma * 0.55 - cold * 0.08, 0.12, 1.55);
        const scatterG = clamp(0.54 + rimG * 0.45 - magma * 0.14 + cold * 0.16, 0.22, 1.45);
        const scatterB = clamp(0.86 + rimB * 0.42 - magma * 0.52 + cold * 0.35, 0.18, 1.65);
        if (cloudMaterial.stylized) {
          cloudMaterial.stylized.rimColor.set(scatterR, scatterG, scatterB, 1);
          cloudMaterial.stylized.rimIntensity = 1.35 + magma * 0.6 + cold * 0.3;
        }
        if (atmoShellMaterial.stylized) {
          atmoShellMaterial.stylized.rimColor.set(
            scatterR * 1.12,
            scatterG * 1.12,
            scatterB * 1.12,
            1,
          );
          atmoShellMaterial.stylized.rimIntensity = 1.5 + magma * 0.95 + cold * 0.35;
        }

        // Crust responds to Era: frosty ice tint when frozen, blazing tectonic lava fissures when scorched!
        planetMaterial.baseColor.r = 1 - cold * 0.08 + magma * 0.14;
        planetMaterial.baseColor.g = 1 + cold * 0.08 - magma * 0.18;
        planetMaterial.baseColor.b = 1 + cold * 0.22 - magma * 0.35;
        planetMaterial.emissiveColor.r = 0.05 + magma * 3.4;
        planetMaterial.emissiveColor.g = 0.035 + magma * 0.92 + cold * 0.02;
        planetMaterial.emissiveColor.b = 0.015 + magma * 0.2 + cold * 0.05;

        // Clouds thicken icy-blue in extreme cold, vaporize thinner & glow amber in scorching heat
        cloudMaterial.baseColor.r = 0.94 + magma * 0.2 - cold * 0.06;
        cloudMaterial.baseColor.g = 0.97 - magma * 0.22 + cold * 0.03;
        cloudMaterial.baseColor.b = 1.0 - magma * 0.48 + cold * 0.08;
        cloudMaterial.baseColor.a = clamp(0.76 + cold * 0.18 - magma * 0.42, 0.24, 0.94);
        if (cloudMaterial.stylized) {
          cloudMaterial.stylized.rimColor.set(
            0.36 + magma * 1.35 + cold * 0.24,
            0.78 - magma * 0.24 + cold * 0.16,
            1.35 - magma * 1.05 + cold * 0.18,
            1,
          );
          cloudMaterial.stylized.rimIntensity = 1.6 + magma * 0.7;
        }

        // Surface terrain temperature tinting
        groundMaterial.baseColor.r = 0.92 - cold * 0.12 + magma * 0.18;
        groundMaterial.baseColor.g = 0.86 + cold * 0.08 - magma * 0.22;
        groundMaterial.baseColor.b = 0.82 + cold * 0.32 - magma * 0.35;
        groundMaterial.emissiveColor.r = 0.008 + magma * 0.24;
        groundMaterial.emissiveColor.g = 0.008 + magma * 0.05 + cold * 0.02;
        groundMaterial.emissiveColor.b = 0.012 + cold * 0.05;

        const renderer = engine.resolve(RENDERER_TOKEN) as ForwardRenderer;
        const env = renderer.environment;
        const pp = env.postProcess;
        const engulfFlash = engulfAnnounced
          ? Math.sin(clamp(engulfTimer / 1.6, 0, 1) * Math.PI)
          : 0;
        pp.bloomIntensity = clamp(
          0.32 +
            magma * 0.2 +
            tel.reconnectionEnergy * 0.08 +
            engulfFlash * 0.55 +
            (tel.era === 'three-suns-aloft' ? 0.1 : 0),
          0.26,
          0.95,
        );
        pp.temperature = clamp(magma * 0.32 - cold * 0.28 + engulfFlash * 0.25, -0.35, 0.45);
        pp.exposure = clamp(1.06 + magma * 0.14 - cold * 0.06 + engulfFlash * 0.32, 0.96, 1.48);

        if (cameraMode === 'surface') {
          const sf = surfaceView.update(clampedDt, sim, tel, surfaceYaw, surfacePitch);
          Object.assign(env.clearColor, {
            r: sf.skyClearR,
            g: sf.skyClearG,
            b: sf.skyClearB,
            a: 1,
          });
          // Premultiply RGB by alpha/visibility so additive blending obeys intensity cleanly on both backends
          horizonDomeMaterial.baseColor.set(
            sf.horizonR * sf.horizonAlpha,
            sf.horizonG * sf.horizonAlpha,
            sf.horizonB * sf.horizonAlpha,
            sf.horizonAlpha,
          );
          surfaceStarVis = sf.starVisibility;
          const skyVis = 0.92 * sf.starVisibility;
          cosmicSkyMaterial.baseColor.set(skyVis, skyVis, skyVis, skyVis);
          Object.assign(env.ambient.skyColor, {
            r: 0.07 + sf.skyClearR * 0.85,
            g: 0.1 + sf.skyClearG * 0.85,
            b: 0.18 + sf.skyClearB * 0.85,
            a: 1,
          });
          Object.assign(env.ambient.groundColor, {
            r: 0.03 + sf.daylight * 0.18,
            g: 0.04 + sf.daylight * 0.16,
            b: 0.08 + sf.daylight * 0.15,
            a: 1,
          });
          env.ambient.intensity = clamp(0.05 + sf.daylight * 0.58, 0.05, 0.72);
          pp.bloomIntensity *= 1 - sf.daylight * 0.28;
        } else {
          Object.assign(env.clearColor, { r: 0.002, g: 0.004, b: 0.011, a: 1 });
          Object.assign(env.ambient.skyColor, { r: 0.07, g: 0.1, b: 0.18, a: 1 });
          Object.assign(env.ambient.groundColor, { r: 0.03, g: 0.04, b: 0.08, a: 1 });
          cosmicSkyMaterial.baseColor.set(1, 1, 1, 0.92);
          env.ambient.intensity = 0.06;
          if (cameraMode === 'planet') {
            desiredTarget.set(px, py, pz);
          } else {
            desiredTarget.set(0, 0, 0);
          }
          const damp = 1 - Math.exp(-clampedDt * 7.5);
          camTarget.x += (desiredTarget.x - camTarget.x) * damp;
          camTarget.y += (desiredTarget.y - camTarget.y) * damp;
          camTarget.z += (desiredTarget.z - camTarget.z) * damp;
          distance += (targetDistance - distance) * damp;
        }

        updateHud();

        fpsFrames++;
        fpsAccum += clampedDt;
        if (fpsAccum >= 0.4) {
          fpsEl.textContent = `${Math.round(fpsFrames / fpsAccum)} FPS`;
          fpsFrames = 0;
          fpsAccum = 0;
        }
      },
      render: () => {
        if (!texOpticalFlare || !texPinpointStar || !texMoltenShard || !texNebulaVapor) return;
        const backend = engine.resolve(RENDER_BACKEND_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN) as ForwardRenderer;
        const vp = engine.getViewport();

        camera.setClipDepth(backend.clipDepth);
        camera.applyViewport(vp);

        let cx: number;
        let cy: number;
        let cz: number;
        if (cameraMode === 'surface') {
          camera.setFovY(surfaceFovDeg * DEG_TO_RAD);
          cx = surfaceView.eyePos.x;
          cy = surfaceView.eyePos.y;
          cz = surfaceView.eyePos.z;
          camera.position.set(cx, cy, cz);
          camera.lookAt(surfaceView.lookTarget, surfaceView.upDir);
        } else {
          camera.setFovY(46 * DEG_TO_RAD);
          const cp = Math.cos(pitch);
          cx = camTarget.x + distance * cp * Math.sin(yaw);
          cy = camTarget.y + distance * Math.sin(pitch);
          cz = camTarget.z + distance * cp * Math.cos(yaw);
          camera.position.set(cx, cy, cz);
          camera.lookAt(camTarget, Vector3.UP);
        }
        camera.updateMatrices();
        cosmicSkyMatrix.compose(
          scratchPos.set(cx, cy, cz),
          scratchQuat.identity(),
          scratchScale.set(280, 280, 280),
        );

        const tel = sim.getTelemetry();
        const isSurface = cameraMode === 'surface';
        const billboards: InstancedBillboardBatch[] = [];
        visuals.appendCosmicBackdrop(billboards, texPinpointStar, isSurface ? surfaceStarVis : 1.0);
        billboards.push(
          visuals.buildOpticalHaloBatch(
            sim,
            elapsed,
            cx,
            cy,
            cz,
            tel.reconnectionEnergy,
            texOpticalFlare,
          ),
        );
        tidal.appendBatches(billboards, texMoltenShard, texNebulaVapor, elapsed);

        const ribbons: RibbonBatch[] = [];
        if (showTrails && !isSurface) {
          const trailBatch = visuals.buildTrailRibbonBatch(sim, tel.temperatureK, elapsed);
          if (trailBatch) ribbons.push(trailBatch);
        }
        if (!isSurface) {
          const cometBatch = visuals.buildCometTailBatch(
            sim,
            tel.temperatureK,
            tel.tidalStress,
            tel.nearestStarIndex,
            elapsed,
          );
          if (cometBatch) ribbons.push(cometBatch);
          const armBatch = tidal.buildTidalArmRibbon(sim, tel, elapsed);
          if (armBatch) ribbons.push(armBatch);
        }

        const debugBatch = isSurface
          ? null
          : visuals.buildAstrolabeBatch(
              sim,
              showVectors,
              ghostSim,
              labOpen ? selectedStarIdx : -1,
              tel.tidalStress,
              elapsed,
            );

        const instancedMeshes: InstancedMeshBatch[] = [];
        if (!isSurface && debrisMeshHandle) {
          const debrisBatch = tidal.buildDebrisBatch(debrisMeshHandle, debrisMaterial);
          if (debrisBatch) instancedMeshes.push(debrisBatch);
          lastDebrisCount = debrisBatch?.instanceCount ?? 0;
        } else {
          lastDebrisCount = 0;
        }
        computeDust.stepAndPrepare(lastDustDt, elapsed, sim, camera, isSurface);

        renderer.renderFrame(
          camera.getViewSnapshot(),
          vp,
          isSurface ? surfaceMeshItems : spaceMeshItems,
          undefined,
          0xffffffff,
          billboards,
          debugBatch,
          [],
          [],
          ribbons,
          instancedMeshes,
        );
      },
      dispose: () => {
        computeDust.dispose();
        debrisMeshHandle = null;
        spaceMeshItems.length = 0;
        surfaceMeshItems.length = 0;
      },
    });

  await engine.initialize();
  (
    window as {
      __TB_METRICS?: () => {
        backend: string;
        debrisCount: number;
        computeActive: boolean;
        computeParticles: number;
        tidalStress: number;
      };
    }
  ).__TB_METRICS = () => ({
    backend: engine.resolve(RENDER_BACKEND_TOKEN).backendId,
    debrisCount: lastDebrisCount,
    computeActive: computeDust.isActive,
    computeParticles: computeDust.particleCount,
    tidalStress: sim.getTelemetry().tidalStress,
  });
  const activeCanvas = getEl<HTMLCanvasElement>('tb-canvas');
  engine.resizeViewport(measureViewport(activeCanvas, mobile));
  engine.start();

  // Pointer orbit, pinch zoom, and 3D star ray picking
  activeCanvas.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    activeCanvas.setPointerCapture(e.pointerId);
    if (activePointers.size === 1) {
      dragging = true;
      dragMovedPx = 0;
      lastX = e.clientX;
      lastY = e.clientY;
    } else if (activePointers.size === 2) {
      dragging = false;
      const pts = Array.from(activePointers.values());
      const p0 = pts[0];
      const p1 = pts[1];
      if (p0 && p1) prevPinchDist = Math.hypot(p0.x - p1.x, p0.y - p1.y);
    }
  });

  activeCanvas.addEventListener('pointermove', (e) => {
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (activePointers.size === 2 && cameraMode !== 'surface') {
      const pts = Array.from(activePointers.values());
      const p0 = pts[0];
      const p1 = pts[1];
      if (p0 && p1) {
        const dist = Math.hypot(p0.x - p1.x, p0.y - p1.y);
        if (prevPinchDist > 4) {
          const minD = cameraMode === 'planet' ? 1.5 : 7.5;
          const maxD = cameraMode === 'planet' ? 24.0 : 68.0;
          targetDistance = clamp(targetDistance * (prevPinchDist / Math.max(4, dist)), minD, maxD);
        }
        prevPinchDist = dist;
      }
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    dragMovedPx += Math.hypot(dx, dy);
    lastX = e.clientX;
    lastY = e.clientY;

    if (cameraMode === 'surface') {
      surfaceYaw -= dx * 0.0055;
      surfacePitch = clamp(surfacePitch + dy * 0.0045, -0.1, 1.38);
    } else {
      yaw -= dx * 0.0065;
      pitch = clamp(pitch + dy * 0.0055, -1.42, 1.42);
    }
  });

  const endPointer = (e: PointerEvent): void => {
    const wasTap = dragging && dragMovedPx < 7 && activePointers.size === 1;
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) prevPinchDist = 0;
    if (activePointers.size === 0) dragging = false;
    else if (activePointers.size === 1) {
      const only = Array.from(activePointers.values())[0];
      if (only) {
        dragging = true;
        lastX = only.x;
        lastY = only.y;
      }
    }

    if (wasTap && cameraMode !== 'surface') {
      const rect = activeCanvas.getBoundingClientRect();
      camera.screenToRay(
        e.clientX - rect.left,
        e.clientY - rect.top,
        engine.getViewport(),
        pickRay,
      );
      let bestStar = -1;
      let bestT = Infinity;
      for (let i = 0; i < STAR_COUNT; i++) {
        const hitT = raySphereHitDistance(
          pickRay,
          sim.pos[i * 3] ?? 0,
          sim.pos[i * 3 + 1] ?? 0,
          sim.pos[i * 3 + 2] ?? 0,
          (sim.radii[i] ?? 0.75) * 1.8,
        );
        if (hitT > 0 && hitT < bestT) {
          bestT = hitT;
          bestStar = i;
        }
      }
      if (bestStar >= 0) {
        selectedStarIdx = bestStar;
        labOpen = true;
        consolePanel.classList.add('is-lab-open');
        getEl<HTMLButtonElement>('btn-lab').setAttribute('aria-expanded', 'true');
        syncMassUi();
        const starName = sim.currentPreset.stars[bestStar]?.name ?? `恒星 ${bestStar + 1}`;
        showToast(`已选中 ${starName} · 可调节质量或施加蝴蝶微扰`);
      }
    }
  };
  activeCanvas.addEventListener('pointerup', endPointer);
  activeCanvas.addEventListener('pointercancel', endPointer);

  activeCanvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (cameraMode === 'surface') {
        surfaceFovDeg = clamp(surfaceFovDeg + e.deltaY * 0.035, 58, 108);
        return;
      }
      const minD = cameraMode === 'planet' ? 1.5 : 8.5;
      const maxD = cameraMode === 'planet' ? 28.0 : 96.0;
      targetDistance = clamp(targetDistance * (1 + e.deltaY * 0.0011), minD, maxD);
    },
    { passive: false },
  );

  // Controls wiring
  document.querySelectorAll<HTMLButtonElement>('#preset-bar .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.preset as ThreeBodyPresetId | undefined;
      if (id) selectPreset(id);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('#star-picker .star-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.star);
      if (Number.isInteger(idx) && idx >= 0 && idx < STAR_COUNT) {
        selectedStarIdx = idx;
        syncMassUi();
      }
    });
  });

  massInput.addEventListener('input', () => {
    spawnGhostIfNeeded();
    const newMass = Number(massInput.value);
    sim.setStarMass(selectedStarIdx, newMass);
    massValEl.textContent = `${newMass.toFixed(2)} M☉`;
  });

  getEl<HTMLButtonElement>('btn-perturb').addEventListener('click', () => {
    spawnGhostIfNeeded();
    sim.perturbVelocity(selectedStarIdx, 0.015);
    const starName = sim.currentPreset.stars[selectedStarIdx]?.name ?? '恒星';
    showToast(`已对 ${starName} 施加 +1.5% 速度微扰 · 紫色虚线为未扰动幽灵轨道`);
  });

  getEl<HTMLButtonElement>('btn-roche').addEventListener('click', () => {
    const targetStar = sim.triggerRocheDive();
    if (cameraMode === 'barycenter') {
      setCameraMode('planet', false);
    }
    const starName = sim.currentPreset.stars[targetStar]?.name ?? '恒星';
    showToast(`三体行星坠入 ${starName} 洛希极限 · 正在触发潮汐大撕裂！`);
  });

  const btnLab = getEl<HTMLButtonElement>('btn-lab');
  btnLab.addEventListener('click', () => {
    labOpen = !labOpen;
    consolePanel.classList.toggle('is-lab-open', labOpen);
    btnLab.setAttribute('aria-expanded', String(labOpen));
    btnLab.textContent = labOpen ? '收起实验台 ▾' : '扰动/大撕裂 ▴';
  });

  const speedInput = getEl<HTMLInputElement>('ctrl-speed');
  const speedVal = getEl<HTMLElement>('val-speed');
  speedInput.addEventListener('input', () => {
    timeScale = Number(speedInput.value);
    speedVal.textContent = `${timeScale.toFixed(1)}×`;
  });

  const btnTrails = getEl<HTMLButtonElement>('btn-trails');
  btnTrails.addEventListener('click', () => {
    showTrails = !showTrails;
    btnTrails.classList.toggle('is-on', showTrails);
  });

  const btnVectors = getEl<HTMLButtonElement>('btn-vectors');
  btnVectors.addEventListener('click', () => {
    showVectors = !showVectors;
    btnVectors.classList.toggle('is-on', showVectors);
  });

  getEl<HTMLButtonElement>('btn-gallery').addEventListener('click', toggleGalleryHud);
  getEl<HTMLButtonElement>('btn-hud-restore').addEventListener('click', toggleGalleryHud);

  const cycleCameraMode = (): void => {
    const next: CameraMode =
      cameraMode === 'barycenter' ? 'planet' : cameraMode === 'planet' ? 'surface' : 'barycenter';
    setCameraMode(next);
  };
  btnCamera.addEventListener('click', cycleCameraMode);

  const btnPlay = getEl<HTMLButtonElement>('btn-play');
  const togglePause = (): void => {
    paused = !paused;
    btnPlay.textContent = paused ? '继续' : '暂停';
    showToast(paused ? '已暂停模拟' : '继续模拟');
  };
  btnPlay.addEventListener('click', togglePause);

  getEl<HTMLButtonElement>('btn-reset').addEventListener('click', () => {
    selectPreset(sim.currentPreset.id, false);
    showToast(`已重置轨道：${sim.currentPreset.label}`);
  });

  const btnDrawer = getEl<HTMLButtonElement>('btn-drawer');
  btnDrawer.addEventListener('click', () => {
    const expanded = consolePanel.classList.toggle('is-expanded');
    btnDrawer.setAttribute('aria-expanded', String(expanded));
    btnDrawer.textContent = expanded ? '收起 ▾' : '调参 ▴';
  });

  getEl<HTMLButtonElement>('btn-backend').addEventListener('click', () => {
    const activeBackend = engine.resolve(RENDER_BACKEND_TOKEN);
    const next = new URLSearchParams(window.location.search);
    next.set('backend', activeBackend.backendId === 'webgpu' ? 'webgl2' : 'webgpu');
    next.set('preset', sim.currentPreset.id);
    window.location.search = next.toString();
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      togglePause();
    } else if (e.key === 'c' || e.key === 'C') {
      cycleCameraMode();
    } else if (e.key === 'h' || e.key === 'H') {
      toggleGalleryHud();
    } else if (e.key === 'r' || e.key === 'R') {
      selectPreset(sim.currentPreset.id, false);
      showToast(`已重置轨道：${sim.currentPreset.label}`);
    } else if (e.key === '1') selectPreset('chaotic-trisolaris');
    else if (e.key === '2') selectPreset('figure-eight');
    else if (e.key === '3') selectPreset('trinary-scorch');
    else if (e.key === '4') selectPreset('lagrange-dance');
  });

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(activeCanvas, isMobileViewport()));
    hudCharts.resize();
  });

  window.addEventListener('beforeunload', () => {
    engine.dispose();
  });
}

void boot().catch((err: unknown) => {
  console.error('[trisolaris-observatory] boot failed:', err);
});
