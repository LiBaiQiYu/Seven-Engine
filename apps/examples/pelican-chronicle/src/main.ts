import './styles.css';
import { OrbitCameraController, OrthographicCamera, PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEG_TO_RAD, Vector3, clamp } from '@ure/math';
import { PARTICLES_TOKEN, ParticleEmitter, ParticleModule } from '@ure/particles';
import { PHYSICS_TOKEN, PhysicsModule } from '@ure/physics';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type Material,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  type TextureHandle,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule, type VisibleRenderableItem } from '@ure/scene';
import { exampleBackend } from '../../example-backend';
import { loadChronicleArtTextures } from './art-loader';
import { type ChronicleBlackHole, createChronicleBlackHole } from './blackhole-warp';
import { ERAS, type EraDefinition, type EraId } from './eras';
import { type Pelican3DRig, buildPelican3DRig } from './pelican-3d';
import { type ChronicleWorld, buildChronicleWorld } from './world-builder';

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function getEra(id: EraId): EraDefinition {
  const found = ERAS[id];
  if (!found) throw new Error(`Invalid era id ${id}`);
  return found;
}

function measureViewport(canvas: HTMLCanvasElement): ViewportInput {
  const rect = canvas.getBoundingClientRect();
  return {
    logicalWidth: Math.max(1, Math.round(rect.width || window.innerWidth)),
    logicalHeight: Math.max(1, Math.round(rect.height || window.innerHeight)),
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}

function createSoftParticleTexture(renderer: ForwardRenderer): TextureHandle {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = clamp(1 - Math.hypot((x - half) / half, (y - half) / half), 0, 1);
      const o = (y * size + x) * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
      data[o + 3] = Math.round(a * a * 255);
    }
  }
  return renderer.uploadTexture({
    id: 'pelican:soft-particle',
    width: size,
    height: size,
    data,
    generateMipmaps: false,
  });
}

function applyEraEnvironment(
  renderer: ForwardRenderer,
  era: EraDefinition,
  isCompact: boolean,
): void {
  const env = renderer.environment;
  const is3D = era.dimension === '3D';
  Object.assign(env.clearColor, {
    r: era.clearColor[0],
    g: era.clearColor[1],
    b: era.clearColor[2],
    a: era.clearColor[3],
  });
  const sunLen = Math.hypot(era.sunDirection[0], era.sunDirection[1], era.sunDirection[2]) || 1;
  Object.assign(env.sun.direction, {
    x: era.sunDirection[0] / sunLen,
    y: era.sunDirection[1] / sunLen,
    z: era.sunDirection[2] / sunLen,
  });
  Object.assign(env.sun.color, {
    r: era.sunColor[0],
    g: era.sunColor[1],
    b: era.sunColor[2],
    a: 1,
  });
  env.sun.intensity = era.sunIntensity;
  Object.assign(env.ambient.skyColor, {
    r: era.ambientSky[0],
    g: era.ambientSky[1],
    b: era.ambientSky[2],
    a: 1,
  });
  Object.assign(env.ambient.groundColor, {
    r: era.ambientGround[0],
    g: era.ambientGround[1],
    b: era.ambientGround[2],
    a: 1,
  });
  env.ambient.intensity = is3D ? 0.52 : 0.7;
  env.ambient.iblIntensity = is3D ? 0.72 : 0.0;

  env.sky.enabled = era.skyEnabled || era.id === 4;
  env.sky.cloudsEnabled = era.cloudsEnabled;
  if (era.id === 2) {
    Object.assign(env.sky.zenithColor, { r: 0.16, g: 0.1, b: 0.2, a: 1 });
    Object.assign(env.sky.horizonColor, { r: 0.88, g: 0.44, b: 0.18, a: 1 });
    env.sky.cloudCoverage = 0.48;
    env.sky.cloudSpeed = 0.42;
    env.sky.sunDiscSize = 0.035;
    env.sky.sunHaloIntensity = 0.65;
  } else if (era.id === 3) {
    Object.assign(env.sky.zenithColor, { r: 0.04, g: 0.28, b: 0.78, a: 1 });
    Object.assign(env.sky.horizonColor, { r: 0.46, g: 0.78, b: 0.96, a: 1 });
    env.sky.cloudCoverage = 0.44;
    env.sky.cloudSpeed = 0.36;
    env.sky.sunDiscSize = 0.032;
    env.sky.sunHaloIntensity = 0.7;
  } else if (era.id === 4) {
    Object.assign(env.sky.zenithColor, { r: 0.006, g: 0.009, b: 0.028, a: 1 });
    Object.assign(env.sky.horizonColor, { r: 0.038, g: 0.022, b: 0.088, a: 1 });
    env.sky.sunDiscSize = 0.002;
    env.sky.sunHaloIntensity = 0.12;
  }

  env.volumetricFog.enabled = era.fogEnabled;
  Object.assign(env.volumetricFog.fogColor, {
    r: era.fogColor[0],
    g: era.fogColor[1],
    b: era.fogColor[2],
    a: 1,
  });
  env.volumetricFog.density = era.fogDensity;

  env.shadows.enabled = is3D;
  env.shadows.technique = 'csm';
  env.shadows.cascadeCount = 3;
  env.shadows.resolution = isCompact ? 1024 : 2048;
  env.shadows.csmMaxDistance = 52;
  env.shadows.orthoExtent = 20;
  env.shadows.bias = 0.0018;
  env.shadows.normalBias = 0.04;
  env.shadows.pcfEnabled = true;

  env.refraction.enabled = true;
  env.refraction.quality = 'full';
  env.refraction.sceneColorPyramidEnabled = true;

  env.ssr.enabled = era.id === 3 || era.id === 4;
  env.ssr.hiZEnabled = true;
  env.ssr.halfResolution = true;
  env.ssr.intensity = era.id === 4 ? 0.95 : 0.75;
  env.ssr.maxSteps = 28;
  env.ssr.maxRoughness = 0.45;
  env.ssr.temporalBlend = 0.8;

  env.postProcess.enabled = true;
  env.postProcess.toneMapping = 'aces';
  env.postProcess.exposure = era.exposure;
  env.postProcess.bloomEnabled = true;
  env.postProcess.bloomIntensity = era.bloomIntensity;
  env.postProcess.bloomThreshold = era.bloomThreshold;
  env.postProcess.fxaaEnabled = true;
}

