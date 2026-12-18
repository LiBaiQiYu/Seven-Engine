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
  projectBehindSolarDisk,
} from './sun-presets';
import { SolarProminenceSystem } from './sun-prominences';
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

function isMobileViewport(): boolean {
  const narrow = Math.min(window.innerWidth, window.innerHeight) <= 720;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return narrow || coarse;
}

function measureViewport(canvas: HTMLCanvasElement, mobile: boolean): ViewportInput {
  const rect = canvas.getBoundingClientRect();
  const maxDpr = mobile ? 1.5 : 2;
  return {
    logicalWidth: Math.max(1, Math.round(rect.width || window.innerWidth)),
    logicalHeight: Math.max(1, Math.round(rect.height || window.innerHeight)),
    devicePixelRatio: Math.min(window.devicePixelRatio || 1, maxDpr),
  };
}

function computeDefaultDistance(logicalWidth: number, logicalHeight: number): number {
  const aspect = logicalWidth / Math.max(1, logicalHeight);
  // Portrait phones need extra distance so the sun + corona + 3D prominences never clip horizontally
  return aspect < 0.85 ? clamp(5.6 / Math.max(0.46, aspect), 6.2, 11.4) : 5.8;
}

async function boot(): Promise<void> {
  const canvas = getEl<HTMLCanvasElement>('sun-canvas');
  const badgeEl = getEl<HTMLElement>('backend-badge');
  const surfaceMetricEl = getEl<HTMLElement>('metric-surface');
  const particlesEl = getEl<HTMLElement>('metric-particles');
  const fpsEl = getEl<HTMLElement>('metric-fps');
  const toastEl = getEl<HTMLElement>('toast');

  const mobile = isMobileViewport();
  const params = new URLSearchParams(window.location.search);
  const preferWebGPU = params.get('backend') !== 'webgl2';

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

  const camera = new PerspectiveCamera({
    fovY: 42 * DEG_TO_RAD,
    near: 0.2,
    far: 180,
  });

  let yaw = 0.25;
  let pitch = 0.14;
  let distance = computeDefaultDistance(initialVp.logicalWidth, initialVp.logicalHeight);
  let userZoomed = false;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const activePointers = new Map<number, { x: number; y: number }>();
  let prevPinchDist = 0;
  let lastTapTime = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let pointerDownX = 0;
  let pointerDownY = 0;
  const camTarget = new Vector3(0, 0, 0);

  const rig = createSunRig(STAR_RADIUS, mobile);
  surfaceMetricEl.textContent = `${rig.surface.capacity.toLocaleString('en-US')} 贴面粒子`;
  const prominences = new SolarProminenceSystem(STAR_RADIUS);
  const layeredGlareBuf = new Float32Array(rig.glare.capacity * 12);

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
  let solarYaw = 0;
  let swirlScale = 1.0;
  let coronaScale = 1.0;
  let pulseBoost = 0;
  let lastProminenceParticles = 0;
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
          maxParticles: mobile ? 1600 : 3200,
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
            minFilter: 'linear-mipmap-linear',
            magFilter: 'linear',
            wrapS: 'clamp-to-edge',
            wrapT: 'clamp-to-edge',
            generateMipmaps: true,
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
            radius: STAR_RADIUS * 1.005,
            widthSegments: mobile ? 48 : 64,
            heightSegments: mobile ? 36 : 48,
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
        env.postProcess.fxaaEnabled = false;
        env.pointLights.length = 0;
        env.pointLights.push(
          createPointLight({ x: 0, y: 0, z: 0 }, { ...SUN_LIGHT_COLOR }, 4.0, 24),
        );
      },
      update: (dt) => {
        const clampedDt = Math.min(dt, 0.05);
        elapsed += clampedDt;
        if (!dragging && activePointers.size === 0) yaw += clampedDt * 0.075 * swirlScale;
        if (pulseBoost > 0) pulseBoost = Math.max(0, pulseBoost - clampedDt * 0.72);

        const pulse = 1 + pulseBoost * 0.42;
        coreMaterial.baseColor.r = SUN_CORE_EMISSIVE.r * pulse;
        coreMaterial.baseColor.g = SUN_CORE_EMISSIVE.g * pulse;
        coreMaterial.baseColor.b = SUN_CORE_EMISSIVE.b * pulse;
        solarYaw += clampedDt * 0.04 * swirlScale;
        coreQuat.fromEuler(0, solarYaw, 0);
        coreMatrix.compose(Vector3.ZERO, coreQuat, Vector3.ONE);
        prominences.update(clampedDt, swirlScale);

        const bloomBreath = 0.9 + 0.14 * Math.sin(elapsed * 1.2) + pulseBoost * 0.24;
        renderer.environment.postProcess.bloomIntensity = clamp(
          (0.14 + 0.14 * coronaScale) * bloomBreath,
          0.08,
          0.68,
        );

        fpsFrames++;
        fpsAccum += clampedDt;
        if (fpsAccum >= 0.4) {
          fpsEl.textContent = `${Math.round(fpsFrames / fpsAccum)} FPS`;
          const total = rig.glare.activeCount + rig.surface.activeCount + lastProminenceParticles;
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

        const viewSnap = camera.getViewSnapshot();
        const rawGlare = rig.glare.getActiveInstanceSlice();
        const glareInstanceData = projectBehindSolarDisk(
          rawGlare,
          rig.glare.activeCount,
          camera.position.x,
          camera.position.y,
          camera.position.z,
          -STAR_RADIUS * 0.08,
          layeredGlareBuf,
          elapsed,
          pulseBoost,
        );

        const promOut = prominences.buildRenderBatches(
          elapsed,
          solarYaw,
          camera.position.x,
          camera.position.y,
          camera.position.z,
          texFlare,
          texCorona,
          pulseBoost,
        );
        lastProminenceParticles = promOut.activeParticleCount;

        const batches: InstancedBillboardBatch[] = [
          {
            id: rig.glare.id,
            instanceData: glareInstanceData,
            instanceCount: rig.glare.activeCount,
            texture: texCorona,
            blendMode: 'additive',
            shadingMode: 'standard',
            halfRes: true,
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
        ];
        for (let i = 0; i < promOut.billboards.length; i++) {
          const b = promOut.billboards[i];
          if (b) batches.push(b);
        }

        renderer.renderFrame(
          viewSnap,
          vp,
          [coreItem],
          undefined,
          0xffffffff,
          batches,
          null,
          [],
          [],
          promOut.ribbons,
        );
      },
      dispose: () => {},
    });

  await engine.initialize();
  // exampleBackend replaces #sun-canvas with a fresh canvas on WebGPU; always re-query the live DOM node.
  const activeCanvas = getEl<HTMLCanvasElement>('sun-canvas');
  const backend = engine.resolve(RENDER_BACKEND_TOKEN);
  const renderer = engine.resolve(RENDERER_TOKEN) as ForwardRenderer;
  badgeEl.textContent = backend.backendId.toUpperCase();

  let toastTimer = 0;
  const showToast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2200);
  };

  const triggerPulse = () => {
    prominences.triggerBurst(camera.position.x, camera.position.y, camera.position.z, solarYaw);
    pulseBoost = 1.0;
    showToast('日珥爆发脉冲已触发');
  };

  const getPinchDistance = (): number => {
    const pts = [...activePointers.values()];
    if (pts.length < 2) return 0;
    const a = pts[0];
    const b = pts[1];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  activeCanvas.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    activeCanvas.setPointerCapture(e.pointerId);
    if (activePointers.size === 1) {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      prevPinchDist = 0;
    } else if (activePointers.size === 2) {
      dragging = false;
      prevPinchDist = getPinchDistance();
    }
  });

  activeCanvas.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size >= 2) {
      const curDist = getPinchDistance();
      if (prevPinchDist > 8 && curDist > 8) {
        distance = clamp(distance * (prevPinchDist / curDist), 3.4, 18.0);
        userZoomed = true;
      }
      prevPinchDist = curDist;
      return;
    }
    if (!dragging) return;
    const speed = e.pointerType === 'touch' ? 0.0085 : 0.0065;
    yaw -= (e.clientX - lastX) * speed;
    pitch = clamp(pitch + (e.clientY - lastY) * speed, -1.35, 1.35);
    lastX = e.clientX;
    lastY = e.clientY;
  });

  const releasePointer = (e: PointerEvent) => {
    const moved = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
    const wasSingleTap = activePointers.size === 1 && e.pointerType === 'touch' && moved < 16;
    activePointers.delete(e.pointerId);

    if (wasSingleTap) {
      const now = performance.now();
      if (now - lastTapTime < 320 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 36) {
        triggerPulse();
        lastTapTime = 0;
      } else {
        lastTapTime = now;
        lastTapX = e.clientX;
        lastTapY = e.clientY;
      }
    }

    if (activePointers.size === 1) {
      const remaining = [...activePointers.values()][0];
      if (remaining) {
        lastX = remaining.x;
        lastY = remaining.y;
        dragging = true;
      }
      prevPinchDist = 0;
    } else if (activePointers.size === 0) {
      dragging = false;
      prevPinchDist = 0;
    }
  };
  activeCanvas.addEventListener('pointerup', releasePointer);
  activeCanvas.addEventListener('pointercancel', releasePointer);

  activeCanvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      distance = clamp(distance * Math.exp(e.deltaY * 0.0011), 3.4, 18.0);
      userZoomed = true;
    },
    { passive: false },
  );

  const handleResize = () => {
    const vp = measureViewport(activeCanvas, mobile);
    engine.resizeViewport(vp);
    if (!userZoomed) {
      distance = computeDefaultDistance(vp.logicalWidth, vp.logicalHeight);
    }
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);

  const consolePanel = getEl<HTMLElement>('console-panel');
  const btnDrawer = getEl<HTMLButtonElement>('btn-drawer');
  btnDrawer.addEventListener('click', () => {
    const expanded = consolePanel.classList.toggle('expanded');
    btnDrawer.setAttribute('aria-expanded', String(expanded));
    btnDrawer.textContent = expanded ? '收起 ▾' : '参数 ▴';
  });

  const ctrlFlares = getEl<HTMLInputElement>('ctrl-flares');
  const ctrlCorona = getEl<HTMLInputElement>('ctrl-corona');
  const ctrlSwirl = getEl<HTMLInputElement>('ctrl-swirl');
  const valFlares = getEl<HTMLElement>('val-flares');
  const valCorona = getEl<HTMLElement>('val-corona');
  const valSwirl = getEl<HTMLElement>('val-swirl');

  const initFlares = parseFloat(ctrlFlares.value);
  prominences.setActivityScale(initFlares);
  valFlares.textContent = `${initFlares.toFixed(2)}×`;

  ctrlFlares.addEventListener('input', () => {
    const v = parseFloat(ctrlFlares.value);
    prominences.setActivityScale(v);
    valFlares.textContent = `${v.toFixed(2)}×`;
  });
  ctrlCorona.addEventListener('input', () => {
    const v = parseFloat(ctrlCorona.value);
    coronaScale = v;
    rig.glare.emissionRate = rig.baseCoronaRate * v;
    valCorona.textContent = `${v.toFixed(2)}×`;
  });
  ctrlSwirl.addEventListener('input', () => {
    const v = parseFloat(ctrlSwirl.value);
    swirlScale = v;
    rig.surface.minAngularVelocity = -0.22 * v;
    rig.surface.maxAngularVelocity = 0.22 * v;
    valSwirl.textContent = `${v.toFixed(2)}×`;
  });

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

  engine.resizeViewport(measureViewport(activeCanvas, mobile));
  engine.start();
}

void boot();
