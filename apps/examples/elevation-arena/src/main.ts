import './styles.css';
import { ANIMATION_TOKEN, AnimationModule } from '@ure/animation';
import { AUDIO_TOKEN, AudioModule, MockAudioBackend } from '@ure/audio';
import { PerspectiveCamera, TopDownCameraController } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { ECS_TOKEN, EcsModule } from '@ure/ecs';
import { INPUT_TOKEN, InputModule, bindDomInput } from '@ure/input';
import { DEG_TO_RAD, Ray, Vector3, clamp } from '@ure/math';
import {
  PARTICLES_TOKEN,
  ParticleEmitter,
  ParticleModule,
  type ParticleSystem,
} from '@ure/particles';
import { PHYSICS_TOKEN, PhysicsModule } from '@ure/physics';
import {
  type InstancedBillboardBatch,
  type Material,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  type TextureDesc,
} from '@ure/renderer-core';
import { WebGL2BackendModule } from '@ure/renderer-webgl2';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { VFX_TOKEN, VfxModule } from '@ure/vfx';
import { ArenaEntityCoordinator } from './arena-entities';
import { type ArenaMapData, buildElevationArenaMap } from './arena-map';
import { ArenaNextGenFxController } from './arena-nextgen-fx';
import { BlackHoleController } from './black-hole-ability';
import { ArenaHeroController } from './hero-controller';
import { DOTA2_MOBA_PRESET } from './moba-water-preset';
import { TacticalVfxController } from './tactical-vfx';
import { ArenaVisionSystem } from './vision-system';

