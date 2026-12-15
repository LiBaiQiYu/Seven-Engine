import './styles.css';
import { PerspectiveCamera, TopDownCameraController } from '@ure/camera';
import { Engine, LogLevel, ScheduledFrameDriver, type ViewportInput } from '@ure/core';
import {
  AbilityInputController,
  CameraInputController,
  INPUT_TOKEN,
  InputManager,
  InputModule,
  MOBA_ACTIONS,
  MouseInteraction,
  SemanticActionRouter,
  TargetSelectionSystem,
  type TargetableEntity,
  UnitCommandDispatcher,
  bindDomInput,
  createDota2InputPreset,
  readModifierState,
  resolveRightClickContext,
} from '@ure/input';
import { DEG_TO_RAD, Ray, Vector3, clamp } from '@ure/math';
import { PARTICLES_TOKEN, ParticleModule } from '@ure/particles';
import { PHYSICS_TOKEN, PhysicsModule } from '@ure/physics';
import {
  type InstancedBillboardBatch,
  type Material,
  RENDER_BACKEND_TOKEN,
  RENDERER_TOKEN,
  type RenderSubmissionItem,
  RendererModule,
  type TextureHandle,
} from '@ure/renderer-core';
import { exampleBackend } from '../../examples/example-backend';
import { SCENE_TOKEN, SceneModule, type SceneNode } from '@ure/scene';
import { type BuildingAnimationSystem, buildBuildingAnimations } from './building-animations';
import {
  type BuildingInstanceRecord,
  type LoadedBuildingAsset,
  instantiateBuildingPlacement,
  loadBuildingGlb,
} from './glb-loader';
import { SevenWorldHeroController } from './hero-unit';
import { type SevenWorldAtmosphereSystem, buildSevenWorldAtmosphere } from './map-atmosphere';
import { type MinimapController, createSevenWorldMinimap } from './map-minimap';
import { type SevenWorldTerrainSystem, buildSevenWorldTerrain } from './map-terrain';
import {
  type VegetationAndPerimeterSystem,
  buildVegetationAndPerimeter,
} from './map-vegetation-and-perimeter';
import { type SevenWorldWaterSystem, buildSevenWorldWater } from './map-water';
import { MinionWaveSystem } from './minion-waves';
import { type MobaHudController, createMobaHud } from './moba-hud';
import type { SevenWorldSceneConfig } from './scene-schema';
import { TacticalFeedbackRenderer } from './tactical-feedback';

interface StartupProbeApi {
  mark(stage: string, detail?: Record<string, unknown>): void;
}

function markStage(stage: string, detail?: Record<string, unknown>): void {
  const probe = (window as unknown as { __URE_STARTUP_PROBE__?: StartupProbeApi })
    .__URE_STARTUP_PROBE__;
  if (probe) probe.mark(stage, detail);
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el as T;
}

function measureViewport(canvas: HTMLCanvasElement): ViewportInput {
  const rect = canvas.getBoundingClientRect();
  // CSS env() resolves to logical pixels. HUD spacing floors are visual only.
  const style = getComputedStyle(document.documentElement);
  return {
    logicalWidth: Math.max(1, Math.round(rect.width || window.innerWidth)),
    logicalHeight: Math.max(1, Math.round(rect.height || window.innerHeight)),
    devicePixelRatio: window.devicePixelRatio || 1,
    safeArea: {
      top: parseFloat(style.getPropertyValue('--safe-top')) || 0,
      right: parseFloat(style.getPropertyValue('--safe-right')) || 0,
      bottom: parseFloat(style.getPropertyValue('--safe-bottom')) || 0,
      left: parseFloat(style.getPropertyValue('--safe-left')) || 0,
    },
  };
}

