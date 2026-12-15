import './styles.css';
import { PerspectiveCamera } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { DEG_TO_RAD, Ray, Vector3, clamp } from '@ure/math';
import {
  type Material,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  createPointLight,
} from '@ure/renderer-core';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import {
  VFX_TOKEN,
  type VfxInstanceHandle,
  VfxModule,
  createArcanePortalRecipe,
  createEnergyBeamRecipe,
  createGlacialIceRecipe,
  createHologramAuraRecipe,
  createInfernoFireRecipe,
  createTempestLightningRecipe,
} from '@ure/vfx';
import { exampleBackend } from '../../example-backend';
import { type FoundrySceneData, buildFoundryScene } from './foundry-scene';

interface CameraPreset {
  readonly label: string;
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly yaw: number;
  readonly pitch: number;
  readonly distance: number;
}

const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    label: '观星广场全景（传送门 · 体积云 · SSS 翡翠琥珀 · 溶解 · 全息 · 电弧束）',
    target: { x: 0.45, y: 2.55, z: -2.0 },
    yaw: -0.05,
    pitch: 0.09,
    distance: 15.8,
  },
  {
    label: '次表面散射特写（SSS 翡翠与琥珀在逆光太阳下的内部透射光）',
    target: { x: -3.0, y: 1.55, z: -1.15 },
    yaw: 0.22,
    pitch: 0.1,
    distance: 5.8,
  },
  {
    label: '程序化 3D 熔岩溶解 + 全息投影特写',
    target: { x: 4.15, y: 1.72, z: 0.05 },
    yaw: -0.3,
    pitch: 0.13,
    distance: 7.0,
  },
];

