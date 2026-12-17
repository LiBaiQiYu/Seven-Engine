import './sun-styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { createSphereGeometry } from '@ure/geometry';
import { DEG_TO_RAD, Matrix4, Quaternion, Vector3, clamp } from '@ure/math';
import { PARTICLES_TOKEN, ParticleModule, type ParticleSystem } from '@ure/particles';
import {
  type ForwardRenderer,
  type InstancedBillboardBatch,
  Material,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  type TextureHandle,
  createPointLight,
} from '@ure/renderer-core';
import { exampleBackend } from '../../example-backend';
import {
  SUN_CORE_EMISSIVE,
  SUN_LIGHT_COLOR,
  createSunRig,
  exportSunPresetJson,
} from './sun-presets';
import {
  createFallbackCoronaSprite,
  createFallbackFlareSprite,
  createFallbackSurfaceSprite,
} from './sun-textures';

const STAR_RADIUS = 1.65;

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
    devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  };
}

async function boot(): Promise<void> {
  const canvas = getEl<HTMLCanvasElement>('sun-canvas');
  const badgeEl = getEl<HTMLElement>('backend-badge');
  const particlesEl = getEl<HTMLElement>('metric-particles');
  const fpsEl = getEl<HTMLElement>('metric-fps');
  const toastEl = getEl<HTMLElement>('toast');

  const params = new URLSearchParams(window.location.search);
  const preferWebGPU = params.get('backend') !== 'webgl2';

  const engine = new Engine({
    config: {
      qualityTier: 'quality',
      logLevel: LogLevel.Warn,
      initialViewport: measureViewport(canvas),
      dynamicResolutionEnabled: false,
    },
    frameDriver: new ScheduledFrameDriver(
      (cb) => window.requestAnimationFrame(cb),
      (id) => window.cancelAnimationFrame(id),
    ),
  });

  const camera = new PerspectiveCamera({
    fovY: 46 * DEG_TO_RAD,
    aspect: 16 / 9,
    near: 0.1,
    far: 160,
  });
  let yaw = 0.35;
  let pitch = 0.18;
  let distance = 7.6;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const camTarget = new Vector3(0, 0, 0);

  const rig = createSunRig(STAR_RADIUS);
  const coreMaterial = new Material({
    id: 'sol-core-mat',
    shadingModel: 'unlit',
    baseColor: { ...SUN_CORE_EMISSIVE },
    metallic: 0,
    roughness: 1,
    castShadow: false,
    receiveShadow: false,
  });
  const coreMatrix = new Matrix4();
  const coreQuat = new Quaternion();

  let coreItem: RenderSubmissionItem | null = null;
  let texSurface: TextureHandle | null = null;
  let texFlare: TextureHandle | null = null;
  let texCorona: TextureHandle | null = null;

  let elapsed = 0;
  let swirlScale = 1.0;
  let pulseBoost = 0;
  let fpsFrames = 0;
  let fpsAccum = 0;

  engine
    .registerModule(exampleBackend(canvas, badgeEl, preferWebGPU))
    .registerModule(new RendererModule())
    .registerModule(new ParticleModule())
    .registerModule({
      name: 'heliosphere-sol-app',
      requires: [RENDER_BACKEND_TOKEN, RENDERER_TOKEN, PARTICLES_TOKEN],
      initialize: (ctx) => {
        const backend = ctx.resolve(RENDER_BACKEND_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN) as ForwardRenderer;
        const particleSystem = ctx.resolve(PARTICLES_TOKEN) as ParticleSystem;
        particleSystem.applyQualityProfile({
          ...ctx.getQualityProfile(),
          maxParticles: 3200,
        });
        for (const emitter of rig.all) particleSystem.addEmitter(emitter);

        const uploadTex = (
          id: string,
          img: { width: number; height: number; data: Uint8Array },
        ): TextureHandle =>
          backend.createTexture({
            id,
            width: img.width,
            height: img.height,
            format: 'rgba8',
            minFilter: 'linear',
            magFilter: 'linear',
            wrapS: 'clamp-to-edge',
            wrapT: 'clamp-to-edge',
            data: img.data,
          });

        texSurface = uploadTex('tex-sol-surface-fallback', createFallbackSurfaceSprite(128));
        texFlare = uploadTex('tex-sol-flare-fallback', createFallbackFlareSprite(128));
        texCorona = uploadTex('tex-sol-corona-fallback', createFallbackCoronaSprite(128));

        const loadPngTex = async (
          id: string,
          url: string,
          assign: (h: TextureHandle) => void,
        ): Promise<void> => {
          try {
            const res = await fetch(url);
            if (!res.ok) return;
            const bmp = await createImageBitmap(await res.blob());
            const off = document.createElement('canvas');
            off.width = bmp.width;
            off.height = bmp.height;
            const c2d = off.getContext('2d');
            if (!c2d) return;
            c2d.drawImage(bmp, 0, 0);
            const pixels = c2d.getImageData(0, 0, bmp.width, bmp.height);
            assign(
              uploadTex(id, {
                width: pixels.width,
                height: pixels.height,
                data: new Uint8Array(pixels.data.buffer),
              }),
            );
          } catch {
            // Keep procedural fallback if offline
          }
        };
        void loadPngTex('tex-sol-surface', '/heliosphere/sun-surface.png', (h) => {
          texSurface = h;
        });
        void loadPngTex('tex-sol-flare', '/heliosphere/sun-flare.png', (h) => {
          texFlare = h;
        });
        void loadPngTex('tex-sol-corona', '/heliosphere/sun-corona.png', (h) => {
          texCorona = h;
        });

        const coreMesh = renderer.uploadMesh(
          createSphereGeometry({
            radius: STAR_RADIUS * 1.002,
            widthSegments: 64,
            heightSegments: 48,
          }),
        );
        coreItem = {
          mesh: coreMesh,
          material: coreMaterial,
          worldMatrix: coreMatrix,
          castShadow: false,
        };

        const env = renderer.environment;
        Object.assign(env.clearColor, { r: 0, g: 0, b: 0, a: 1 });
        env.sky.enabled = false;
        env.shadows.enabled = false;
        env.sun.intensity = 0;
        env.ambient.intensity = 0.05;
        env.ambient.iblIntensity = 0;
        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'reinhard';
        env.postProcess.exposure = 1.15;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = 0.84;
        env.postProcess.bloomIntensity = 0.24;
        env.postProcess.bloomRadius = 1.4;
        env.postProcess.fxaaEnabled = true;
        env.pointLights.length = 0;
        env.pointLights.push(
          createPointLight({ x: 0, y: 0, z: 0 }, { ...SUN_LIGHT_COLOR }, 4.0, 24),
        );
      },
      update: (dt) => {
        const clampedDt = Math.min(dt, 0.05);
        elapsed += clampedDt;
        if (!dragging) yaw += clampedDt * 0.075 * swirlScale;
        if (pulseBoost > 0) pulseBoost = Math.max(0, pulseBoost - clampedDt * 0.7);

        const pulse = 1 + pulseBoost * 0.25;
        coreMaterial.baseColor.r = SUN_CORE_EMISSIVE.r * pulse;
        coreMaterial.baseColor.g = SUN_CORE_EMISSIVE.g * pulse;
        coreMaterial.baseColor.b = SUN_CORE_EMISSIVE.b * pulse;
        coreQuat.fromEuler(0, elapsed * 0.04 * swirlScale, 0);
        coreMatrix.compose(Vector3.ZERO, coreQuat, Vector3.ONE);

        fpsFrames++;
        fpsAccum += clampedDt;
        if (fpsAccum >= 0.4) {
          fpsEl.textContent = `${Math.round(fpsFrames / fpsAccum)} FPS`;
          let total = 0;
          for (const e of rig.all) total += e.activeCount;
          particlesEl.textContent = String(total);
          fpsFrames = 0;
          fpsAccum = 0;
        }
      },
      render: () => {
        if (!coreItem) return;
        const backend = engine.resolve(RENDER_BACKEND_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN) as ForwardRenderer;
        const vp = engine.getViewport();
        camera.setClipDepth(backend.clipDepth);
        camera.applyViewport(vp);
        const cp = Math.cos(pitch);
        camera.position.set(
          distance * cp * Math.sin(yaw),
          distance * Math.sin(pitch),
          distance * cp * Math.cos(yaw),
        );
        camera.lookAt(camTarget);
        camera.updateMatrices();

        const batches: InstancedBillboardBatch[] = [
          {
            id: rig.glare.id,
            instanceData: rig.glare.getActiveInstanceSlice(),
            instanceCount: rig.glare.activeCount,
            texture: texCorona,
            blendMode: 'additive',
            shadingMode: 'standard',
            time: elapsed,
          },
          {
            id: rig.surface.id,
            instanceData: rig.surface.getActiveInstanceSlice(),
            instanceCount: rig.surface.activeCount,
            texture: texSurface,
            blendMode: 'additive',
            shadingMode: 'standard',
            velocityData: rig.surface.getActiveVelocitySlice(),
            surfaceAligned: true,
            time: elapsed,
          },
          {
            id: rig.flares.id,
            instanceData: rig.flares.getActiveInstanceSlice(),
            instanceCount: rig.flares.activeCount,
            texture: texFlare,
            blendMode: 'additive',
            shadingMode: 'standard',
            time: elapsed,
          },
        ];

        renderer.renderFrame(
          camera.getViewSnapshot(),
          vp,
          [coreItem],
          undefined,
          0xffffffff,
          batches,
        );
      },
      dispose: () => {},
    });

  await engine.initialize();
  const backend = engine.resolve(RENDER_BACKEND_TOKEN);
  const renderer = engine.resolve(RENDERER_TOKEN) as ForwardRenderer;
  badgeEl.textContent = backend.backendId.toUpperCase();

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    yaw -= (e.clientX - lastX) * 0.0065;
    pitch = clamp(pitch + (e.clientY - lastY) * 0.0065, -1.35, 1.35);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const stopDrag = () => {
    dragging = false;
  };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      distance = clamp(distance * Math.exp(e.deltaY * 0.0011), 3.4, 18.0);
    },
    { passive: false },
  );
  window.addEventListener('resize', () => engine.resizeViewport(measureViewport(canvas)));

  let toastTimer = 0;
  const showToast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2200);
  };

  const ctrlFlares = getEl<HTMLInputElement>('ctrl-flares');
  const ctrlCorona = getEl<HTMLInputElement>('ctrl-corona');
  const ctrlSwirl = getEl<HTMLInputElement>('ctrl-swirl');
  const valFlares = getEl<HTMLElement>('val-flares');
  const valCorona = getEl<HTMLElement>('val-corona');
  const valSwirl = getEl<HTMLElement>('val-swirl');

  ctrlFlares.addEventListener('input', () => {
    const v = parseFloat(ctrlFlares.value);
    rig.flares.emissionRate = 1.0 * v;
    valFlares.textContent = `${v.toFixed(2)}×`;
  });
  ctrlCorona.addEventListener('input', () => {
    const v = parseFloat(ctrlCorona.value);
    rig.glare.emissionRate = 300 * v;
    renderer.environment.postProcess.bloomIntensity = clamp(0.14 + 0.14 * v, 0.08, 0.55);
    valCorona.textContent = `${v.toFixed(2)}×`;
  });
  ctrlSwirl.addEventListener('input', () => {
    const v = parseFloat(ctrlSwirl.value);
    swirlScale = v;
    rig.surface.minAngularVelocity = -0.22 * v;
    rig.surface.maxAngularVelocity = 0.22 * v;
    valSwirl.textContent = `${v.toFixed(2)}×`;
  });

  const triggerPulse = () => {
    rig.flares.burst(4);
    pulseBoost = 1.0;
    showToast('日珥脉冲已触发');
  };
  getEl<HTMLButtonElement>('btn-pulse').addEventListener('click', triggerPulse);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      triggerPulse();
    }
  });

  getEl<HTMLButtonElement>('btn-export').addEventListener('click', async () => {
    const json = JSON.stringify(exportSunPresetJson(rig), null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showToast('已复制太阳粒子预设 JSON 到剪贴板');
    } catch {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'heliosphere-sol.json';
      a.click();
      URL.revokeObjectURL(url);
      showToast('已下载太阳粒子预设 JSON');
    }
  });

  getEl<HTMLButtonElement>('btn-backend').addEventListener('click', () => {
    const next = backend.backendId === 'webgpu' ? 'webgl2' : 'webgpu';
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('backend', next);
    window.location.href = nextUrl.toString();
  });

  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void boot();