function formatClock(t: number): string {
  const mins = Math.round((((t % 1) + 1) % 1) * 24 * 60);
  const hh = Math.floor(mins / 60) % 24;
  const mm = mins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function mountSevenWorld() {
  const owner = new AbortController();
  const dispose = () => owner.abort();
  window.addEventListener(
    'pagehide',
    (event) => {
      if (!event.persisted) dispose();
    },
    { signal: owner.signal },
  );
  const ready = bootstrap(owner.signal).catch((error: unknown) => {
    owner.signal.throwIfAborted();
    dispose();
    throw error;
  });
  return { ready, dispose };
}

async function bootstrap(signal: AbortSignal) {
  markStage('bootstrap:start');
  const initialCanvas = getEl<HTMLCanvasElement>('viewport');
  const worldHudCanvas = getEl<HTMLCanvasElement>('world-hud');
  const loadingOverlay = getEl<HTMLElement>('loading-overlay');
  const loadingText = getEl<HTMLElement>('loading-text');
  const statFps = getEl<HTMLElement>('stat-fps');
  const statPos = getEl<HTMLElement>('stat-pos');
  const statAssets = getEl<HTMLElement>('stat-assets');
  const statDraws = getEl<HTMLElement>('stat-draws');
  const statusLine = getEl<HTMLElement>('status-line');

  const chkGtao = getEl<HTMLInputElement>('chk-gtao');
  const chkSsr = getEl<HTMLInputElement>('chk-ssr');
  const chkTaa = getEl<HTMLInputElement>('chk-taa');
  const chkNavOverlay = getEl<HTMLInputElement>('chk-nav-overlay');
  const rangeTime = getEl<HTMLInputElement>('range-time');
  const valTime = getEl<HTMLElement>('val-time');
  const minimapCanvas = getEl<HTMLCanvasElement>('minimap-canvas');

  loadingOverlay.classList.remove('hidden');
  markStage('sceneJson:start');
  const sceneRes = await fetch('/scene.json', { signal });
  if (!sceneRes.ok) throw new Error(`Failed to fetch /scene.json (HTTP ${sceneRes.status}).`);
  const sceneConfig = (await sceneRes.json()) as SevenWorldSceneConfig;
  markStage('sceneJson:end');

  signal.throwIfAborted();
  const initialVp = measureViewport(initialCanvas);
  const isCompact = initialVp.logicalWidth < 768;

  // Reusable Engine-Level MOBA Input & Interaction Architecture (@ure/input, ADR-0028)
  const inputManager = new InputManager();
  const mouseInteraction = new MouseInteraction({ dragThresholdPx: 6 });
  const actionRouter = new SemanticActionRouter().applyPreset(createDota2InputPreset());
  const cameraInput = new CameraInputController({
    edgeScrollEnabled: false, // Toggleable in HUD (off by default for relaxed inspection)
    edgeMarginPx: 18,
    wheelZoomScale: 0.03,
    defaultLocked: false,
  });
  const selectionSystem = new TargetSelectionSystem();
  const commandDispatcher = new UnitCommandDispatcher();
  const abilityCtrl = new AbilityInputController({ defaultCastMode: 'normal-cast' });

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

  signal.addEventListener('abort', () => engine.dispose(), { once: true });
  const camera = new PerspectiveCamera({
    fovY: 46 * DEG_TO_RAD,
    near: 0.4,
    far: 320,
  });

  const pitchRad = sceneConfig.meta.camera.pitchDeg * DEG_TO_RAD;
  const aramYawRad = -Math.PI * 0.25;
  const camCtrl = new TopDownCameraController({
    target: new Vector3(-20, 0, 0),
    pitch: pitchRad,
    yaw: aramYawRad,
    distance: 32,
    minDistance: 15,
    maxDistance: 72,
    panSpeed: 42,
    dragPanSpeed: 0.0024,
    zoomSpeed: 0.045,
    followDamping: 10,
    bounds: { minX: -116, maxX: 116, minZ: -32, maxZ: 32 },
  });

  const materials = new Map<string, Material>();
  const renderItems: RenderSubmissionItem[] = [];
  const billboardBatches: InstancedBillboardBatch[] = [];
  const pickRay = new Ray();
  const feedback = new TacticalFeedbackRenderer(worldHudCanvas);

  let terrainSys: SevenWorldTerrainSystem | null = null;
  let waterSys: SevenWorldWaterSystem | null = null;
  let atmosphereSys: SevenWorldAtmosphereSystem | null = null;
  let buildingAnimSys: BuildingAnimationSystem | null = null;
  let vegPerimeterSys: VegetationAndPerimeterSystem | null = null;
  let minionWaves: MinionWaveSystem | null = null;
  let minimap: MinimapController | null = null;
  let heroCtrl: SevenWorldHeroController | null = null;
  let mobaHud: MobaHudController | null = null;

  let simTime = 0;
  let fpsSmooth = 60;
  let hudAccum = 0;
  let lastDraws = 0;
  let lastTris = 0;
  let lastGpuMs = 0;
  let firstFrameReported = false;
  let armedUnitOrder: 'attack-move' | 'move' | null = null;

  const setStatus = (msg: string): void => {
    statusLine.textContent = msg;
  };

  const jumpToTarget = (wx: number, wz: number, dist?: number): void => {
    const cx = clamp(wx, -116, 116);
    const cz = clamp(wz, -32, 32);
    const gy = terrainSys ? terrainSys.sampleGroundY(cx, cz) : 0;
    camCtrl.focusOn({ x: cx, y: gy, z: cz });
    if (dist !== undefined)
      camCtrl.distance = clamp(dist, camCtrl.minDistance, camCtrl.maxDistance);
  };

  /** Intersect cursor ray with terrain heightfield / bridge surface (binary-refined ray march). */
  const pickGroundAtCursor = (): Vector3 | null => {
    if (!terrainSys || !mouseInteraction.cursorInside) return null;
    camera.screenToRay(
      mouseInteraction.cursorX,
      mouseInteraction.cursorY,
      engine.getViewport(),
      pickRay,
    );
    if (pickRay.direction.y >= -1e-4) return null;
    let prevT = 0;
    for (let t = 4; t <= 180; t += 1.5) {
      const x = pickRay.origin.x + pickRay.direction.x * t;
      const y = pickRay.origin.y + pickRay.direction.y * t;
      const z = pickRay.origin.z + pickRay.direction.z * t;
      const gy = terrainSys.sampleGroundY(x, z);
      if (y <= gy) {
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 5; k++) {
          const mid = (lo + hi) * 0.5;
          const mx = pickRay.origin.x + pickRay.direction.x * mid;
          const my = pickRay.origin.y + pickRay.direction.y * mid;
          const mz = pickRay.origin.z + pickRay.direction.z * mid;
          if (my <= terrainSys.sampleGroundY(mx, mz)) hi = mid;
          else lo = mid;
        }
        const fx = clamp(pickRay.origin.x + pickRay.direction.x * hi, -116, 116);
        const fz = clamp(pickRay.origin.z + pickRay.direction.z * hi, -32, 32);
        return new Vector3(fx, terrainSys.sampleGroundY(fx, fz), fz);
      }
      prevT = t;
    }
    const t0 = -pickRay.origin.y / pickRay.direction.y;
    if (t0 > 0 && t0 < 200) {
      const fx = clamp(pickRay.origin.x + pickRay.direction.x * t0, -116, 116);
      const fz = clamp(pickRay.origin.z + pickRay.direction.z * t0, -32, 32);
      return new Vector3(fx, terrainSys.sampleGroundY(fx, fz), fz);
    }
    return null;
  };

  /** Pick targetable entity closest to cursor ray. */
  const pickEntityAtCursor = (groundPt: Vector3 | null): TargetableEntity | null => {
    if (!heroCtrl || !groundPt) return null;
    let best: TargetableEntity | null = null;
    let bestDist = Infinity;
    for (const ent of heroCtrl.getTargetableEntities()) {
      if (!ent.alive) continue;
      const hitRadius = Math.max(1.6, ent.radius + 0.85);
      const d = Math.hypot(ent.x - groundPt.x, ent.z - groundPt.z);
      if (d <= hitRadius && d < bestDist) {
        bestDist = d;
        best = ent;
      }
    }
    return best;
  };

  engine
    .registerModule(new SceneModule('TheSevenWorld'))
    .registerModule(new PhysicsModule({ gravity: { x: 0, y: -9.81, z: 0 } }))
    .registerModule(new ParticleModule())
    .registerModule(new InputModule(inputManager))
    .registerModule(
      exampleBackend(
        initialCanvas,
        getEl('backend'),
        new URLSearchParams(location.search).get('backend') === 'webgpu',
        { signal },
      ),
    )
    .registerModule(new RendererModule())
    .registerModule({
      name: 'the-seven-world-game',
      requires: [
        SCENE_TOKEN,
        PHYSICS_TOKEN,
        PARTICLES_TOKEN,
        INPUT_TOKEN,
        RENDER_BACKEND_TOKEN,
        RENDERER_TOKEN,
      ],
      initialize: async (ctx) => {
        markStage('gameInit:start');
        try {
          camera.setClipDepth(ctx.resolve(RENDER_BACKEND_TOKEN).clipDepth);
          const scene = ctx.resolve(SCENE_TOKEN);
          const physics = ctx.resolve(PHYSICS_TOKEN);
          const renderer = ctx.resolve(RENDERER_TOKEN);
          const particles = ctx.resolve(PARTICLES_TOKEN);

          loadingText.textContent = '正在加载 16-bit 高度场、四层 PBR 地表与 256×256 导航网格…';
          markStage('terrain:start');
          const loadedTerrain = await buildSevenWorldTerrain(
            signal,
            sceneConfig,
            renderer,
            physics,
            materials,
          );
          if (signal.aborted) {
            loadedTerrain.dispose();
            signal.throwIfAborted();
          }
          terrainSys = loadedTerrain;
          markStage('terrain:end');

          loadingText.textContent =
            '正在加载 7 套建筑、小兵/攻城车、280 簇草丛 GLB 与边界岩石树林…';
          markStage('buildings:start');
          const sharedTexCache = new Map<string, TextureHandle>();
          const uniqueAssets = [...new Set(sceneConfig.placements.map((p) => p.asset))];
          const loadedAssets = new Map<string, LoadedBuildingAsset>();
          await Promise.all(
            uniqueAssets.map(async (assetPath) => {
              loadedAssets.set(
                assetPath,
                await loadBuildingGlb(signal, assetPath, renderer, sharedTexCache),
              );
            }),
          );

          signal.throwIfAborted();
          let totalAuditIssues = 0;
          for (const a of loadedAssets.values()) totalAuditIssues += a.auditWarnings;

          const buildingRecords: BuildingInstanceRecord[] = [];
          for (const placement of sceneConfig.placements) {
            const loaded = loadedAssets.get(placement.asset);
            if (!loaded) continue;
            buildingRecords.push(
              instantiateBuildingPlacement(
                placement,
                loaded,
                scene,
                sceneConfig.meta.teamColors,
                materials,
              ),
            );
          }
          markStage('buildings:end');

          markStage('waterAtmoAnim:start');
          waterSys = buildSevenWorldWater(
            sceneConfig,
            terrainSys.heightmap,
            scene,
            renderer,
            particles,
            materials,
          );
          atmosphereSys = buildSevenWorldAtmosphere(
            sceneConfig,
            terrainSys.sampleGroundY,
            renderer,
            isCompact,
          );
          buildingAnimSys = buildBuildingAnimations(
            buildingRecords,
            scene,
            renderer,
            particles,
            materials,
          );
          markStage('waterAtmoAnim:end');

          // Load authored VEG_brush_a/b/c (280 GPU instances) + Exterior Canyon Rock/Tree Boundary Blockers
          markStage('vegetation:start');
          vegPerimeterSys = await buildVegetationAndPerimeter(
            signal,
            sceneConfig,
            terrainSys,
            renderer,
            materials,
            sharedTexCache,
          );
          signal.throwIfAborted();
          totalAuditIssues += vegPerimeterSys.auditWarnings;
          markStage('vegetation:end');

          // Load live articulated Blue & Red Minion Waves (Melee + Ranged + Siege Catapult)
          markStage('minions:start');
          minionWaves = await MinionWaveSystem.create(
            signal,
            scene,
            renderer,
            particles,
            terrainSys,
            sceneConfig,
            materials,
            sharedTexCache,
          );
          signal.throwIfAborted();
          totalAuditIssues += minionWaves.auditWarnings;
          markStage('minions:end');

          // Spawn playable GLB hero (虚无之仕 / UNIT_cosmic_elemental) & bind its variable ability slots
          markStage('hero:start');
          heroCtrl = new SevenWorldHeroController(
            scene,
            renderer,
            particles,
            terrainSys,
            waterSys,
            sceneConfig,
            materials,
          );
          heroCtrl.setMinionWaves(minionWaves);
          const heroOk = await heroCtrl.loadHeroModel(signal, sharedTexCache);
          signal.throwIfAborted();
          totalAuditIssues += heroCtrl.auditWarnings;
          markStage('hero:end');
          selectionSystem.setMainHero(heroCtrl.heroId);
          abilityCtrl.setSlots(heroCtrl.getAbilitySlots());

          // Wire toggleable Nav/Brush diagnostic WorldOverlay
          const ov = renderer.environment.worldOverlay;
          ov.enabled = false;
          ov.texture = terrainSys.walkableOverlayTex;
          ov.minX = sceneConfig.terrain.originX;
          ov.minZ = sceneConfig.terrain.originZ;
          ov.sizeX = sceneConfig.terrain.size[0];
          ov.sizeZ = sceneConfig.terrain.size[1];
          ov.minBrightness = 0.42;
          ov.desaturation = 0.55;
          Object.assign(ov.highlightColor, { r: 0.16, g: 0.88, b: 0.34, a: 1 });
          Object.assign(ov.accentColor, { r: 0.25, g: 0.68, b: 1.0, a: 1 });

          minimap = createSevenWorldMinimap(
            signal,
            minimapCanvas,
            sceneConfig,
            terrainSys,
            aramYawRad,
            (wx, wz) => jumpToTarget(wx, wz),
            (wx, wz) => {
              if (!heroCtrl || !terrainSys) return;
              const snapped = terrainSys.findNearestWalkablePoint(wx, wz, 36);
              if (!snapped) return;
              const gy = terrainSys.sampleGroundY(snapped.x, snapped.z);
              const isAmove = armedUnitOrder === 'attack-move';
              commandDispatcher.dispatch(
                [heroCtrl.heroId],
                isAmove
                  ? { type: 'attack-move', target: { x: snapped.x, y: gy, z: snapped.z } }
                  : { type: 'move', target: { x: snapped.x, y: gy, z: snapped.z } },
              );
              armedUnitOrder = null;
              feedback.spawnMoveChevron(snapped.x, gy, snapped.z, isAmove);
              setStatus(
                `${isAmove ? '⚔ 小地图攻击移动' : '🏃 小地图行军指令'} → (${snapped.x.toFixed(1)}, ${snapped.z.toFixed(1)})`,
              );
            },
          );

          mobaHud = createMobaHud(signal, actionRouter, abilityCtrl, cameraInput, heroCtrl, {
            onPresetChanged: (id) => {
              setStatus(
                id === 'lol'
                  ? '🎮 已切换为 League of Legends 键位预设（1–6 物品 · B 回城 · V 撤退）'
                  : '🎮 已切换为 Dota 2 键位预设（ZXCVBN 物品 · 1–9 编队 · Alt+B 回城）',
              );
            },
            onTriggerAbilityButton: (ab) => {
              if (!heroCtrl) return;
              if (ab.slot.targetType === 'no-target' || ab.slot.targetType === 'self') {
                const msg = heroCtrl.executeAbilityCast(
                  {
                    slotId: ab.slot.slotId,
                    abilityId: ab.slot.abilityId,
                    castMode: ab.slot.targetType === 'self' ? 'self-cast' : 'quick-cast',
                    targetType: ab.slot.targetType,
                    selfCast: ab.slot.targetType === 'self',
                    queued: false,
                    targetUnitId: heroCtrl.heroId,
                    targetPosition: { ...heroCtrl.position },
                  },
                  feedback,
                );
                if (msg) setStatus(msg);
              } else {
                armedUnitOrder = null;
                abilityCtrl.armSlot(ab.slot.slotId);
                setStatus(`🎯 已准备释放 [${ab.name}]：左键点击战场目标确认，右键/Esc 取消`);
              }
            },
            onTriggerItemButton: (slotIdx) => {
              if (heroCtrl) setStatus(heroCtrl.useItemSlot(slotIdx, feedback));
            },
            onTriggerRecall: () => {
              if (!heroCtrl) return;
              commandDispatcher.dispatch([heroCtrl.heroId], { type: 'recall' });
              setStatus('🌀 开始引导回城（2.0s 后传送回蓝方泉水）…');
            },
            onArmAttackMove: () => {
              armedUnitOrder = armedUnitOrder === 'attack-move' ? null : 'attack-move';
              abilityCtrl.cancelTargeting();
              setStatus(
                armedUnitOrder
                  ? '⚔ 攻击移动 (A) 已就绪：左键点击地面或小地图下达攻击移动指令'
                  : '已取消攻击移动瞄准。',
              );
            },
            onIssueStop: () => {
              if (!heroCtrl) return;
              commandDispatcher.dispatch([heroCtrl.heroId], { type: 'stop' });
              setStatus('✋ 已停止当前动作 (Stop)');
            },
            onIssueHold: () => {
              if (!heroCtrl) return;
              commandDispatcher.dispatch([heroCtrl.heroId], { type: 'hold-position' });
              setStatus('🛡 原地保持警戒 (Hold Position)');
            },
            onStatusMessage: setStatus,
          });

          const borderTotal = vegPerimeterSys.rockInstanceCount + vegPerimeterSys.treeInstanceCount;
          statAssets.textContent = `${sceneConfig.placements.length} 建筑 · ${vegPerimeterSys.brushInstanceCount} 草丛 · ${borderTotal} 边界 · ${heroOk ? `${heroCtrl.heroName}就绪` : '占位'} · 审计 ${totalAuditIssues}`;
          camera.applyViewport(ctx.getViewport());
          ctx.events.on('display:resized', ({ viewport }) => camera.applyViewport(viewport));
          jumpToTarget(-8, 0, 34);

          loadingOverlay.classList.add('hidden');
          markStage('overlayHidden');
        } catch (error) {
          terrainSys?.dispose();
          throw error;
        }
      },
      update: (dt) => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        const safeDt = Math.min(0.05, Math.max(0, dt));
        simTime += safeDt;

        // 1. Update @ure/input mouse & context-prioritized semantic action router
        mouseInteraction.update(inputManager);
        actionRouter.setContextActive(
          'targeting',
          abilityCtrl.isTargeting() || armedUnitOrder !== null,
        );
        actionRouter.setContextActive('multi-select', selectionSystem.hasMultipleSelected());
        actionRouter.update(inputManager, mouseInteraction);

        const mods = readModifierState(inputManager);
        const vp = engine.getViewport();
        const groundPt = pickGroundAtCursor();
        const hoveredEntity = pickEntityAtCursor(groundPt);

        // 2. Process Interface / Modal / System Semantic Actions
        if (actionRouter.wasActionPressed(MOBA_ACTIONS.uiMenu)) {
          if (!mobaHud?.handleEscapeClose()) {
            mobaHud?.toggleMenu();
          }
        }
        if (actionRouter.wasActionPressed(MOBA_ACTIONS.uiShop)) {
          mobaHud?.toggleShop();
        }
        if (actionRouter.wasActionPressed(MOBA_ACTIONS.uiScoreboard)) {
          mobaHud?.toggleScoreboard();
        }
        if (actionRouter.wasActionPressed(MOBA_ACTIONS.uiAllChat)) {
          mobaHud?.openChat('all');
        } else if (actionRouter.wasActionPressed(MOBA_ACTIONS.uiTeamChat)) {
          mobaHud?.openChat('team');
        }
        if (actionRouter.wasActionPressed(MOBA_ACTIONS.systemScreenshot)) {
          setStatus('📸 已捕获当前战场画面帧 (F12)');
        }

        // 3. Process Ability Input Controller (Normal / Quick / Quick+Indicator / Alt Self-Cast)
        if (heroCtrl) {
          const castRequests = abilityCtrl.update(actionRouter, {
            cursorWorld: groundPt,
            hoveredUnitId: hoveredEntity?.id ?? null,
            controlledUnitId: heroCtrl.heroId,
            controlledUnitPos: heroCtrl.position,
          });
          for (const req of castRequests) {
            const msg = heroCtrl.executeAbilityCast(req, feedback);
            if (msg) setStatus(msg);
          }

          // Cancel Attack-Move / Move armed state on RMB or Esc (`targeting.cancel`)
          if (armedUnitOrder && actionRouter.wasActionPressed(MOBA_ACTIONS.targetingCancel)) {
            armedUnitOrder = null;
            setStatus('已取消指令瞄准。');
          }

          // Confirm Attack-Move / Move on LMB (`targeting.confirm`)
          if (
            armedUnitOrder &&
            !abilityCtrl.isTargeting() &&
            actionRouter.wasActionPressed(MOBA_ACTIONS.targetingConfirm) &&
            !mouseInteraction.isUiBlocked &&
            groundPt
          ) {
            const isAmove = armedUnitOrder === 'attack-move';
            if (isAmove && hoveredEntity && hoveredEntity.team === 'red') {
              commandDispatcher.dispatch(
                [heroCtrl.heroId],
                { type: 'attack', targetId: hoveredEntity.id },
                mods.shift,
              );
              setStatus(`⚔ 攻击目标 [${hoveredEntity.id}]`);
            } else {
              const snapped = terrainSys?.findNearestWalkablePoint(groundPt.x, groundPt.z, 36);
              const movePt = snapped
                ? new Vector3(
                    snapped.x,
                    terrainSys?.sampleGroundY(snapped.x, snapped.z) ?? groundPt.y,
                    snapped.z,
                  )
                : groundPt;
              commandDispatcher.dispatch(
                [heroCtrl.heroId],
                isAmove
                  ? { type: 'attack-move', target: movePt }
                  : { type: 'move', target: movePt },
                mods.shift,
              );
              feedback.spawnMoveChevron(movePt.x, movePt.y, movePt.z, isAmove);
              setStatus(
                `${isAmove ? '⚔ 攻击移动' : '🏃 移动指令'} → (${movePt.x.toFixed(1)}, ${movePt.z.toFixed(1)})${mods.shift ? ' [Shift队列]' : ''}`,
              );
            }
            armedUnitOrder = null;
          } else if (
            !abilityCtrl.isTargeting() &&
            !armedUnitOrder &&
            !mouseInteraction.isUiBlocked
          ) {
            // Left-click unit selection
            if (mouseInteraction.wasButtonClicked('left')) {
              selectionSystem.setInspectedTarget(hoveredEntity?.id ?? null);
              if (hoveredEntity) {
                setStatus(
                  `🔍 选中单位：${hoveredEntity.id}（HP ${Math.round(hoveredEntity.hp)}/${hoveredEntity.maxHp}）`,
                );
              }
            }

            // Right-click MOBA Context Resolution (Enemy->Attack, Ally->Follow, Ground->Move, UI->Blocked)
            if (actionRouter.wasActionPressed(MOBA_ACTIONS.mouseContextCommand) && groundPt) {
              const res = resolveRightClickContext(
                hoveredEntity,
                'blue',
                mouseInteraction.isUiBlocked,
              );
              if (res.kind === 'attack' && res.targetId) {
                commandDispatcher.dispatch(
                  [heroCtrl.heroId],
                  { type: 'attack', targetId: res.targetId },
                  mods.shift,
                );
                selectionSystem.setInspectedTarget(res.targetId);
                setStatus(`⚔ 右键攻击目标 [${res.targetId}]${mods.shift ? ' [Shift队列]' : ''}`);
              } else if (
                res.kind === 'follow' &&
                res.targetId &&
                res.targetId !== heroCtrl.heroId
              ) {
                commandDispatcher.dispatch(
                  [heroCtrl.heroId],
                  { type: 'follow', targetId: res.targetId },
                  mods.shift,
                );
                setStatus(`🤝 右键跟随友军 [${res.targetId}]${mods.shift ? ' [Shift队列]' : ''}`);
              } else if (res.kind === 'move' || res.targetId === heroCtrl.heroId) {
                const snapped = terrainSys?.findNearestWalkablePoint(groundPt.x, groundPt.z, 36);
                if (snapped) {
                  const movePt = new Vector3(
                    snapped.x,
                    terrainSys?.sampleGroundY(snapped.x, snapped.z) ?? groundPt.y,
                    snapped.z,
                  );
                  commandDispatcher.dispatch(
                    [heroCtrl.heroId],
                    { type: 'move', target: movePt },
                    mods.shift,
                  );
                  feedback.spawnMoveChevron(movePt.x, movePt.y, movePt.z, false);
                  setStatus(
                    `🏃 右键移动 → (${movePt.x.toFixed(1)}, ${movePt.z.toFixed(1)})${mods.shift ? ' [Shift队列]' : ''}`,
                  );
                }
              }
            }
          }

          // Unit Command hotkeys (A / M / S / H / F1 / B / G / V / Items / Control Groups)
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.unitAttackMove)) {
            armedUnitOrder = 'attack-move';
            abilityCtrl.cancelTargeting();
            setStatus('⚔ 攻击移动 (A) 已就绪：左键点击地面或敌方目标');
          }
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.unitMove)) {
            armedUnitOrder = 'move';
            abilityCtrl.cancelTargeting();
            setStatus('🏃 强制移动 (M) 已就绪：左键点击目标地面');
          }
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.unitStop)) {
            armedUnitOrder = null;
            abilityCtrl.cancelTargeting();
            commandDispatcher.dispatch([heroCtrl.heroId], { type: 'stop' });
            setStatus('✋ 停止当前动作 (S)');
          }
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.unitHoldPosition)) {
            armedUnitOrder = null;
            commandDispatcher.dispatch([heroCtrl.heroId], { type: 'hold-position' });
            setStatus('🛡 原地保持警戒 (H)');
          }
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.unitSelectHero)) {
            selectionSystem.selectMainHero();
            jumpToTarget(heroCtrl.position.x, heroCtrl.position.z);
            setStatus('🎯 已选中并聚焦主英雄 (F1)');
          }
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.unitRecall)) {
            commandDispatcher.dispatch([heroCtrl.heroId], { type: 'recall' });
            setStatus('🌀 正在引导回城…');
          }
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.uiPingWheel) && groundPt) {
            feedback.spawnPing(groundPt.x, groundPt.y, groundPt.z, 'standard');
            setStatus(`📍 发出战术标记 (${groundPt.x.toFixed(1)}, ${groundPt.z.toFixed(1)})`);
          }
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.uiDangerPing) && groundPt) {
            feedback.spawnPing(groundPt.x, groundPt.y, groundPt.z, 'danger');
            setStatus(`⚠ 发出撤退危险信号 (${groundPt.x.toFixed(1)}, ${groundPt.z.toFixed(1)})`);
          }

          // Item slots 1-6 + Special (T)
          const itemActions = [
            MOBA_ACTIONS.itemSlot1,
            MOBA_ACTIONS.itemSlot2,
            MOBA_ACTIONS.itemSlot3,
            MOBA_ACTIONS.itemSlot4,
            MOBA_ACTIONS.itemSlot5,
            MOBA_ACTIONS.itemSlot6,
          ];
          const activeHero = heroCtrl;
          itemActions.forEach((act, idx) => {
            if (actionRouter.wasActionPressed(act)) {
              setStatus(activeHero.useItemSlot(idx + 1, feedback));
            }
          });
          if (actionRouter.wasActionPressed(MOBA_ACTIONS.itemSpecial)) {
            commandDispatcher.dispatch([heroCtrl.heroId], { type: 'recall' });
            setStatus('⚡ 使用传送卷轴 / 特殊物品 (T)');
          }

          // Control groups Ctrl+1..9 & 1..9
          for (let g = 1; g <= 9; g++) {
            if (actionRouter.wasActionPressed(`unit.assignControlGroup${g}`)) {
              selectionSystem.assignControlGroup(g, [heroCtrl.heroId]);
              setStatus(`📌 已将主英雄编入控制编队 #${g} (Ctrl+${g})`);
            } else if (actionRouter.wasActionPressed(`unit.controlGroup${g}`)) {
              const recalled = selectionSystem.recallControlGroup(g);
              if (recalled.length > 0) {
                jumpToTarget(heroCtrl.position.x, heroCtrl.position.z);
                setStatus(`📌 召回编队 #${g}`);
              }
            }
          }

          heroCtrl.update(safeDt, commandDispatcher, feedback);
        }

        // 4. Camera Input Controller -> TopDownCameraController (MMB Drag, Arrows, Edge Scroll, Wheel, Space, Y)
        const camFrame = cameraInput.update(
          actionRouter,
          mouseInteraction,
          vp.logicalWidth,
          vp.logicalHeight,
        );
        if (camFrame.focusHeroJustPressed && heroCtrl) {
          jumpToTarget(heroCtrl.position.x, heroCtrl.position.z);
        }
        camCtrl.update(
          camera,
          camFrame,
          safeDt,
          heroCtrl ? heroCtrl.position : null,
          camFrame.shouldFollowHero,
        );
        if (terrainSys) {
          const t = camCtrl.target;
          const gy = terrainSys.sampleGroundY(t.x, t.z);
          t.y += (gy - t.y) * (1 - Math.exp(-safeDt * 8));
        }

        waterSys?.update(safeDt, simTime);
        atmosphereSys?.update(safeDt, simTime);
        buildingAnimSys?.update(simTime);
        if (heroCtrl) minionWaves?.update(safeDt, heroCtrl.position, feedback);
        feedback.update(safeDt);

        if (heroCtrl) {
          mobaHud?.updateVitals(
            heroCtrl,
            armedUnitOrder === 'attack-move',
            abilityCtrl.getTargetingState()?.abilityId ?? null,
          );
        }

        hudAccum += safeDt;
        const invDt = Math.max(1e-4, safeDt);
        fpsSmooth = fpsSmooth * 0.9 + (1 / invDt) * 0.1;
        if (hudAccum >= 0.1) {
          hudAccum = 0;
          const gpuStr = lastGpuMs > 0 ? ` · GPU ${lastGpuMs.toFixed(1)}ms` : '';
          statFps.textContent = `${Math.round(fpsSmooth)} FPS${gpuStr}`;
          statDraws.textContent = `${lastDraws} DC · ${(lastTris / 1000).toFixed(1)}k Tris`;
          if (heroCtrl) {
            statPos.textContent = `${heroCtrl.position.x.toFixed(1)}, ${heroCtrl.position.z.toFixed(1)} · ${heroCtrl.inBrush ? '草丛隐蔽' : heroCtrl.orderLabel}`;
          }
          const halfSpan = camCtrl.distance * 0.65;
          minimap?.render(
            camCtrl.target,
            halfSpan * 1.15,
            halfSpan * 0.72,
            heroCtrl
              ? {
                  heroX: heroCtrl.position.x,
                  heroZ: heroCtrl.position.z,
                  heroWaypoints: heroCtrl.getActiveWaypoints(),
                  unitMarkers: minionWaves?.getMinimapMarkers() ?? [],
                  pings: feedback.getActiveMinimapPings(),
                }
              : undefined,
          );
        }

        // Flush per-frame input deltas & edges at the end of simulation update
        inputManager.endFrame();
      },
      render: () => {
        if (engine.resolve(RENDER_BACKEND_TOKEN).isContextLost) return;
        if (!terrainSys || !heroCtrl) return;
        const scene = engine.resolve(SCENE_TOKEN);
        const renderer = engine.resolve(RENDERER_TOKEN);

        scene.updateWorldMatrices();
        const camView = camera.getViewSnapshot();
        renderItems.length = 0;
        terrainSys.appendTerrainSubmissions(camera.position, camView.frustum, renderItems);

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
        waterSys?.appendBillboards(billboardBatches);
        buildingAnimSys?.appendBillboards(billboardBatches);
        minionWaves?.appendBillboards(billboardBatches);
        heroCtrl.appendBillboards(billboardBatches);

        const groundPt = pickGroundAtCursor();
        const targets = heroCtrl.getTargetableEntities();
        const selId = selectionSystem.getInspectedTargetId();
        const selectedEntity = selId ? (targets.find((t) => t.id === selId) ?? null) : null;
        const heroOverlay = heroCtrl.getOverlayInfo();
        const decals = feedback.buildDecals(
          heroOverlay,
          abilityCtrl.getTargetingState(),
          armedUnitOrder === 'attack-move',
          groundPt,
          selectedEntity,
        );

        const frameStats = renderer.renderFrame(
          camView,
          engine.getViewport(),
          renderItems,
          undefined,
          0xffffffff,
          billboardBatches,
          null,
          decals,
          atmosphereSys?.grassBatches ?? [],
          [],
          vegPerimeterSys?.instancedBatches ?? [],
        );
        lastDraws = frameStats.drawCalls;
        lastTris = frameStats.triangles;
        lastGpuMs = frameStats.gpuFrameTimeMs ?? 0;

        feedback.renderWorldHud(camera, engine.getViewport(), heroOverlay, targets, selId);
        if (!firstFrameReported) {
          firstFrameReported = true;
          const b = engine.resolve(RENDER_BACKEND_TOKEN);
          markStage('firstFrame:submit', {
            backend: b.backendId,
            label: getEl('backend').textContent ?? '',
            hardware:
              b.backendId === 'webgpu'
                ? getEl('backend').title || null
                : (() => {
                    const gl = getEl<HTMLCanvasElement>('viewport').getContext('webgl2');
                    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
                    return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
                  })(),
            drawCalls: frameStats.drawCalls,
            triangles: frameStats.triangles,
            renderSubmitTimeMs: frameStats.renderSubmitTimeMs,
            overlayHidden: loadingOverlay.classList.contains('hidden'),
          });
        }
      },
      dispose: () => {
        terrainSys?.dispose();
      },
    });

  markStage('engineInit:start');
  await engine.initialize();
  markStage('engineInit:end');
  signal.throwIfAborted();
  const canvas = getEl<HTMLCanvasElement>('viewport');
  const unbind = bindDomInput(canvas, window, inputManager, {
    preventDefault: true,
    preventContextMenu: true,
    ignoreEditableTargets: true,
    preventDefaultKeys: ['Tab', 'Space', 'F1', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
  });
  signal.addEventListener('abort', unbind, { once: true });
  const trackUi = (e: PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    mouseInteraction.setUiBlocked(Boolean(el?.closest('.ui-surface')));
  };
  window.addEventListener('pointermove', trackUi, { signal });
  window.addEventListener('pointerdown', trackUi, { signal });
  canvas.addEventListener('pointerleave', () => mouseInteraction.setCursorInside(false), {
    signal,
  });

  // Top-left inspector HUD controls
  const hudTop = getEl<HTMLElement>('hud-top');
  const btnToggleHud = getEl<HTMLButtonElement>('btn-toggle-hud');
  const collapse = (closed: boolean) => {
    hudTop.classList.toggle('collapsed', closed);
    btnToggleHud.textContent = closed ? '+' : '−';
    btnToggleHud.setAttribute('aria-expanded', String(!closed));
  };
  const narrow = window.matchMedia('(max-width: 1080px)');
  collapse(narrow.matches);
  narrow.addEventListener('change', () => collapse(narrow.matches), { signal });
  btnToggleHud.addEventListener('click', () => collapse(!hudTop.classList.contains('collapsed')), {
    signal,
  });

  const renderer = engine.resolve(RENDERER_TOKEN);
  chkGtao.checked = renderer.environment.gtao.enabled;
  chkGtao.addEventListener(
    'change',
    () => {
      renderer.environment.gtao.enabled = chkGtao.checked;
    },
    { signal },
  );
  chkSsr.addEventListener(
    'change',
    () => {
      renderer.environment.ssr.enabled = chkSsr.checked;
    },
    { signal },
  );
  chkTaa.addEventListener(
    'change',
    () => {
      renderer.environment.taa.enabled = chkTaa.checked;
      renderer.environment.postProcess.fxaaEnabled = !chkTaa.checked;
    },
    { signal },
  );
  chkNavOverlay.addEventListener(
    'change',
    () => {
      renderer.environment.worldOverlay.enabled = chkNavOverlay.checked;
    },
    { signal },
  );
  rangeTime.addEventListener(
    'input',
    () => {
      const t = Number(rangeTime.value);
      const phase = atmosphereSys?.applyTimeOfDay(t) ?? '白昼';
      valTime.textContent = `${phase} ${formatClock(t)}`;
    },
    { signal },
  );

  // Top-right quick camera bookmark buttons
  getEl<HTMLButtonElement>('btn-cam-hero').addEventListener(
    'click',
    () => {
      if (heroCtrl) jumpToTarget(heroCtrl.position.x, heroCtrl.position.z, 30);
    },
    { signal },
  );
  getEl<HTMLButtonElement>('btn-cam-blue-base').addEventListener(
    'click',
    () => jumpToTarget(-96, 0, 34),
    { signal },
  );
  getEl<HTMLButtonElement>('btn-cam-bridge').addEventListener(
    'click',
    () => jumpToTarget(0, 0, 34),
    { signal },
  );
  getEl<HTMLButtonElement>('btn-cam-waterfall').addEventListener(
    'click',
    () => jumpToTarget(0, 16, 32),
    { signal },
  );
  getEl<HTMLButtonElement>('btn-cam-red-base').addEventListener(
    'click',
    () => jumpToTarget(96, 0, 34),
    { signal },
  );

  window.addEventListener(
    'resize',
    () => {
      engine.resizeViewport(measureViewport(canvas));
    },
    { signal },
  );

  // Layout can change while the device and scene assets load.
  engine.resizeViewport(measureViewport(canvas));
  markStage('engineStart:before');
  engine.start();
}