type SpellKind = 'fire' | 'ice' | 'lightning';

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
  const statVfx = getEl<HTMLElement>('stat-vfx');
  const statClouds = getEl<HTMLElement>('stat-clouds');
  const statGpu = getEl<HTMLElement>('stat-gpu');
  const statusLine = getEl<HTMLElement>('status-line');

  const btnCloudsToggle = getEl<HTMLButtonElement>('btn-clouds-toggle');
  const btnBeamToggle = getEl<HTMLButtonElement>('btn-beam-toggle');
  const btnPortalToggle = getEl<HTMLButtonElement>('btn-portal-toggle');
  const btnAutoDissolve = getEl<HTMLButtonElement>('btn-auto-dissolve');
  const btnCastNova = getEl<HTMLButtonElement>('btn-cast-nova');
  const btnCastBurst = getEl<HTMLButtonElement>('btn-cast-burst');
  const btnCastPortal = getEl<HTMLButtonElement>('btn-cast-portal');
  const btnCastNow = getEl<HTMLButtonElement>('btn-cast-now');
  const btnCamCycle = getEl<HTMLButtonElement>('btn-cam-cycle');

  const rangeDissolve = getEl<HTMLInputElement>('range-dissolve');
  const valDissolve = getEl<HTMLElement>('val-dissolve');
  const rangeSss = getEl<HTMLInputElement>('range-sss');
  const valSss = getEl<HTMLElement>('val-sss');
  const rangeHolo = getEl<HTMLInputElement>('range-holo');
  const valHolo = getEl<HTMLElement>('val-holo');
  const rangeClouds = getEl<HTMLInputElement>('range-clouds');
  const valClouds = getEl<HTMLElement>('val-clouds');

  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  btnToggleHud.addEventListener('click', () => {
    hudTop.classList.toggle('collapsed');
    btnToggleHud.textContent = hudTop.classList.contains('collapsed') ? '+' : '−';
  });

  const initialVp = measureViewport(initialCanvas);
  const engine = new Engine({
    config: {
      logLevel: LogLevel.Warn,
      qualityTier: initialVp.logicalWidth < 768 ? 'balanced' : 'quality',
      initialViewport: initialVp,
    },
    frameDriver: new ScheduledFrameDriver(
      (cb) => window.requestAnimationFrame(cb),
      (id) => window.cancelAnimationFrame(id),
    ),
  });

  const camera = new PerspectiveCamera({ fovY: 48 * DEG_TO_RAD, near: 0.2, far: 160 });
  let presetIdx = 0;
  let camYaw = CAMERA_PRESETS[0]?.yaw ?? -0.08;
  let camPitch = CAMERA_PRESETS[0]?.pitch ?? 0.13;
  let camDist = CAMERA_PRESETS[0]?.distance ?? 13.8;
  const camTarget = new Vector3(
    CAMERA_PRESETS[0]?.target.x ?? 0.4,
    CAMERA_PRESETS[0]?.target.y ?? 2.35,
    CAMERA_PRESETS[0]?.target.z ?? -2.2,
  );

  const materials = new Map<string, Material>();
  const submissions: RenderSubmissionItem[] = [];
  const scratchRay = new Ray();
  let foundry: FoundrySceneData | null = null;
  let beamHandle: VfxInstanceHandle | null = null;
  let portalHandle: VfxInstanceHandle | null = null;
  let autoDissolve = true;
  let activeSpell: SpellKind = 'fire';
  let elapsed = 0;
  let lastDt = 0.016;
  let hudAccum = 0;

  const portalRecipe = createArcanePortalRecipe({ radius: 2.05 });
  const portalSpawn = { position: { x: 0.6, y: 0.28, z: -4.6 } };
  const beamRecipe = createEnergyBeamRecipe({
    strands: 3,
    sparkSize: 0.46,
    coreColor: { r: 0.92, g: 0.98, b: 1.0, a: 1 },
    glowColor: { r: 0.22, g: 0.82, b: 1.0, a: 1 },
  });
  const holoAuraRecipe = createHologramAuraRecipe();
  const fireRecipe = createInfernoFireRecipe({ radius: 2.1, duration: 4.5 });
  const iceRecipe = createGlacialIceRecipe({ radius: 2.35, duration: 4.8 });
  const lightningRecipe = createTempestLightningRecipe({ skyStrikeHeight: 9.8, duration: 1.55 });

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
    .registerModule(new VfxModule())
    .registerModule(new DebugModule())
    .registerModule({
      name: 'vfx-foundry-app',
      requires: [SCENE_TOKEN, RENDERER_TOKEN, VFX_TOKEN, DEBUG_TOKEN, RENDER_BACKEND_TOKEN],
      initialize: (ctx) => {
        camera.setClipDepth(ctx.resolve(RENDER_BACKEND_TOKEN).clipDepth);
        const scene = ctx.resolve(SCENE_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        const vfx = ctx.resolve(VFX_TOKEN);
        const env = renderer.environment;

        // Low golden backlit sun so SSS Jade/Amber sculptures glow luminously + clouds catch silver lining!
        Object.assign(env.sun.direction, { x: -0.24, y: 0.38, z: -0.89 });
        Object.assign(env.sun.color, { r: 1.0, g: 0.84, b: 0.6 });
        env.sun.intensity = 2.95;
        env.sun.castShadow = true;

        Object.assign(env.ambient.skyColor, { r: 0.36, g: 0.52, b: 0.78 });
        Object.assign(env.ambient.groundColor, { r: 0.14, g: 0.15, b: 0.2 });
        env.ambient.intensity = 0.36;
        env.ambient.iblIntensity = 0.65;

        // Phase 4 Volumetric Sky Clouds + World Cloud Shadows!
        env.sky.enabled = true;
        Object.assign(env.sky.zenithColor, { r: 0.07, g: 0.2, b: 0.54 });
        Object.assign(env.sky.horizonColor, { r: 0.52, g: 0.64, b: 0.82 });
        Object.assign(env.sky.groundColor, { r: 0.12, g: 0.14, b: 0.19 });
        env.sky.sunDiscSize = 0.032;
        env.sky.sunHaloIntensity = 0.88;
        env.sky.cloudsEnabled = true;
        env.sky.cloudCoverage = 0.58;
        env.sky.cloudDensity = 1.15;
        env.sky.cloudSpeed = 0.55;
        env.sky.cloudShadowStrength = 0.42;

        env.pointLights.length = 0;
        env.pointLights.push(
          // Rear backlight behind SSS Jade/Amber pedestal for unmistakable internal translucency
          createPointLight(
            { x: -2.3, y: 1.9, z: -2.8 },
            { r: 1.0, g: 0.78, b: 0.45, a: 1 },
            7.5,
            8.5,
          ),
          // Portal violet-cyan bounce light
          createPointLight(
            { x: 0.6, y: 2.4, z: -3.8 },
            { r: 0.42, g: 0.62, b: 1.0, a: 1 },
            6.5,
            11.0,
          ),
          // Dissolve warm molten light
          createPointLight(
            { x: 3.45, y: 1.9, z: -1.35 },
            { r: 1.0, g: 0.46, b: 0.14, a: 1 },
            5.0,
            7.0,
          ),
        );

        env.shadows.enabled = true;
        env.shadows.technique = 'csm';
        env.shadows.cascadeCount = 3;
        env.shadows.resolution = 2048;
        env.shadows.bias = 0.0012;
        env.shadows.normalBias = 0.048;
        env.shadows.csmMaxDistance = 55;
        env.shadows.contactShadowsEnabled = true;
        env.shadows.contactShadowLength = 0.42;
        env.shadows.contactShadowIntensity = 0.55;

        env.ssr.enabled = true;
        env.ssr.halfResolution = true;
        env.ssr.intensity = 1.05;
        env.ssr.maxRoughness = 0.46;

        env.volumetricFog.enabled = true;
        env.volumetricFog.density = 0.0022;
        env.volumetricFog.sunScattering = 0.42;
        env.volumetricFog.steps = 16;

        env.taa.enabled = true;
        env.taa.sharpenStrength = 0.3;

        env.postProcess.enabled = true;
        env.postProcess.toneMapping = 'aces';
        env.postProcess.exposure = 0.98;
        env.postProcess.bloomEnabled = true;
        env.postProcess.bloomThreshold = 1.15;
        env.postProcess.bloomIntensity = 0.42;
        env.postProcess.fxaaEnabled = true;

        foundry = buildFoundryScene(scene, renderer, materials);

        // Spawn Composable @ure/vfx Scene Effects declaratively!
        portalHandle = vfx.spawn(portalRecipe, portalSpawn);
        beamHandle = vfx.spawn(beamRecipe, {
          position: { x: -4.2, y: 5.82, z: -4.6 },
          targetPosition: { x: 5.4, y: 5.82, z: -4.6 },
        });
        vfx.spawn(holoAuraRecipe, { position: { x: 5.45, y: 0.7, z: 1.45 } });

        camera.applyViewport(ctx.getViewport());
        ctx.events.on('display:resized', ({ viewport }) => {
          camera.applyViewport(viewport);
        });
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const safeDt = Math.min(0.05, Math.max(0.001, dt));
        lastDt = safeDt;
        elapsed += safeDt;
        hudAccum += safeDt;
        foundry?.updateAnimatedObjects(safeDt, elapsed, autoDissolve);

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
        if (!foundry) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        const vfx = engine.resolve(VFX_TOKEN);
        const debug = engine.resolve(DEBUG_TOKEN);

        renderer.environment.sky.cloudTime = elapsed;
        scene.updateWorldMatrices();

        const vfxOut = vfx.collectOutputs();
        // Sync dynamic transient @ure/vfx fog volumes cleanly onto volumetricFog
        renderer.environment.volumetricFog.volumes.length = 0;
        for (let i = 0; i < vfxOut.fogVolumes.length; i++) {
          const fv = vfxOut.fogVolumes[i];
          if (fv) renderer.environment.volumetricFog.volumes.push(fv);
        }

        submissions.length = 0;
        scene.root.traverse((node: SceneNode) => {
          if (!node.activeInHierarchy || !node.visibleInHierarchy || !node.renderable) return;
          const r = node.renderable;
          const mesh = renderer.getMeshHandle(r.meshId);
          const material = materials.get(r.materialId);
          if (!mesh || !material) return;
          submissions.push({
            mesh,
            material,
            worldMatrix: node.worldMatrix,
            worldBounds: node.worldBounds.isEmpty() ? undefined : node.worldBounds,
            layerMask: node.layerMask,
            castShadow: r.castShadow,
          });
        });
        for (let i = 0; i < vfxOut.submissions.length; i++) {
          const sub = vfxOut.submissions[i];
          if (sub) submissions.push(sub);
        }

        const stats = renderer.renderFrame(
          camera.getViewSnapshot(),
          engine.getViewport(),
          submissions,
          undefined,
          0xffffffff,
          vfxOut.billboards,
          vfxOut.beamLines,
          vfxOut.decals,
          undefined,
          vfxOut.ribbons,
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
          const vs = vfx.stats;
          statFps.textContent = `${Math.round(sum.fps)} FPS · ${sum.avgFrameMs.toFixed(1)} ms`;
          statVfx.textContent = `${vs.activeInstances} 效果 · ${vs.activeParticles} 粒子`;
          statClouds.textContent = `${renderer.environment.sky.cloudsEnabled ? '体积云' : '纯天空'} · TAA 16×`;
          const gpuTxt = sum.avgGpuFrameMs !== null ? `${sum.avgGpuFrameMs.toFixed(2)}ms` : 'N/A';
          statGpu.textContent = `GPU ${gpuTxt} · ${stats.renderTargetSwitches} RT`;
          if (autoDissolve && foundry.dissolveMat.dissolve) {
            const p = foundry.dissolveMat.dissolve.progress;
            rangeDissolve.value = p.toFixed(2);
            valDissolve.textContent = p.toFixed(2);
          }
        }
      },
      dispose: () => {},
    });

  await engine.initialize();
  // A successful WebGPU session replaces the initial canvas.
  const canvas = getEl<HTMLCanvasElement>('viewport');
  const renderer = engine.resolve(RENDERER_TOKEN);
  const vfx = engine.resolve(VFX_TOKEN);
  const env = renderer.environment;

  const castSpellAt = (x: number, z: number): void => {
    if (activeSpell === 'fire') {
      vfx.spawn(fireRecipe, { position: { x, y: 0.05, z } });
      statusLine.textContent = `🔥 释放 [烈焰爆发] @ (${x.toFixed(1)}, ${z.toFixed(1)})（Dual-Blend 火焰→受光浓烟 + Curl 火星 + 热浪）`;
    } else if (activeSpell === 'ice') {
      vfx.spawn(iceRecipe, { position: { x, y: 0.05, z } });
      statusLine.textContent = `❄️ 释放 [极寒冰爆] @ (${x.toFixed(1)}, ${z.toFixed(1)})（14 根 3D 冰棱晶刺 + 霜冻贴花 + 下沉寒雾）`;
    } else {
      vfx.spawn(lightningRecipe, { position: { x, y: 0.05, z } });
      statusLine.textContent = `⚡ 释放 [天雷轰击] @ (${x.toFixed(1)}, ${z.toFixed(1)})（21Hz 分形 HDR 电弧条带 + 3 股分叉 + 拉伸火花）`;
    }
  };

  const syncButtons = (): void => {
    btnCloudsToggle.classList.toggle('active-cyan', Boolean(env.sky.cloudsEnabled));
    btnCloudsToggle.innerHTML = `<kbd>C</kbd> 体积云 ${env.sky.cloudsEnabled ? '开' : '关'}`;
    btnBeamToggle.classList.toggle('active-violet', beamHandle !== null);
    btnPortalToggle.classList.toggle('active-violet', portalHandle !== null);
    btnPortalToggle.innerHTML = `<kbd>P</kbd> 传送门 ${portalHandle ? '开' : '关'}`;
    btnBeamToggle.innerHTML = `<kbd>B</kbd> 电弧束 ${beamHandle ? '开' : '关'}`;
    btnAutoDissolve.classList.toggle('active-amber', autoDissolve);
    btnCastNova.classList.toggle('active-amber', activeSpell === 'fire');
    btnCastBurst.classList.toggle('active-cyan', activeSpell === 'ice');
    btnCastPortal.classList.toggle('active-violet', activeSpell === 'lightning');
  };

  btnCloudsToggle.addEventListener('click', () => {
    env.sky.cloudsEnabled = !env.sky.cloudsEnabled;
    syncButtons();
  });
  btnBeamToggle.addEventListener('click', () => {
    if (beamHandle) {
      vfx.kill(beamHandle);
      beamHandle = null;
    } else {
      beamHandle = vfx.spawn(beamRecipe, {
        position: { x: -4.2, y: 5.82, z: -4.6 },
        targetPosition: { x: 5.4, y: 5.82, z: -4.6 },
      });
    }
    syncButtons();
  });
  btnPortalToggle.addEventListener('click', () => {
    if (portalHandle) {
      vfx.kill(portalHandle);
      portalHandle = null;
    } else {
      portalHandle = vfx.spawn(portalRecipe, portalSpawn);
    }
    syncButtons();
  });
  btnAutoDissolve.addEventListener('click', () => {
    autoDissolve = !autoDissolve;
    syncButtons();
  });
  btnCastNova.addEventListener('click', () => {
    activeSpell = 'fire';
    syncButtons();
  });
  btnCastBurst.addEventListener('click', () => {
    activeSpell = 'ice';
    syncButtons();
  });
  btnCastPortal.addEventListener('click', () => {
    activeSpell = 'lightning';
    syncButtons();
  });
  btnCastNow.addEventListener('click', () => castSpellAt(0.6, 1.4));
  btnCamCycle.addEventListener('click', () => {
    presetIdx = (presetIdx + 1) % CAMERA_PRESETS.length;
    const p = CAMERA_PRESETS[presetIdx];
    if (!p) return;
    camYaw = p.yaw;
    camPitch = p.pitch;
    camDist = p.distance;
    camTarget.set(p.target.x, p.target.y, p.target.z);
    statusLine.textContent = p.label;
  });

  rangeDissolve.addEventListener('input', () => {
    autoDissolve = false;
    const v = Number(rangeDissolve.value);
    if (foundry?.dissolveMat.dissolve) foundry.dissolveMat.dissolve.progress = v;
    valDissolve.textContent = v.toFixed(2);
    syncButtons();
  });
  rangeSss.addEventListener('input', () => {
    const v = Number(rangeSss.value);
    if (foundry?.jadeSssMat.subsurface) foundry.jadeSssMat.subsurface.strength = v;
    if (foundry?.amberSssMat.subsurface) foundry.amberSssMat.subsurface.strength = v * 1.05;
    valSss.textContent = v.toFixed(2);
  });
  rangeHolo.addEventListener('input', () => {
    const v = Number(rangeHolo.value);
    if (foundry?.hologramMat.hologram) foundry.hologramMat.hologram.strength = v;
    valHolo.textContent = v.toFixed(2);
  });
  rangeClouds.addEventListener('input', () => {
    const v = Number(rangeClouds.value);
    env.sky.cloudCoverage = v;
    valClouds.textContent = v.toFixed(2);
  });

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
    movedPx += Math.hypot(dx, dy);
    lastX = e.clientX;
    lastY = e.clientY;
    camYaw -= dx * 0.0055;
    camPitch = clamp(camPitch + dy * 0.0045, -0.05, 1.05);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (movedPx < 6) {
      const rect = canvas.getBoundingClientRect();
      const vp = engine.getViewport();
      const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * vp.logicalWidth;
      const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * vp.logicalHeight;
      camera.screenToRay(sx, sy, vp, scratchRay);
      if (Math.abs(scratchRay.direction.y) > 1e-4) {
        const t = -scratchRay.origin.y / scratchRay.direction.y;
        if (t > 0.4 && t < 65) {
          castSpellAt(
            scratchRay.origin.x + scratchRay.direction.x * t,
            scratchRay.origin.z + scratchRay.direction.z * t,
          );
        }
      }
    }
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camDist = clamp(camDist * (1 + e.deltaY * 0.001), 3.6, 32);
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === '1') btnCastNova.click();
    else if (k === '2') btnCastBurst.click();
    else if (k === '3') btnCastPortal.click();
    else if (k === ' ') {
      e.preventDefault();
      btnCastNow.click();
    } else if (k === 'c') btnCloudsToggle.click();
    else if (k === 'b') btnBeamToggle.click();
    else if (k === 'p') btnPortalToggle.click();
    else if (k === 'f') btnAutoDissolve.click();
    else if (k === 'q') btnCamCycle.click();
  });

  window.addEventListener('resize', () => engine.resizeViewport(measureViewport(canvas)));
  syncButtons();
  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  engine.start();
}

void bootstrap();
