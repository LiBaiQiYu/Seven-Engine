import './styles.css';
import { ANIMATION_TOKEN, AnimationModule } from '@ure/animation';
import { AUDIO_TOKEN, AudioModule, type IAudioSource, WebAudioBackend } from '@ure/audio';
import { PerspectiveCamera, TopDownCameraController } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { ECS_TOKEN, EcsModule } from '@ure/ecs';
import { INPUT_TOKEN, InputModule, bindDomInput } from '@ure/input';
import { DEG_TO_RAD, Ray, Vector3, clamp } from '@ure/math';
import { NavigationSystem } from '@ure/nav';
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
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  type TextureDesc,
} from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { VFX_TOKEN, VfxModule } from '@ure/vfx';
import { ArenaEntityCoordinator } from './arena-entities';
import { type ArenaMapData, buildElevationArenaMap } from './arena-map';
import { ArenaNextGenFxController } from './arena-nextgen-fx';
import { ArenaWorldAtmosphereController } from './arena-world-atmosphere';
import { BlackHoleController } from './black-hole-ability';
import { ArenaHeroController } from './hero-controller';
import { DOTA2_MOBA_PRESET } from './moba-water-preset';
import {
  MobaTacticalController,
  TARGETED_SKILLS,
  type TargetedSkillId,
} from './moba-tactical-input';
import { TacticalVfxController } from './tactical-vfx';
import { ArenaVisionSystem } from './vision-system';
import { WorldHudOverlay } from './world-hud-overlay';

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
  const initialCanvas = getEl<HTMLCanvasElement>('viewport');
  const backendLabel = getEl<HTMLElement>('backend');
  const worldHudCanvas = getEl<HTMLCanvasElement>('world-hud');
  const worldHud = new WorldHudOverlay(worldHudCanvas);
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
  const chkGtao = getEl<HTMLInputElement>('chk-gtao');
  const chkStylized = getEl<HTMLInputElement>('chk-stylized');
  const chkLut = getEl<HTMLInputElement>('chk-lut');
  const chkCycle = getEl<HTMLInputElement>('chk-cycle');
  const chkBars = getEl<HTMLInputElement>('chk-bars');
  const chkAudio = getEl<HTMLInputElement>('chk-audio');
  const rangeTod = getEl<HTMLInputElement>('range-tod');
  const valTod = getEl<HTMLElement>('val-tod');
  const rangeSun = getEl<HTMLInputElement>('range-sun');
  const valSun = getEl<HTMLElement>('val-sun');
  const rangePom = getEl<HTMLInputElement>('range-pom');
  const valPom = getEl<HTMLElement>('val-pom');

  const setBanner = (msg: string): void => {
    statusLine.textContent = msg;
  };

  const initialVp = measureViewport(initialCanvas);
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
    near: 1.8,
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
  let worldHudEnabled = true;
  let lastFrameDt = 1 / 60;
  let pendingPanX = 0;
  let pendingPanY = 0;
  let pendingZoom = 0;

  // Embed mode (`?embed=1`, used as the landing page hero backdrop): pull the
  // camera back for a wider establishing shot with more of the arena in frame.
  if (document.documentElement.classList.contains('embed')) {
    camController.distance = Math.min(camController.maxDistance, 23);
    cameraLocked = false;
  }

  let arenaMap: ArenaMapData | null = null;
  let vision: ArenaVisionSystem | null = null;
  let hero: ArenaHeroController | null = null;
  let entities: ArenaEntityCoordinator | null = null;
  let blackHole: BlackHoleController | null = null;
  let tacticalVfx: TacticalVfxController | null = null;
  let nextGenFx: ArenaNextGenFxController | null = null;
  let worldAtmosphere: ArenaWorldAtmosphereController | null = null;
  let mobaTactical: MobaTacticalController | null = null;
  let navSystem: NavigationSystem | null = null;
  const sfxSources = new Map<string, IAudioSource>();
  const webAudioBackend = new WebAudioBackend({ initialMasterVolume: 0.65 })
    .registerProceduralClip('sfx:move', 'move-click')
    .registerProceduralClip('sfx:chime', 'chime')
    .registerProceduralClip('sfx:impact', 'impact')
    .registerProceduralClip('sfx:fire', 'fire')
    .registerProceduralClip('sfx:ice', 'ice')
    .registerProceduralClip('sfx:lightning', 'lightning')
    .registerProceduralClip('sfx:blackhole', 'blackhole')
    .registerProceduralClip('sfx:nova', 'nova')
    .registerProceduralClip('sfx:cloak', 'cloak');
  const playSpatialSfx = (key: string, x: number, y: number, z: number): void => {
    const src = sfxSources.get(key);
    if (!src) return;
    src.position.set(x, y, z);
    src.stop();
    src.play();
  };
  let hoveredEnemyPos: {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
  } | null = null;
  let rightHolding = false;
  let rightHoldAccum = 0;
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
  let lastDrawCalls = 0;

  // ---------------------------------------------------------------------------
  // Live telemetry for the landing page hero (`?embed=1` inside an iframe).
  // The parent page is cross-origin, so real numbers are pushed with postMessage
  // instead of being scraped from the DOM.
  // ---------------------------------------------------------------------------
  const embedded = document.documentElement.classList.contains('embed');
  const reportToParent = embedded && window.parent !== window;
  let gpuLabelCache: string | null = null;
  let telemetryAccum = 0;

  const readGpuLabel = (): string => {
    try {
      if (engine.resolve(RENDER_BACKEND_TOKEN).backendId === 'webgpu')
        return backendLabel.title || 'WebGPU';
      const gl = initialCanvas.getContext('webgl2');
      if (!gl) return 'WebGL2';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const raw = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'WebGL2';
      return raw;
    } catch {
      return 'WebGL2';
    }
  };

  engine
    .registerModule(new SceneModule('ElevationArenaScene'))
    .registerModule(new EcsModule())
    .registerModule(new InputModule())
    .registerModule(new PhysicsModule({ gravity: { x: 0, y: -18, z: 0 } }))
    .registerModule(new AnimationModule({ updatePhase: 'update' }))
    .registerModule(new ParticleModule())
    .registerModule(new AudioModule(webAudioBackend))
    .registerModule(
      exampleBackend(
        initialCanvas,
        backendLabel,
        new URLSearchParams(location.search).get('backend') === 'webgpu',
      ),
    )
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
        RENDER_BACKEND_TOKEN,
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

        camera.setClipDepth(ctx.resolve(RENDER_BACKEND_TOKEN).clipDepth);
        bindDomInput(getEl<HTMLCanvasElement>('viewport'), window, input);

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
        env.shadows.cascadeLambda = 0.42;
        env.shadows.csmMaxDistance = 42;
        env.shadows.csmBlendFraction = 0.24;
        env.shadows.orthoExtent = 18.5;
        env.shadows.near = 1;
        env.shadows.far = 48;
        env.shadows.bias = 0.0014;
        env.shadows.normalBias = 0.04;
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
        env.postProcess.fxaaEnabled = false;

        // Phase 7 (ADR-0025): Half-Res Bilateral GTAO with Jimenez Multi-Bounce chromatic crevice grounding
        env.gtao.enabled = true;
        env.gtao.radius = 1.45;
        env.gtao.intensity = 0.85;
        env.gtao.bias = 0.06;
        env.gtao.steps = isCompact ? 2 : 3;
        env.gtao.bilateralSharpness = 28;
        env.gtao.multiBounce = true;

        // Dota 2 MOBA readability SSR preset: restrained blurred river reflections & dry high-ground skip
        env.ssr.enabled = true;
        env.ssr.hiZEnabled = true;
        env.ssr.maxDistance = DOTA2_MOBA_PRESET.ssr.maxDistance;
        env.ssr.thickness = DOTA2_MOBA_PRESET.ssr.thickness;
        env.ssr.maxRoughness = DOTA2_MOBA_PRESET.ssr.maxRoughness;
        env.ssr.intensity = DOTA2_MOBA_PRESET.ssr.intensity;
        env.ssr.blurRadius = DOTA2_MOBA_PRESET.ssr.blurRadius;
        env.ssr.edgeFade = DOTA2_MOBA_PRESET.ssr.edgeFade;
        env.ssr.temporalBlend = DOTA2_MOBA_PRESET.ssr.temporalBlend;

        const formatTodLabel = (t01: number, phase: string): string => {
          const totalMins = Math.round((((t01 % 1) + 1) % 1) * 24 * 60) % (24 * 60);
          const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
          const mm = String(totalMins % 60).padStart(2, '0');
          return `${phase} ${hh}:${mm}`;
        };

        const updateSunAngle = (deg: number): void => {
          valSun.textContent = `${Math.round(deg)}°`;
          if (worldAtmosphere) {
            worldAtmosphere.setSunAzimuth(deg);
          } else {
            const az = deg * DEG_TO_RAD;
            const elev = DOTA2_MOBA_PRESET.sunElevationDeg * DEG_TO_RAD;
            const cosE = Math.cos(elev);
            Object.assign(env.sun.direction, {
              x: Math.cos(az) * cosE,
              y: Math.sin(elev),
              z: Math.sin(az) * cosE,
            });
          }
          nextGenFx?.rebakeGiForCurrentSun();
        };
        updateSunAngle(Number(rangeSun.value));
        rangeSun.addEventListener('input', () => updateSunAngle(Number(rangeSun.value)));

        arenaMap = buildElevationArenaMap(scene, renderer, materials);
        worldAtmosphere = new ArenaWorldAtmosphereController(arenaMap, renderer, materials);
        // Register all 84+ GPU-instanced forest grove trees & tall boulders into O(1) spatial occluders BEFORE baking viewshed
        arenaMap.registerObstacles(worldAtmosphere.obstacles);
        worldAtmosphere.setSunAzimuth(Number(rangeSun.value));

        // Phase 9 (ADR-0027): 108x108 @ure/nav Grid A* + String Pulling + RVO Crowd Avoidance
        const navMap = arenaMap;
        navSystem = new NavigationSystem({
          grid: {
            width: 108,
            height: 108,
            worldWidth: navMap.worldSize,
            worldDepth: navMap.worldSize,
            originX: -navMap.worldSize * 0.5,
            originZ: -navMap.worldSize * 0.5,
            walkableSampler: (wx, wz) => navMap.isWalkable(wx, wz),
            costSampler: (wx, wz) => {
              const h = navMap.heightmap.getHeightAt(wx, wz);
              return h < 0.35 ? 1.15 : 1.0;
            },
          },
          rvo: { timeHorizon: 1.1, neighborDist: 3.4, sampleSteps: 8 },
        });

        // Register spatial WebAudio SFX sources for tactical abilities & right-click feedback
        const sfxDefs: readonly [string, string, number, boolean][] = [
          ['move', 'sfx:move', 0.42, false],
          ['fire', 'sfx:fire', 0.85, true],
          ['ice', 'sfx:ice', 0.85, true],
          ['lightning', 'sfx:lightning', 0.9, true],
          ['blackhole', 'sfx:blackhole', 0.95, true],
          ['nova', 'sfx:nova', 0.85, true],
          ['cloak', 'sfx:cloak', 0.72, false],
        ];
        for (const [k, clipId, volume, spatial] of sfxDefs) {
          sfxSources.set(
            k,
            audio.createSource({
              id: `arena:sfx:${k}`,
              clipId,
              volume,
              spatial,
              refDistance: 8,
              maxDistance: 46,
            }),
          );
        }
        valTod.textContent = formatTodLabel(
          worldAtmosphere.timeOfDay,
          worldAtmosphere.currentSample.phaseLabel,
        );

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
        if (navSystem) hero.setNavigator(navSystem);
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
          (ev) => {
            worldHud.spawnCombatText(ev);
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
        mobaTactical = new MobaTacticalController(scene, renderer, particles, arenaMap, materials);

        const loadedGlb = await hero.loadCharacter('/models/pixel-character.glb');
        setBanner(
          loadedGlb
            ? '像素英雄已就位！右键移动（支持按住拖行）· 按 Q/E/R/H/C/V/N 瞄准后左键释放技能 · S 急停。'
            : '已使用后备模型就位；右键移动，按技能键瞄准后左键释放。',
        );

        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });

        burstTexId = particleTex.id;
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        if (!arenaMap || !vision || !hero || !entities) return;
        const input = engine.resolve(INPUT_TOKEN);
        const audio = engine.resolve(AUDIO_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);

        const heroPull = blackHole?.sampleCharacterPull(hero.position.x, hero.position.z) ?? null;
        const rvoVel = navSystem
          ? entities.solveCrowdRvo(navSystem, hero.position, hero.velocity, hero.preferredVelocity)
          : null;
        hero.update(dt, heroPull, rvoVel);
        lastFrameDt = dt;

        const moveX =
          (input.isKeyDown('ArrowRight') ? 1 : 0) - (input.isKeyDown('ArrowLeft') ? 1 : 0);
        const moveZ = (input.isKeyDown('ArrowUp') ? 1 : 0) - (input.isKeyDown('ArrowDown') ? 1 : 0);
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

        const entityStats = entities.update(
          dt,
          hero.position,
          vision,
          debugEnabled,
          (x, z) => (blackHole ? blackHole.sampleCharacterPull(x, z) : null),
          hero.getActiveWaypoints(),
        );
        worldHud.update(dt);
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
        mobaTactical?.update(dt);
        nextGenFx?.update(dt);
        if (rightHolding && mobaTactical) {
          rightHoldAccum += dt;
          if (rightHoldAccum >= 0.11) {
            rightHoldAccum = 0;
            const cur = mobaTactical.getCursorWorld();
            if (cur.valid) {
              hero.commandMoveTo(cur.x, cur.z);
              mobaTactical.triggerMoveClick(cur.x, cur.y, cur.z, true);
            }
          }
        }
        if (worldAtmosphere) {
          const giDirty = worldAtmosphere.update(dt);
          if (giDirty) nextGenFx?.rebakeGiForCurrentSun();
          if (worldAtmosphere.autoCycle) {
            rangeTod.value = worldAtmosphere.timeOfDay.toFixed(2);
            const totalMins = Math.round(worldAtmosphere.timeOfDay * 24 * 60) % (24 * 60);
            const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
            const mm = String(totalMins % 60).padStart(2, '0');
            valTod.textContent = `${worldAtmosphere.currentSample.phaseLabel} ${hh}:${mm}`;
          }
        }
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

          if (reportToParent) {
            telemetryAccum += 0.12;
            if (telemetryAccum >= 0.5) {
              telemetryAccum = 0;
              gpuLabelCache ??= readGpuLabel();
              window.parent.postMessage(
                {
                  type: 'ure:arena-stats',
                  fps: Math.round(fpsSmooth),
                  gpuMs: prof.avgGpuFrameMs,
                  drawCalls: lastDrawCalls,
                  gpu: gpuLabelCache,
                  backend: engine.resolve(RENDER_BACKEND_TOKEN).backendId,
                  width: Math.round(window.innerWidth),
                  height: Math.round(window.innerHeight),
                },
                '*',
              );
            }
          }
        }
      },
      render: () => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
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
        mobaTactical?.appendBillboardBatches(billboardBatches);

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

        const selectedEnemy = mobaTactical
          ? entities.getVisibleEnemyByName(mobaTactical.selectedEnemyName)
          : null;
        if (mobaTactical && mobaTactical.selectedEnemyName && !selectedEnemy) {
          mobaTactical.selectedEnemyName = null;
        }
        const frameDecals = mobaTactical
          ? mobaTactical.buildDecalList(
              ng ? ng.decals : [],
              activeHero.position,
              selectedEnemy,
              hoveredEnemyPos,
            )
          : ng?.decals;

        const frameStats = renderer.renderFrame(
          camView,
          engine.getViewport(),
          renderItems,
          undefined,
          0xffffffff,
          billboardBatches,
          ng ? ng.lineBatch : debugBatch,
          frameDecals,
          undefined,
          ng ? ng.vfxOut.ribbons : undefined,
          worldAtmosphere ? worldAtmosphere.instancedBatches : undefined,
        );

        if (worldHudEnabled) {
          const heroStatusTag = activeHero.isCloaked
            ? '光学隐身'
            : tacticalVfx?.isShieldActive
              ? '能量护盾'
              : entities.flyingBoostRemaining > 0
                ? `高空视野 ${entities.flyingBoostRemaining.toFixed(0)}s`
                : '';
          worldHud.render(
            camera,
            engine.getViewport(),
            {
              x: activeHero.position.x,
              y: activeHero.position.y,
              z: activeHero.position.z,
              hp: activeHero.hp,
              maxHp: activeHero.maxHp,
              mana: activeHero.mana,
              maxMana: activeHero.maxMana,
              level: 18,
              statusTag: heroStatusTag,
            },
            entities.getEnemyHudSnapshots(),
            entities.getWardHudSnapshots(),
            mobaTactical?.selectedEnemyName ?? null,
            lastFrameDt,
          );
        } else {
          const hctx = worldHudCanvas.getContext('2d');
          hctx?.clearRect(0, 0, worldHudCanvas.width, worldHudCanvas.height);
        }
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
        lastDrawCalls = frameStats.drawCalls;
      },
      dispose: () => {
        arenaMap?.dispose();
      },
    });

  let burstTexId: string | null = null;
  await engine.initialize();
  const canvas = getEl<HTMLCanvasElement>('viewport');

  const getMap = (): ArenaMapData | null => arenaMap;
  const getHero = (): ArenaHeroController | null => hero;
  const getVision = (): ArenaVisionSystem | null => vision;
  const getEntities = (): ArenaEntityCoordinator | null => entities;
  const getBlackHole = (): BlackHoleController | null => blackHole;
  const getTacticalVfx = (): TacticalVfxController | null => tacticalVfx;
  const getNextGenFx = (): ArenaNextGenFxController | null => nextGenFx;
  const getWorldAtmosphere = (): ArenaWorldAtmosphereController | null => worldAtmosphere;
  const getMobaTactical = (): MobaTacticalController | null => mobaTactical;

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(canvas));
  });

  // Dota 2 / LoL MOBA pointer controls:
  // - Right-click ONLY: move hero (with hold-drag follow + converging green chevrons) / cancel aiming
  // - Left-click: cast armed skill at cursor, or select enemy / hero unit (NEVER moves on desktop)
  // - Middle-drag: free camera pan; wheel: zoom
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  let panDragging = false;

  const raycastTerrainAtClientPos = (
    clientX: number,
    clientY: number,
  ): { readonly x: number; readonly y: number; readonly z: number } | null => {
    const map = getMap();
    if (!map) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    camera.screenToRay(lx, ly, engine.getViewport(), pickRay);
    const hit = map.terrain.raycast(pickRay, 120);
    return hit ? { x: hit.point.x, y: hit.point.y, z: hit.point.z } : null;
  };

  const syncArmedButtons = (): void => {
    const armed = getMobaTactical()?.armedSkill ?? null;
    for (const id of Object.keys(TARGETED_SKILLS) as TargetedSkillId[]) {
      const btn = document.getElementById(TARGETED_SKILLS[id].buttonId);
      btn?.classList.toggle('armed-skill', armed === id);
    }
    canvas.style.cursor = armed ? 'crosshair' : hoveredEnemyPos ? 'pointer' : 'default';
  };

  const disarmSkill = (silent = false): void => {
    const mt = getMobaTactical();
    if (!mt || !mt.armedSkill) return;
    mt.armedSkill = null;
    syncArmedButtons();
    if (!silent) setBanner('已取消技能瞄准（右键移动 · 按 Q/E/R/H/C/V/N 选择技能后左键释放）。');
  };

  const armSkill = (skillId: TargetedSkillId, fromKeyboard = false): void => {
    const mt = getMobaTactical();
    const h = getHero();
    if (!mt || !h) return;
    if (mt.armedSkill === skillId) {
      if (fromKeyboard) {
        // Classic MOBA double-tap quick-cast at current cursor (or forward fallback)
        const cur = mt.getCursorWorld();
        const tx = cur.valid ? cur.x : h.position.x + Math.sin(h.yaw) * 4.2;
        const tz = cur.valid ? cur.z : h.position.z + Math.cos(h.yaw) * 4.2;
        executeTargetedSkillAt(skillId, tx, tz);
      } else {
        disarmSkill();
      }
      return;
    }
    mt.armedSkill = skillId;
    const spec = TARGETED_SKILLS[skillId];
    syncArmedButtons();
    setBanner(
      `🎯 瞄准【${spec.keyLabel} ${spec.name}】：左键点击地形释放 · 再按 ${spec.keyLabel} 立即在鼠标处快施 · 右键/Esc 取消`,
    );
  };

  const issueMoveAtHit = (
    hit: { readonly x: number; readonly y: number; readonly z: number },
    compact = false,
  ): void => {
    const h = getHero();
    if (!h) return;
    h.commandMoveTo(hit.x, hit.z);
    getMobaTactical()?.triggerMoveClick(hit.x, hit.y, hit.z, compact);
    if (!compact) playSpatialSfx('move', hit.x, hit.y, hit.z);
  };

  canvas.addEventListener('pointerdown', (e) => {
    webAudioBackend.unlock();
    if (e.button === 1) {
      panDragging = true;
      cameraLocked = false;
      chkLock.checked = false;
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    const hit = raycastTerrainAtClientPos(e.clientX, e.clientY);
    if (hit) getMobaTactical()?.setCursorWorld(hit.x, hit.y, hit.z);

    if (e.button === 2) {
      // Right-click: cancel any armed skill AND issue immediate MOBA move command + green chevrons
      const mt = getMobaTactical();
      if (mt?.armedSkill) {
        disarmSkill(true);
      }
      rightHolding = true;
      rightHoldAccum = 0;
      if (hit) issueMoveAtHit(hit, false);
      return;
    }

    if (e.button === 0) {
      const mt = getMobaTactical();
      const h = getHero();
      const ent = getEntities();
      const map = getMap();
      if (!hit || !mt || !h || !ent || !map) return;

      // 1. If a skill is armed -> Left-Click confirms & casts precisely at cursor!
      if (mt.armedSkill) {
        executeTargetedSkillAt(mt.armedSkill, hit.x, hit.z);
        return;
      }

      // 2. Touch fallback (tablets/phones have no right button)
      if (e.pointerType === 'touch') {
        issueMoveAtHit(hit, false);
        return;
      }

      // 3. Desktop Left-Click without armed skill: select enemy / hero unit (NEVER moves hero!)
      const enemy = ent.findVisibleEnemyAt(hit.x, hit.z, 1.45);
      if (enemy) {
        if (mt.selectedEnemyName === enemy.name) {
          // Clicking an already-selected enemy launches a basic Q Shock Orb toward them!
          executeTargetedSkillAt('orb', enemy.x, enemy.z);
        } else {
          mt.selectedEnemyName = enemy.name;
          setBanner(
            `🎯 已选中敌方【${enemy.name}】（${map.classifyElevation(enemy.y)}）· 再次左键发射冲击球，或按 Q/V/R/H/C/N 瞄准释放`,
          );
        }
        return;
      }

      if (Math.hypot(hit.x - h.position.x, hit.z - h.position.z) <= 1.2) {
        mt.selectedEnemyName = null;
        setBanner(
          `🛡 己方像素英雄（${map.classifyElevation(h.position.y)}）· 右键移动 · 按 Q/E/R/H/C/V/N 瞄准后左键释放技能`,
        );
        return;
      }

      if (mt.selectedEnemyName) {
        mt.selectedEnemyName = null;
        setBanner('已取消目标选中（提示：仅右键移动，按 Q/E/R/H/C/V/N 瞄准后左键释放技能）。');
      }
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (panDragging) {
      pendingPanX += e.movementX;
      pendingPanY += e.movementY;
      return;
    }
    const ent = getEntities();
    const mt = getMobaTactical();
    if (!ent || !mt) return;
    const hit = raycastTerrainAtClientPos(e.clientX, e.clientY);
    if (hit) {
      mt.setCursorWorld(hit.x, hit.y, hit.z);
      hoveredEnemyPos = ent.updateHoverHighlight(hit.x, hit.z);
    } else {
      mt.clearCursorWorld();
      hoveredEnemyPos = ent.updateHoverHighlight(null, null);
    }
    canvas.style.cursor = mt.armedSkill ? 'crosshair' : hoveredEnemyPos ? 'pointer' : 'default';
  });

  canvas.addEventListener('pointerup', (e) => {
    if (e.button === 2) {
      rightHolding = false;
    }
    if (panDragging) {
      panDragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (e.button === 2) rightHolding = false;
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
  window.addEventListener('pointercancel', () => {
    panDragging = false;
    rightHolding = false;
    minimapDragging = false;
  });

  // HUD & Keyboard bindings
  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  const setCollapsed = (collapsed: boolean) => {
    hudTop.classList.toggle('collapsed', collapsed);
    btnToggleHud.textContent = collapsed ? '+' : '−';
    btnToggleHud.setAttribute('aria-expanded', String(!collapsed));
  };
  const narrow = window.matchMedia('(max-width: 900px)');
  setCollapsed(narrow.matches);
  narrow.addEventListener('change', () => setCollapsed(narrow.matches));
  btnToggleHud.addEventListener('click', () =>
    setCollapsed(!hudTop.classList.contains('collapsed')),
  );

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
    renderer.environment.postProcess.fxaaEnabled = !chkTaa.checked;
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

  chkGtao.addEventListener('change', () => {
    const renderer = engine.resolve(RENDERER_TOKEN);
    renderer.environment.gtao.enabled = chkGtao.checked;
    setBanner(
      chkGtao.checked
        ? '🌑 已开启半分辨率双边 GTAO + 多重弹射着色：树根、石柱底、台阶夹角与角色脚底立体接地！'
        : '🚫 已关闭 GTAO 环境光遮蔽（可直观 A/B 对比接触阴暗接地感）。',
    );
  });

  const savedStylizedState = new Map<string, { readonly grad: number; readonly rim: number }>();
  chkStylized.addEventListener('change', () => {
    const on = chkStylized.checked;
    for (const [id, mat] of materials.entries()) {
      const st = mat.stylized;
      if (!st) continue;
      if (!savedStylizedState.has(id)) {
        savedStylizedState.set(id, { grad: st.gradientStrength, rim: st.rimIntensity });
      }
      const base = savedStylizedState.get(id);
      if (!base) continue;
      st.gradientStrength = on ? base.grad : 0;
      st.rimIntensity = on ? base.rim : 0;
    }
    setBanner(
      on
        ? '🎨 已开启 Dota 2 风格化垂直明暗渐变与独立轮廓光（Rim Light），提升混战单位辨识度！'
        : '⬜ 已关闭单位垂直渐变与轮廓光（回归纯标准 PBR 便于 A/B 对比）。',
    );
  });

  chkLut.addEventListener('change', () => {
    const wa = getWorldAtmosphere();
    if (!wa) return;
    wa.lutEnabled = chkLut.checked;
    wa.applyAtmosphere(Number(rangeSun.value));
    setBanner(
      chkLut.checked
        ? '🎬 已开启双 3D LUT 昼夜平滑调色（白昼暖绿金 / 黄昏琥珀紫 / 月夜幽蓝暖灯）！'
        : '⬜ 已关闭 3D LUT 色彩分级（纯 ACES 原始输出便于 A/B 对比）。',
    );
  });

  chkCycle.addEventListener('change', () => {
    const wa = getWorldAtmosphere();
    if (!wa) return;
    wa.autoCycle = chkCycle.checked;
    setBanner(
      chkCycle.checked
        ? '🌗 已开启昼夜自动流转（48s 完整白昼→黄昏→月夜→黎明循环，火炬/神龛聚光灯自动亮起）！'
        : '⏸ 已暂停自动昼夜流转（可手动拖动“昼夜时段”滑块定格任意时刻）。',
    );
  });

  chkBars.addEventListener('change', () => {
    worldHudEnabled = chkBars.checked;
    setBanner(
      worldHudEnabled
        ? '❤️ 已开启世界空间分段血条、蓝条与技能伤害飘字（迷雾遮挡自动隐藏）。'
        : '⬜ 已隐藏世界空间血条与飘字（纯净观景模式）。',
    );
  });

  chkAudio.addEventListener('change', () => {
    webAudioBackend.unlock();
    const audio = engine.resolve(AUDIO_TOKEN);
    audio.muted = !chkAudio.checked;
    setBanner(
      chkAudio.checked
        ? '🔊 已开启 Web Audio 3D 空间音效（立体声定位 + 距离衰减 + 技能程序化合成音）。'
        : '🔇 已静音 3D 空间音效。',
    );
  });

  rangeTod.addEventListener('input', () => {
    const wa = getWorldAtmosphere();
    if (!wa) return;
    wa.autoCycle = false;
    chkCycle.checked = false;
    const t01 = Number(rangeTod.value);
    const giDirty = wa.setTimeOfDay(t01);
    if (giDirty) getNextGenFx()?.rebakeGiForCurrentSun();
    const totalMins = Math.round(wa.timeOfDay * 24 * 60) % (24 * 60);
    const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
    const mm = String(totalMins % 60).padStart(2, '0');
    const phase = wa.currentSample.phaseLabel;
    valTod.textContent = `${phase} ${hh}:${mm}`;
    setBanner(
      `🌗 当前时刻：${phase} ${hh}:${mm}（17 盏 UBO 动态火炬/聚光灯 + ${wa.totalInstancedProps} 个 GPU 实例化树林/石阵/灯柱）`,
    );
  });

  rangePom.addEventListener('input', () => {
    const scale = Number(rangePom.value);
    valPom.textContent = scale <= 0.001 ? '关' : scale.toFixed(3);
    const map = getMap();
    if (map?.terrainMaterial.terrainSplat) {
      map.terrainMaterial.terrainSplat.pomScale = scale;
    } else if (map?.terrainMaterial.parallax) {
      map.terrainMaterial.parallax.scale = scale;
      map.terrainMaterial.parallax.normalStrength = scale <= 0.001 ? 0 : 2.5;
    }
    setBanner(
      scale <= 0.001
        ? '⬜ 已关闭石板视差贴图 POM（保留四层高度混合与三平面悬崖法线）。'
        : `🪨 生物群系遮罩 POM 深度：${scale.toFixed(3)}（仅雕花石板凹凸自阴影，草地保持手绘柔和）`,
    );
  });

  const actionClimbHighGround = (): void => {
    getHero()?.commandMoveTo(8.6, -8.6);
    cameraLocked = true;
    chkLock.checked = true;
    setBanner('⛰ @ure/nav 自动规划最优石阶路线爬上东北高地，绕过石柱与树林...');
  };
  const actionReturnRiver = (): void => {
    getHero()?.commandMoveTo(-1.4, 1.4);
    cameraLocked = true;
    chkLock.checked = true;
    setBanner('🌊 @ure/nav 自动寻路返回中央河道低地，高地将退入已探索记忆阴影。');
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
    webAudioBackend.unlock();
    const cloaked = h.toggleCloak();
    btnCloak.classList.toggle('active-cyan', cloaked);
    playSpatialSfx('cloak', h.position.x, h.position.y, h.position.z);
    if (cloaked) {
      h.spendMana(45);
      worldHud.spawnCombatText({
        x: h.position.x,
        y: h.position.y + 2.2,
        z: h.position.z,
        text: '光学隐身',
        kind: 'buff',
      });
    }
    setBanner(
      cloaked
        ? '🔮 光学隐身已激活（IOR 1.32 · 色散折射 · 骨骼 Depth Pre-Pass 防重影）'
        : '✨ 已解除光学隐身，恢复实体 PBR 渲染与阴影投影。',
    );
  };
  const toggleShieldBubble = (): void => {
    const vfx = getTacticalVfx();
    const h = getHero();
    if (!vfx || !h) return;
    webAudioBackend.unlock();
    const active = vfx.toggleShield();
    btnShield.classList.toggle('active-emerald', active);
    playSpatialSfx('cloak', h.position.x, h.position.y, h.position.z);
    if (active) {
      h.spendMana(60);
      worldHud.spawnCombatText({
        x: h.position.x,
        y: h.position.y + 2.2,
        z: h.position.z,
        text: '+护盾气泡',
        kind: 'buff',
      });
    }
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

  function executeTargetedSkillAt(skillId: TargetedSkillId, rawX: number, rawZ: number): void {
    const h = getHero();
    const mt = getMobaTactical();
    if (!h || !mt) return;
    const resolved = mt.resolveCastTarget(skillId, h.position, rawX, rawZ);
    h.faceTarget(resolved.x, resolved.z);
    mt.armedSkill = null;
    syncArmedButtons();
    mt.triggerCastClick(resolved.x, resolved.y, resolved.z, skillId);

    if (skillId === 'orb') {
      h.spendMana(40);
      getEntities()?.castShockOrb(h.position, resolved.yaw);
      emitWaterEvent(
        h.position.x + Math.sin(resolved.yaw) * 1.4,
        h.position.z + Math.cos(resolved.yaw) * 1.4,
        0.55,
        0.18,
        -1.2,
        1.1,
      );
      setBanner('💠 Q 冲击球已朝准星方向发射！');
    } else if (skillId === 'ward') {
      getEntities()?.placeWard(resolved.x, resolved.z);
    } else if (skillId === 'blackhole') {
      const bh = getBlackHole();
      if (!bh) return;
      h.spendMana(140);
      bh.castAt(resolved.x, resolved.z, 8.0);
      playSpatialSfx('blackhole', resolved.x, resolved.y, resolved.z);
      getEntities()?.applyAreaDamage(resolved.x, resolved.z, 4.5, 190, 'void', '束缚!');
      emitWaterEvent(resolved.x, resolved.z, 1.85, 6.2, -3.4, 3.4);
      btnBlackHole.classList.add('active-violet');
      setBanner(
        '🌀 R 引力黑洞已在目标点展开！（纯净引力透镜 · 距离越近牵引越强 · 核心圈内完全束缚）',
      );
    } else if (skillId === 'heatwave') {
      const vfx = getTacticalVfx();
      if (!vfx) return;
      h.spendMana(85);
      vfx.castHeatwaveAt(resolved.x, resolved.z, 5.2);
      getNextGenFx()?.castInfernoFire(resolved.x, resolved.z);
      playSpatialSfx('fire', resolved.x, resolved.y, resolved.z);
      getEntities()?.applyAreaDamage(resolved.x, resolved.z, 3.1, 265, 'fire', '灼烧');
      emitWaterEvent(resolved.x, resolved.z, 1.1, 1.4, -2.2, 2.0);
      btnHeatwave.classList.add('active-amber');
      setBanner('🔥 H 烈焰爆发已精准轰击落点！（黑体火焰→受光浓烟 + Curl Noise 火星 + 热浪折射）');
    } else if (skillId === 'ice') {
      const ng = getNextGenFx();
      if (!ng) return;
      h.spendMana(85);
      const hit = ng.castGlacialIce(resolved.x, resolved.z);
      playSpatialSfx('ice', hit.x, resolved.y, hit.z);
      getEntities()?.applyAreaDamage(hit.x, hit.z, 3.1, 235, 'ice', '冻结');
      emitWaterEvent(hit.x, hit.z, 1.35, 2.2, -2.4, 2.1);
      setBanner('❄️ C 极寒冰爆已在目标点凝结！（14 根 3D 冰棱晶刺 + 径向霜冻贴花 + 下沉寒雾）');
    } else if (skillId === 'lightning') {
      const ng = getNextGenFx();
      const ent = getEntities();
      if (!ng || !ent) return;
      h.spendMana(95);
      const res = ng.castChainLightning(
        h.position,
        resolved.yaw,
        ent.getVisibleEnemyPositions(),
        resolved,
      );
      playSpatialSfx('lightning', res.targetX, resolved.y, res.targetZ);
      ent.applyAreaDamage(res.targetX, res.targetZ, 2.6, 310, 'lightning', '⚡');
      emitWaterEvent(res.targetX, res.targetZ, 0.9, 0.85, -1.8, 1.7);
      btnLightning.classList.add('active-cyan');
      setBanner(
        res.lockedEnemy
          ? '⚡ V 天雷链电已精准锁定目标敌方！（21Hz 抽帧分形 HDR 电弧 + 3 股分叉雷击）'
          : '⚡ V 天雷链电已劈落准星位置！（21Hz 抽帧分形 HDR 电弧 + 3 股分叉雷击）',
      );
    } else if (skillId === 'nova') {
      const ng = getNextGenFx();
      if (!ng) return;
      h.spendMana(100);
      const hit = ng.castArcaneNova(resolved.x, resolved.z);
      playSpatialSfx('nova', hit.x, resolved.y, hit.z);
      getEntities()?.applyAreaDamage(hit.x, hit.z, 4.4, 280, 'void', '冲击');
      emitWaterEvent(hit.x, hit.z, 1.5, 3.2, -2.8, 2.6);
      setBanner('💥 N 秘法新星已在落点引爆！（冲击波折射 + 径向火花 + 灼痕贴花 + 瞬态雾球）');
    }
  }

  getEl<HTMLButtonElement>('btn-orb').addEventListener('click', () => armSkill('orb', false));
  getEl<HTMLButtonElement>('btn-ward').addEventListener('click', () => armSkill('ward', false));
  btnBlackHole.addEventListener('click', () => armSkill('blackhole', false));
  btnCloak.addEventListener('click', toggleOpticalCloak);
  btnShield.addEventListener('click', toggleShieldBubble);
  btnHeatwave.addEventListener('click', () => armSkill('heatwave', false));
  btnIce.addEventListener('click', () => armSkill('ice', false));
  btnLightning.addEventListener('click', () => armSkill('lightning', false));
  btnNova.addEventListener('click', () => armSkill('nova', false));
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
    webAudioBackend.unlock();
    const h = getHero();
    if (e.code === 'Escape') {
      const mt = getMobaTactical();
      if (mt?.armedSkill) {
        disarmSkill();
      } else if (mt?.selectedEnemyName) {
        mt.selectedEnemyName = null;
        setBanner('已取消目标选中。');
      }
      return;
    }
    if (e.code === 'KeyS' && !e.ctrlKey && !e.metaKey) {
      // Classic MOBA Stop/Hold when not panning camera with WASD combo
      if (h) {
        h.stopMovement();
        setBanner('✋ 英雄已原地急停（S 键 Stop / Hold）。');
      }
      return;
    }
    if (e.code === 'KeyQ') armSkill('orb', true);
    else if (e.code === 'KeyE') armSkill('ward', true);
    else if (e.code === 'KeyR') armSkill('blackhole', true);
    else if (e.code === 'KeyT') toggleOpticalCloak();
    else if (e.code === 'KeyG') toggleShieldBubble();
    else if (e.code === 'KeyH') armSkill('heatwave', true);
    else if (e.code === 'KeyC') armSkill('ice', true);
    else if (e.code === 'KeyV') armSkill('lightning', true);
    else if (e.code === 'KeyN') armSkill('nova', true);
    else if (e.code === 'KeyF') h?.triggerWave();
    else if (e.code === 'Space') {
      e.preventDefault();
      cameraLocked = !cameraLocked;
      chkLock.checked = cameraLocked;
      if (cameraLocked && h) camController.focusOn(h.position);
    }
  });

  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
