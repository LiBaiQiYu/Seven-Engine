import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEG_TO_RAD, Ray, Vector3, clamp } from '@ure/math';
import { PARTICLES_TOKEN, ParticleEmitter, ParticleModule } from '@ure/particles';
import {
  type InstancedBillboardBatch,
  Material,
  RENDERER_TOKEN,
  RENDER_BACKEND_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  type TextureDesc,
} from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import {
  type WaterPresetName,
  WaterRippleField,
  WaterSurface,
  createWaterGridMesh,
} from '@ure/water';
import { type CoveSceneData, buildCoastalCoveScene } from './cove-scene';

interface CameraPreset {
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
}

const CAMERA_PRESETS: Readonly<Record<'vista' | 'shore' | 'underwater', CameraPreset>> = {
  // Sweeping sunlit vista: sandy beach + Gerstner waves + Fresnel sun glitter + refracted sunken archway & caustics
  vista: {
    target: { x: 0.5, y: 0.0, z: 0.8 },
    yaw: -0.26,
    pitch: 0.36,
    distance: 15.2,
  },
  // Low coastal shoreline close-up: rhythmic surf foam, wave normal blending, floating raft & splash ripples
  shore: {
    target: { x: -3.2, y: 0.05, z: -1.4 },
    yaw: -0.78,
    pitch: 0.28,
    distance: 10.6,
  },
  // Underwater dive inside the sunken temple lagoon framing archway, sandy seabed caustics, corals & Snell's Window!
  underwater: {
    target: { x: 0.4, y: -0.15, z: 1.8 },
    yaw: -0.18,
    pitch: -0.17,
    distance: 8.8,
  },
};

