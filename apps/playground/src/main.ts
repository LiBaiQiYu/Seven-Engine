import './styles.css';

import { ANIMATION_TOKEN, AnimationModule } from '@ure/animation';
import { ASSETS_TOKEN, AssetsModule } from '@ure/assets';
import { AUDIO_TOKEN, AudioModule } from '@ure/audio';
import {
  type CameraBase,
  OrbitCameraController,
  OrthographicCamera,
  OrthographicCameraController,
  PerspectiveCamera,
} from '@ure/camera';
import {
  Engine,
  InlineWorkerTransport,
  LogLevel,
  ScheduledFrameDriver,
  WorkerComputePool,
} from '@ure/core';
import { DEBUG_TOKEN, DebugModule } from '@ure/debug';
import { ECS_TOKEN, EcsModule, type EntityId } from '@ure/ecs';
import { INPUT_TOKEN, InputModule, bindDomInput } from '@ure/input';
import { Quaternion, Ray, Vector3, degToRad } from '@ure/math';
import { PARTICLES_TOKEN, ParticleModule } from '@ure/particles';
import { PHYSICS_TOKEN, PhysicsModule } from '@ure/physics';
import {
  type InstancedBillboardBatch,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
} from '@ure/renderer-core';
import { exampleBackend } from '../../examples/example-backend';
import { SCENE_TOKEN, SceneModule, type VisibleRenderableItem } from '@ure/scene';
import {
  STITCH_EAST,
  TERRAIN_CHUNK_JOB_TYPE,
  type TerrainChunkJobInput,
  type TerrainChunkJobOutput,
  runTerrainChunkWorkerJob,
} from '@ure/terrain';
import { AnimationShowcaseAdapter } from './animation-adapter';
import { DebugShowcaseAdapter, WebAudioSynthBackend } from './debug-adapter';
import { EcsShowcaseAdapter } from './ecs-adapter';
import { type CameraMode, PlaygroundHud } from './hud';
import { ParticlesShowcaseAdapter } from './particles-adapter';
import { PhysicsSandboxAdapter } from './physics-adapter';
import { buildRenderSubmissions, buildShowcaseScene, mountGltfAsset } from './scene-builder';
import { TerrainShowcaseAdapter } from './terrain-adapter';

import { measureCanvasViewport } from './viewport';