async function bootstrap(): Promise<void> {
  const initialCanvas = getEl<HTMLCanvasElement>('viewport');
  const loadingOverlay = getEl<HTMLElement>('loading-overlay');
  const loadingText = getEl<HTMLElement>('loading-text');
  const dimBadge = getEl<HTMLElement>('dimension-badge');
  const eraYearEl = getEl<HTMLElement>('era-year');
  const eraTitleEl = getEl<HTMLElement>('era-title');
  const statFps = getEl<HTMLElement>('stat-fps');
  const statBike = getEl<HTMLElement>('stat-bike');
  const dimDetailEl = getEl<HTMLElement>('dimension-detail');
  const storyTitleEl = getEl<HTMLElement>('story-title');
  const storyTextEl = getEl<HTMLElement>('story-text');
  const warpBanner = getEl<HTMLElement>('warp-banner');
  const timelineProgress = getEl<HTMLElement>('timeline-progress');
  const btnAutoplay = getEl<HTMLButtonElement>('btn-autoplay');
  const btnBlackHole = getEl<HTMLButtonElement>('btn-blackhole');
  const btnConcept = getEl<HTMLButtonElement>('btn-concept');
  const btnCloseConcept = getEl<HTMLButtonElement>('btn-close-concept');
  const conceptModal = getEl<HTMLElement>('concept-modal');
  const eraButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.era-btn'));

  const initialVp = measureViewport(initialCanvas);
  const isCompact = initialVp.logicalWidth < 768;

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

  const orthoCam = new OrthographicCamera({
    position: new Vector3(0, 0, 12),
    orthoSize: 6.2,
    near: 0.1,
    far: 50,
    fitMode: 'contain',
  });
  const perspCam = new PerspectiveCamera({
    fovY: 46 * DEG_TO_RAD,
    near: 0.25,
    far: 240,
  });
  const orbit = new OrbitCameraController({
    target: new Vector3(2.4, 2.35, -0.4),
    yaw: 0.24,
    pitch: 0.18,
    distance: 13.8,
    minDistance: 6.5,
    maxDistance: 28,
    minPitch: 0.04,
    maxPitch: 0.92,
  });

  const materials = new Map<string, Material>();
  const visibleBuf: VisibleRenderableItem[] = [];
  const submissions: RenderSubmissionItem[] = [];
  const billboardBatches: InstancedBillboardBatch[] = [];

  let world: ChronicleWorld | null = null;
  let pelican3D: Pelican3DRig | null = null;
  let blackHole: ChronicleBlackHole | null = null;
  let trailEmitter: ParticleEmitter | null = null;
  let particleTex: TextureHandle | null = null;

  let currentEraId: EraId = 0;
  let eraElapsed = 0;
  let autoPlay = true;
  let simTime = 0;
  let fpsSmooth = 60;
  let hudAccum = 0;
  let bikeSpeed = 5.4;
  let jumpY = 0;
  let jumpVel = 0;
  let keysLeft = false;
  let keysRight = false;
  let pendingLookX = 0;
  let pendingLookY = 0;
  let pendingZoom = 0;

  const updateEraHud = (era: EraDefinition): void => {
    document.documentElement.style.setProperty('--accent', era.accentHex);
    dimBadge.textContent = `${era.dimension} · ${era.dimension === '2D' ? '正交平面' : era.dimension === '2.5D' ? '多层视差' : '透视三维'}`;
    eraYearEl.textContent = era.yearLabel;
    eraTitleEl.textContent = `${era.name} · ${era.englishName}`;
    statBike.textContent = era.bikeTitle;
    dimDetailEl.textContent = era.dimensionDetail;
    storyTitleEl.textContent = era.storyTitle;
    storyTextEl.textContent = era.storyText;
    for (const btn of eraButtons) {
      btn.classList.toggle('active', Number(btn.dataset['era']) === era.id);
    }
  };

  let rendererRef: ForwardRenderer | null = null;

  const applyEraImmediate = (nextId: EraId): void => {
    currentEraId = nextId;
    eraElapsed = 0;
    const era = getEra(currentEraId);
    updateEraHud(era);
    pelican3D?.setEraStyle(nextId);
    if (rendererRef) {
      applyEraEnvironment(rendererRef, era, isCompact);
    }
    if (nextId === 2) {
      orbit.target.set(2.2, 2.2, -0.4);
      orbit.yaw = 0.22;
      orbit.pitch = 0.16;
      orbit.distance = 13.6;
    } else if (nextId === 3) {
      orbit.target.set(2.4, 2.1, -0.6);
      orbit.yaw = 0.34;
      orbit.pitch = 0.22;
      orbit.distance = 14.5;
    } else if (nextId === 4) {
      orbit.target.set(3.4, 2.75, -0.8);
      orbit.yaw = 0.28;
      orbit.pitch = 0.16;
      orbit.distance = 15.6;
    }
  };

  const transitionToEra = (targetId: EraId, immediate = false): void => {
    if (immediate || !blackHole) {
      applyEraImmediate(targetId);
      return;
    }
    if (blackHole.isWarping()) return;
    blackHole.triggerWarp(() => applyEraImmediate(targetId));
  };

  engine
    .registerModule(new SceneModule('PelicanChronicle'))
    .registerModule(new PhysicsModule({ gravity: null }))
    .registerModule(new ParticleModule())
    .registerModule(
      exampleBackend(
        initialCanvas,
        getEl<HTMLElement>('backend'),
        new URLSearchParams(location.search).get('backend') === 'webgpu',
      ),
    )
    .registerModule(new RendererModule())
    .registerModule({
      name: 'pelican-chronicle-app',
      requires: [SCENE_TOKEN, PHYSICS_TOKEN, PARTICLES_TOKEN, RENDERER_TOKEN, RENDER_BACKEND_TOKEN],
      initialize: async (ctx) => {
        const scene = ctx.resolve(SCENE_TOKEN);
        const physics = ctx.resolve(PHYSICS_TOKEN);
        const particles = ctx.resolve(PARTICLES_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        const backend = ctx.resolve(RENDER_BACKEND_TOKEN);
        rendererRef = renderer;

        orthoCam.setClipDepth(backend.clipDepth);
        perspCam.setClipDepth(backend.clipDepth);

        loadingText.textContent = '正在解码 Nano Banana 手绘插画并提取 2D/2.5D 角色精灵…';
        const art = await loadChronicleArtTextures(renderer);
        particleTex = createSoftParticleTexture(renderer);

        world = buildChronicleWorld(scene, renderer, art, materials);
        pelican3D = buildPelican3DRig(scene, renderer, materials);
        blackHole = createChronicleBlackHole(scene, physics, renderer, particles, materials);

        trailEmitter = new ParticleEmitter({
          id: 'pelican:trail',
          position: { x: -1.3, y: 1.2, z: 0 },
          shape: { kind: 'sphere', radius: 0.35 },
          maxParticles: 240,
          emissionRate: 48,
          minLifetime: 0.55,
          maxLifetime: 1.25,
          minSpeed: 1.5,
          maxSpeed: 3.8,
          acceleration: { x: -4.2, y: 0.85, z: 0 },
          drag: 0.3,
          blendMode: 'additive',
          shadingMode: 'spark',
          sizeOverLifetime: [
            { time: 0, value: 0.24 },
            { time: 0.6, value: 0.42 },
            { time: 1, value: 0.04 },
          ],
          colorOverLifetime: [
            { time: 0, color: { r: 0.95, g: 0.86, b: 0.72, a: 0.65 } },
            { time: 1, color: { r: 0.95, g: 0.86, b: 0.72, a: 0.0 } },
          ],
        });
        particles.addEmitter(trailEmitter);

        applyEraImmediate(0);
        loadingOverlay.classList.add('hidden');
      },
      update: (dt) => {
        const backend = engine.resolve(RENDER_BACKEND_TOKEN);
        if (backend.isContextLost || !world || !pelican3D || !blackHole) return;

        const safeDt = Math.min(0.05, Math.max(0, dt));
        simTime += safeDt;

        const targetSpeed = keysRight ? 10.5 : keysLeft ? 2.4 : 5.6;
        bikeSpeed += (targetSpeed - bikeSpeed) * Math.min(1, safeDt * 6);
        if (jumpY > 0 || jumpVel > 0) {
          jumpY += jumpVel * safeDt;
          jumpVel -= 22 * safeDt;
          if (jumpY <= 0) {
            jumpY = 0;
            jumpVel = 0;
          }
        }

        const era = getEra(currentEraId);
        const is3D = era.dimension === '3D';
        const warpPeak = blackHole.warpFactor();
        warpBanner.classList.toggle('visible', blackHole.isWarping());

        if (autoPlay && !blackHole.isWarping()) {
          eraElapsed += safeDt;
          if (eraElapsed >= era.durationSec) {
            const nextEra = ((currentEraId + 1) % ERAS.length) as EraId;
            transitionToEra(nextEra);
          }
        }
        const totalFrac = (currentEraId + clamp(eraElapsed / era.durationSec, 0, 1)) / ERAS.length;
        timelineProgress.style.width = `${(totalFrac * 100).toFixed(1)}%`;

        world.update(safeDt, simTime, currentEraId, bikeSpeed, jumpY, warpPeak);
        pelican3D.update(
          safeDt,
          simTime,
          bikeSpeed,
          jumpY,
          keysRight ? 0.4 : keysLeft ? -0.35 : 0,
          is3D,
        );
        blackHole.update(safeDt, simTime, era, is3D);

        if (trailEmitter) {
          trailEmitter.enabled = currentEraId >= 1;
          if (currentEraId === 1) {
            trailEmitter.position.set(2.5, 3.8, 0.5);
          } else if (currentEraId === 2) {
            trailEmitter.position.set(-1.1, 1.85 + jumpY, 0);
          } else {
            trailEmitter.position.set(-1.35, 0.8 + jumpY, 0);
          }
        }

        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        const particles = engine.resolve(PARTICLES_TOKEN);
        const vp = engine.getViewport();

        renderer.environment.pointLights.length = 0;
        if (is3D) {
          renderer.environment.pointLights.push(blackHole.light, ...world.eraLights);
        }

        let camView;
        let frustum;
        if (is3D) {
          orbit.yaw += Math.sin(simTime * 0.25) * safeDt * 0.025;
          orbit.update(perspCam, {
            lookDeltaX: pendingLookX,
            lookDeltaY: pendingLookY,
            zoomDelta: pendingZoom,
          });
          pendingLookX = 0;
          pendingLookY = 0;
          pendingZoom = 0;
          perspCam.applyViewport(vp);
          camView = perspCam.getViewSnapshot();
          frustum = perspCam.frustum;
        } else {
          pendingLookX = 0;
          pendingLookY = 0;
          pendingZoom = 0;
          const swayX = currentEraId === 1 ? Math.sin(simTime * 0.7) * 0.45 : 0;
          orthoCam.position.set(swayX, 0, 12);
          orthoCam.lookAt({ x: swayX * 0.15, y: 0, z: 0 });
          orthoCam.applyViewport(vp);
          camView = orthoCam.getViewSnapshot();
          frustum = orthoCam.frustum;
        }

        scene.updateWorldMatrices();
        scene.collectVisibleRenderables(visibleBuf, frustum);

        submissions.length = 0;
        for (let i = 0; i < visibleBuf.length; i++) {
          const item = visibleBuf[i];
          if (!item) continue;
          const mesh = renderer.getMeshHandle(item.renderable.meshId);
          const material = materials.get(item.renderable.materialId);
          if (!mesh || !material) continue;
          submissions.push({
            mesh,
            material,
            worldMatrix: item.node.worldMatrix,
            worldBounds: item.node.worldBounds,
            castShadow: item.renderable.castShadow,
          });
        }

        billboardBatches.length = 0;
        if (particleTex) {
          for (const em of particles.getEmitters()) {
            if (!em.enabled || em.activeCount === 0) continue;
            billboardBatches.push({
              id: em.id,
              instanceData: em.instanceBuffer,
              instanceCount: em.activeCount,
              texture: particleTex,
              blendMode: em.blendMode,
              shadingMode: em.shadingMode,
              softFadeDistance: 0.55,
            });
          }
        }

        renderer.renderFrame(camView, vp, submissions, undefined, 0xffffffff, billboardBatches);

        if (safeDt > 0.0001) fpsSmooth = fpsSmooth * 0.9 + (1 / safeDt) * 0.1;
        hudAccum += safeDt;
        if (hudAccum >= 0.25) {
          hudAccum = 0;
          statFps.textContent = `${Math.round(fpsSmooth)} FPS`;
        }
      },
      dispose: () => {},
    });

  await engine.initialize();
  const canvas = getEl<HTMLCanvasElement>('viewport');

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement | null)?.closest('.ui-surface')) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging || getEra(currentEraId).dimension !== '3D') return;
    pendingLookX += e.clientX - lastX;
    pendingLookY += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointerup', () => {
    dragging = false;
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (getEra(currentEraId).dimension !== '3D') return;
      e.preventDefault();
      pendingZoom += -e.deltaY * 0.01;
    },
    { passive: false },
  );

  for (const btn of eraButtons) {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset['era']) as EraId;
      transitionToEra(idx);
    });
  }
  btnAutoplay.addEventListener('click', () => {
    autoPlay = !autoPlay;
    btnAutoplay.textContent = `自动穿越: ${autoPlay ? '开' : '关'}`;
    btnAutoplay.classList.toggle('active', autoPlay);
  });
  btnBlackHole.addEventListener('click', () => {
    const next = ((currentEraId + 1) % ERAS.length) as EraId;
    transitionToEra(next);
  });
  const toggleConcept = (open?: boolean): void => {
    const show = open ?? conceptModal.classList.contains('hidden');
    conceptModal.classList.toggle('hidden', !show);
  };
  btnConcept.addEventListener('click', () => toggleConcept(true));
  btnCloseConcept.addEventListener('click', () => toggleConcept(false));
  conceptModal.addEventListener('click', (e) => {
    if (e.target === conceptModal) toggleConcept(false);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key >= '1' && e.key <= '5') {
      transitionToEra((Number(e.key) - 1) as EraId);
    } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') {
      keysRight = true;
    } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') {
      keysLeft = true;
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (jumpY <= 0.01) jumpVel = 8.4;
    } else if (e.key.toLowerCase() === 'b') {
      const next = ((currentEraId + 1) % ERAS.length) as EraId;
      transitionToEra(next);
    } else if (e.key.toLowerCase() === 'p') {
      btnAutoplay.click();
    } else if (e.key.toLowerCase() === 'v') {
      toggleConcept();
    } else if (e.key === 'Escape') {
      toggleConcept(false);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') keysRight = false;
    if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') keysLeft = false;
  });

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(canvas));
  });

  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