function createSoftParticleTexture(): TextureDesc {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = clamp(1 - Math.hypot((x - half) / half, (y - half) / half), 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(a * a * 255);
    }
  }
  return {
    id: 'fluid:soft-particle',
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
  const statFps = getEl<HTMLElement>('stat-fps');
  const statDepth = getEl<HTMLElement>('stat-depth');
  const statPreset = getEl<HTMLElement>('stat-preset');
  const statSnell = getEl<HTMLElement>('stat-snell');
  const statusLine = getEl<HTMLElement>('status-line');

  const btnPresetCalm = getEl<HTMLButtonElement>('btn-preset-calm');
  const btnPresetCoastal = getEl<HTMLButtonElement>('btn-preset-coastal');
  const btnPresetStorm = getEl<HTMLButtonElement>('btn-preset-storm');

  const btnCamVista = getEl<HTMLButtonElement>('btn-cam-vista');
  const btnCamShore = getEl<HTMLButtonElement>('btn-cam-shore');
  const btnCamUnder = getEl<HTMLButtonElement>('btn-cam-under');
  const btnSplash = getEl<HTMLButtonElement>('btn-splash');

  const rangeIor = getEl<HTMLInputElement>('range-ior');
  const valIor = getEl<HTMLElement>('val-ior');
  const rangeRefract = getEl<HTMLInputElement>('range-refract');
  const valRefract = getEl<HTMLElement>('val-refract');
  const rangeDispersion = getEl<HTMLInputElement>('range-dispersion');
  const valDispersion = getEl<HTMLElement>('val-dispersion');
  const rangeCaustics = getEl<HTMLInputElement>('range-caustics');
  const valCaustics = getEl<HTMLElement>('val-caustics');
  const rangeCausticsScale = getEl<HTMLInputElement>('range-caustics-scale');
  const valCausticsScale = getEl<HTMLElement>('val-caustics-scale');
  const rangeChop = getEl<HTMLInputElement>('range-chop');
  const valChop = getEl<HTMLElement>('val-chop');
  const rangeFoam = getEl<HTMLInputElement>('range-foam');
  const valFoam = getEl<HTMLElement>('val-foam');
  const rangeSun = getEl<HTMLInputElement>('range-sun');
  const valSun = getEl<HTMLElement>('val-sun');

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
    fovY: 50 * DEG_TO_RAD,
    near: 0.15,
    far: 160,
  });

  // Smooth orbital camera state allowing free above-water AND underwater diving
  const camTarget = new Vector3(
    CAMERA_PRESETS.vista.target.x,
    CAMERA_PRESETS.vista.target.y,
    CAMERA_PRESETS.vista.target.z,
  );
  const desiredTarget = camTarget.clone();
  let camYaw = CAMERA_PRESETS.vista.yaw;
  let camPitch = CAMERA_PRESETS.vista.pitch;
  let camDist = CAMERA_PRESETS.vista.distance;
  let desiredYaw = camYaw;
  let desiredPitch = camPitch;
  let desiredDist = camDist;
  let activeCamMode: 'vista' | 'shore' | 'underwater' = 'vista';

  const materials = new Map<string, Material>();
  const renderItems: RenderSubmissionItem[] = [];
  const billboardBatches: InstancedBillboardBatch[] = [];
  const pickRay = new Ray();

  let coveScene: CoveSceneData | null = null;
  let waterSurface: WaterSurface | null = null;
  let rippleField: WaterRippleField | null = null;
  let waterMat: Material | null = null;
  let interactionPixels: Uint8Array | null = null;
  let splashEmitter: ParticleEmitter | null = null;
  let bubbleEmitter: ParticleEmitter | null = null;
  let particleTexId: string | null = null;

  let simTime = 0;
  let fpsSmooth = 60;
  let frameMsSmooth = 16.6;
  let hudAccum = 0;
  let submersionSmooth = 0;

  const updateSunDirection = (elevDeg: number): void => {
    const renderer = engine.resolve(RENDERER_TOKEN);
    const elev = elevDeg * DEG_TO_RAD;
    // Place sun out across the open ocean horizon so GGX wave sparkle, backlit emerald crests & silver clouds shine!
    const azim = 148 * DEG_TO_RAD;
    const c = Math.cos(elev);
    Object.assign(renderer.environment.sun.direction, {
      x: Math.sin(azim) * c,
      y: Math.sin(elev),
      z: Math.cos(azim) * c,
    });
    valSun.textContent = `${Math.round(elevDeg)}°`;
  };

  engine
    .registerModule(new SceneModule())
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
      name: 'fluid-ocean-app',
      requires: [SCENE_TOKEN, PARTICLES_TOKEN, RENDERER_TOKEN, RENDER_BACKEND_TOKEN],
      initialize: (ctx) => {
        const scene = ctx.resolve(SCENE_TOKEN);
        const particles = ctx.resolve(PARTICLES_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);

        const backend = ctx.resolve(RENDER_BACKEND_TOKEN);
        camera.setClipDepth(backend.clipDepth);
        const isCompact = initialVp.logicalWidth < 768;

        // Phase 4: Procedural atmospheric sky + drifting volumetric cumulus clouds (reflected on water)
        renderer.environment.sky.enabled = true;
        Object.assign(renderer.environment.sky.zenithColor, { r: 0.08, g: 0.34, b: 0.78 });
        Object.assign(renderer.environment.sky.horizonColor, { r: 0.58, g: 0.8, b: 0.94 });
        renderer.environment.sky.sunDiscSize = 0.038;
        renderer.environment.sky.sunHaloIntensity = 0.92;
        renderer.environment.sky.cloudsEnabled = true;
        renderer.environment.sky.cloudCoverage = 0.46;
        renderer.environment.sky.cloudDensity = 0.92;
        renderer.environment.sky.cloudSpeed = 0.34;
        renderer.environment.sky.cloudShadowStrength = 0.22;

        Object.assign(renderer.environment.sun.color, { r: 1.0, g: 0.95, b: 0.86 });
        renderer.environment.sun.intensity = 2.75;
        Object.assign(renderer.environment.ambient.skyColor, { r: 0.56, g: 0.74, b: 0.94 });
        renderer.environment.ambient.intensity = 0.44;
        renderer.environment.ambient.iblIntensity = 0.78;

        // Phase 2: 3-Cascade CSM 2x2 Atlas + Screen-Space Contact Shadows
        renderer.environment.shadows.enabled = true;
        renderer.environment.shadows.technique = 'csm';
        renderer.environment.shadows.cascadeCount = 3;
        renderer.environment.shadows.resolution = isCompact ? 1024 : 2048;
        renderer.environment.shadows.csmMaxDistance = 56;
        renderer.environment.shadows.csmBlendFraction = 0.14;
        renderer.environment.shadows.orthoExtent = 22;
        renderer.environment.shadows.far = 64;
        renderer.environment.shadows.bias = 0.0016;
        renderer.environment.shadows.normalBias = 0.048;
        renderer.environment.shadows.pcfEnabled = true;
        renderer.environment.shadows.contactShadowsEnabled = !isCompact;
        renderer.environment.shadows.contactShadowLength = 0.34;
        renderer.environment.shadows.contactShadowIntensity = 0.44;

        // Keep open sunlit cove crisp without streaky daylight shaft bands across the ocean
        renderer.environment.volumetricFog.enabled = false;

        // Phase 3: 16x TAA + CAS Sharpen eliminating capillary water sparkle flicker
        renderer.environment.taa.enabled = true;
        renderer.environment.taa.jitterScale = 0.85;
        renderer.environment.taa.historyWeight = 0.8;
        renderer.environment.taa.varianceGamma = 1.05;
        renderer.environment.taa.sharpenStrength = 0.3;
        renderer.environment.taa.jitterPeriod = 16;

        // Phase 3: Filmic ACES HDR Post-Process
        renderer.environment.postProcess.enabled = true;
        renderer.environment.postProcess.toneMapping = 'aces';
        renderer.environment.postProcess.exposure = 1.04;
        renderer.environment.postProcess.contrast = 1.05;
        renderer.environment.postProcess.saturation = 1.04;
        renderer.environment.postProcess.vignette = 0.14;
        renderer.environment.postProcess.bloomEnabled = true;
        renderer.environment.postProcess.bloomThreshold = 1.18;
        renderer.environment.postProcess.bloomIntensity = 0.36;
        renderer.environment.postProcess.fxaaEnabled = true;

        // Phase 1: SceneColorPyramid depth-blurred transmission + Hi-Z Temporal SSR
        renderer.environment.refraction.enabled = true;
        renderer.environment.refraction.quality = 'full';
        renderer.environment.refraction.sceneColorPyramidEnabled = true;
        renderer.environment.ssr.enabled = true;
        renderer.environment.ssr.hiZEnabled = true;
        renderer.environment.ssr.halfResolution = isCompact;
        renderer.environment.ssr.intensity = 1.05;
        renderer.environment.ssr.maxSteps = isCompact ? 32 : 44;
        renderer.environment.ssr.maxRoughness = 0.42;
        renderer.environment.ssr.blurRadius = 3.2;
        renderer.environment.ssr.temporalBlend = 0.82;
        renderer.environment.underwater.enabled = true;
        renderer.environment.underwater.waterLevel = 0;
        renderer.environment.underwater.sunShaftIntensity = 0.95;
        renderer.environment.underwater.causticsIntensity = 1.25;
        renderer.environment.underwater.distortionStrength = 0.16;

        const builtCove = buildCoastalCoveScene(scene, renderer, materials);
        coveScene = builtCove;

        // High-res 128x128 2D Ripple & Shoreline Field covering central 36m x 36m cove (crisp non-jelly rings)
        const rippleRes = 128;
        rippleField = new WaterRippleField({
          resolution: rippleRes,
          minX: -18,
          minZ: -18,
          sizeX: 36,
          sizeZ: 36,
          waveStiffness: 0.22,
          damping: 0.946,
          foamDecay: 2.35,
        });
        rippleField.bakeShorelineFromHeightmap(
          (wx, wz) => builtCove.heightmap.getHeightAt(wx, wz),
          0,
          2.8,
        );

        interactionPixels = new Uint8Array(rippleRes * rippleRes * 4);
        rippleField.packInteractionTexture(interactionPixels);
        const interTex = renderer.uploadTexture({
          id: 'fluid:water-interaction',
          width: rippleRes,
          height: rippleRes,
          format: 'rgba8',
          data: interactionPixels,
          minFilter: 'linear',
          magFilter: 'linear',
          wrapS: 'clamp-to-edge',
          wrapT: 'clamp-to-edge',
          generateMipmaps: false,
        });

        waterSurface = new WaterSurface({
          baseLevel: 0,
          preset: 'coastal',
          chopScale: 1.0,
          shoreWaveDamping: 0.86,
          rippleField,
        });

        const waterMesh = createWaterGridMesh({
          id: 'fluid:ocean-grid',
          width: 64,
          depth: 64,
          segmentsX: 160,
          segmentsZ: 160,
          maxWaveHeightMargin: 3.5,
        });
        renderer.uploadMesh(waterMesh);

        waterMat = new Material({
          id: 'mat:fluid-ocean',
          shadingModel: 'water',
          ssrIntensity: 1.15,
          water: {
            shallowColor: { r: 0.04, g: 0.38, b: 0.44, a: 1 },
            deepColor: { r: 0.008, g: 0.065, b: 0.16, a: 1 },
            absorptionRgb: [0.42, 0.14, 0.075],
            ior: 1.333,
            fresnelF0: 0.02,
            fresnelPower: 5.0,
            refractionStrength: 0.85,
            chromaticDispersion: 0.35,
            normalDetailScaleA: 0.62,
            normalDetailScaleB: 1.65,
            normalDetailStrength: 0.62,
            normalScrollA: [0.16, 0.09],
            normalScrollB: [-0.12, 0.18],
            causticsScale: 0.85,
            causticsIntensity: 1.3,
            causticsSpeed: 0.95,
            causticsDepthFade: 0.28,
            foamCrestThreshold: 0.48,
            foamCrestIntensity: 0.78,
            foamShoreWidth: 0.42,
            foamShoreIntensity: 0.72,
            foamNoiseScale: 1.05,
            shoreWaveDamping: 0.86,
            interactionTexture: interTex,
            interactionBounds: [-18, -18, 36, 36],
          },
        });
        if (waterMat.water) {
          waterSurface.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
        }
        materials.set(waterMat.id, waterMat);

        scene.createNode({
          id: 'fluid-ocean-surface',
          name: 'OceanSurface',
          renderable: {
            meshId: waterMesh.id,
            materialId: waterMat.id,
            localBounds: waterMesh.bounds,
            castShadow: false,
            receiveShadow: false,
          },
        });

        // Soft splash spray & rising underwater air bubble particle emitters
        const pTex = renderer.uploadTexture(createSoftParticleTexture());
        particleTexId = pTex.id;

        splashEmitter = new ParticleEmitter({
          id: 'fluid:splash-spray',
          maxParticles: 180,
          emissionRate: 0,
          minLifetime: 0.45,
          maxLifetime: 1.05,
          minSpeed: 1.8,
          maxSpeed: 4.6,
          velocityDirection: { x: 0, y: 1, z: 0 },
          velocitySpread: 0.85,
          acceleration: { x: 0, y: -9.2, z: 0 },
          drag: 0.35,
          minSize: 0.25,
          maxSize: 0.65,
          shape: { kind: 'sphere', radius: 0.4 },
          blendMode: 'alpha',
          colorOverLifetime: [
            { time: 0, color: { r: 0.92, g: 0.98, b: 1.0, a: 0.85 } },
            { time: 0.55, color: { r: 0.82, g: 0.95, b: 1.0, a: 0.52 } },
            { time: 1, color: { r: 0.72, g: 0.9, b: 1.0, a: 0 } },
          ],
        });
        bubbleEmitter = new ParticleEmitter({
          id: 'fluid:underwater-bubbles',
          maxParticles: 110,
          position: { x: 0.4, y: -2.6, z: 2.2 },
          emissionRate: 26,
          minLifetime: 1.8,
          maxLifetime: 3.4,
          minSpeed: 0.35,
          maxSpeed: 0.95,
          velocityDirection: { x: 0, y: 1, z: 0 },
          velocitySpread: 0.45,
          acceleration: { x: 0.08, y: 0.42, z: -0.06 },
          drag: 0.35,
          minSize: 0.09,
          maxSize: 0.24,
          shape: { kind: 'box', halfExtents: { x: 5.5, y: 0.6, z: 5.5 } },
          blendMode: 'additive',
          colorOverLifetime: [
            { time: 0, color: { r: 0.55, g: 0.94, b: 1.0, a: 0 } },
            { time: 0.25, color: { r: 0.72, g: 0.97, b: 1.0, a: 0.65 } },
            { time: 0.82, color: { r: 0.88, g: 0.99, b: 1.0, a: 0.45 } },
            { time: 1, color: { r: 0.9, g: 1.0, b: 1.0, a: 0 } },
          ],
        });
        particles.addEmitter(splashEmitter);
        particles.addEmitter(bubbleEmitter);

        updateSunDirection(Number(rangeSun.value));
        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });

        // Gentle initial concentric ripples near floating raft & ruins
        rippleField.applyBodyInteraction({
          x: -1.6,
          z: 0.2,
          radius: 1.1,
          submergedVolume: 0.85,
          vy: -1.6,
          energy: 0.55,
        });
        rippleField.applyBodyInteraction({
          x: 2.2,
          z: -1.0,
          radius: 0.95,
          submergedVolume: 0.65,
          vy: -1.4,
          energy: 0.45,
        });
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const safeDt = Math.min(0.05, Math.max(0, dt));
        simTime += safeDt;

        // Smooth camera interpolation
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

        const renderer = engine.resolve(RENDERER_TOKEN);
        if (waterSurface && rippleField && waterMat?.water && interactionPixels) {
          rippleField.step(safeDt);
          coveScene?.updateFloatingProps(safeDt, simTime, waterSurface);
          rippleField.packInteractionTexture(interactionPixels);
          renderer.updateTexture('fluid:water-interaction', interactionPixels);

          waterMat.water.time = simTime;
          waterSurface.packUniforms(waterMat.water.gerstnerWaves, waterMat.water.gerstnerParams);
          renderer.environment.sky.cloudTime = simTime;

          // Exact wave-aware underwater camera detection!
          const liveSurfaceY = waterSurface.sampleHeightAt(
            camera.position.x,
            camera.position.z,
            simTime,
          );
          const submersionDepth = liveSurfaceY - camera.position.y;
          const targetSub = clamp((submersionDepth + 0.08) / 0.28, 0, 1);
          submersionSmooth += (targetSub - submersionSmooth) * (1 - Math.exp(-safeDt * 14));

          const uw = renderer.environment.underwater;
          uw.waterLevel = liveSurfaceY;
          uw.submersion = submersionSmooth;
          uw.time = simTime;
          uw.causticsIntensity = waterMat.water.causticsIntensity * 1.1;
          uw.causticsScale = waterMat.water.causticsScale * 0.85;

          hudAccum += safeDt;
          const invDt = Math.max(1e-4, safeDt);
          fpsSmooth = fpsSmooth * 0.9 + (1 / invDt) * 0.1;
          frameMsSmooth = frameMsSmooth * 0.9 + invDt * 1000 * 0.1;
          if (hudAccum >= 0.12) {
            hudAccum = 0;
            statFps.textContent = `${Math.round(fpsSmooth)} (${frameMsSmooth.toFixed(1)}ms)`;
            statDepth.textContent =
              submersionDepth > 0
                ? `水下 -${submersionDepth.toFixed(2)}m`
                : `水上 +${(-submersionDepth).toFixed(2)}m`;
            // Live Snell's law incidence -> refraction angle readout (n1 * sin(theta1) = n2 * sin(theta2))
            const n2 = Math.max(1.001, waterMat.water.ior);
            const theta1Rad = clamp(Math.PI * 0.5 - Math.abs(camPitch), 0, Math.PI * 0.495);
            const theta1Deg = Math.round((theta1Rad * 180) / Math.PI);
            if (submersionDepth > 0) {
              const sinAir = Math.sin(theta1Rad) * n2;
              statSnell.textContent =
                sinAir >= 1
                  ? `${theta1Deg}° → 全内反射`
                  : `${theta1Deg}° → ${Math.round((Math.asin(sinAir) * 180) / Math.PI)}°`;
            } else {
              const theta2Deg = Math.round((Math.asin(Math.sin(theta1Rad) / n2) * 180) / Math.PI);
              statSnell.textContent = `${theta1Deg}° → ${theta2Deg}°`;
            }
          }
        }
      },
      render: () => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        if (!coveScene) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);

        scene.updateWorldMatrices();
        const camView = camera.getViewSnapshot();
        renderItems.length = 0;
        coveScene.appendTerrainSubmissions(camera.position, camView.frustum, renderItems);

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

        billboardBatches.length = 0;
        const pTex = particleTexId ? (renderer.getTextureHandle(particleTexId) ?? null) : null;
        if (splashEmitter && splashEmitter.activeCount > 0) {
          billboardBatches.push({
            id: 'fluid:splash-batch',
            instanceData: splashEmitter.getActiveInstanceSlice(),
            instanceCount: splashEmitter.activeCount,
            texture: pTex,
            blendMode: 'alpha',
            softFadeDistance: 0.75,
          });
        }
        if (bubbleEmitter && bubbleEmitter.activeCount > 0 && submersionSmooth > 0.08) {
          billboardBatches.push({
            id: 'fluid:bubble-batch',
            instanceData: bubbleEmitter.getActiveInstanceSlice(),
            instanceCount: bubbleEmitter.activeCount,
            texture: pTex,
            blendMode: 'additive',
            softFadeDistance: 0.65,
          });
        }

        renderer.renderFrame(
          camView,
          engine.getViewport(),
          renderItems,
          undefined,
          0xffffffff,
          billboardBatches,
          null,
        );
      },
      dispose: () => {
        coveScene?.terrain.dispose();
      },
    });

  await engine.initialize();
  const canvas = getEl<HTMLCanvasElement>('viewport');
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) engine.dispose();
  });

  const applyCameraPreset = (mode: 'vista' | 'shore' | 'underwater'): void => {
    const p = CAMERA_PRESETS[mode];
    activeCamMode = mode;
    desiredTarget.set(p.target.x, p.target.y, p.target.z);
    desiredYaw = p.yaw;
    desiredPitch = p.pitch;
    desiredDist = p.distance;
    btnCamVista.classList.toggle('active-cyan', mode === 'vista');
    btnCamShore.classList.toggle('active-cyan', mode === 'shore');
    btnCamUnder.classList.toggle('active-deep', mode === 'underwater');
    if (mode === 'underwater') {
      statusLine.textContent =
        '🤿 已潜入水下视角：上方可见 Snell 窗口与全内反射，水底投射动态焦散、阳光光柱与 Beer-Lambert 深度雾！';
    } else if (mode === 'shore') {
      statusLine.textContent =
        '🏖 浅滩岸线视角：观察拍岸周期浪花、多尺度波浪法线混合、屏幕折射与浮木涟漪交互。';
    } else {
      statusLine.textContent =
        '🌊 海岸全景视角：4 组 Gerstner 动态波形 + Fresnel 太阳高光 + 深浅水 RGB 颜色衰减与水底焦散。';
    }
  };

  const applyWavePreset = (preset: WaterPresetName, label: string): void => {
    if (!waterSurface || !waterMat?.water) return;
    waterSurface.setPreset(preset);
    statPreset.textContent = label;
    btnPresetCalm.classList.toggle('active-cyan', preset === 'calmLake');
    btnPresetCoastal.classList.toggle('active-cyan', preset === 'coastal');
    btnPresetStorm.classList.toggle('active-cyan', preset === 'stormyOcean');
    if (preset === 'stormyOcean') {
      waterMat.water.foamCrestThreshold = 0.34;
      waterMat.water.foamCrestIntensity = 1.15;
      waterMat.water.normalDetailStrength = 0.78;
      rangeChop.value = '1.35';
      waterSurface.chopScale = 1.35;
      valChop.textContent = '1.35×';
    } else if (preset === 'calmLake') {
      waterMat.water.foamCrestThreshold = 0.62;
      waterMat.water.foamCrestIntensity = 0.45;
      waterMat.water.normalDetailStrength = 0.36;
      rangeChop.value = '0.65';
      waterSurface.chopScale = 0.65;
      valChop.textContent = '0.65×';
    } else {
      waterMat.water.foamCrestThreshold = 0.48;
      waterMat.water.foamCrestIntensity = 0.78;
      waterMat.water.normalDetailStrength = 0.62;
      rangeChop.value = '1.0';
      waterSurface.chopScale = 1.0;
      valChop.textContent = '1.00×';
    }
    statusLine.textContent = `🌊 已切换至「${label}」Gerstner 波谱。`;
  };

  const triggerSplashAt = (wx: number, wz: number, power: number = 0.95): void => {
    if (!rippleField || !splashEmitter) return;
    const res = rippleField.applyBodyInteraction({
      x: wx,
      z: wz,
      radius: 0.95 + power * 0.55,
      submergedVolume: 0.8 + power * 2.2,
      vy: -(1.8 + power * 2.0),
      energy: power * 1.4,
    });
    const wy = waterSurface ? waterSurface.sampleHeightAt(wx, wz, simTime) : 0;
    splashEmitter.position.set(wx, wy + 0.1, wz);
    if (res.sprayParticles > 0) splashEmitter.burst(res.sprayParticles);
  };

  const triggerSplashVolley = (): void => {
    triggerSplashAt(-1.2, -0.4, 1.05);
    triggerSplashAt(1.8, -1.6, 0.95);
    triggerSplashAt(-3.6, 1.4, 0.9);
    statusLine.textContent =
      '💦 已向海面注入多点冲击涟漪（WaterRippleField 2D 波动传播 + 软粒子水花）！';
  };

  // Pointer orbit drag + click-on-water splash impulse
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
    lastX = e.clientX;
    lastY = e.clientY;
    movedPx += Math.hypot(dx, dy);
    desiredYaw -= dx * 0.0055;
    desiredPitch = clamp(desiredPitch + dy * 0.0045, -0.65, 1.28);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (movedPx < 6) {
      const rect = canvas.getBoundingClientRect();
      camera.screenToRay(
        e.clientX - rect.left,
        e.clientY - rect.top,
        engine.getViewport(),
        pickRay,
      );
      if (Math.abs(pickRay.direction.y) > 1e-4) {
        const t = -pickRay.origin.y / pickRay.direction.y;
        if (t > 0.2 && t < 80) {
          const hitX = pickRay.origin.x + pickRay.direction.x * t;
          const hitZ = pickRay.origin.z + pickRay.direction.z * t;
          triggerSplashAt(hitX, hitZ, 1.0);
          statusLine.textContent = `💧 在 (${hitX.toFixed(1)}, ${hitZ.toFixed(1)}) 激起交互水波涟漪与浪花！`;
        }
      }
    }
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      desiredDist = clamp(desiredDist * (e.deltaY > 0 ? 1.09 : 0.92), 3.5, 34);
    },
    { passive: false },
  );

  // HUD bindings
  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  btnToggleHud.addEventListener('click', () => {
    const collapsed = hudTop.classList.toggle('collapsed');
    btnToggleHud.textContent = collapsed ? '+' : '−';
  });

  btnPresetCalm.addEventListener('click', () => applyWavePreset('calmLake', '平缓湖面'));
  btnPresetCoastal.addEventListener('click', () => applyWavePreset('coastal', '热带海岸'));
  btnPresetStorm.addEventListener('click', () => applyWavePreset('stormyOcean', '狂风暴浪'));

  btnCamVista.addEventListener('click', () => applyCameraPreset('vista'));
  btnCamShore.addEventListener('click', () => applyCameraPreset('shore'));
  btnCamUnder.addEventListener('click', () =>
    applyCameraPreset(activeCamMode === 'underwater' ? 'vista' : 'underwater'),
  );
  btnSplash.addEventListener('click', triggerSplashVolley);

  const formatIorLabel = (n: number): string => {
    if (n <= 1.03) return `${n.toFixed(2)} (空气)`;
    if (Math.abs(n - 1.33) <= 0.03) return `${n.toFixed(2)} (水)`;
    if (n >= 1.48 && n <= 1.56) return `${n.toFixed(2)} (玻璃)`;
    return `${n.toFixed(2)} (高折)`;
  };
  rangeIor.addEventListener('input', () => {
    const v = Number(rangeIor.value);
    if (waterMat?.water) waterMat.water.ior = v;
    valIor.textContent = formatIorLabel(v);
  });
  rangeRefract.addEventListener('input', () => {
    const v = Number(rangeRefract.value);
    if (waterMat?.water) waterMat.water.refractionStrength = v;
    valRefract.textContent = v.toFixed(2);
  });
  rangeDispersion.addEventListener('input', () => {
    const v = Number(rangeDispersion.value);
    if (waterMat?.water) waterMat.water.chromaticDispersion = v;
    valDispersion.textContent = v.toFixed(2);
  });
  rangeCaustics.addEventListener('input', () => {
    const v = Number(rangeCaustics.value);
    if (waterMat?.water) waterMat.water.causticsIntensity = v;
    valCaustics.textContent = v.toFixed(2);
  });
  rangeCausticsScale.addEventListener('input', () => {
    const v = Number(rangeCausticsScale.value);
    if (waterMat?.water) waterMat.water.causticsScale = v;
    valCausticsScale.textContent = `${v.toFixed(2)}×`;
  });
  rangeChop.addEventListener('input', () => {
    const v = Number(rangeChop.value);
    if (waterSurface) waterSurface.chopScale = v;
    valChop.textContent = `${v.toFixed(2)}×`;
  });
  rangeFoam.addEventListener('input', () => {
    const v = Number(rangeFoam.value);
    if (waterMat?.water) {
      waterMat.water.foamShoreIntensity = v;
      waterMat.water.foamCrestIntensity = v * 0.95;
    }
    valFoam.textContent = v.toFixed(2);
  });
  rangeSun.addEventListener('input', () => updateSunDirection(Number(rangeSun.value)));

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Digit1') applyCameraPreset('vista');
    else if (e.code === 'Digit2') applyCameraPreset('shore');
    else if (e.code === 'Digit3' || e.code === 'KeyU') {
      applyCameraPreset(activeCamMode === 'underwater' ? 'vista' : 'underwater');
    } else if (e.code === 'Space') {
      e.preventDefault();
      triggerSplashVolley();
    }
  });

  window.addEventListener('resize', () => {
    engine.resizeViewport(measureViewport(canvas));
  });

  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
