import {
  PerspectiveCamera,
  TopDownCameraController,
  type CameraControllerInput,
} from '@ure/camera';
import {
  QUALITY_PRESETS,
  type QualityTier,
  type ViewportMetrics,
  computeViewportMetrics,
} from '@ure/core';
import { createPlaneGeometry } from '@ure/geometry';
import { Color, Matrix4, Quaternion, Ray, Vector3 } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  type InstancedBillboardBatch,
  type InstancedMeshBatch,
  type MeshHandle,
  type PointLightData,
  type RenderSubmissionItem,
  type WaterDebugView,
  bakeHdrEnvironment,
  createDirectionalLight,
  createStudioHdr,
  createStylizedMaterialParams,
  createTerrainSplatParams,
} from '@ure/renderer-core';
import { raycastHeightmap } from '@ure/terrain';
import { ARENA_V1_VISTA } from '../data/vista-blueprint';
import type { AbilitySpatialPreview } from '../sim/ability-spatial';
import type { M0GateState, M0WorldSnapshot } from '../sim/m0-sandbox';
import type { CompiledMap } from '../sim/map-compiler';
import type {
  AbilityIndicatorKind,
  M2StructureState,
  SimUnitSnapshot,
  SimWorldSnapshot,
} from '../sim/sim-types';
import { AbilityIndicatorLayer } from './ability-indicator';
import { createIndicatorTextureAtlas, type IndicatorTextureAtlas } from './indicator-textures';
import { AbyssVistaLayer } from './abyss-vista';
import { createArenaBackend, type BackendHandle } from './backend';
import { BlackHoleVisualsLayer } from './black-hole-visuals';
import { CombatVisualsLayer } from './combat-visuals';
import { DebugOverlayController, type DebugOverlayMode } from './debug-overlay';
import { buildAbyssPierMeshes, buildFastTravelGateMeshes } from './graybox-props';
import {
  buildBridgeParapetMesh,
  buildBrushVolumeMesh,
  buildGrayboxTerrainAndCliffMeshes,
  buildHeroAvatarMeshes,
  buildPathLineMesh,
  buildRingMesh,
} from './graybox-mesh-builder';
import { buildStage1StoneTextures } from './stage1-materials';
import { buildStage1TerrainSplat } from './stage1-terrain-splat';
import { Stage1BiomePropsLayer } from './stage1-biome-props';
import { FlameSystem, type FlameSystemStats } from './flame/flame-system';
import type { FlameAnchorSpec } from './flame/flame-profile';
import { Stage1FactionLandmarks } from './stage1-faction-landmarks';
import { Stage1FoliageLayer } from './stage1-foliage';
import { Stage1PbrTextureCache } from './stage1-pbr-cache';
import { Stage1WaterLayer } from './stage1-water';
import { Stage2DayNightController, type DayNightMode, type DayNightState } from './stage2-daynight';
import { Stage2StructuresLayer } from './stage2-structures';
import { Stage2VfxLayer } from './stage2-vfx';
import { RoadBorderSystem } from './env-assets/road-border-system';
import { RoadEdgeDetailsLayer } from './env-assets/road-edge-details';
import { TerrainBoundarySystem } from './env-assets/terrain-boundary-system';
import { VolcanicLavaSystem } from './env-assets/volcanic-lava-system';
import { WaterfallSystem } from './env-assets/waterfall-system';
import { createGeologicalCliffPbr } from './env-assets/rock-material-library';
import { createBotanicalLeafCardPbr } from './env-assets/vegetation-asset-library';
import { Stage3CliffDetailsLayer } from './stage3-cliff-details';

export type CameraViewPreset = 'lol-45' | 'flat-0';
export type InitProgressCallback = (progress: number, label: string) => void;
export type OrderPingKind = 'move' | 'attack' | 'attackMove' | 'invalid';

export interface ScenePickResult {
  readonly ground: { readonly x: number; readonly z: number } | null;
  readonly unit: SimUnitSnapshot | null;
  readonly enemyUnit: SimUnitSnapshot | null;
  readonly allyUnit: SimUnitSnapshot | null;
  readonly structure: M2StructureState | null;
  readonly gate: M0GateState | null;
}

interface OrderPingSlot {
  active: boolean;
  x: number;
  z: number;
  kind: OrderPingKind;
  elapsed: number;
  readonly emblemMat: Material;
  readonly rippleMat: Material;
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      resolve();
    }
  });
}

export interface RenderStatsSummary {
  readonly fps: number;
  readonly triangles: number;
  readonly drawCalls: number;
  readonly lines: number;
}

const MAX_PATH_SEGMENTS = 64;

function colorLin(hex: number, a = 1, lift = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.r *= lift;
  c.g *= lift;
  c.b *= lift;
  c.a = a;
  return c;
}

/** Seven Engine renderer adapter for Stage 0 Graybox Arena (read-only consumer of snapshots). */
export class ArenaRenderer {
  public readonly camera: PerspectiveCamera;
  public readonly cameraController: TopDownCameraController;
  public readonly backendId: 'webgpu' | 'webgl2';
  public readonly backendLabel: string;
  public readonly canvas: HTMLCanvasElement;

  private readonly handle: BackendHandle;
  private readonly renderer: ForwardRenderer;
  private readonly overlay: DebugOverlayController;
  private readonly terrainMesh: MeshHandle;
  private readonly terrainMat: Material;
  private readonly cliffMesh: MeshHandle;
  private readonly cliffMat: Material;
  private readonly parapetMesh: MeshHandle;
  private readonly parapetMat: Material;
  private readonly radPiersMesh: MeshHandle;
  private readonly radPiersMat: Material;
  private readonly direPiersMesh: MeshHandle;
  private readonly direPiersMat: Material;
  private vista!: AbyssVistaLayer;
  private volcanicLava!: VolcanicLavaSystem;
  private cliffDetails!: Stage3CliffDetailsLayer;
  private roadBorderSystem!: RoadBorderSystem;
  private roadEdgeDetails!: RoadEdgeDetailsLayer;
  private terrainBoundary!: TerrainBoundarySystem;
  private waterfallSystem!: WaterfallSystem;
  private readonly combatVisuals: CombatVisualsLayer;
  private readonly blackHoleVisuals: BlackHoleVisualsLayer;
  private readonly gateFrameMesh: MeshHandle;
  private readonly gatePortalMesh: MeshHandle;
  private readonly gatePadMesh: MeshHandle;
  private readonly gateLandingMesh: MeshHandle;
  private readonly gateFrameMat: Material;
  private readonly gateBlueMat: Material;
  private readonly gateRedMat: Material;
  private readonly gateOffMat: Material;
  private readonly gateModels: { id: string; model: Matrix4; padModel: Matrix4 }[] = [];
  private readonly landingModel = new Matrix4();
  private waterLayer!: Stage1WaterLayer;
  private foliageLayer!: Stage1FoliageLayer;
  private biomeProps!: Stage1BiomePropsLayer;
  private factionLandmarks!: Stage1FactionLandmarks;
  private structuresLayer!: Stage2StructuresLayer;
  private vfxLayer!: Stage2VfxLayer;
  private dayNight!: Stage2DayNightController;
  private flameSystem!: FlameSystem;
  private lastFlameSimTime = 0;
  private readonly allInstancedBatches: InstancedMeshBatch[] = [];
  private readonly frameBillboardBatches: InstancedBillboardBatch[] = [];
  private readonly shrineLights: PointLightData[] = [];
  private readonly fissureLights: PointLightData[] = [];
  private readonly runeLight: PointLightData;
  private readonly brushMeshes: MeshHandle[] = [];
  private readonly brushMat: Material;
  private readonly aimQuat = new Quaternion();
  private readonly aimScale = new Vector3(1, 1, 1);
  private readonly heroBodyMesh: MeshHandle;
  private readonly heroArrowMesh: MeshHandle;
  private readonly heroRingMesh: MeshHandle;
  private readonly blueMat: Material;
  private readonly redMat: Material;
  private readonly runeRingMesh: MeshHandle;
  private readonly runeModels: Matrix4[] = [];
  private readonly runeMat: Material;
  private readonly pathMesh: MeshHandle;
  private readonly pathData: Float32Array;
  private readonly pathMat: Material;
  private readonly pingMesh: MeshHandle;
  private readonly pingMat: Material;
  private readonly pingModel = new Matrix4();
  private readonly heroModel = new Matrix4();
  private readonly heroRingModel = new Matrix4();
  private readonly heroQuat = new Quaternion();
  private readonly unitScale = new Vector3(1, 1, 1);
  private readonly heroArrowMat: Material;
  private readonly identity = new Matrix4();
  private readonly scratchRay = new Ray();
  private readonly submissions: RenderSubmissionItem[] = [];
  private readonly followTarget = new Vector3();
  private readonly qualityTier: QualityTier = QUALITY_PRESETS.balanced.tier;
  private viewport: ViewportMetrics;
  private cameraPreset: CameraViewPreset = 'lol-45';
  private showTowerRanges = false;
  private hoveredUnitId: number | null = null;
  private hoveredAllyId: number | null = null;
  private hoveredStructureId: string | null = null;
  private attackTargetMode = false;
  private abilitySpatialPreview: AbilitySpatialPreview | null = null;
  private readonly indicatorAtlas: IndicatorTextureAtlas;
  private readonly indicatorLayer: AbilityIndicatorLayer;
  private readonly orderPingQuadMesh: MeshHandle;
  private readonly orderPingRippleMesh: MeshHandle;
  private readonly orderPingModel = new Matrix4();
  private readonly orderPingRippleModel = new Matrix4();
  private readonly orderPings: OrderPingSlot[] = [];
  private orderPingCursor = 0;
  private raycastCount = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fpsValue = 0;
  private cameraTrauma = 0;
  private shakePhase = 0;
  private lastShakeTick = -1;
  private lastHardCcShakeSec = -10;
  private lastSoftCcShakeSec = -10;
  private readonly shakenLookTarget = new Vector3();
  private lastStats: RenderStatsSummary = { fps: 0, triangles: 0, drawCalls: 0, lines: 0 };