function createGlowParticleTexture(): TextureDesc {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const a = clamp(1 - Math.hypot(dx, dy), 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(a * a * 255);
    }
  }
  return {
    id: 'arena:particle-glow',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
  };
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
  const minimapCanvas = getEl<HTMLCanvasElement>('minimap');
  const minimapCtx = minimapCanvas.getContext('2d');

  const statFps = getEl<HTMLElement>('stat-fps');
  const statElev = getEl<HTMLElement>('stat-elev');
  const statFsm = getEl<HTMLElement>('stat-fsm');
  const statVision = getEl<HTMLElement>('stat-vision');
  const statusLine = getEl<HTMLElement>('status-line');

  const chkFog = getEl<HTMLInputElement>('chk-fog');
  const chkFlying = getEl<HTMLInputElement>('chk-flying');
  const chkLock = getEl<HTMLInputElement>('chk-lock');
  const chkDebug = getEl<HTMLInputElement>('chk-debug');
  const chkSsr = getEl<HTMLInputElement>('chk-ssr');
  const chkWet = getEl<HTMLInputElement>('chk-wet');
  const chkTaa = getEl<HTMLInputElement>('chk-taa');
  const chkGi = getEl<HTMLInputElement>('chk-gi');
  const rangeSun = getEl<HTMLInputElement>('range-sun');
  const valSun = getEl<HTMLElement>('val-sun');
  const rangePom = getEl<HTMLInputElement>('range-pom');
  const valPom = getEl<HTMLElement>('val-pom');

  const setBanner = (msg: string): void => {
    statusLine.textContent = msg;
  };

  const initialVp = measureViewport(canvas);
  const isCompact = initialVp.logicalWidth < 768;

  const frameDriver = new ScheduledFrameDriver(
    (cb) => window.requestAnimationFrame(cb),
    (id) => window.cancelAnimationFrame(id),
  );

  const engine = new Engine({
    config: {
      logLevel: LogLevel.Info,
      qualityTier: isCompact ? 'balanced' : 'quality',
      initialViewport: initialVp,
      dynamicResolutionEnabled: false,
    },
    frameDriver,
  });

  const camera = new PerspectiveCamera({
    fovY: 46 * DEG_TO_RAD,
    fovFitMode: 'horizontal-min',
    referenceAspect: 16 / 9,
    near: 0.3,
    far: 120,
  });

  const camController = new TopDownCameraController({
    target: { x: -1.4, y: 0.6, z: 1.4 },
    yaw: 0,
    pitch: 0.92,
    distance: isCompact ? 17.5 : 15.5,
    minDistance: 7.5,
    maxDistance: 30,
    panSpeed: 15,
    bounds: { minX: -14, maxX: 14, minZ: -14, maxZ: 14 },
  });

  let cameraLocked = true;
  let debugEnabled = false;
  let pendingPanX = 0;
  let pendingPanY = 0;
  let pendingZoom = 0;

  let arenaMap: ArenaMapData | null = null;
  let vision: ArenaVisionSystem | null = null;
  let hero: ArenaHeroController | null = null;
  let entities: ArenaEntityCoordinator | null = null;
  let blackHole: BlackHoleController | null = null;
  let tacticalVfx: TacticalVfxController | null = null;
  let nextGenFx: ArenaNextGenFxController | null = null;
  let burstEmitter: ParticleEmitter | null = null;
  let waterSplashEmitter: ParticleEmitter | null = null;
  const materials = new Map<string, Material>();
  const renderItems: RenderSubmissionItem[] = [];
  const billboardBatches: InstancedBillboardBatch[] = [];
  const scratchTarget = new Vector3();
  const pickRay = new Ray();
  let hudAccum = 0;
  let simTime = 0;
  let fpsSmooth = 60;
  let frameMsSmooth = 16.6;

  engine
    .registerModule(new SceneModule('ElevationArenaScene'))
    .registerModule(new EcsModule())
    .registerModule(new InputModule())
    .registerModule(new PhysicsModule({ gravity: { x: 0, y: -18, z: 0 } }))
    .registerModule(new AnimationModule({ updatePhase: 'update' }))
    .registerModule(new ParticleModule())
    .registerModule(new AudioModule(new MockAudioBackend()))
    .registerModule(new WebGL2BackendModule({ canvas }))
    .registerModule(new RendererModule())
    .registerModule(new VfxModule())
    .registerModule(new DebugModule())
    .registerModule({
      name: 'elevation-arena-loop',
      requires: [
        SCENE_TOKEN,
        ECS_TOKEN,
        INPUT_TOKEN,
        PHYSICS_TOKEN,
        ANIMATION_TOKEN,
        PARTICLES_TOKEN,
        AUDIO_TOKEN,
        RENDERER_TOKEN,
        VFX_TOKEN,
        DEBUG_TOKEN,
      ],
      initialize: async (ctx) => {
        const scene = ctx.resolve(SCENE_TOKEN);
        const ecsWorld = ctx.resolve(ECS_TOKEN);
        const input = ctx.resolve(INPUT_TOKEN);
        const physics = ctx.resolve(PHYSICS_TOKEN);
        const animSystem = ctx.resolve(ANIMATION_TOKEN);
        const particles = ctx.resolve(PARTICLES_TOKEN) as ParticleSystem;
        const audio = ctx.resolve(AUDIO_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        const vfx = ctx.resolve(VFX_TOKEN);

        bindDomInput(canvas, window, input);

        const env = renderer.environment;
        env.sky.enabled = true;
        // Phase 4 Volumetric Sky Clouds + drifting ground cloud shadows
        env.sky.cloudsEnabled = true;
        env.sky.cloudCoverage = 0.48;
        env.sky.cloudDensity = 0.85;
        env.sky.cloudSpeed = 0.42;
        env.sky.cloudShadowStrength = 0.22;

        env.ambient.intensity = DOTA2_MOBA_PRESET.lighting.ambientIntensity;
        env.ambient.iblIntensity = DOTA2_MOBA_PRESET.lighting.iblIntensity;
        env.sun.intensity = DOTA2_MOBA_PRESET.lighting.sunIntensity;
        env.sun.castShadow = true;

        // Phase 2: 3-Cascade 2x2 Atlas CSM + Screen-Space Contact Shadows
        env.shadows.enabled = true;
        env.shadows.technique = 'csm';
        env.shadows.cascadeCount = isCompact ? 2 : 3;
        env.shadows.resolution = isCompact ? 1024 : 2048;
        env.shadows.csmMaxDistance = 46;
        env.shadows.orthoExtent = 18.5;
        env.shadows.near = 1;
        env.shadows.far = 48;
        env.shadows.bias = 0.0012;
        env.shadows.normalBias = 0.042;
        env.shadows.contactShadowsEnabled = true;
        env.shadows.contactShadowLength = 0.34;
        env.shadows.contactShadowIntensity = 0.45;

        // Phase 2: Subtle valley atmospheric scattering + local river mist fog volumes
        env.volumetricFog.enabled = true;
        env.volumetricFog.density = 0.0016;
        env.volumetricFog.sunScattering = 0.26;
        env.volumetricFog.steps = isCompact ? 10 : 14;

        // Phase 3: 16x Halton TAA + CAS Sharpening & Restrained Cinematic Color Grading
        env.taa.enabled = true;
        env.taa.sharpenStrength = 0.32;

        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'aces';
        env.postProcess.exposure = DOTA2_MOBA_PRESET.lighting.exposure;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = DOTA2_MOBA_PRESET.lighting.bloomThreshold;
        env.postProcess.bloomIntensity = DOTA2_MOBA_PRESET.lighting.bloomIntensity;
        env.postProcess.temperature = 0.04;
        env.postProcess.saturation = 1.05;
        env.postProcess.vignette = 0.14;
        env.postProcess.chromaticAberration = 0.03;
        env.postProcess.fxaaEnabled = true;

        // Dota 2 MOBA readability SSR preset: restrained blurred river reflections & dry high-ground skip
        env.ssr.enabled = true;
        env.ssr.hiZEnabled = true;
        env.ssr.halfResolution = isCompact;
        env.ssr.maxSteps = isCompact ? 32 : 48;
        env.ssr.maxDistance = DOTA2_MOBA_PRESET.ssr.maxDistance;
        env.ssr.thickness = DOTA2_MOBA_PRESET.ssr.thickness;
        env.ssr.maxRoughness = DOTA2_MOBA_PRESET.ssr.maxRoughness;
        env.ssr.intensity = DOTA2_MOBA_PRESET.ssr.intensity;
        env.ssr.blurRadius = DOTA2_MOBA_PRESET.ssr.blurRadius;
        env.ssr.edgeFade = DOTA2_MOBA_PRESET.ssr.edgeFade;
        env.ssr.temporalBlend = DOTA2_MOBA_PRESET.ssr.temporalBlend;

        const updateSunAngle = (deg: number): void => {
          const az = deg * DEG_TO_RAD;
          const elev = DOTA2_MOBA_PRESET.sunElevationDeg * DEG_TO_RAD;
          const cosE = Math.cos(elev);
          Object.assign(env.sun.direction, {
            x: Math.cos(az) * cosE,
            y: Math.sin(elev),
            z: Math.sin(az) * cosE,
          });
          valSun.textContent = `${Math.round(deg)}°`;
          nextGenFx?.rebakeGiForCurrentSun();
        };
        updateSunAngle(Number(rangeSun.value));
        rangeSun.addEventListener('input', () => updateSunAngle(Number(rangeSun.value)));

        arenaMap = buildElevationArenaMap(scene, renderer, materials);

        const particleTex = renderer.uploadTexture(createGlowParticleTexture());
        burstEmitter = new ParticleEmitter({
          id: 'arena:burst',
          maxParticles: 256,
          emissionRate: 0,
          minLifetime: 0.35,
          maxLifetime: 0.85,
          minSpeed: 2.2,
          maxSpeed: 5.8,
          minSize: 0.16,
          maxSize: 0.34,
          acceleration: { x: 0, y: -9.5, z: 0 },
          shape: { kind: 'sphere', radius: 0.2 },
          blendMode: 'additive',
          collisionFn: (x, z) => (arenaMap ? arenaMap.heightmap.getHeightAt(x, z) : 0),
          colorOverLifetime: [
            { time: 0, color: { r: 0.65, g: 0.96, b: 1.0, a: 1 } },
            { time: 0.5, color: { r: 0.25, g: 0.72, b: 1.0, a: 0.85 } },
            { time: 1, color: { r: 0.12, g: 0.25, b: 0.6, a: 0 } },
          ],
        });
        particles.addEmitter(burstEmitter);

        waterSplashEmitter = new ParticleEmitter({
          id: 'arena:water-splash',
          maxParticles: 160,
          emissionRate: 0,
          minLifetime: 0.32,
          maxLifetime: 0.78,
          minSpeed: 1.2,
          maxSpeed: 4.2,
          velocityDirection: { x: 0, y: 1, z: 0 },
          velocitySpread: 0.85,
          acceleration: { x: 0, y: -11.5, z: 0 },
          drag: 0.35,
          minSize: 0.14,
          maxSize: 0.42,
          shape: { kind: 'sphere', radius: 0.32 },
          blendMode: 'alpha',
          colorOverLifetime: [
            { time: 0, color: { r: 0.92, g: 0.98, b: 1.0, a: 0.82 } },
            { time: 0.55, color: { r: 0.82, g: 0.94, b: 0.99, a: 0.46 } },
            { time: 1, color: { r: 0.75, g: 0.9, b: 0.98, a: 0 } },
          ],
        });
        particles.addEmitter(waterSplashEmitter);

        nextGenFx = new ArenaNextGenFxController(arenaMap, renderer, vfx);
        vision = new ArenaVisionSystem(arenaMap, renderer);
        hero = new ArenaHeroController(scene, renderer, animSystem, arenaMap, materials);
        entities = new ArenaEntityCoordinator(
          ecsWorld,
          scene,
          physics,
          renderer,
          particles,
          audio,
          arenaMap,
          materials,
          setBanner,
          (ix, iz) => {
            nextGenFx?.stampDecal(
              ix,
              iz,
              'impact-ring',
              1.65,
              { r: 0.35, g: 0.88, b: 1.0, a: 1 },
              2.4,
              1.9,
            );
          },
        );
        blackHole = new BlackHoleController(
          scene,
          physics,
          renderer,
          particles,
          arenaMap,
          materials,
        );
        tacticalVfx = new TacticalVfxController(scene, renderer, particles, arenaMap, materials);

        const loadedGlb = await hero.loadCharacter('/models/pixel-character.glb');
        setBanner(
          loadedGlb
            ? '像素英雄已就位！已全面接入 CSM / 72探针 GI / TAA 16× / 双高地传送门 / @ure/vfx 技能。'
            : '已使用后备模型就位；点击地形爬坡体验高地视野与 Phase 1–4 管线。',
        );

        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });

        burstTexId = particleTex.id;
      },
      update: (dt) => {
        if (!arenaMap || !vision || !hero || !entities) return;
        const input = engine.resolve(INPUT_TOKEN);
        const audio = engine.resolve(AUDIO_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);

        const heroPull = blackHole?.sampleCharacterPull(hero.position.x, hero.position.z) ?? null;
        hero.update(dt, heroPull);

        const moveX =
          (input.isKeyDown('KeyD') || input.isKeyDown('ArrowRight') ? 1 : 0) -
          (input.isKeyDown('KeyA') || input.isKeyDown('ArrowLeft') ? 1 : 0);
        const moveZ =
          (input.isKeyDown('KeyW') || input.isKeyDown('ArrowUp') ? 1 : 0) -
          (input.isKeyDown('KeyS') || input.isKeyDown('ArrowDown') ? 1 : 0);
        if (moveX !== 0 || moveZ !== 0) {
          cameraLocked = false;
          chkLock.checked = false;
        }

        scratchTarget.set(hero.position.x, hero.position.y + 0.6, hero.position.z);
        camController.update(
          camera,
          {
            moveX,
            moveZ,
            panDeltaX: pendingPanX,
            panDeltaY: pendingPanY,
            zoomDelta: pendingZoom,
          },
          dt,
          scratchTarget,
          cameraLocked,
        );
        pendingPanX = 0;
        pendingPanY = 0;
        pendingZoom = 0;

        renderer.environment.shadows.target.set(
          camController.target.x,
          1.0,
          camController.target.z,
        );

        const entityStats = entities.update(dt, hero.position, vision, debugEnabled, (x, z) =>
          blackHole ? blackHole.sampleCharacterPull(x, z) : null,
        );
        simTime += Math.min(0.05, Math.max(0, dt));
        const wakeRes = arenaMap.updateWater(dt, simTime, hero.position);
        if (wakeRes && wakeRes.sprayParticles > 0 && waterSplashEmitter) {
          waterSplashEmitter.position.set(
            hero.position.x,
            arenaMap.riverWaterY + 0.06,
            hero.position.z,
          );
          waterSplashEmitter.burst(wakeRes.sprayParticles);
        }
        blackHole?.update(dt);
        tacticalVfx?.update(dt, hero.position);
        nextGenFx?.update(dt);
        nextGenFx?.setRuneAuraVisible(entities.isRuneActive);
        vision.update(
          dt,
          hero.position.x,
          hero.position.z,
          hero.visionRadius,
          entities.getWardEntries(),
          hero.moveTarget,
          entities.flyingBoostRemaining > 0,
        );

        if (minimapCtx) {
          vision.renderMinimap(
            minimapCtx,
            hero.position.x,
            hero.position.z,
            entities.getWardEntries(),
            entities.getEnemyMarkers(),
            camController.target.x,
            camController.target.z,
          );
        }

        audio.setListenerTransform(camera.position, { x: 0, y: -0.6, z: -0.8 });

        const safeDt = Math.max(1e-4, dt);
        fpsSmooth = fpsSmooth * 0.9 + (1 / safeDt) * 0.1;
        frameMsSmooth = frameMsSmooth * 0.9 + safeDt * 1000 * 0.1;
        hudAccum += dt;
        if (hudAccum >= 0.12) {
          hudAccum = 0;
          const debug = engine.resolve(DEBUG_TOKEN);
          const prof = debug.profiler.getSummary();
          const gpuTag =
            prof.avgGpuFrameMs !== null
              ? `GPU ${prof.avgGpuFrameMs.toFixed(1)}ms`
              : `${frameMsSmooth.toFixed(1)}ms`;
          statFps.textContent = `${Math.round(fpsSmooth)} FPS · ${gpuTag}`;
          statElev.textContent = arenaMap.classifyElevation(hero.position.y);
          statFsm.textContent = hero.currentFsmState;
          const boostTag =
            entities.flyingBoostRemaining > 0
              ? ` · 飞视${entities.flyingBoostRemaining.toFixed(0)}s`
              : '';
          statVision.textContent = `${entityStats.visibleEnemies}/${entityStats.totalEnemies} · ${entityStats.wardCount} 守卫${boostTag}`;
          btnBlackHole.classList.toggle('active-violet', Boolean(blackHole?.isActive));
          btnHeatwave.classList.toggle('active-amber', Boolean(tacticalVfx?.isHeatwaveActive));
          btnLightning.classList.toggle('active-cyan', Boolean(nextGenFx?.hasActiveBeam));
        }
      },
      render: () => {
        const activeHero = hero;
        if (!arenaMap || !activeHero || !entities) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);

        scene.updateWorldMatrices();
        const camView = camera.getViewSnapshot();
        renderItems.length = 0;
        arenaMap.appendTerrainSubmissions(camera.position, camView.frustum, renderItems);

        const heroMeshNode = activeHero.getMeshNode();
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
            jointMatrices: node === heroMeshNode ? activeHero.skinningMatrices : null,
          });
        });

        billboardBatches.length = 0;
        const pTex = burstTexId ? (renderer.getTextureHandle(burstTexId) ?? null) : null;
        if (burstEmitter && burstEmitter.activeCount > 0) {
          billboardBatches.push({
            id: 'arena:burst-batch',
            instanceData: burstEmitter.getActiveInstanceSlice(),
            instanceCount: burstEmitter.activeCount,
            velocityData: burstEmitter.getActiveVelocitySlice(),
            blendMode: 'additive',
            shadingMode: 'spark',
            stretchFactor: 0.22,
            time: simTime,
            softFadeDistance: 0.5,
          });
        }
        if (blackHole && blackHole.accretionEmitter.activeCount > 0) {
          billboardBatches.push({
            id: 'arena:blackhole-accretion-batch',
            instanceData: blackHole.accretionEmitter.getActiveInstanceSlice(),
            instanceCount: blackHole.accretionEmitter.activeCount,
            velocityData: blackHole.accretionEmitter.getActiveVelocitySlice(),
            blendMode: 'additive',
            shadingMode: 'spark',
            stretchFactor: 0.24,
            time: simTime,
            softFadeDistance: 0.45,
          });
        }
        if (waterSplashEmitter && waterSplashEmitter.activeCount > 0) {
          billboardBatches.push({
            id: 'arena:water-splash-batch',
            instanceData: waterSplashEmitter.getActiveInstanceSlice(),
            instanceCount: waterSplashEmitter.activeCount,
            texture: pTex,
            blendMode: 'alpha',
            softFadeDistance: 0.45,
          });
        }
        tacticalVfx?.appendBillboardBatches(billboardBatches, pTex);

        const debugBatch =
          debugEnabled && entities.debugLines.vertexCount > 0
            ? {
                vertices: entities.debugLines.getVertexSlice(),
                vertexCount: entities.debugLines.vertexCount,
              }
            : null;

        const ng = nextGenFx?.collectRenderFrameData(debugBatch) ?? null;
        if (ng) {
          for (const sub of ng.vfxOut.submissions) renderItems.push(sub);
          for (const bb of ng.vfxOut.billboards) billboardBatches.push(bb);
        }

        const frameStats = renderer.renderFrame(
          camView,
          engine.getViewport(),
          renderItems,
          undefined,
          0xffffffff,
          billboardBatches,
          ng ? ng.lineBatch : debugBatch,
          ng ? ng.decals : undefined,
          undefined,
          ng ? ng.vfxOut.ribbons : undefined,
        );
        engine.resolve(DEBUG_TOKEN).profiler.record({
          frameTimeMs: frameMsSmooth,
          renderSubmitMs: frameStats.renderSubmitTimeMs,
          gpuFrameTimeMs: frameStats.gpuFrameTimeMs,
          drawCalls: frameStats.drawCalls,
          triangles: frameStats.triangles,
          renderTargetSwitches: frameStats.renderTargetSwitches,
          framebufferCopies: frameStats.framebufferCopies,
          activeRenderTargets: frameStats.activeRenderTargets,
          geometryMemoryBytes: frameStats.geometryMemoryBytes,
          textureMemoryBytes: frameStats.textureMemoryBytes,
          passTimings: frameStats.passTimings,
        });
      },
      dispose: () => {
        arenaMap?.terrain.dispose();
      },
    });

  let burstTexId: string | null = null;
  await engine.initialize();

  const getMap = (): ArenaMapData | null => arenaMap;
  const getHero = (): ArenaHeroController | null => hero;
  const getVision = (): ArenaVisionSystem | null => vision;
  const getEntities = (): ArenaEntityCoordinator | null => entities;
  const getBlackHole = (): BlackHoleController | null => blackHole;
  const getTacticalVfx = (): TacticalVfxController | null => tacticalVfx;
  const getNextGenFx = (): ArenaNextGenFxController | null => nextGenFx;

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(canvas));
  });

  // Pointer click-to-move (left OR right click) + middle-drag pan + wheel zoom
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  let downX = 0;
  let downY = 0;
  let panDragging = false;

  const issueMoveAtClientPos = (clientX: number, clientY: number): void => {
    const map = getMap();
    const h = getHero();
    if (!map || !h) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    camera.screenToRay(lx, ly, engine.getViewport(), pickRay);
    const hit = map.terrain.raycast(pickRay, 120);
    if (hit) {
      h.commandMoveTo(hit.point.x, hit.point.z);
    }
  };

  canvas.addEventListener('pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      panDragging = true;
      cameraLocked = false;
      chkLock.checked = false;
      canvas.setPointerCapture(e.pointerId);
    } else if (e.button === 2) {
      issueMoveAtClientPos(e.clientX, e.clientY);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!panDragging) return;
    pendingPanX += e.movementX;
    pendingPanY += e.movementY;
  });

  canvas.addEventListener('pointerup', (e) => {
    if (panDragging) {
      panDragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      return;
    }
    if (e.button === 0 && Math.hypot(e.clientX - downX, e.clientY - downY) < 8) {
      issueMoveAtClientPos(e.clientX, e.clientY);
    }
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      pendingZoom += e.deltaY < 0 ? 1.15 : -1.15;
    },
    { passive: false },
  );

  // Interactive Minimap click/drag camera panning
  let minimapDragging = false;
  const panFromMinimap = (clientX: number, clientY: number): void => {
    const map = getMap();
    if (!map) return;
    const rect = minimapCanvas.getBoundingClientRect();
    const u = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const v = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    const hm = map.heightmap;
    const wx = hm.originX + u * hm.worldWidth;
    const wz = hm.originZ + v * hm.worldDepth;
    cameraLocked = false;
    chkLock.checked = false;
    camController.focusOn({ x: wx, y: hm.getHeightAt(wx, wz), z: wz });
  };
  minimapCanvas.addEventListener('pointerdown', (e) => {
    minimapDragging = true;
    panFromMinimap(e.clientX, e.clientY);
  });
  window.addEventListener('pointermove', (e) => {
    if (minimapDragging) panFromMinimap(e.clientX, e.clientY);
  });
  window.addEventListener('pointerup', () => {
    minimapDragging = false;
  });

  // HUD & Keyboard bindings
  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  btnToggleHud.addEventListener('click', () => {
    const collapsed = hudTop.classList.toggle('collapsed');
    btnToggleHud.textContent = collapsed ? '+' : '−';
  });

  chkFog.addEventListener('change', () => {
    const v = getVision();
    if (!v) return;
    v.fogEnabled = chkFog.checked;
    setBanner(v.fogEnabled ? '已开启高地视野迷雾 (Fog of War)' : '已关闭迷雾（全景调试视图）');
  });
  chkFlying.addEventListener('change', () => {
    const v = getVision();
    if (!v) return;
    v.flyingVision = chkFlying.checked;
    setBanner(v.flyingVision ? '已开启高空无遮挡视野 (Flying Vision)' : '已恢复地面高地遮挡视野');
  });
  chkLock.addEventListener('change', () => {
    cameraLocked = chkLock.checked;
  });
  chkDebug.addEventListener('change', () => {
    debugEnabled = chkDebug.checked;
  });
  chkSsr.addEventListener('change', () => {
    const renderer = engine.resolve(RENDERER_TOKEN);
    renderer.environment.ssr.enabled = chkSsr.checked;
    setBanner(
      chkSsr.checked
        ? '✨ 已开启 Hi-Z Temporal SSR：河道水面与湿润地面实时倒映英雄、石柱与技能特效！'
        : '🚫 已关闭 SSR 屏幕空间反射（可直观对比水面与湿润地面反射前后差异）。',
    );
  });
  chkWet.addEventListener('change', () => {
    const map = getMap();
    if (!map) return;
    map.terrainMaterial.wetness = chkWet.checked ? DOTA2_MOBA_PRESET.terrain.wetness : 0.0;
    setBanner(
      chkWet.checked
        ? '🌧 已开启轻度潮湿地面（Dota 2 河岸微潮预设，高地保持干爽可读）。'
        : '☀ 已切换为干燥地面（仅保留中央河道水体柔和反射与浅滩焦散）。',
    );
  });
  chkTaa.addEventListener('change', () => {
    const renderer = engine.resolve(RENDERER_TOKEN);
    renderer.environment.taa.enabled = chkTaa.checked;
    setBanner(
      chkTaa.checked
        ? '🎯 已开启 16× Halton TAA + CAS 锐化（消除台阶/水面边缘闪烁）。'
        : '🚫 已关闭 TAA 时域抗锯齿（可对比动态细边抗锯齿差异）。',
    );
  });
  chkGi.addEventListener('change', () => {
    const renderer = engine.resolve(RENDERER_TOKEN);
    const ng = getNextGenFx();
    const on = chkGi.checked;
    renderer.environment.gi.enabled = on;
    renderer.environment.volumetricFog.enabled = on;
    renderer.environment.sky.cloudsEnabled = on;
    renderer.environment.sky.cloudShadowStrength = on ? 0.22 : 0;
    if (ng) ng.atmosphereEnabled = on;
    setBanner(
      on
        ? '🌤 已开启 72 探针 L2 球谐 GI、河谷轻雾与程序化云影。'
        : '🚫 已关闭球谐 GI 与云雾（切换回基础直接光照以便 A/B 对比）。',
    );
  });

  rangePom.addEventListener('input', () => {
    const scale = Number(rangePom.value);
    valPom.textContent = scale <= 0.001 ? '关' : scale.toFixed(3);
    const map = getMap();
    if (map?.terrainMaterial.parallax) {
      map.terrainMaterial.parallax.scale = scale;
      map.terrainMaterial.parallax.normalStrength = scale <= 0.001 ? 0 : 2.5;
    }
    setBanner(
      scale <= 0.001
        ? '⬜ 已关闭地面视差贴图 POM（平面高程着色，便于 A/B 对比）。'
        : `🪨 地面视差 POM 深度：${scale.toFixed(3)}（陡峭视差步进 + 方向自阴影 + 凹缝环境光遮蔽）`,
    );
  });

  const actionClimbHighGround = (): void => {
    getHero()?.commandWaypoints([
      { x: 1.8, z: -1.8 },
      { x: 5.4, z: -5.4 },
      { x: 8.6, z: -8.6 },
    ]);
    cameraLocked = true;
    chkLock.checked = true;
    setBanner('⛰ 英雄正沿中路石阶爬上东北高地，观察高地阴影退散与敌方单位显形...');
  };
  const actionReturnRiver = (): void => {
    getHero()?.commandWaypoints([
      { x: 5.0, z: -5.0 },
      { x: 1.6, z: -1.6 },
      { x: -1.4, z: 1.4 },
    ]);
    cameraLocked = true;
    chkLock.checked = true;
    setBanner('🌊 英雄返回中央河道低地，高地将退入已探索记忆阴影。');
  };

  const btnCloak = getEl<HTMLButtonElement>('btn-cloak');
  const btnBlackHole = getEl<HTMLButtonElement>('btn-blackhole');
  const btnShield = getEl<HTMLButtonElement>('btn-shield');
  const btnHeatwave = getEl<HTMLButtonElement>('btn-heatwave');
  const btnIce = getEl<HTMLButtonElement>('btn-ice');
  const btnLightning = getEl<HTMLButtonElement>('btn-lightning');
  const btnNova = getEl<HTMLButtonElement>('btn-nova');
  const toggleOpticalCloak = (): void => {
    const h = getHero();
    if (!h) return;
    const cloaked = h.toggleCloak();
    btnCloak.classList.toggle('active-cyan', cloaked);
    setBanner(
      cloaked
        ? '🔮 光学隐身已激活（IOR 1.32 · 色散折射 · 骨骼 Depth Pre-Pass 防重影）'
        : '✨ 已解除光学隐身，恢复实体 PBR 渲染与阴影投影。',
    );
  };
  const toggleShieldBubble = (): void => {
    const vfx = getTacticalVfx();
    if (!vfx) return;
    const active = vfx.toggleShield();
    btnShield.classList.toggle('active-emerald', active);
    setBanner(
      active
        ? '🛡 能量护盾气泡已展开（曲面折射 + 六边形能量网 + 地形深度相交 HDR 光圈）'
        : '🛡 已关闭能量护盾气泡。',
    );
  };
  const emitWaterEvent = (
    wx: number,
    wz: number,
    radius: number,
    submergedVolume: number,
    vy: number,
    energy: number,
  ): void => {
    const map = getMap();
    if (!map) return;
    const res = map.interactWater({ x: wx, z: wz, radius, submergedVolume, vy, energy });
    if (res && res.sprayParticles > 0 && waterSplashEmitter) {
      waterSplashEmitter.position.set(wx, map.riverWaterY + 0.1, wz);
      waterSplashEmitter.burst(res.sprayParticles);
    }
  };

  const castHeatwaveAbility = (): void => {
    const h = getHero();
    const vfx = getTacticalVfx();
    if (!h || !vfx) return;
    const tx = h.position.x + Math.sin(h.yaw) * 3.4;
    const tz = h.position.z + Math.cos(h.yaw) * 3.4;
    vfx.castHeatwaveAt(tx, tz, 5.2);
    getNextGenFx()?.castInfernoFire(tx, tz);
    emitWaterEvent(tx, tz, 1.1, 1.4, -2.2, 2.0);
    btnHeatwave.classList.add('active-amber');
    setBanner(
      '🔥 烈焰爆发已释放！（Dual-Blend 黑体火焰→受光浓烟 + Curl Noise 拉伸火星 + 热浪折射）',
    );
  };

  const castGlacialIceAbility = (): void => {
    const h = getHero();
    const ng = getNextGenFx();
    if (!h || !ng) return;
    const tx = h.position.x + Math.sin(h.yaw) * 3.6;
    const tz = h.position.z + Math.cos(h.yaw) * 3.6;
    const hit = ng.castGlacialIce(tx, tz);
    emitWaterEvent(hit.x, hit.z, 1.35, 2.2, -2.4, 2.1);
    setBanner('❄️ 极寒冰爆已凝结！（14 根 3D 冰棱晶刺 + 径向霜冻镜面贴花 + 下沉寒雾 + 冰晶星尘）');
  };

  const castChainLightningAbility = (): void => {
    const h = getHero();
    const ng = getNextGenFx();
    const ent = getEntities();
    if (!h || !ng || !ent) return;
    const res = ng.castChainLightning(h.position, h.yaw, ent.getVisibleEnemyPositions());
    emitWaterEvent(res.targetX, res.targetZ, 0.9, 0.85, -1.8, 1.7);
    btnLightning.classList.add('active-cyan');
    setBanner(
      res.lockedEnemy
        ? '⚡ 天雷链电已锁定敌方！（21Hz 抽帧分形 HDR 电弧条带 + 3 股分叉雷击 + 高速拉伸电火花）'
        : '⚡ 天雷链电已轰击前方！（21Hz 抽帧分形 HDR 电弧条带 + 3 股分叉雷击 + 高速拉伸电火花）',
    );
  };

  const castArcaneNovaAbility = (): void => {
    const h = getHero();
    const ng = getNextGenFx();
    if (!h || !ng) return;
    const tx = h.position.x + Math.sin(h.yaw) * 3.4;
    const tz = h.position.z + Math.cos(h.yaw) * 3.4;
    const hit = ng.castArcaneNova(tx, tz);
    emitWaterEvent(hit.x, hit.z, 1.5, 3.2, -2.8, 2.6);
    setBanner('💥 @ure/vfx 秘法新星已释放！（冲击波折射 + 径向火花 + 灼痕贴花 + 瞬态雾球）');
  };

  getEl<HTMLButtonElement>('btn-orb').addEventListener('click', () => {
    const h = getHero();
    if (h) {
      getEntities()?.castShockOrb(h.position, h.yaw);
      emitWaterEvent(
        h.position.x + Math.sin(h.yaw) * 1.4,
        h.position.z + Math.cos(h.yaw) * 1.4,
        0.55,
        0.18,
        -1.2,
        1.1,
      );
    }
  });
  getEl<HTMLButtonElement>('btn-ward').addEventListener('click', () => {
    const h = getHero();
    if (h) {
      getEntities()?.placeWard(
        h.position.x + Math.sin(h.yaw) * 0.95,
        h.position.z + Math.cos(h.yaw) * 0.95,
      );
    }
  });
  const castBlackHoleAbility = (): void => {
    const h = getHero();
    const bh = getBlackHole();
    if (!h || !bh) return;
    const tx = h.position.x + Math.sin(h.yaw) * 4.2;
    const tz = h.position.z + Math.cos(h.yaw) * 4.2;
    bh.castAt(tx, tz, 8.0);
    emitWaterEvent(tx, tz, 1.85, 6.2, -3.4, 3.4);
    btnBlackHole.classList.add('active-violet');
    setBanner(
      '🌀 引力黑洞已展开！（纯净引力透镜 · 距离越近牵引越强 · 核心控制圈内完全束缚无法移动）',
    );
  };

  btnBlackHole.addEventListener('click', castBlackHoleAbility);
  btnCloak.addEventListener('click', toggleOpticalCloak);
  btnShield.addEventListener('click', toggleShieldBubble);
  btnHeatwave.addEventListener('click', castHeatwaveAbility);
  btnIce.addEventListener('click', castGlacialIceAbility);
  btnLightning.addEventListener('click', castChainLightningAbility);
  btnNova.addEventListener('click', castArcaneNovaAbility);
  getEl<HTMLButtonElement>('btn-wave').addEventListener('click', () => {
    getHero()?.triggerWave();
  });
  getEl<HTMLButtonElement>('btn-go-high').addEventListener('click', actionClimbHighGround);
  getEl<HTMLButtonElement>('btn-go-river').addEventListener('click', actionReturnRiver);
  getEl<HTMLButtonElement>('btn-clear-wards').addEventListener('click', () => {
    getEntities()?.clearWards();
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const h = getHero();
    if (e.code === 'KeyQ' && h) {
      getEntities()?.castShockOrb(h.position, h.yaw);
      emitWaterEvent(
        h.position.x + Math.sin(h.yaw) * 1.4,
        h.position.z + Math.cos(h.yaw) * 1.4,
        0.55,
        0.18,
        -1.2,
        1.1,
      );
    } else if (e.code === 'KeyE' && h) {
      getEntities()?.placeWard(
        h.position.x + Math.sin(h.yaw) * 0.95,
        h.position.z + Math.cos(h.yaw) * 0.95,
      );
    } else if (e.code === 'KeyR') castBlackHoleAbility();
    else if (e.code === 'KeyT') toggleOpticalCloak();
    else if (e.code === 'KeyG') toggleShieldBubble();
    else if (e.code === 'KeyH') castHeatwaveAbility();
    else if (e.code === 'KeyC') castGlacialIceAbility();
    else if (e.code === 'KeyV') castChainLightningAbility();
    else if (e.code === 'KeyN') castArcaneNovaAbility();
    else if (e.code === 'KeyF') h?.triggerWave();
    else if (e.code === 'Space') {
      e.preventDefault();
      cameraLocked = !cameraLocked;
      chkLock.checked = cameraLocked;
      if (cameraLocked && h) camController.focusOn(h.position);
    }
  });

  engine.start();
}

void bootstrap();