async function bootstrapPlayground(): Promise<void> {
  const initialCanvas = document.getElementById('ure-canvas');
  const label = document.getElementById('stat-backend');
  if (!(initialCanvas instanceof HTMLCanvasElement) || !label)
    throw new Error('Missing Playground canvas or backend label');

  const frameDriver = new ScheduledFrameDriver(
    (cb) => window.requestAnimationFrame(cb),
    (id) => window.cancelAnimationFrame(id),
  );

  const engine = new Engine({
    config: {
      logLevel: LogLevel.Info,
      qualityTier: 'balanced',
      initialViewport: measureCanvasViewport(initialCanvas),
      dynamicResolutionEnabled: false,
    },
    frameDriver,
  });

  let cameraMode: CameraMode = 'perspective';
  let spinEnabled = true;
  let elapsedAngle = 0;

  const workerPool = new WorkerComputePool([
    new InlineWorkerTransport().registerHandler<TerrainChunkJobInput, TerrainChunkJobOutput>(
      TERRAIN_CHUNK_JOB_TYPE,
      runTerrainChunkWorkerJob,
    ),
  ]);

  const perspCamera = new PerspectiveCamera({
    fovY: degToRad(52),
    fovFitMode: 'horizontal-min',
    referenceAspect: 16 / 9,
    near: 0.1,
    far: 150,
  });
  const orthoCamera = new OrthographicCamera({
    orthoSize: 4.5,
    fitMode: 'contain',
    near: 0.1,
    far: 150,
  });

  const orbitCtrl = new OrbitCameraController({
    target: { x: 0, y: 1.2, z: 0 },
    yaw: 0.42,
    pitch: 0.34,
    distance: 8.4,
    minDistance: 2.2,
    maxDistance: 46,
  });
  const orthoCtrl = new OrthographicCameraController({ panSpeed: 0.014, zoomSpeed: 0.12 });

  const getActiveCamera = (): CameraBase =>
    cameraMode === 'perspective' ? perspCamera : orthoCamera;

  const resetCameras = (): void => {
    orbitCtrl.target.set(0, 1.2, 0);
    orbitCtrl.yaw = 0.42;
    orbitCtrl.pitch = 0.34;
    orbitCtrl.distance = 8.4;
    orthoCamera.setPosition(0, 6.5, 14).lookAt({ x: 0, y: 1.2, z: 0 }).setZoom(1);
    orbitCtrl.update(perspCamera, {});
  };
  resetCameras();

  const visibleBuffer: VisibleRenderableItem[] = [];
  const submissionBuffer: RenderSubmissionItem[] = [];
  const billboardBatches: InstancedBillboardBatch[] = [];
  const spinQuat = new Quaternion();
  const pickRay = new Ray();
  let pointerDownX = 0;
  let pointerDownY = 0;

  let handles: ReturnType<typeof buildShowcaseScene> | null = null;
  let physicsAdapter: PhysicsSandboxAdapter | null = null;
  let animationAdapter: AnimationShowcaseAdapter | null = null;
  const getAnimationAdapter = (): AnimationShowcaseAdapter | null => animationAdapter;
  let terrainAdapter: TerrainShowcaseAdapter | null = null;
  let particlesAdapter: ParticlesShowcaseAdapter | null = null;
  let ecsAdapter: EcsShowcaseAdapter | null = null;
  const ecsBodyEntities: EntityId[] = [];
  const debugAdapter = new DebugShowcaseAdapter();
  let hud: PlaygroundHud | null = null;
  const scratchForward = new Vector3();

  // Register engine subsystems in decoupled fashion (order resolved automatically via ModuleTokens)
  engine
    .registerModule(new SceneModule('PlaygroundScene'))
    .registerModule(new PhysicsModule())
    .registerModule(new EcsModule())
    .registerModule(new AnimationModule({ updatePhase: 'update' }))
    .registerModule(new ParticleModule())
    .registerModule(new DebugModule())
    .registerModule(new AudioModule(new WebAudioSynthBackend()))
    .registerModule(new InputModule())
    .registerModule(new AssetsModule())
    .registerModule(
      exampleBackend(
        initialCanvas,
        label,
        new URLSearchParams(location.search).get('backend') === 'webgpu',
        { recoverOnLoss: true },
      ),
    )
    .registerModule(new RendererModule())
    .registerModule({
      name: 'playground-loop',
      requires: [
        SCENE_TOKEN,
        PHYSICS_TOKEN,
        ECS_TOKEN,
        ANIMATION_TOKEN,
        PARTICLES_TOKEN,
        DEBUG_TOKEN,
        AUDIO_TOKEN,
        INPUT_TOKEN,
        ASSETS_TOKEN,
        RENDER_BACKEND_TOKEN,
        RENDERER_TOKEN,
      ],
      initialize: async (ctx) => {
        const scene = ctx.resolve(SCENE_TOKEN);
        const physics = ctx.resolve(PHYSICS_TOKEN);
        const animSystem = ctx.resolve(ANIMATION_TOKEN);
        const particleSys = ctx.resolve(PARTICLES_TOKEN);
        const renderer = ctx.resolve(RENDERER_TOKEN);
        const assets = ctx.resolve(ASSETS_TOKEN);

        const { clipDepth } = ctx.resolve(RENDER_BACKEND_TOKEN);
        perspCamera.setClipDepth(clipDepth);
        orthoCamera.setClipDepth(clipDepth);
        handles = buildShowcaseScene(scene, renderer, assets);
        debugAdapter.bootstrapSampleKtx2Asset(assets);
        physicsAdapter = new PhysicsSandboxAdapter(
          physics,
          scene,
          renderer,
          handles.meshes,
          handles.materials,
        );
        animationAdapter = new AnimationShowcaseAdapter(
          animSystem,
          assets,
          scene,
          renderer,
          handles.meshes,
          handles.materials,
        );
        await animationAdapter.loadDefaultCharacter('/models/pixel-character.glb');
        terrainAdapter = new TerrainShowcaseAdapter(
          scene,
          renderer,
          handles.meshes,
          handles.materials,
        );
        const activeTerrain = terrainAdapter.terrain;
        physicsAdapter.setTerrainHeightfield(activeTerrain.heightmap);
        const ecs = ctx.resolve(ECS_TOKEN);
        const audioSys = ctx.resolve(AUDIO_TOKEN);
        ecsAdapter = new EcsShowcaseAdapter(
          ecs,
          physics,
          physicsAdapter.beaconBodyId,
          physicsAdapter.beaconMaterial,
          () => {
            particlesAdapter?.burstEmbers(45);
            audioSys
              .createSource({
                id: 'sfx-beacon',
                clipId: 'chime',
                position: { x: 0.4, y: 0.9, z: 2.3 },
              })
              .play();
          },
        );
        physicsAdapter.setEntityHooks(
          (bodyId) => {
            if (ecsAdapter) ecsBodyEntities.push(ecsAdapter.registerBodyEntity(bodyId));
          },
          () => {
            for (const eid of ecsBodyEntities) ecsAdapter?.unregisterBodyEntity(eid);
            ecsBodyEntities.length = 0;
          },
        );
        particlesAdapter = new ParticlesShowcaseAdapter(particleSys, renderer, (x, _y, z) =>
          terrainAdapter?.enabled ? activeTerrain.getHeightAt(x, z) + 0.04 : 0.04,
        );
        perspCamera.applyViewport(ctx.getViewport());
        orthoCamera.applyViewport(ctx.getViewport());

        ctx.events.on('display:resized', ({ viewport }) => {
          perspCamera.applyViewport(viewport);
          orthoCamera.applyViewport(viewport);
        });
        ctx.events.on('display:quality-changed', ({ viewport }) => {
          perspCamera.applyViewport(viewport);
          orthoCamera.applyViewport(viewport);
          hud?.syncPostProcessCheckboxes(renderer.environment.postProcess);
        });
      },
      fixedUpdate: (fixedDt) => {
        if (!handles) return;
        if (spinEnabled) {
          elapsedAngle += fixedDt * 0.75;
          spinQuat.fromAxisAngle(Vector3.UP, elapsedAngle);
          for (const node of handles.animatedNodes) {
            node.transform.setRotation(spinQuat);
          }
          // Orbit the warm accent point light smoothly around the PBR showcase
          const lx = Math.cos(elapsedAngle * 0.9) * 3.4;
          const ly = 2.1 + Math.sin(elapsedAngle * 1.4) * 0.45;
          const lz = Math.sin(elapsedAngle * 0.9) * 3.2;
          handles.orbitPointLight.position.set(lx, ly, lz);
          handles.lightOrbNode.transform.setPosition(lx, ly, lz);
        }
      },
      update: () => {
        const input = engine.resolve(INPUT_TOKEN);
        const scene = engine.resolve(SCENE_TOKEN);
        const vp = engine.getViewport();

        const primary = input.getPrimaryPointer();
        let lookX = 0;
        let lookY = 0;
        let panX = 0;
        let panY = 0;
        let zoomDelta = -input.wheelDeltaY * 0.01;

        if (input.pinch.active) {
          zoomDelta += input.pinch.scaleDelta * 8;
        } else if (primary && primary.pressed) {
          const isPan = (primary.buttons & 2) !== 0 || input.isKeyDown('ShiftLeft');
          if (isPan) {
            panX = primary.deltaX;
            panY = primary.deltaY;
          } else {
            lookX = primary.deltaX;
            lookY = primary.deltaY;
          }
        }

        if (primary?.justPressed) {
          pointerDownX = primary.x;
          pointerDownY = primary.y;
        }
        // Tap/click: ray-poke dynamic physics body with impulse, else ray-pick static showcase node
        if (
          primary?.justReleased &&
          Math.hypot(primary.x - pointerDownX, primary.y - pointerDownY) < 6
        ) {
          const cam = getActiveCamera();
          cam.screenToRay(primary.x, primary.y, vp, pickRay);
          debugAdapter.recordPickRay(pickRay, 14);
          const pokedBodyId = physicsAdapter?.pokeRay(pickRay) ?? null;
          if (pokedBodyId) {
            hud?.setPickedName(`Impulse -> ${pokedBodyId}`);
            const audio = engine.resolve(AUDIO_TOKEN);
            const s = audio.createSource({
              id: 'sfx-poke',
              clipId: 'impact',
              position: { x: 0, y: 1, z: 2 },
            });
            s.play();
          } else {
            let nearestDist = Infinity;
            let pickedName = 'None';
            for (const item of visibleBuffer) {
              if (item.node.id === 'ground-plane' || item.node.worldBounds.isEmpty()) continue;
              const d = pickRay.intersectAABB(item.node.worldBounds);
              if (d !== null && d < nearestDist) {
                nearestDist = d;
                pickedName = item.node.name;
              }
            }
            if (pickedName !== 'None') {
              hud?.setPickedName(pickedName);
            } else {
              const terrainPick = terrainAdapter?.pickTerrain(pickRay) ?? null;
              if (terrainPick) {
                const p = terrainPick.hit.point;
                hud?.setPickedName(
                  `${terrainPick.biome} (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})`,
                );
                hud?.setStatus(
                  `地形射线命中 ${terrainPick.biome}：H=${p.y.toFixed(2)}m · 距离 ${terrainPick.hit.distance.toFixed(1)}m`,
                );
              } else {
                hud?.setPickedName('None');
              }
            }
          }
        }

        if (cameraMode === 'perspective') {
          orbitCtrl.update(perspCamera, {
            lookDeltaX: lookX,
            lookDeltaY: lookY,
            panDeltaX: panX,
            panDeltaY: panY,
            zoomDelta,
          });
        } else {
          orthoCtrl.update(orthoCamera, {
            panDeltaX: lookX + panX,
            panDeltaY: lookY + panY,
            zoomDelta,
          });
        }

        scene.updateWorldMatrices();
        const activeCam = getActiveCamera();
        const vm = activeCam.viewMatrix.elements;
        scratchForward.set(-(vm[2] ?? 0), -(vm[6] ?? 0), -(vm[10] ?? -1));
        engine.resolve(AUDIO_TOKEN).setListenerTransform(activeCam.position, scratchForward);
        input.endFrame();
      },
      render: (alpha) => {
        if (!handles) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const physics = engine.resolve(PHYSICS_TOKEN);
        const debug = engine.resolve(DEBUG_TOKEN);
        const assets = engine.resolve(ASSETS_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);
        if (renderer.backend.isContextLost) return;
        const vp = engine.getViewport();
        const activeCam = getActiveCamera();

        physicsAdapter?.syncToScene(alpha);
        scene.updateWorldMatrices();

        scene.collectVisibleRenderables(visibleBuffer, activeCam.frustum);
        buildRenderSubmissions(
          visibleBuffer,
          handles.meshes,
          handles.materials,
          submissionBuffer,
          animationAdapter?.skinMatrixMap,
        );
        const terrainStats = terrainAdapter?.updateAndAppendSubmissions(
          activeCam.position,
          activeCam.frustum,
          submissionBuffer,
        );
        particlesAdapter?.buildBatches(billboardBatches);
        const debugBatch = debugAdapter.buildDebugBatch(debug, physics, visibleBuffer, alpha);
        const stats = renderer.renderFrame(
          activeCam.getViewSnapshot(),
          vp,
          submissionBuffer,
          undefined,
          0xffffffff,
          billboardBatches,
          debugBatch,
        );
        const physStats = physics.getStats();
        debug.profiler.record({
          frameTimeMs: engine.time.frameTime * 1000,
          physicsMs: physStats.totalStepTimeMs,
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

        const profileSummary = debug.profiler.getSummary();
        const hudUpdated = hud?.updateTelemetry(
          performance.now(),
          engine.time.frameTime,
          stats,
          vp,
          physStats,
          renderer.environment.postProcess,
          terrainStats,
          terrainAdapter?.enabled ?? false,
          engine.resolve(PARTICLES_TOKEN).getStats(),
          profileSummary,
          assets.getStats(),
        );
        if (hudUpdated && hud) {
          debugAdapter.renderSparkline(hud.sparklineCanvas, debug.profiler);
          if (ecsAdapter) {
            const es = ecsAdapter.getStats();
            hud.setEcsLabel(`${es.entityCount}E · ${es.insideBeacon}In/${es.totalTriggerEnters}T`);
          }
        }
      },
      dispose: () => {
        particlesAdapter?.dispose();
        particlesAdapter = null;
        terrainAdapter?.dispose();
        terrainAdapter = null;
        animationAdapter?.dispose();
        animationAdapter = null;
        physicsAdapter?.dispose();
        physicsAdapter = null;
        handles = null;
      },
    });

  await engine.initialize();
  const canvas = document.getElementById('ure-canvas');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing active viewport');
  const backend = engine.resolve(RENDER_BACKEND_TOKEN);
  const recovery = document.querySelector<HTMLButtonElement>('#btn-context-lost');
  if (!recovery) throw new Error('Missing recovery button');
  if (backend.backendId === 'webgpu') {
    recovery.disabled = true;
    recovery.textContent = 'WebGPU 自动恢复';
    recovery.title = '设备丢失后自动申请新设备，WebGL2 上下文测试仅在 WebGL2 下可用';
  }

  const input = engine.resolve(INPUT_TOKEN);
  const unbindInput = bindDomInput(canvas, window, input, { preventContextMenu: true });

  hud = new PlaygroundHud({
    onCameraModeChange: (mode) => {
      cameraMode = mode;
      hud?.setStatus(
        `已切换至 ${mode === 'perspective' ? 'Perspective 3D 透视' : 'Orthographic 正交'} 相机`,
      );
    },
    onQualityTierChange: (tier) => {
      engine.setQualityTier(tier);
      const env = engine.resolve(RENDERER_TOKEN).environment;
      hud?.syncPostProcessCheckboxes(env.postProcess);
      hud?.setStatus(
        `画质档位：${tier}（阴影 ${env.shadows.resolution}px · 粒子预算 ${engine.getQualityProfile().maxParticles}）`,
      );
    },
    onToneMappingChange: (mode) => {
      engine.resolve(RENDERER_TOKEN).environment.postProcess.toneMapping = mode;
      hud?.setStatus(`色调映射已切换为 ${mode.toUpperCase()}`);
    },
    onTerrainToggle: (enabled) => {
      if (terrainAdapter) terrainAdapter.enabled = enabled;
      if (handles) handles.groundPlaneNode.setVisible(!enabled);
      physicsAdapter?.setTerrainHeightfield(
        enabled && terrainAdapter ? terrainAdapter.terrain.heightmap : null,
      );
      hud?.setStatus(
        enabled ? '已启用 4×4 分块 LOD 山地地形 + Heightfield 物理碰撞' : '已切换为平面网格底座',
      );
    },
    onSkyToggle: (enabled) => {
      engine.resolve(RENDERER_TOKEN).environment.sky.enabled = enabled;
      hud?.setStatus(enabled ? '程序化大气天空已开启' : '大气天空已关闭');
    },
    onSunElevationChange: (degrees) => {
      const env = engine.resolve(RENDERER_TOKEN).environment;
      const elev = degToRad(degrees);
      const azim = 0.84;
      const cosE = Math.cos(elev);
      Object.assign(env.sun.direction, {
        x: Math.cos(azim) * cosE,
        y: Math.sin(elev),
        z: Math.sin(azim) * cosE,
      });
      // Warm horizon golden hour colors automatically when sun dips below 22 deg
      const warm = Math.max(0, Math.min(1, (26 - degrees) / 20));
      Object.assign(env.sun.color, { r: 1.0, g: 0.96 - warm * 0.28, b: 0.9 - warm * 0.52, a: 1 });
      Object.assign(env.sky.horizonColor, {
        r: 0.62 + warm * 0.34,
        g: 0.78 - warm * 0.24,
        b: 0.95 - warm * 0.56,
        a: 1,
      });
      Object.assign(env.sky.zenithColor, {
        r: 0.1 + warm * 0.08,
        g: 0.3 - warm * 0.12,
        b: 0.78 - warm * 0.32,
        a: 1,
      });
    },
    onAnimationClipChange: (clipName) => {
      animationAdapter?.switchClip(clipName, 0.35);
      hud?.setStatus(`骨骼动画平滑 CrossFade -> ${clipName}`);
    },
    onWaveLayerToggle: (enabled) => {
      animationAdapter?.setUpperWaveOverlay(enabled);
      hud?.setStatus(enabled ? '已启用上肢挥手叠加层 (Layer 1)' : '已关闭上肢挥手叠加层');
    },
    onShadowsToggle: (enabled) => {
      engine.resolve(RENDERER_TOKEN).environment.shadows.enabled = enabled;
      hud?.setStatus(enabled ? '实时方向光阴影已开启' : '实时方向光阴影已关闭');
    },
    onPostProcessToggle: (enabled) => {
      engine.resolve(RENDERER_TOKEN).environment.postProcess.enabled = enabled;
      hud?.setStatus(enabled ? 'HDR 全屏后处理已开启' : '后处理已关闭（直出编码）');
    },
    onBloomToggle: (enabled) => {
      engine.resolve(RENDERER_TOKEN).environment.postProcess.bloomEnabled = enabled;
      hud?.setStatus(enabled ? 'HDR Bloom 泛光已开启' : 'HDR Bloom 泛光已关闭');
    },
    onFxaaToggle: (enabled) => {
      engine.resolve(RENDERER_TOKEN).environment.postProcess.fxaaEnabled = enabled;
      hud?.setStatus(enabled ? 'FXAA 3.11 抗锯齿已开启' : 'FXAA 抗锯齿已关闭');
    },
    onParticlesToggle: (enabled) => {
      particlesAdapter?.setEnabled(enabled);
      hud?.setStatus(enabled ? 'GPU 实例化粒子已开启' : 'GPU 实例化粒子已关闭');
    },
    onBurstParticles: () => {
      const n = particlesAdapter?.burstEmbers(180) ?? 0;
      const audio = engine.resolve(AUDIO_TOKEN);
      audio
        .createSource({ id: 'sfx-burst', clipId: 'burst', position: { x: 0, y: 1.2, z: 0 } })
        .play();
      hud?.setStatus(`粒子爆发：+${n} 发光火星`);
    },
    onSpinToggle: (enabled) => {
      spinEnabled = enabled;
    },
    onVortexToggle: (enabled) => {
      physicsAdapter?.setVortexEnabled(enabled);
      hud?.setStatus(enabled ? '漩涡力场已激活' : '漩涡力场已关闭');
    },
    onDynamicResolutionToggle: (enabled) => {
      engine.setDynamicResolutionEnabled(enabled);
      hud?.setStatus(
        enabled
          ? '动态分辨率自适应缩放已开启（EMA 滞回防抖）'
          : '动态分辨率已关闭（已恢复原始缩放）',
      );
    },
    onMetallicChange: (value) => {
      if (handles) handles.glbMaterial.metallic = value;
    },
    onRoughnessChange: (value) => {
      if (handles) handles.glbMaterial.roughness = value;
    },
    onSpawnBox: () => {
      physicsAdapter?.spawnBox();
      hud?.setStatus('已投放动态刚体方块');
    },
    onSpawnSphere: () => {
      physicsAdapter?.spawnSphere();
      hud?.setStatus('已投放弹性刚体球');
    },
    onHillsideRoll: () => {
      const count = physicsAdapter?.spawnHillsideRoll() ?? 0;
      hud?.setStatus(`已在山地高坡投放 ${count} 个刚体，正沿地形高度场滚落入谷！`);
    },
    onResetPhysics: () => {
      physicsAdapter?.resetStack();
      hud?.setStatus('物理刚体栈已重置');
    },
    onColorChange: (hex) => {
      if (!handles) return;
      const numeric = Number.parseInt(hex.slice(1), 16);
      if (!Number.isNaN(numeric)) {
        handles.glbMaterial.baseColor.fromHex(numeric, 1);
      }
    },
    onGlbFileSelected: (file) => {
      void (async () => {
        if (!handles) return;
        try {
          const buffer = await file.arrayBuffer();
          const assets = engine.resolve(ASSETS_TOKEN);
          const scene = engine.resolve(SCENE_TOKEN);
          const renderer = engine.resolve(RENDERER_TOKEN);
          const gltf = assets.loadGlbFromBuffer(`file://${file.name}:${Date.now()}`, buffer);
          if (gltf.skins.length > 0 && animationAdapter) {
            await animationAdapter.mountSkinnedGltf(gltf, file.name);
            hud?.syncAnimationClips(animationAdapter.clipNames, animationAdapter.clipNames[0]);
            hud?.setStatus(
              `已加载骨骼角色 ${file.name}（${gltf.skins[0]?.jointNames.length ?? 0} 骨骼 · ${gltf.animations.length} 动画 · ${gltf.textures.length} 纹理）`,
            );
            return;
          }
          const prevRoot = handles.glbRootNode;
          const idx = handles.animatedNodes.indexOf(prevRoot);
          const nextRoot = mountGltfAsset(
            scene,
            renderer,
            handles.meshes,
            handles.glbMaterial,
            gltf,
            prevRoot,
          );
          handles.glbRootNode = nextRoot;
          if (idx !== -1) {
            handles.animatedNodes[idx] = nextRoot;
          }
          hud?.setStatus(
            `已加载 ${file.name}（${gltf.meshes.length} mesh / ${gltf.nodes.length} node）`,
          );
        } catch (err: unknown) {
          hud?.setStatus(`GLB 解析失败：${err instanceof Error ? err.message : String(err)}`);
        }
      })();
    },
    onDebugViewChange: (mode) => {
      engine.resolve(RENDERER_TOKEN).environment.debugViewMode = mode;
      const label =
        mode === 'normals'
          ? '世界法线视图 (Normals)'
          : mode === 'depth'
            ? '线性深度视图 (Depth)'
            : '正常 PBR 渲染';
      hud?.setStatus(`调试视图已切换：${label}`);
    },
    onDebugCollidersToggle: (enabled) => {
      debugAdapter.showColliders = enabled;
      hud?.setStatus(enabled ? '物理碰撞体与接触点线框已开启' : '物理碰撞体线框已关闭');
    },
    onDebugAabbsToggle: (enabled) => {
      debugAdapter.showAABBs = enabled;
      hud?.setStatus(enabled ? '场景节点世界包围盒 AABB 已开启' : '包围盒 AABB 已关闭');
    },
    onDebugAxesToggle: (enabled) => {
      debugAdapter.showAxes = enabled;
      hud?.setStatus(enabled ? '世界原点 RGB 坐标轴已开启' : '世界坐标轴已关闭');
    },
    onAudioToggle: (enabled) => {
      engine.resolve(AUDIO_TOKEN).muted = !enabled;
      hud?.setStatus(enabled ? '3D 空间合成音效已开启' : '3D 空间音效已静音');
    },
    onRunAudit: () => {
      const summary = debugAdapter.runFullAudit(
        engine.resolve(SCENE_TOKEN),
        engine.resolve(ASSETS_TOKEN),
        engine.resolve(RENDERER_TOKEN).stats,
        engine.resolve(DEBUG_TOKEN).profiler.getSummary(),
      );
      engine
        .resolve(AUDIO_TOKEN)
        .createSource({ id: 'sfx-audit', clipId: 'chime', spatial: false })
        .play();
      hud?.setStatus(summary);
    },
    onStressTest: () => {
      for (let i = 0; i < 10; i++) {
        physicsAdapter?.spawnBox();
        physicsAdapter?.spawnSphere();
      }
      const n = particlesAdapter?.burstEmbers(1000) ?? 0;
      hud?.setStatus(`压力测试已触发：+20 刚体 +${n} 粒子（观察 FPS 与 Profiler 波形）`);
    },
    onTestContextLost: () => {
      if (backend.backendId !== 'webgl2' || recovery.disabled) return;
      const gl = canvas.getContext('webgl2');
      const loseExt = gl?.getExtension('WEBGL_lose_context');
      if (!loseExt) {
        hud?.setStatus('当前环境不支持 WEBGL_lose_context 扩展');
        return;
      }
      recovery.disabled = true;
      let restored = false;
      const unsub = backend.onContextRestored(() => {
        restored = true;
        unsub();
        recovery.disabled = false;
        hud?.setStatus('WebGL2 上下文已恢复');
      });
      hud?.setStatus('正在模拟 WebGL2 Context Lost，400ms 后自动恢复...');
      loseExt.loseContext();
      window.setTimeout(() => {
        loseExt.restoreContext();
        window.setTimeout(() => {
          if (!restored) {
            unsub();
            recovery.disabled = false;
            hud?.setStatus('WebGL2 上下文恢复超时');
          }
        }, 1500);
      }, 400);
    },
    onTestWorkerJob: () => {
      void (async () => {
        const terrain = terrainAdapter?.terrain;
        if (!terrain) return;
        const hm = terrain.heightmap;
        const t0 = performance.now();
        const out = await workerPool.run<TerrainChunkJobInput, TerrainChunkJobOutput>({
          type: TERRAIN_CHUNK_JOB_TYPE,
          payload: {
            heights: hm.heights,
            widthSamples: hm.widthSamples,
            depthSamples: hm.depthSamples,
            worldWidth: hm.worldWidth,
            worldDepth: hm.worldDepth,
            chunkOptions: {
              id: 'worker-check-chunk',
              startCellX: 0,
              startCellZ: 0,
              cellsX: 16,
              cellsZ: 16,
              lod: 0,
              stitchMask: STITCH_EAST,
            },
          },
        });
        const dt = (performance.now() - t0).toFixed(2);
        hud?.setStatus(
          `Worker 地形块生成完成：${out.vertexCount}V / ${out.triangleCount}△ (${dt}ms · 累计 ${workerPool.getStats().completedTasks} 任务)`,
        );
      })();
    },
    onResetCamera: () => {
      resetCameras();
      hud?.setStatus('视角已重置');
    },
  });

  const resizeObserver = new ResizeObserver(() => {
    engine.resizeViewport(measureCanvasViewport(canvas));
  });
  resizeObserver.observe(canvas);

  const onVisibility = (): void => {
    if (document.hidden && engine.state === 'running') {
      engine.pause();
    } else if (!document.hidden && engine.state === 'paused') {
      engine.resume();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  // Expose read-only diagnostics hook for automated Playwright/browser inspection
  (window as unknown as Record<string, unknown>)['__URE_PLAYGROUND__'] = {
    getStats: () => engine.resolve(RENDERER_TOKEN).stats,
    getEnvironment: () => engine.resolve(RENDERER_TOKEN).environment,
    getViewport: () => engine.getViewport(),
    getBackendId: () => engine.resolve(RENDERER_TOKEN).backend.backendId,
    getCapabilities: () => engine.capabilities.snapshot(),
    setCameraMode: (mode: CameraMode) => {
      cameraMode = mode;
    },
  };

  const loadedAnim = getAnimationAdapter();
  if (loadedAnim && loadedAnim.clipNames.length > 0) {
    const initial =
      loadedAnim.clipNames.find((c) => c.toLowerCase() === 'wave') ?? loadedAnim.clipNames[0];
    hud.syncAnimationClips(loadedAnim.clipNames, initial);
  }

  engine.start();

  window.addEventListener('beforeunload', () => {
    document.removeEventListener('visibilitychange', onVisibility);
    resizeObserver.disconnect();
    unbindInput();
    workerPool.dispose();
    engine.dispose();
  });
}

void bootstrapPlayground();