  private constructor(
    handle: BackendHandle,
    private readonly map: CompiledMap,
    logicalW: number,
    logicalH: number,
  ) {
    this.handle = handle;
    this.canvas = handle.canvas;
    this.backendId = handle.id;
    this.backendLabel = handle.label;
    this.renderer = new ForwardRenderer(handle.backend);

    const env = this.renderer.environment;
    Object.assign(env.clearColor, colorLin(0x4b6178));
    env.sky.enabled = true;
    Object.assign(env.sky.zenithColor, colorLin(ARENA_V1_VISTA.sky.zenithHex));
    Object.assign(env.sky.horizonColor, colorLin(ARENA_V1_VISTA.sky.horizonHex));
    Object.assign(env.sky.groundColor, colorLin(ARENA_V1_VISTA.sky.groundHex));
    env.sky.intensity = ARENA_V1_VISTA.sky.intensity;
    env.sky.sunDiscSize = 0;
    env.sky.sunHaloIntensity = 0.25;
    Object.assign(env.sun.direction, { x: -0.52, y: 0.78, z: -0.34 });
    Object.assign(env.sun.color, { r: 1.0, g: 0.94, b: 0.82 });
    env.sun.intensity = 2.0;
    env.sun.castShadow = true;
    env.directionalLights = [
      createDirectionalLight(
        { x: 0.55, y: 0.45, z: 0.65 },
        { r: 0.68, g: 0.78, b: 0.95, a: 1 },
        0.36,
      ),
    ];
    Object.assign(env.ambient.skyColor, { r: 0.46, g: 0.56, b: 0.68 });
    Object.assign(env.ambient.groundColor, { r: 0.25, g: 0.23, b: 0.18 });
    env.ambient.intensity = 0.78;
    env.ambient.iblIntensity = 0.68;
    const studio = bakeHdrEnvironment(createStudioHdr(64, 32), {
      id: 'sw.studio',
      cubemapSize: 32,
      mipLevels: 4,
      prefilterSamples: 16,
      brdfLutSize: 32,
      brdfLutSamples: 16,
    });
    env.ambient.envMap = this.renderer.uploadCubemap(studio.prefilteredCubemap);
    env.ambient.brdfLut = this.renderer.uploadTexture(studio.brdfLut);
    env.ambient.irradianceSh = studio.irradianceSh;

    env.shadows.enabled = true;
    env.shadows.technique = 'csm';
    env.shadows.cascadeCount = 3;
    env.shadows.csmMaxDistance = 96;
    env.shadows.resolution = 2048;
    env.shadows.orthoExtent = 52;
    env.shadows.near = 1;
    env.shadows.far = 220;
    env.shadows.bias = 0.0018;
    env.shadows.normalBias = 0.06;
    env.shadows.pcfEnabled = true;

    env.gtao.enabled = true;
    env.gtao.radius = 1.45;
    env.gtao.intensity = 0.72;
    env.gtao.multiBounce = true;
    env.gtao.bilateralSharpness = 26;

    env.refraction.enabled = true;
    env.refraction.quality = 'full';
    env.refraction.sceneColorPyramidEnabled = true;

    env.postProcess.enabled = true;
    env.postProcess.toneMapping = 'aces';
    env.postProcess.exposure = 1.0;
    env.postProcess.contrast = 1.05;
    env.postProcess.saturation = 0.98;
    env.postProcess.bloomEnabled = true;
    env.postProcess.bloomThreshold = 1.32;
    env.postProcess.bloomIntensity = 0.24;
    env.postProcess.fxaaEnabled = true;

    env.volumetricFog.enabled = false;

    this.camera = new PerspectiveCamera({
      fovY: (40 * Math.PI) / 180,
      aspect: Math.max(0.1, logicalW / Math.max(1, logicalH)),
      near: ARENA_V1_VISTA.cameraNear,
      far: ARENA_V1_VISTA.cameraFar,
    });
    this.camera.setClipDepth(handle.backend.clipDepth);
    this.cameraController = new TopDownCameraController({
      target: { x: -(map.blueprint.baseEndX - 24), y: 2.4, z: 0 },
      yaw: -Math.PI / 4,
      pitch: (56 * Math.PI) / 180,
      minPitch: (48 * Math.PI) / 180,
      maxPitch: (60 * Math.PI) / 180,
      distance: 32,
      minDistance: 16,
      maxDistance: 72,
      panSpeed: 38,
      dragPanSpeed: 0.002,
      zoomSpeed: 0.12,
      followDamping: 8,
      bounds: {
        minX: -(map.blueprint.baseEndX + 4),
        maxX: map.blueprint.baseEndX + 4,
        minZ: -28,
        maxZ: 28,
      },
    });

    const stone = buildStage1StoneTextures(256);
    const stoneNormal = this.renderer.uploadTexture(stone.normal);
    const terrainParts = buildGrayboxTerrainAndCliffMeshes(map);
    this.terrainMesh = this.renderer.uploadMesh(terrainParts.playable);
    this.terrainMat = new Material({
      id: 'sw.mat.terrain',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      roughness: 0.9,
      metallic: 0.02,
      receiveShadow: true,
      castShadow: false,
    });
    this.cliffMesh = this.renderer.uploadMesh(terrainParts.cliff);
    this.cliffMat = new Material({
      id: 'sw.mat.cliff',
      shadingModel: 'pbr',
      baseColor: colorLin(0xfafafc), // matches original HEAD gridTex interior (250, 250, 252)
      roughness: 0.92,
      metallic: 0,
      receiveShadow: true,
      castShadow: false,
    });
    this.parapetMesh = this.renderer.uploadMesh(buildBridgeParapetMesh(map.blueprint));
    this.parapetMat = new Material({
      id: 'sw.mat.parapet',
      shadingModel: 'pbr',
      baseColor: colorLin(0x464e4a),
      normalTexture: stoneNormal,
      normalScale: 0.68,
      roughness: 0.86,
      metallic: 0.04,
      castShadow: true,
      receiveShadow: true,
    });
    const pierMeshes = buildAbyssPierMeshes(map.blueprint, ARENA_V1_VISTA.pierDepth);
    this.radPiersMesh = this.renderer.uploadMesh(pierMeshes.radiant);
    this.radPiersMat = new Material({
      id: 'sw.mat.piers.rad',
      shadingModel: 'pbr',
      baseColor: colorLin(0xaeb39d),
      roughness: 0.88,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: true,
    });
    this.direPiersMesh = this.renderer.uploadMesh(pierMeshes.dire);
    this.direPiersMat = new Material({
      id: 'sw.mat.piers.dire',
      shadingModel: 'pbr',
      baseColor: colorLin(0x414452),
      roughness: 0.86,
      metallic: 0.08,
      castShadow: false,
      receiveShadow: true,
    });
    this.indicatorAtlas = createIndicatorTextureAtlas(this.renderer);
    this.combatVisuals = new CombatVisualsLayer(this.renderer, map, this.indicatorAtlas);
    this.blackHoleVisuals = new BlackHoleVisualsLayer(this.renderer, map);
    const gateMeshes = buildFastTravelGateMeshes();
    this.gateFrameMesh = this.renderer.uploadMesh(gateMeshes.frame);
    this.gatePortalMesh = this.renderer.uploadMesh(gateMeshes.portal);
    this.gatePadMesh = this.renderer.uploadMesh(gateMeshes.pad);
    this.gateLandingMesh = this.renderer.uploadMesh(gateMeshes.landing);
    this.gateFrameMat = new Material({
      id: 'sw.mat.gate.frame',
      shadingModel: 'pbr',
      baseColor: colorLin(0x64748b),
      roughness: 0.55,
      metallic: 0.35,
      castShadow: true,
      receiveShadow: true,
    });
    this.gateBlueMat = new Material({
      id: 'sw.mat.gate.blue',
      shadingModel: 'unlit',
      baseColor: colorLin(0x22d3ee, 0.82),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.gateRedMat = new Material({
      id: 'sw.mat.gate.red',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfb7185, 0.82),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.gateOffMat = new Material({
      id: 'sw.mat.gate.off',
      shadingModel: 'unlit',
      baseColor: colorLin(0x475569, 0.45),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    const gateYaw = new Quaternion().fromAxisAngle(Vector3.UP, Math.PI * 0.5);
    const unitScale = new Vector3(1, 1, 1);
    for (const g of map.blueprint.fastTravelGates) {
      const gy = map.getHeightAt(g.x, g.z);
      this.gateModels.push({
        id: g.id,
        model: new Matrix4().compose({ x: g.x, y: gy, z: g.z }, gateYaw, unitScale),
        padModel: new Matrix4().makeTranslation(g.x, gy + 0.09, g.z),
      });
    }
    this.runeLight = {
      position: new Vector3(0, map.blueprint.waterLevel + 0.22, -12),
      color: { r: 0.16, g: 0.88, b: 0.8, a: 1 },
      intensity: 0,
      range: 4.4,
      enabled: false,
    };
    env.pointLights.push(this.runeLight);
    this.brushMat = new Material({
      id: 'sw.mat.brush',
      shadingModel: 'pbr',
      baseColor: colorLin(0x2c8a4b, 0.34),
      roughness: 0.9,
      metallic: 0,
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    for (const brush of map.blueprint.brushPolygons) {
      this.brushMeshes.push(this.renderer.uploadMesh(buildBrushVolumeMesh(brush, map)));
    }

    this.blueMat = new Material({
      id: 'sw.mat.blue',
      shadingModel: 'pbr',
      baseColor: colorLin(0x3b82f6),
      roughness: 0.45,
      metallic: 0.1,
    });
    this.redMat = new Material({
      id: 'sw.mat.red',
      shadingModel: 'pbr',
      baseColor: colorLin(0xef4444),
      roughness: 0.45,
      metallic: 0.1,
    });
    this.runeMat = new Material({
      id: 'sw.mat.rune',
      shadingModel: 'unlit',
      baseColor: colorLin(0xeab308, 0.75),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.heroArrowMat = new Material({
      id: 'sw.mat.hero.arrow',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf8fafc),
      castShadow: false,
      receiveShadow: false,
    });

    this.runeRingMesh = this.renderer.uploadMesh(buildRingMesh('sw.rune.ring', 3.7, 4.0, 48));
    for (const a of map.blueprint.objectiveAnchors) {
      this.runeModels.push(
        new Matrix4().makeTranslation(a.x, map.getHeightAt(a.x, a.z) + 0.08, a.z),
      );
    }

    const hero = buildHeroAvatarMeshes();
    this.heroBodyMesh = this.renderer.uploadMesh(hero.body);
    this.heroArrowMesh = this.renderer.uploadMesh(hero.arrow);
    this.heroRingMesh = this.renderer.uploadMesh(hero.ring);

    const path = buildPathLineMesh('sw.path', MAX_PATH_SEGMENTS);
    this.pathMesh = this.renderer.uploadMesh(path.mesh);
    this.pathData = path.data;
    this.pathMat = new Material({
      id: 'sw.mat.path',
      shadingModel: 'unlit',
      baseColor: colorLin(0x7dd3fc, 0.68),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.pingMesh = this.renderer.uploadMesh(buildRingMesh('sw.ping', 0.36, 0.78, 32));
    this.pingMat = new Material({
      id: 'sw.mat.ping',
      shadingModel: 'unlit',
      baseColor: colorLin(0x67e8f9, 0.88),
      baseColorTexture: this.indicatorAtlas.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.orderPingQuadMesh = this.renderer.uploadMesh(
      createPlaneGeometry({ width: 1.9, depth: 1.9, id: 'sw.orderPingQuad' }),
    );
    this.orderPingRippleMesh = this.renderer.uploadMesh(
      buildRingMesh('sw.orderPingRipple', 0.62, 1.0, 36),
    );
    for (let i = 0; i < 4; i++) {
      this.orderPings.push({
        active: false,
        x: 0,
        z: 0,
        kind: 'move',
        elapsed: 0,
        emblemMat: new Material({
          id: `sw.mat.orderPingEmblem.${i}`,
          shadingModel: 'unlit',
          baseColor: colorLin(0x34d399, 0.92),
          baseColorTexture: this.indicatorAtlas.orderPing,
          alphaMode: 'blend',
          blendMode: 'alpha',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        }),
        rippleMat: new Material({
          id: `sw.mat.orderPingRipple.${i}`,
          shadingModel: 'unlit',
          baseColor: colorLin(0x34d399, 0.72),
          baseColorTexture: this.indicatorAtlas.rangeBand,
          uvScale: [10, 1],
          alphaMode: 'blend',
          blendMode: 'additive',
          depthWrite: false,
          doubleSided: true,
          castShadow: false,
          receiveShadow: false,
        }),
      });
    }
    this.indicatorLayer = new AbilityIndicatorLayer(this.renderer, map, this.indicatorAtlas);

    this.overlay = new DebugOverlayController(this.renderer, map);
    this.viewport = computeViewportMetrics(
      {
        logicalWidth: logicalW,
        logicalHeight: logicalH,
        devicePixelRatio: window.devicePixelRatio || 1,
      },
      QUALITY_PRESETS.balanced,
    );
  }

  private async initStage1Async(onProgress?: InitProgressCallback): Promise<void> {
    const t0 = performance.now();
    onProgress?.(52, '正在生成双阵营地形与河道材质...');
    await nextPaint();
    const tTerrain = performance.now();
    const splat = buildStage1TerrainSplat(this.renderer, this.map, this.qualityTier);
    this.terrainMat.baseColorTexture = splat.biomeTint;
    this.terrainMat.terrainSplat = createTerrainSplatParams(splat.params);
    const terrainMs = Math.round(performance.now() - tTerrain);

    onProgress?.(72, '正在构建流水、植被与阵营地标...');
    await nextPaint();
    const tProps = performance.now();
    const pbrCache = new Stage1PbrTextureCache(this.renderer);
    const canyonCliffTex = createGeologicalCliffPbr(
      this.renderer,
      'sw.p1.canyonSlate',
      'canyon-slate',
      384,
    );
    const radMountainTex = createGeologicalCliffPbr(
      this.renderer,
      'sw.p1.radMountain',
      'radiant-mountain',
      384,
    );
    const alpineRidgeTex = createGeologicalCliffPbr(
      this.renderer,
      'sw.p1.alpineRidge',
      'alpine-ridge',
      384,
    );
    const direMountainTex = createGeologicalCliffPbr(
      this.renderer,
      'sw.p1.direBasalt',
      'dire-basalt',
      384,
    );
    const bastionTex = createGeologicalCliffPbr(
      this.renderer,
      'sw.p1.bastionMasonry',
      'bastion-masonry',
      384,
    );
    const edgeMossTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.p3.edgeMoss',
      'olive-shrub',
      256,
    );
    const edgeFernTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.p3.edgeFern',
      'fern-frond',
      256,
    );
    const vistaPineLeafTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.vista.pineLeaf',
      'alpine-pine',
      256,
    );
    const wildflowerTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.brush.wildflower',
      'wildflower-sprig',
      256,
    );
    const broadleafTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.gc.broadleafTex',
      'broadleaf-rosette',
      256,
    );
    const volcanicTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.gc.volcanicTex',
      'volcanic-scrub',
      256,
    );
    const mossCushionTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.gc.mossCushionTex',
      'moss-cushion',
      256,
    );
    const crimsonAccentTex = createBotanicalLeafCardPbr(
      this.renderer,
      'sw.brush.crimsonAccent',
      'crimson-accent-sprig',
      256,
    );
    // Unify central bridge parapet stonework with warm weathered ashlar masonry
    this.parapetMat.baseColor.copy(colorLin(0xc4beb2));
    this.parapetMat.baseColorTexture = bastionTex.albedo;
    this.parapetMat.normalTexture = bastionTex.normal;
    this.parapetMat.normalScale = 1.35;
    this.parapetMat.metallicRoughnessTexture = bastionTex.mr;
    this.parapetMat.uvScale = [4.5, 1.0];
    this.parapetMat.roughness = 0.82;
    this.parapetMat.metallic = 0.03;
    this.cliffMat.baseColor.set(1, 1, 1, 1);
    this.cliffMat.baseColorTexture = canyonCliffTex.albedo;
    this.cliffMat.normalTexture = canyonCliffTex.normal;
    this.cliffMat.normalScale = 1.8;
    this.cliffMat.metallicRoughnessTexture = canyonCliffTex.mr;
    this.cliffMat.roughness = 0.95;
    this.cliffMat.metallic = 0.02;
    this.cliffMat.stylized = createStylizedMaterialParams({
      triplanarScale: 0,
      rimColor: { r: 0.44, g: 0.56, b: 0.68, a: 1 },
      rimIntensity: 0.14,
      rimPower: 3.4,
      rimSkyBias: 0.76,
    });
    this.radPiersMat.baseColor.set(0.76, 0.76, 0.72, 1);
    this.radPiersMat.baseColorTexture = bastionTex.albedo;
    this.radPiersMat.normalTexture = bastionTex.normal;
    this.radPiersMat.normalScale = 1.4;
    this.radPiersMat.metallicRoughnessTexture = bastionTex.mr;
    this.radPiersMat.uvScale = [1.5, 6.0];
    this.radPiersMat.stylized = createStylizedMaterialParams({ triplanarScale: 0 });
    const direPierTex = pbrCache.getOrUpload('sw.pier.dire', 'fractured-basalt-paver', 256);
    this.direPiersMat.baseColorTexture = direPierTex.albedo;
    this.direPiersMat.normalTexture = direPierTex.normal;
    this.direPiersMat.normalScale = 1.3;
    this.direPiersMat.metallicRoughnessTexture = direPierTex.mr;
    this.direPiersMat.uvScale = [1.5, 8.0];
    this.direPiersMat.stylized = createStylizedMaterialParams({ triplanarScale: 0 });

    this.vista = new AbyssVistaLayer(
      this.renderer,
      ARENA_V1_VISTA,
      radMountainTex,
      direMountainTex,
      alpineRidgeTex,
      vistaPineLeafTex,
      bastionTex,
    );
    this.volcanicLava = new VolcanicLavaSystem(this.renderer, direMountainTex);
    this.cliffDetails = new Stage3CliffDetailsLayer(
      this.renderer,
      this.map,
      pbrCache,
      canyonCliffTex,
      direMountainTex,
      edgeMossTex,
    );
    this.roadBorderSystem = new RoadBorderSystem(
      this.renderer,
      this.map,
      bastionTex,
      direMountainTex,
      canyonCliffTex,
    );
    this.roadEdgeDetails = new RoadEdgeDetailsLayer(
      this.renderer,
      this.map,
      bastionTex,
      direMountainTex,
      edgeMossTex,
      edgeFernTex,
      this.roadBorderSystem.getRubbleOrigins(),
    );
    this.terrainBoundary = new TerrainBoundarySystem(
      this.renderer,
      this.map,
      this.qualityTier,
      canyonCliffTex,
      direMountainTex,
      broadleafTex,
      edgeFernTex,
      volcanicTex,
      this.roadBorderSystem.getPlacedModulePositions(),
    );
    this.waterLayer = new Stage1WaterLayer(this.renderer, this.map);
    this.waterfallSystem = new WaterfallSystem(this.renderer, this.map, canyonCliffTex);
    this.foliageLayer = new Stage1FoliageLayer(this.renderer, this.map, this.qualityTier, {
      fernTex: edgeFernTex,
      wildflowerTex,
      broadleafTex,
      volcanicTex,
      mossTex: mossCushionTex,
      crimsonAccentTex,
      pebbleTex: canyonCliffTex,
      fallenLeafTex: edgeMossTex,
    });
    this.biomeProps = new Stage1BiomePropsLayer(
      this.renderer,
      this.map,
      pbrCache,
      {
        braziers: this.roadBorderSystem.getBrazierAnchors(),
        banners: this.roadBorderSystem.getBannerAnchors(),
      },
      canyonCliffTex,
      direMountainTex,
    );
    this.factionLandmarks = new Stage1FactionLandmarks(this.renderer, this.map, pbrCache);
    this.structuresLayer = new Stage2StructuresLayer(
      this.renderer,
      this.map,
      pbrCache,
      this.indicatorAtlas,
    );
    this.vfxLayer = new Stage2VfxLayer(this.renderer);
    this.dayNight = new Stage2DayNightController(this.renderer);
    const env = this.renderer.environment;
    const flameAnchors: FlameAnchorSpec[] = [];
    for (const anchor of this.biomeProps.getBrazierAnchors()) {
      flameAnchors.push({
        x: anchor.x,
        y: anchor.y - 0.14,
        z: anchor.z,
        phase: anchor.phase,
        profile: 'large-brazier',
      });
    }
    this.flameSystem = new FlameSystem(this.renderer, flameAnchors);
    for (const anchor of this.factionLandmarks.getCyanShrineAnchors()) {
      const light: PointLightData = {
        position: new Vector3(anchor.x, anchor.y, anchor.z),
        color: { r: 0.24, g: 0.88, b: 1.0, a: 1 },
        intensity: 4.8,
        range: 11,
        enabled: true,
      };
      this.shrineLights.push(light);
      env.pointLights.push(light);
    }
    for (const anchor of this.factionLandmarks.getEmberFissureAnchors()) {
      const light: PointLightData = {
        position: new Vector3(anchor.x, anchor.y, anchor.z),
        color: { r: 1.0, g: 0.36, b: 0.08, a: 1 },
        intensity: 3.4,
        range: 10,
        enabled: true,
      };
      this.fissureLights.push(light);
      env.pointLights.push(light);
    }
    const propsMs = Math.round(performance.now() - tProps);

    onProgress?.(88, '正在预热着色器管线...');
    await nextPaint();
    const tPrewarm = performance.now();
    try {
      const prewarmItems: RenderSubmissionItem[] = [
        { mesh: this.terrainMesh, material: this.terrainMat, worldMatrix: this.identity },
        { mesh: this.cliffMesh, material: this.cliffMat, worldMatrix: this.identity },
        { mesh: this.parapetMesh, material: this.parapetMat, worldMatrix: this.identity },
        { mesh: this.radPiersMesh, material: this.radPiersMat, worldMatrix: this.identity },
        { mesh: this.direPiersMesh, material: this.direPiersMat, worldMatrix: this.identity },
      ];
      this.vista.appendSubmissions(prewarmItems);
      prewarmItems.push(...this.volcanicLava.getPrewarmItems());
      prewarmItems.push(...this.cliffDetails.getPrewarmItems());
      prewarmItems.push(...this.waterfallSystem.getPrewarmItems());
      this.waterLayer.appendSubmissions(prewarmItems, null, 0, 0);
      const grassBatches = this.foliageLayer.updateAndCollect(
        this.renderer.environment,
        prewarmItems,
        null,
        0,
      );
      const instancedMeshBatches = [
        ...this.biomeProps.getInstancedBatches(0, this.waterLayer),
        ...this.factionLandmarks.getInstancedBatches(0),
        ...this.cliffDetails.getInstancedBatches(),
        ...this.roadBorderSystem.getInstancedBatches(),
        ...this.roadEdgeDetails.getInstancedBatches(),
        ...this.terrainBoundary.getInstancedBatches(),
        ...this.foliageLayer.getSkirtInstancedBatches(),
        ...this.foliageLayer.getGroundCoverInstancedBatches(),
        ...this.flameSystem.getPrewarmInstancedBatches(),
      ];
      prewarmItems.push(...this.structuresLayer.getPrewarmItems());
      prewarmItems.push(...this.blackHoleVisuals.getPrewarmItems());
      prewarmItems.push(...this.indicatorLayer.getPrewarmItems());
      prewarmItems.push(...this.combatVisuals.getPrewarmItems());
      const firstPing = this.orderPings[0];
      if (firstPing) {
        prewarmItems.push(
          {
            mesh: this.orderPingQuadMesh,
            material: firstPing.emblemMat,
            worldMatrix: this.identity,
          },
          {
            mesh: this.orderPingRippleMesh,
            material: firstPing.rippleMat,
            worldMatrix: this.identity,
          },
        );
      }
      const prewarmVfx = this.vfxLayer.getPrewarmBatches();
      const prewarmFlameBillboards = this.flameSystem.getPrewarmBillboardBatches();
      const prewarmBhBillboards = this.blackHoleVisuals.getPrewarmBillboardBatches();
      await this.renderer.prewarm({
        items: prewarmItems,
        instancedMeshBatches,
        grassBatches,
        billboardBatches: [
          ...prewarmVfx.billboardBatches,
          ...prewarmFlameBillboards,
          ...prewarmBhBillboards,
        ],
        ribbonBatches: prewarmVfx.ribbonBatches,
      });
    } catch {
      // Safe fallback: lazy pipeline compilation remains available on first frame.
    }
    const prewarmMs = Math.round(performance.now() - tPrewarm);
    const totalMs = Math.round(performance.now() - t0);
    console.info(
      `[SevenWorld] init complete in ${totalMs}ms (terrain=${terrainMs}ms, props=${propsMs}ms, prewarm=${prewarmMs}ms)`,
    );
  }

  public static async create(
    canvas: HTMLCanvasElement,
    map: CompiledMap,
    forceWebGL2: boolean,
    onProgress?: InitProgressCallback,
  ): Promise<ArenaRenderer> {
    const tStart = performance.now();
    onProgress?.(30, '正在初始化图形渲染后端...');
    await nextPaint();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const handle = await createArenaBackend(
      canvas,
      Math.round(w * dpr),
      Math.round(h * dpr),
      forceWebGL2,
    );
    const instance = new ArenaRenderer(handle, map, w, h);
    await instance.initStage1Async(onProgress);
    console.info(
      `[SevenWorld] total ArenaRenderer.create: ${Math.round(performance.now() - tStart)}ms`,
    );
    return instance;
  }

  public getOverlayMode(): DebugOverlayMode {
    return this.overlay.getMode();
  }

  public setOverlayMode(mode: DebugOverlayMode): void {
    this.overlay.setMode(mode);
  }

  public setShowTowerRanges(show: boolean): void {
    this.showTowerRanges = show;
  }

  public getShowTowerRanges(): boolean {
    return this.showTowerRanges;
  }

  public getCameraPreset(): CameraViewPreset {
    return this.cameraPreset;
  }

  public getDayNightMode(): DayNightMode {
    return this.dayNight.getMode();
  }

  public setDayNightMode(mode: DayNightMode): void {
    this.dayNight.setMode(mode);
  }

  public cycleDayNightMode(): DayNightMode {
    return this.dayNight.cycleMode();
  }

  public getDayNightState(): DayNightState {
    return this.dayNight.getState();
  }

  public getFlameStats(): FlameSystemStats {
    return this.flameSystem.getStats();
  }

  public getRenderStats(): RenderStatsSummary {
    return this.lastStats;
  }

  public setWaterDebugView(view: WaterDebugView): void {
    this.waterLayer.setDebugView(view);
  }

  public getWaterDebugView(): WaterDebugView {
    return this.waterLayer.getDebugView();
  }

  public getCameraAudioPose(): {
    readonly targetX: number;
    readonly targetY: number;
    readonly targetZ: number;
    readonly yaw: number;
    readonly distance: number;
  } {
    return {
      targetX: this.cameraController.target.x,
      targetY: this.cameraController.target.y,
      targetZ: this.cameraController.target.z,
      yaw: this.cameraController.yaw,
      distance: this.cameraController.distance,
    };
  }

  public getBrazierAnchors(): readonly {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  }[] {
    return this.biomeProps.getBrazierAnchors();
  }

  public getWaterfallAnchors(): readonly {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  }[] {
    return this.waterfallSystem.getSplashAnchors();
  }

  public getLavaAnchors(): readonly {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  }[] {
    return this.volcanicLava.getVfxAnchors();
  }

  public getShrineAnchors(): readonly {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  }[] {
    return [
      ...this.factionLandmarks.getCyanShrineAnchors(),
      ...this.factionLandmarks.getEmberFissureAnchors(),
    ];
  }

  public setCameraPreset(preset: CameraViewPreset): void {
    this.cameraPreset = preset;
    if (preset === 'lol-45') {
      this.cameraController.yaw = -Math.PI / 4;
      this.cameraController.pitch = (56 * Math.PI) / 180;
      this.cameraController.minPitch = (48 * Math.PI) / 180;
      this.cameraController.maxPitch = (60 * Math.PI) / 180;
    } else {
      this.cameraController.yaw = 0;
      this.cameraController.pitch = (53 * Math.PI) / 180;
      this.cameraController.minPitch = (42 * Math.PI) / 180;
      this.cameraController.maxPitch = (66 * Math.PI) / 180;
    }
  }

  public resize(): { logicalWidth: number; logicalHeight: number; dpr: number } {
    const vp = computeViewportMetrics(
      {
        logicalWidth: Math.max(1, window.innerWidth),
        logicalHeight: Math.max(1, window.innerHeight),
        devicePixelRatio: window.devicePixelRatio || 1,
      },
      QUALITY_PRESETS.balanced,
    );
    this.viewport = vp;
    if (this.canvas.width !== vp.physicalWidth) this.canvas.width = vp.physicalWidth;
    if (this.canvas.height !== vp.physicalHeight) this.canvas.height = vp.physicalHeight;
    this.handle.backend.resize(vp.physicalWidth, vp.physicalHeight);
    this.camera.applyViewport(vp);
    return {
      logicalWidth: vp.logicalWidth,
      logicalHeight: vp.logicalHeight,
      dpr: vp.effectiveDpr,
    };
  }

  public getCanvasLocalCoords(
    clientX: number,
    clientY: number,
  ): {
    x: number;
    y: number;
    width: number;
    height: number;
  } {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width || this.viewport.logicalWidth || window.innerWidth);
    const height = Math.max(1, rect.height || this.viewport.logicalHeight || window.innerHeight);
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
      width,
      height,
    };
  }

  public getRaycastCount(): number {
    return this.raycastCount;
  }

  public resetRaycastCount(): void {
    this.raycastCount = 0;
  }

  public pickGround(screenX: number, screenY: number): { x: number; z: number } | null {
    const local = this.getCanvasLocalCoords(screenX, screenY);
    this.camera.screenToRay(
      local.x,
      local.y,
      { logicalWidth: local.width, logicalHeight: local.height },
      this.scratchRay,
    );
    return this.pickGroundFromCurrentRay();
  }

  private pickGroundFromCurrentRay(): { x: number; z: number } | null {
    this.raycastCount++;
    const hit = raycastHeightmap(this.map.heightmap, this.scratchRay, 260);
    if (hit) return { x: hit.point.x, z: hit.point.z };
    const dy = this.scratchRay.direction.y;
    if (Math.abs(dy) < 1e-4) return null;
    const t = -this.scratchRay.origin.y / dy;
    if (t <= 0) return null;
    return {
      x: this.scratchRay.origin.x + this.scratchRay.direction.x * t,
      z: this.scratchRay.origin.z + this.scratchRay.direction.z * t,
    };
  }

  /**
   * Unified single-ray scene picker: computes `screenToRay` ONCE per query and tests units
   * (enemy, ally, any), ALL alive structures (using real terrain height), Hexgates, and ground.
   */
  public pickSceneAt(
    clientX: number,
    clientY: number,
    snapshot: SimWorldSnapshot,
    alpha = 1,
  ): ScenePickResult {
    const local = this.getCanvasLocalCoords(clientX, clientY);
    this.camera.screenToRay(
      local.x,
      local.y,
      { logicalWidth: local.width, logicalHeight: local.height },
      this.scratchRay,
    );
    const ground = this.pickGroundFromCurrentRay();
    const ro = this.scratchRay.origin;
    const rd = this.scratchRay.direction;

    let bestAny: SimUnitSnapshot | null = null;
    let bestAnyScore = Infinity;
    let bestEnemy: SimUnitSnapshot | null = null;
    let bestEnemyScore = Infinity;
    let bestAlly: SimUnitSnapshot | null = null;
    let bestAllyScore = Infinity;

    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam || u.inStasis) continue;
      const ux = u.prevX + (u.x - u.prevX) * alpha;
      const uy = u.prevY + (u.y - u.prevY) * alpha;
      const uz = u.prevZ + (u.z - u.prevZ) * alpha;
      const height = u.isHero ? 2.2 : u.archetypeId === 'minion_siege' ? 1.7 : 1.4;
      const cylRadius = u.isHero ? 1.15 : u.archetypeId === 'minion_siege' ? 1.0 : 0.88;

      const rayHit = this.rayToVerticalSegmentDist(
        ro.x,
        ro.y,
        ro.z,
        rd.x,
        rd.y,
        rd.z,
        ux,
        uy,
        uy + height,
        uz,
      );
      let hit = rayHit.dist <= cylRadius;
      let normDist = rayHit.dist / cylRadius;
      if (!hit) {
        const foot = this.projectToScreen(ux, uy + 0.15, uz);
        const head = this.projectToScreen(ux, uy + height, uz);
        if (!foot.visible && !head.visible) continue;
        const cx = (foot.x + head.x) * 0.5;
        const cy = (foot.y + head.y) * 0.5;
        const halfW = Math.max(u.isHero ? 30 : 22, Math.abs(foot.y - head.y) * 0.44);
        const halfH = Math.max(u.isHero ? 40 : 30, Math.abs(foot.y - head.y) * 0.6);
        const dx = Math.abs(local.x - cx);
        const dy = Math.abs(local.y - cy);
        if (dx > halfW || dy > halfH) continue;
        hit = true;
        normDist = Math.hypot(dx / halfW, dy / halfH) + 0.2;
      }
      if (!hit) continue;
      const score = normDist + rayHit.depth * 0.004 + (u.isHero ? -0.18 : 0.12);
      if (score < bestAnyScore) {
        bestAnyScore = score;
        bestAny = u;
      }
      if (u.team !== snapshot.activeTeam && !u.isPlayer && score < bestEnemyScore) {
        bestEnemyScore = score;
        bestEnemy = u;
      }
      if (u.team === snapshot.activeTeam && u.isHero && !u.isPlayer && score < bestAllyScore) {
        bestAllyScore = score;
        bestAlly = u;
      }
    }

    let bestStruct: M2StructureState | null = null;
    let bestStructScore = Infinity;
    for (let i = 0; i < snapshot.structures.length; i++) {
      const st = snapshot.structures[i];
      if (!st || !st.alive) continue;
      const baseY = this.map.getHeightAt(st.def.x, st.def.z);
      const cylR = st.def.radius + 0.85;
      const rayHit = this.rayToVerticalSegmentDist(
        ro.x,
        ro.y,
        ro.z,
        rd.x,
        rd.y,
        rd.z,
        st.def.x,
        baseY,
        baseY + st.def.height,
        st.def.z,
      );
      let hit = rayHit.dist <= cylR;
      let score = rayHit.dist / cylR;
      if (!hit) {
        const bot = this.projectToScreen(st.def.x, baseY, st.def.z);
        const top = this.projectToScreen(st.def.x, baseY + st.def.height, st.def.z);
        if (!bot.visible && !top.visible) continue;
        const cx = (bot.x + top.x) * 0.5;
        const cy = (bot.y + top.y) * 0.5;
        const halfW = Math.max(34, Math.abs(bot.y - top.y) * 0.4);
        const halfH = Math.max(44, Math.abs(bot.y - top.y) * 0.58);
        const dx = Math.abs(local.x - cx);
        const dy = Math.abs(local.y - cy);
        if (dx > halfW || dy > halfH) continue;
        hit = true;
        score = Math.hypot(dx / halfW, dy / halfH) + 0.25;
      }
      if (hit && score < bestStructScore) {
        bestStructScore = score;
        bestStruct = st;
      }
    }

    let gate: M0GateState | null = null;
    if (ground) {
      for (let i = 0; i < snapshot.gates.length; i++) {
        const g = snapshot.gates[i];
        if (!g || g.def.team !== snapshot.activeTeam || !g.available) continue;
        if (Math.hypot(ground.x - g.def.x, ground.z - g.def.z) <= g.def.interactRadius + 0.6) {
          gate = g;
          break;
        }
      }
    }

    return {
      ground,
      unit: bestAny,
      enemyUnit: bestEnemy,
      allyUnit: bestAlly,
      structure: bestStruct,
      gate,
    };
  }

  public projectToScreen(
    x: number,
    y: number,
    z: number,
  ): { x: number; y: number; visible: boolean } {
    const e = this.camera.viewProjectionMatrix.elements;
    const cx = (e[0] ?? 0) * x + (e[4] ?? 0) * y + (e[8] ?? 0) * z + (e[12] ?? 0);
    const cy = (e[1] ?? 0) * x + (e[5] ?? 0) * y + (e[9] ?? 0) * z + (e[13] ?? 0);
    const cz = (e[2] ?? 0) * x + (e[6] ?? 0) * y + (e[10] ?? 0) * z + (e[14] ?? 0);
    const cw = (e[3] ?? 0) * x + (e[7] ?? 0) * y + (e[11] ?? 0) * z + (e[15] ?? 0);
    if (cw <= 1e-4) return { x: 0, y: 0, visible: false };
    const nx = cx / cw;
    const ny = cy / cw;
    const nz = cz / cw;
    return {
      x: (nx * 0.5 + 0.5) * this.viewport.logicalWidth,
      y: (0.5 - ny * 0.5) * this.viewport.logicalHeight,
      visible: nz >= -1 && nz <= 1,
    };
  }

  public setHoveredTarget(
    unitId: number | null,
    structureId: string | null,
    allyId: number | null = null,
  ): void {
    this.hoveredUnitId = unitId;
    this.hoveredStructureId = structureId;
    this.hoveredAllyId = allyId;
  }

  public setAttackTargetMode(active: boolean): void {
    this.attackTargetMode = active;
  }

  public setPreviewRange(_rangeMeters: number | null): void {
    // Retained for backward compatibility; spatial preview now uses `setAbilityPreview`.
  }

  public setAbilityPreview(preview: AbilitySpatialPreview | null): void {
    this.abilitySpatialPreview = preview;
  }

  public setPreviewAbility(
    _preview: {
      range: number;
      indicatorKind: AbilityIndicatorKind;
      indicatorRadius: number;
    } | null,
    _cursorWorld: { x: number; z: number } | null,
  ): void {
    if (!_preview) this.abilitySpatialPreview = null;
  }

  public spawnOrderPing(x: number, z: number, kind: OrderPingKind): void {
    const slot = this.orderPings[this.orderPingCursor % this.orderPings.length];
    this.orderPingCursor = (this.orderPingCursor + 1) % this.orderPings.length;
    if (!slot) return;
    slot.active = true;
    slot.x = x;
    slot.z = z;
    slot.kind = kind;
    slot.elapsed = 0;
    const isAttack = kind === 'attack' || kind === 'attackMove';
    const hex = isAttack ? 0xff4757 : kind === 'invalid' ? 0xfbbf24 : 0x34d399;
    const lift = isAttack ? 1.2 : 1.1;
    slot.emblemMat.baseColor.copy(colorLin(hex, 0.96, lift));
    slot.emblemMat.baseColorTexture =
      kind === 'invalid' ? this.indicatorAtlas.orderInvalid : this.indicatorAtlas.orderPing;
    slot.rippleMat.baseColor.copy(colorLin(hex, 0.72, lift));
  }

  private rayToVerticalSegmentDist(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    sx: number,
    sy0: number,
    sy1: number,
    sz: number,
  ): { dist: number; depth: number } {
    const uy = sy1 - sy0;
    const wx = ox - sx;
    const wy = oy - sy0;
    const wz = oz - sz;
    const a = dx * dx + dy * dy + dz * dz;
    const b = dy * uy;
    const c = uy * uy;
    const d = dx * wx + dy * wy + dz * wz;
    const e = uy * wy;
    const denom = a * c - b * b;
    let sN = 0;
    let tN = 0;
    if (denom > 1e-6) {
      sN = Math.max(0, (b * e - c * d) / denom);
      tN = (a * e - b * d) / denom;
    } else {
      sN = Math.max(0, -d / Math.max(1e-6, a));
      tN = 0;
    }
    if (tN < 0) {
      tN = 0;
      sN = Math.max(0, -d / Math.max(1e-6, a));
    } else if (tN > 1) {
      tN = 1;
      sN = Math.max(0, (b - d) / Math.max(1e-6, a));
    }
    const rx = ox + dx * sN - sx;
    const ry = oy + dy * sN - (sy0 + uy * tN);
    const rz = oz + dz * sN - sz;
    return { dist: Math.hypot(rx, ry, rz), depth: sN };
  }

  public pickUnitAt(
    screenX: number,
    screenY: number,
    units: readonly SimUnitSnapshot[],
    excludeId: number,
    options: {
      teamFilter?: 'enemy' | 'ally' | 'any';
      activeTeam?: 'blue' | 'red';
      alpha?: number;
    } = {},
  ): SimUnitSnapshot | null {
    const teamFilter = options.teamFilter ?? 'any';
    const activeTeam = options.activeTeam;
    const alpha = options.alpha ?? 1;

    const local = this.getCanvasLocalCoords(screenX, screenY);
    this.camera.screenToRay(
      local.x,
      local.y,
      { logicalWidth: local.width, logicalHeight: local.height },
      this.scratchRay,
    );
    const ro = this.scratchRay.origin;
    const rd = this.scratchRay.direction;

    let best: SimUnitSnapshot | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam || u.inStasis || u.id === excludeId) continue;
      if (activeTeam && teamFilter === 'enemy' && u.team === activeTeam) continue;
      if (activeTeam && teamFilter === 'ally' && u.team !== activeTeam) continue;

      const ux = u.prevX + (u.x - u.prevX) * alpha;
      const uy = u.prevY + (u.y - u.prevY) * alpha;
      const uz = u.prevZ + (u.z - u.prevZ) * alpha;
      const height = u.isHero ? 2.2 : u.archetypeId === 'minion_siege' ? 1.7 : 1.4;
      const cylRadius = u.isHero ? 1.15 : u.archetypeId === 'minion_siege' ? 1.0 : 0.88;

      const rayHit = this.rayToVerticalSegmentDist(
        ro.x,
        ro.y,
        ro.z,
        rd.x,
        rd.y,
        rd.z,
        ux,
        uy,
        uy + height,
        uz,
      );
      let hit = rayHit.dist <= cylRadius;
      let normDist = rayHit.dist / cylRadius;

      if (!hit) {
        const foot = this.projectToScreen(ux, uy + 0.15, uz);
        const head = this.projectToScreen(ux, uy + height, uz);
        if (!foot.visible && !head.visible) continue;
        const cx = (foot.x + head.x) * 0.5;
        const cy = (foot.y + head.y) * 0.5;
        const halfW = Math.max(u.isHero ? 32 : 24, Math.abs(foot.y - head.y) * 0.45);
        const halfH = Math.max(u.isHero ? 42 : 32, Math.abs(foot.y - head.y) * 0.62);
        const dx = Math.abs(screenX - cx);
        const dy = Math.abs(screenY - cy);
        if (dx > halfW || dy > halfH) continue;
        hit = true;
        normDist = Math.hypot(dx / halfW, dy / halfH) + 0.2;
      }

      if (!hit) continue;
      // Camera-depth tie-break + slight hero priority over overlapping minions.
      const score = normDist + rayHit.depth * 0.004 + (u.isHero ? -0.18 : 0.12);
      if (score < bestScore) {
        bestScore = score;
        best = u;
      }
    }
    return best;
  }

  public pickStructureAt(
    screenX: number,
    screenY: number,
    structures: readonly {
      readonly alive: boolean;
      readonly vulnerable: boolean;
      readonly def: {
        readonly id: string;
        readonly team: 'blue' | 'red';
        readonly x: number;
        readonly z: number;
        readonly radius: number;
        readonly height: number;
      };
    }[],
    activeTeam: 'blue' | 'red',
  ): string | null {
    const local = this.getCanvasLocalCoords(screenX, screenY);
    this.camera.screenToRay(
      local.x,
      local.y,
      { logicalWidth: local.width, logicalHeight: local.height },
      this.scratchRay,
    );
    const ro = this.scratchRay.origin;
    const rd = this.scratchRay.direction;

    let bestId: string | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < structures.length; i++) {
      const st = structures[i];
      if (!st || !st.alive || !st.vulnerable || st.def.team === activeTeam) continue;
      const baseY = this.map.getHeightAt(st.def.x, st.def.z);
      const cylR = st.def.radius + 0.85;
      const rayHit = this.rayToVerticalSegmentDist(
        ro.x,
        ro.y,
        ro.z,
        rd.x,
        rd.y,
        rd.z,
        st.def.x,
        baseY,
        baseY + st.def.height,
        st.def.z,
      );
      let hit = rayHit.dist <= cylR;
      let score = rayHit.dist / cylR;
      if (!hit) {
        const bot = this.projectToScreen(st.def.x, baseY, st.def.z);
        const top = this.projectToScreen(st.def.x, baseY + st.def.height, st.def.z);
        if (!bot.visible && !top.visible) continue;
        const cx = (bot.x + top.x) * 0.5;
        const cy = (bot.y + top.y) * 0.5;
        const halfW = Math.max(36, Math.abs(bot.y - top.y) * 0.4);
        const halfH = Math.max(46, Math.abs(bot.y - top.y) * 0.6);
        const dx = Math.abs(screenX - cx);
        const dy = Math.abs(screenY - cy);
        if (dx > halfW || dy > halfH) continue;
        hit = true;
        score = Math.hypot(dx / halfW, dy / halfH) + 0.25;
      }
      if (hit && score < bestScore) {
        bestScore = score;
        bestId = st.def.id;
      }
    }
    return bestId;
  }

  public render(
    snapshot: M0WorldSnapshot | SimWorldSnapshot,
    alpha: number,
    dt: number,
    camInput: CameraControllerInput,
    lockFollow: boolean,
  ): RenderStatsSummary {
    const h = snapshot.hero;
    const hx = h.prevX + (h.x - h.prevX) * alpha;
    const hy = h.prevY + (h.y - h.prevY) * alpha;
    const hz = h.prevZ + (h.z - h.prevZ) * alpha;
    let dyaw = h.yaw - h.prevYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const hyaw = h.prevYaw + dyaw * alpha;

    this.followTarget.set(hx, hy, hz);
    this.cameraController.update(this.camera, camInput, dt, this.followTarget, lockFollow);
    this.applyImpactScreenShake(snapshot, dt);
    this.renderer.environment.shadows.target.copy(this.cameraController.target);
    this.overlay.update(
      snapshot.visionVersion,
      snapshot.navVersion,
      dt,
      snapshot.activeTeam,
      snapshot.tick,
    );

    const subs = this.submissions;
    subs.length = 0;
    subs.push({
      mesh: this.terrainMesh,
      material: this.terrainMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    subs.push({
      mesh: this.cliffMesh,
      material: this.cliffMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    subs.push({
      mesh: this.parapetMesh,
      material: this.parapetMat,
      worldMatrix: this.identity,
      castShadow: true,
    });
    subs.push({
      mesh: this.radPiersMesh,
      material: this.radPiersMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    subs.push({
      mesh: this.direPiersMesh,
      material: this.direPiersMat,
      worldMatrix: this.identity,
      castShadow: false,
    });

    const simSnap = 'units' in snapshot ? snapshot : null;
    const simTime = simSnap ? simSnap.simTimeSec : snapshot.tick / 30;
    const dnState = this.dayNight.apply(this.renderer.environment, simTime);
    const flameDt =
      simTime >= this.lastFlameSimTime ? Math.min(simTime - this.lastFlameSimTime, 0.05) : 0;
    this.lastFlameSimTime = simTime;
    this.flameSystem.update(
      simTime,
      flameDt,
      this.camera.position,
      this.cameraController.target,
      dnState.nightFactor,
    );
    this.vista.update(simTime, dnState.nightFactor, dnState.duskFactor, this.camera.position);
    this.vista.appendSubmissions(subs);
    this.volcanicLava.update(
      simTime,
      dnState.nightFactor,
      dnState.duskFactor,
      this.camera.position,
    );
    this.volcanicLava.appendSubmissions(subs);
    this.cliffDetails.appendSubmissions(subs, simTime, dnState.nightFactor);
    this.waterLayer.appendSubmissions(subs, simSnap, simTime, dt);
    this.waterfallSystem.update(simTime, dnState.nightFactor);
    this.waterfallSystem.appendSubmissions(subs);
    const grassBatches = this.foliageLayer.updateAndCollect(
      this.renderer.environment,
      subs,
      simSnap,
      dt,
    );

    for (let i = 0; i < snapshot.gates.length; i++) {
      const gs = snapshot.gates[i];
      const gm = this.gateModels[i];
      if (!gs || !gm) continue;
      const pMat = gs.available
        ? gs.def.team === 'blue'
          ? this.gateBlueMat
          : this.gateRedMat
        : this.gateOffMat;
      subs.push({
        mesh: this.gateFrameMesh,
        material: this.gateFrameMat,
        worldMatrix: gm.model,
        castShadow: true,
      });
      subs.push({
        mesh: this.gatePortalMesh,
        material: pMat,
        worldMatrix: gm.model,
        castShadow: false,
      });
      subs.push({
        mesh: this.gatePadMesh,
        material: pMat,
        worldMatrix: gm.padModel,
        castShadow: false,
      });
      if (gs.def.team === snapshot.activeTeam && gs.activeDest) {
        const dy = this.map.getHeightAt(gs.activeDest.x, gs.activeDest.z) + 0.1;
        this.landingModel.makeTranslation(gs.activeDest.x, dy, gs.activeDest.z);
        subs.push({
          mesh: this.gateLandingMesh,
          material: pMat,
          worldMatrix: this.landingModel,
          castShadow: false,
        });
      }
    }

    if (this.overlay.getMode() === 'brush') {
      for (const bm of this.brushMeshes) {
        subs.push({
          mesh: bm,
          material: this.brushMat,
          worldMatrix: this.identity,
          castShadow: false,
        });
      }
    }
    for (const rm of this.runeModels) {
      subs.push({
        mesh: this.runeRingMesh,
        material: this.runeMat,
        worldMatrix: rm,
        castShadow: false,
      });
    }
    this.structuresLayer.appendSubmissions(
      subs,
      snapshot,
      simTime,
      this.hoveredStructureId,
      this.showTowerRanges,
      dt,
    );

    if ('units' in snapshot) {
      this.combatVisuals.appendSubmissions(
        subs,
        snapshot,
        alpha,
        dt,
        this.hoveredUnitId,
        snapshot.playerAttackTargetId,
        this.hoveredAllyId,
      );
    } else {
      this.heroQuat.fromAxisAngle(Vector3.UP, hyaw);
      this.heroModel.compose({ x: hx, y: hy, z: hz }, this.heroQuat, this.unitScale);
      this.heroRingModel.makeTranslation(hx, hy + 0.08, hz);
      const heroMat = h.team === 'blue' ? this.blueMat : this.redMat;
      subs.push({
        mesh: this.heroBodyMesh,
        material: heroMat,
        worldMatrix: this.heroModel,
        castShadow: true,
      });
      subs.push({
        mesh: this.heroArrowMesh,
        material: this.heroArrowMat,
        worldMatrix: this.heroModel,
        castShadow: false,
      });
      subs.push({
        mesh: this.heroRingMesh,
        material: heroMat,
        worldMatrix: this.heroRingModel,
        castShadow: false,
      });
    }

    if ('units' in snapshot) {
      this.indicatorLayer.update(dt);
      const playerUnit = snapshot.units.find((u) => u.isPlayer);
      const atkRange =
        (playerUnit?.radius ?? 0.72) + Math.max(1.5, snapshot.playerStats.attackRange);
      if (this.attackTargetMode) {
        this.indicatorLayer.appendAttackRangeRing(subs, hx, hz, atkRange);
      }

      // Terrain-conforming ability indicator (armed/hover preview OR active cast-point windup).
      if (this.abilitySpatialPreview) {
        this.indicatorLayer.appendAbilityPreview(subs, hx, hz, this.abilitySpatialPreview);
      } else if (snapshot.castPreview && snapshot.castPreview.indicatorKind !== 'none') {
        this.indicatorLayer.appendActiveCastPreview(subs, hx, hz, snapshot.castPreview);
      }
    }

    for (let i = 0; i < this.orderPings.length; i++) {
      const ping = this.orderPings[i];
      if (!ping || !ping.active) continue;
      ping.elapsed += dt;
      if (ping.elapsed >= 0.48) {
        ping.active = false;
        continue;
      }
      const t = ping.elapsed / 0.48;
      const easeOut = 1 - (1 - t) * (1 - t);
      const emblemScale = t < 0.25 ? 1.24 - (t / 0.25) * 0.34 : 0.9 - (t - 0.25) * 0.06;
      const emblemAlpha = t < 0.45 ? 0.96 : Math.max(0, 0.96 * (1 - (t - 0.45) / 0.55));
      const rippleScale = 0.45 + easeOut * 1.2;
      const rippleAlpha = Math.max(0, (1 - t) * 0.72);
      const py = this.map.getHeightAt(ping.x, ping.z) + 0.14;

      ping.emblemMat.baseColor.a = emblemAlpha;
      ping.rippleMat.baseColor.a = rippleAlpha;

      this.aimQuat.fromAxisAngle(Vector3.UP, easeOut * 0.35);
      this.aimScale.set(emblemScale, 1, emblemScale);
      this.orderPingModel.compose(
        { x: ping.x, y: py + 0.01, z: ping.z },
        this.aimQuat,
        this.aimScale,
      );
      subs.push({
        mesh: this.orderPingQuadMesh,
        material: ping.emblemMat,
        worldMatrix: this.orderPingModel,
        castShadow: false,
      });

      this.aimQuat.fromAxisAngle(Vector3.UP, -t * 0.8);
      this.aimScale.set(rippleScale, 1, rippleScale);
      this.orderPingRippleModel.compose(
        { x: ping.x, y: py, z: ping.z },
        this.aimQuat,
        this.aimScale,
      );
      subs.push({
        mesh: this.orderPingRippleMesh,
        material: ping.rippleMat,
        worldMatrix: this.orderPingRippleModel,
        castShadow: false,
      });
    }

    if (h.waypoints.length > h.waypointIndex && h.targetX !== null && h.targetZ !== null) {
      let seg = 0;
      let px = hx;
      let pz = hz;
      let py = hy + 0.22;
      for (let i = h.waypointIndex; i < h.waypoints.length && seg < MAX_PATH_SEGMENTS; i++) {
        const wp = h.waypoints[i];
        if (!wp) continue;
        const wy = this.map.getHeightAt(wp.x, wp.z) + 0.22;
        const o = seg * 12;
        this.pathData[o] = px;
        this.pathData[o + 1] = py;
        this.pathData[o + 2] = pz;
        this.pathData[o + 3] = 0;
        this.pathData[o + 4] = 1;
        this.pathData[o + 5] = 0;
        this.pathData[o + 6] = wp.x;
        this.pathData[o + 7] = wy;
        this.pathData[o + 8] = wp.z;
        this.pathData[o + 9] = 0;
        this.pathData[o + 10] = 1;
        this.pathData[o + 11] = 0;
        px = wp.x;
        py = wy;
        pz = wp.z;
        seg++;
      }
      for (let s = seg; s < MAX_PATH_SEGMENTS; s++) {
        const o = s * 12;
        this.pathData.fill(0, o, o + 12);
      }
      this.renderer.updateMeshVertices(this.pathMesh.id, 0, this.pathData);
      subs.push({
        mesh: this.pathMesh,
        material: this.pathMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
      const ty = this.map.getHeightAt(h.targetX, h.targetZ) + 0.12;
      const pScale = 0.94 + Math.sin(simTime * 5.2) * 0.08;
      this.aimQuat.fromAxisAngle(Vector3.UP, simTime * 1.6);
      this.aimScale.set(pScale, 1, pScale);
      this.pingModel.compose({ x: h.targetX, y: ty, z: h.targetZ }, this.aimQuat, this.aimScale);
      subs.push({
        mesh: this.pingMesh,
        material: this.pingMat,
        worldMatrix: this.pingModel,
        castShadow: false,
      });
    }

    const baseBatches = this.biomeProps.getInstancedBatches(simTime, this.waterLayer);
    const landmarkBatches = this.factionLandmarks.getInstancedBatches(simTime);
    const cliffDetailBatches = this.cliffDetails.getInstancedBatches();
    const borderBatches = this.roadBorderSystem.getInstancedBatches();
    const roadEdgeBatches = this.roadEdgeDetails.getInstancedBatches();
    const boundaryBatches = this.terrainBoundary.getInstancedBatches();
    const brushSkirtBatches = this.foliageLayer.getSkirtInstancedBatches();
    const groundCoverBatches = this.foliageLayer.getGroundCoverInstancedBatches();
    const allBatches = this.allInstancedBatches;
    allBatches.length = 0;
    for (let i = 0; i < baseBatches.length; i++) {
      const b = baseBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < landmarkBatches.length; i++) {
      const b = landmarkBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < cliffDetailBatches.length; i++) {
      const b = cliffDetailBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < borderBatches.length; i++) {
      const b = borderBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < roadEdgeBatches.length; i++) {
      const b = roadEdgeBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < boundaryBatches.length; i++) {
      const b = boundaryBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < brushSkirtBatches.length; i++) {
      const b = brushSkirtBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < groundCoverBatches.length; i++) {
      const b = groundCoverBatches[i];
      if (b) allBatches.push(b);
    }
    const flameBatches = this.flameSystem.getInstancedBatches();
    for (let i = 0; i < flameBatches.length; i++) {
      const b = flameBatches[i];
      if (b) allBatches.push(b);
    }
    for (let i = 0; i < this.shrineLights.length; i++) {
      const light = this.shrineLights[i];
      if (!light) continue;
      light.intensity =
        (4.6 + Math.sin(simTime * 2.4 + i * 1.6) * 0.55) * (1 + dnState.nightFactor * 0.75);
    }
    for (let i = 0; i < this.fissureLights.length; i++) {
      const light = this.fissureLights[i];
      if (!light) continue;
      light.intensity =
        (3.2 + Math.sin(simTime * 3.1 + i * 2.1) * 0.65) * (1 + dnState.nightFactor * 0.95);
    }
    if (simSnap) {
      const tr = simSnap.tidalRune;
      this.runeLight.position.set(tr.x, this.map.blueprint.waterLevel + 0.22, tr.z);
      const runeNightScale = 1 + dnState.nightFactor * 0.35;
      if (tr.state === 'active') {
        this.runeLight.enabled = true;
        this.runeLight.intensity = (2.75 + Math.sin(simTime * 4.2) * 0.36) * runeNightScale;
      } else if (tr.state === 'telegraph') {
        this.runeLight.enabled = true;
        this.runeLight.intensity = (1.1 + Math.sin(simTime * 7.5) * 0.24) * runeNightScale;
      } else {
        this.runeLight.enabled = false;
        this.runeLight.intensity = 0;
      }
    }
    const vfxOut = this.vfxLayer.updateAndCollect(
      simSnap,
      simTime,
      dt,
      dnState.nightFactor,
      this.structuresLayer.getCoreAnchors(),
      this.factionLandmarks.getCyanShrineAnchors(),
      this.factionLandmarks.getEmberFissureAnchors(),
      this.waterfallSystem.getSplashAnchors(),
      this.volcanicLava.getVfxAnchors(),
    );
    const bhBillboards = this.blackHoleVisuals.updateAndAppend(subs, simSnap, dt, simTime);
    const frameBillboards = this.frameBillboardBatches;
    frameBillboards.length = 0;
    for (let i = 0; i < vfxOut.billboardBatches.length; i++) {
      const b = vfxOut.billboardBatches[i];
      if (b) frameBillboards.push(b);
    }
    const flameBillboards = this.flameSystem.getBillboardBatches();
    for (let i = 0; i < flameBillboards.length; i++) {
      const b = flameBillboards[i];
      if (b) frameBillboards.push(b);
    }
    for (let i = 0; i < bhBillboards.length; i++) {
      const b = bhBillboards[i];
      if (b) frameBillboards.push(b);
    }
    const frameStats = this.renderer.renderFrame(
      this.camera.getViewSnapshot(),
      this.viewport,
      subs,
      undefined,
      0xffffffff,
      frameBillboards,
      null,
      this.roadEdgeDetails.getEnvironmentDecals(),
      grassBatches,
      vfxOut.ribbonBatches,
      allBatches,
    );

    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.4) {
      this.fpsValue = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.lastStats = {
        fps: this.fpsValue,
        triangles: frameStats.triangles,
        drawCalls: frameStats.drawCalls,
        lines: frameStats.lines,
      };
    }
    return this.lastStats;
  }

  private applyImpactScreenShake(snapshot: M0WorldSnapshot | SimWorldSnapshot, dt: number): void {
    const simSnap = 'units' in snapshot ? snapshot : null;
    if (simSnap && simSnap.tick !== this.lastShakeTick && simSnap.combatEvents.length > 0) {
      this.lastShakeTick = simSnap.tick;
      const simTime = simSnap.simTimeSec;
      const cx = this.cameraController.target.x;
      const cz = this.cameraController.target.z;
      let ccTraumaBest = 0;
      let ccHeroHits = 0;
      let triggeredHardCc = false;
      let triggeredSoftCc = false;
      for (let i = 0; i < simSnap.combatEvents.length; i++) {
        const ev = simSnap.combatEvents[i];
        if (!ev) continue;
        if (ev.kind === 'ccApplied' && ev.ccCategory === 'hard') {
          if (simTime - this.lastHardCcShakeSec >= 0.16) {
            const playerInvolved = ev.sourceId === 1 || ev.targetId === 1;
            const dist = Math.hypot(ev.x - cx, ev.z - cz);
            if (dist <= 40 || playerInvolved) {
              const tgtUnit = simSnap.units.find((u) => u.id === ev.targetId);
              const srcUnit =
                ev.sourceId !== undefined
                  ? simSnap.units.find((u) => u.id === ev.sourceId)
                  : undefined;
              let base =
                ev.modifierId.includes('stun') || ev.modifierId.includes('airborne')
                  ? 0.33
                  : ev.modifierId.includes('disarm')
                    ? 0.25
                    : 0.29;
              if (!tgtUnit?.isHero && !srcUnit?.isHero) base *= 0.58;
              const atten = Math.max(0.25, 1 - dist / 40);
              const val = base * (playerInvolved ? 1.15 : atten);
              if (val > ccTraumaBest) ccTraumaBest = val;
              if (tgtUnit?.isHero) ccHeroHits++;
              triggeredHardCc = true;
            }
          }
          continue;
        }
        if (ev.kind === 'pullTether' && ev.targetId !== null) {
          if (simTime - this.lastHardCcShakeSec >= 0.16) {
            const playerInvolved = ev.sourceId === 1 || ev.targetId === 1;
            const dist = Math.hypot(ev.toX - cx, ev.toZ - cz);
            if (dist <= 40 || playerInvolved) {
              const tgtUnit = simSnap.units.find((u) => u.id === ev.targetId);
              const atten = Math.max(0.25, 1 - dist / 40);
              const val = 0.3 * (playerInvolved ? 1.15 : atten);
              if (val > ccTraumaBest) ccTraumaBest = val;
              if (tgtUnit?.isHero) ccHeroHits++;
              triggeredHardCc = true;
            }
          }
          continue;
        }
        if (ev.kind === 'ccApplied' && ev.ccCategory === 'soft') {
          if (simTime - this.lastSoftCcShakeSec >= 0.45) {
            const playerInvolved = ev.sourceId === 1 || ev.targetId === 1;
            const tgtUnit = simSnap.units.find((u) => u.id === ev.targetId);
            const dist = Math.hypot(ev.x - cx, ev.z - cz);
            if (playerInvolved || (tgtUnit?.isHero && dist <= 34)) {
              const atten = Math.max(0.25, 1 - dist / 34);
              const val = 0.21 * (playerInvolved ? 1.15 : atten);
              if (val > ccTraumaBest) ccTraumaBest = val;
              triggeredSoftCc = true;
            }
          }
          continue;
        }
        let baseTrauma = 0;
        let ex = cx;
        let ez = cz;
        let playerInvolved = false;
        if (ev.kind === 'wallSlam') {
          baseTrauma = 0.44;
          ex = ev.x;
          ez = ev.z;
          playerInvolved = ev.sourceId === 1 || ev.targetId === 1;
        } else if (ev.kind === 'structureDestroyed') {
          baseTrauma = 0.68;
          ex = ev.x;
          ez = ev.z;
        } else if (ev.kind === 'vortexOpen' || ev.kind === 'vortexCollapse') {
          baseTrauma = 0.42;
          ex = ev.x;
          ez = ev.z;
          playerInvolved = ev.sourceId === 1;
        } else if (ev.kind === 'aoeDetonate') {
          baseTrauma = 0.26;
          ex = ev.x;
          ez = ev.z;
        } else if (ev.kind === 'shieldBreak') {
          baseTrauma = 0.28;
          ex = ev.x;
          ez = ev.z;
          playerInvolved = ev.targetId === 1;
        } else if (ev.kind === 'death') {
          const victim = simSnap.units.find((u) => u.id === ev.victimId);
          if (victim?.isHero) {
            baseTrauma = 0.34;
            ex = ev.x;
            ez = ev.z;
            playerInvolved = ev.killerId === 1 || ev.victimId === 1;
          }
        } else if (ev.kind === 'damage' && ev.amount >= 130) {
          baseTrauma = 0.18;
          ex = ev.x;
          ez = ev.z;
          playerInvolved = ev.sourceId === 1 || ev.targetId === 1;
        }
        if (baseTrauma <= 0) continue;
        const dist = Math.hypot(ex - cx, ez - cz);
        if (dist > 44 && !playerInvolved) continue;
        const atten = Math.max(0.2, 1 - dist / 44);
        const mult = playerInvolved ? 1.45 : atten;
        this.cameraTrauma = Math.min(1, this.cameraTrauma + baseTrauma * mult);
      }
      if (ccTraumaBest > 0) {
        const multiBonus = ccHeroHits >= 2 ? 0.03 : 0;
        const cappedCc = Math.min(0.4, ccTraumaBest + multiBonus);
        this.cameraTrauma = Math.min(1, Math.max(this.cameraTrauma, cappedCc));
        if (triggeredHardCc) this.lastHardCcShakeSec = simTime;
        if (triggeredSoftCc) this.lastSoftCcShakeSec = simTime;
      }
    }

    if (simSnap && simSnap.vortices.length > 0) {
      const cx = this.cameraController.target.x;
      const cz = this.cameraController.target.z;
      for (let i = 0; i < simSnap.vortices.length; i++) {
        const v = simSnap.vortices[i];
        if (!v) continue;
        const dist = Math.hypot(v.x - cx, v.z - cz);
        if (dist <= 42) {
          const rumble = 0.14 + 0.08 * (1 - dist / 42);
          this.cameraTrauma = Math.max(this.cameraTrauma, rumble);
        }
      }
    }

    if (this.cameraTrauma <= 0.001) {
      this.cameraTrauma = 0;
      return;
    }

    this.shakePhase += dt * 52;
    const amp = Math.min(0.45, this.cameraTrauma * this.cameraTrauma * 0.55);
    const ox = Math.sin(this.shakePhase * 1.13) * amp;
    const oy = Math.sin(this.shakePhase * 1.71 + 1.2) * amp * 0.6;
    const oz = Math.cos(this.shakePhase * 0.97 + 2.4) * amp;

    // Offset camera pose temporarily without mutating cameraController.target (zero pan drift).
    const pos = this.camera.position;
    this.camera.setPosition(pos.x + ox, pos.y + oy, pos.z + oz);
    this.shakenLookTarget.set(
      this.cameraController.target.x + ox * 0.65,
      this.cameraController.target.y + oy * 0.65,
      this.cameraController.target.z + oz * 0.65,
    );
    this.camera.lookAt(this.shakenLookTarget, Vector3.UP);
    this.cameraTrauma = Math.max(0, this.cameraTrauma - dt * 2.6);
  }

  public dispose(): void {
    this.renderer.dispose();
    this.handle.dispose();
  }
}
