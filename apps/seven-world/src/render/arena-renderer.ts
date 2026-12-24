import {
  PerspectiveCamera,
  TopDownCameraController,
  type CameraControllerInput,
} from '@ure/camera';
import { QUALITY_PRESETS, type ViewportMetrics, computeViewportMetrics } from '@ure/core';
import { Color, Matrix4, Quaternion, Ray, Vector3 } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  type MeshHandle,
  type RenderSubmissionItem,
  bakeHdrEnvironment,
  createDirectionalLight,
  createStudioHdr,
} from '@ure/renderer-core';
import { raycastHeightmap } from '@ure/terrain';
import { ARENA_V1_VISTA } from '../data/vista-blueprint';
import type { M0WorldSnapshot } from '../sim/m0-sandbox';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimUnitSnapshot, SimWorldSnapshot } from '../sim/sim-types';
import { AbyssVistaLayer } from './abyss-vista';
import { createArenaBackend, type BackendHandle } from './backend';
import { CombatVisualsLayer } from './combat-visuals';
import { DebugOverlayController, type DebugOverlayMode } from './debug-overlay';
import {
  buildAbyssPiersMesh,
  buildFastTravelGateMeshes,
  buildShopStallMesh,
} from './graybox-props';
import {
  buildBridgeParapetMesh,
  buildBrushVolumeMesh,
  buildGrayboxTerrainMesh,
  buildHeroAvatarMeshes,
  buildMeterGridTexture,
  buildPathLineMesh,
  buildRingMesh,
  buildStructureBodyMesh,
  buildWaterPlaneMesh,
} from './graybox-mesh-builder';

export type CameraViewPreset = 'lol-45' | 'flat-0';

export interface RenderStatsSummary {
  readonly fps: number;
  readonly triangles: number;
  readonly drawCalls: number;
  readonly lines: number;
}

interface StructureRenderEntry {
  readonly id: string;
  readonly mesh: MeshHandle;
  readonly model: Matrix4;
  readonly rangeMesh: MeshHandle | null;
  readonly rangeModel: Matrix4 | null;
  readonly ringBaseMesh: MeshHandle;
  readonly ringBaseModel: Matrix4;
}

const MAX_PATH_SEGMENTS = 64;

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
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
  private readonly structures: StructureRenderEntry[] = [];
  private readonly terrainMesh: MeshHandle;
  private readonly terrainMat: Material;
  private readonly parapetMesh: MeshHandle;
  private readonly parapetMat: Material;
  private readonly piersMesh: MeshHandle;
  private readonly piersMat: Material;
  private readonly vista: AbyssVistaLayer;
  private readonly combatVisuals: CombatVisualsLayer;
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
  private readonly waterMesh: MeshHandle;
  private readonly waterMat: Material;
  private readonly brushMeshes: MeshHandle[] = [];
  private readonly brushMat: Material;
  private readonly heroBodyMesh: MeshHandle;
  private readonly heroArrowMesh: MeshHandle;
  private readonly heroRingMesh: MeshHandle;
  private readonly blueMat: Material;
  private readonly redMat: Material;
  private readonly blueLockedMat: Material;
  private readonly redLockedMat: Material;
  private readonly vulnRingMat: Material;
  private readonly blueRangeMat: Material;
  private readonly redRangeMat: Material;
  private readonly runeRingMesh: MeshHandle;
  private readonly runeModels: Matrix4[] = [];
  private readonly runeMat: Material;
  private readonly fountainRingMesh: MeshHandle;
  private readonly fountainEntries: { model: Matrix4; mat: Material }[] = [];
  private readonly shopStallMesh: MeshHandle;
  private readonly shopRingMesh: MeshHandle;
  private readonly shopStallMat: Material;
  private readonly shopRingMat: Material;
  private readonly shopEntries: { stallModel: Matrix4; ringModel: Matrix4 }[] = [];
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
  private viewport: ViewportMetrics;
  private cameraPreset: CameraViewPreset = 'lol-45';
  private showTowerRanges = true;
  private hoveredUnitId: number | null = null;
  private hoveredStructureId: string | null = null;
  private attackTargetMode = false;
  private readonly orderPingMesh: MeshHandle;
  private readonly orderPingMoveMat: Material;
  private readonly orderPingAttackMat: Material;
  private readonly attackRangeMat: Material;
  private readonly orderPingModel = new Matrix4();
  private readonly attackRangeModel = new Matrix4();
  private orderPingActive = false;
  private orderPingX = 0;
  private orderPingZ = 0;
  private orderPingKind: 'move' | 'attack' = 'move';
  private orderPingElapsed = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fpsValue = 0;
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
    Object.assign(env.clearColor, { r: 0.05, g: 0.08, b: 0.13, a: 1 });
    env.sky.enabled = true;
    Object.assign(env.sky.zenithColor, colorLin(ARENA_V1_VISTA.sky.zenithHex));
    Object.assign(env.sky.horizonColor, colorLin(ARENA_V1_VISTA.sky.horizonHex));
    Object.assign(env.sky.groundColor, colorLin(ARENA_V1_VISTA.sky.groundHex));
    env.sky.intensity = ARENA_V1_VISTA.sky.intensity;
    env.sky.sunDiscSize = 0;
    env.sky.sunHaloIntensity = 0.25;
    Object.assign(env.sun.direction, { x: -0.45, y: 0.82, z: -0.35 });
    Object.assign(env.sun.color, { r: 1, g: 0.96, b: 0.9 });
    env.sun.intensity = 1.7;
    env.sun.castShadow = true;
    env.directionalLights = [
      createDirectionalLight({ x: 0.55, y: 0.45, z: 0.65 }, { r: 0.78, g: 0.86, b: 1, a: 1 }, 0.42),
    ];
    Object.assign(env.ambient.skyColor, { r: 0.58, g: 0.66, b: 0.78 });
    Object.assign(env.ambient.groundColor, { r: 0.22, g: 0.24, b: 0.28 });
    env.ambient.intensity = 0.85;
    env.ambient.iblIntensity = 0.75;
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
    env.shadows.resolution = 2048;
    env.shadows.orthoExtent = 52;
    env.shadows.near = 1;
    env.shadows.far = 220;
    env.shadows.bias = 0.002;
    env.shadows.normalBias = 0.08;
    env.shadows.pcfEnabled = true;
    env.postProcess.enabled = true;
    env.postProcess.toneMapping = 'aces';
    env.postProcess.exposure = 1.05;
    env.postProcess.fxaaEnabled = true;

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

    const gridTex = this.renderer.uploadTexture(buildMeterGridTexture());
    this.terrainMesh = this.renderer.uploadMesh(buildGrayboxTerrainMesh(map));
    this.terrainMat = new Material({
      id: 'sw.mat.terrain',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: gridTex,
      roughness: 0.92,
      metallic: 0,
      receiveShadow: true,
      castShadow: false,
    });
    this.parapetMesh = this.renderer.uploadMesh(buildBridgeParapetMesh(map.blueprint));
    this.parapetMat = new Material({
      id: 'sw.mat.parapet',
      shadingModel: 'pbr',
      baseColor: colorLin(0x525d6d),
      roughness: 0.85,
      metallic: 0.05,
      castShadow: true,
      receiveShadow: true,
    });
    this.piersMesh = this.renderer.uploadMesh(
      buildAbyssPiersMesh(map.blueprint, ARENA_V1_VISTA.pierDepth),
    );
    this.piersMat = new Material({
      id: 'sw.mat.piers',
      shadingModel: 'pbr',
      baseColor: colorLin(0x2a3342),
      roughness: 0.92,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: true,
    });
    this.vista = new AbyssVistaLayer(this.renderer, ARENA_V1_VISTA);
    this.combatVisuals = new CombatVisualsLayer(this.renderer);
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
    this.waterMesh = this.renderer.uploadMesh(buildWaterPlaneMesh(map.blueprint));
    this.waterMat = new Material({
      id: 'sw.mat.water',
      shadingModel: 'pbr',
      baseColor: colorLin(0x2a7699, 0.54),
      roughness: 0.18,
      metallic: 0.05,
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      castShadow: false,
      receiveShadow: true,
    });
    this.brushMat = new Material({
      id: 'sw.mat.brush',
      shadingModel: 'pbr',
      baseColor: colorLin(0x2c8a4b, 0.36),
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
    this.blueLockedMat = new Material({
      id: 'sw.mat.blue.locked',
      shadingModel: 'pbr',
      baseColor: colorLin(0x4b6a9c),
      roughness: 0.72,
      metallic: 0.05,
    });
    this.redLockedMat = new Material({
      id: 'sw.mat.red.locked',
      shadingModel: 'pbr',
      baseColor: colorLin(0x9c5252),
      roughness: 0.72,
      metallic: 0.05,
    });
    this.vulnRingMat = new Material({
      id: 'sw.mat.vuln',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfacc15, 0.85),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.blueRangeMat = new Material({
      id: 'sw.mat.range.blue',
      shadingModel: 'unlit',
      baseColor: colorLin(0x60a5fa, 0.34),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.redRangeMat = new Material({
      id: 'sw.mat.range.red',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf87171, 0.34),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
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

    for (const s of map.blueprint.structures) {
      const y = map.getHeightAt(s.x, s.z);
      const mesh = this.renderer.uploadMesh(buildStructureBodyMesh(s.kind, s.radius, s.height));
      const rangeMesh =
        s.attackRange > 0
          ? this.renderer.uploadMesh(
              buildRingMesh(`sw.range.${s.id}`, s.attackRange - 0.16, s.attackRange, 64),
            )
          : null;
      const ringBaseMesh = this.renderer.uploadMesh(
        buildRingMesh(`sw.base.${s.id}`, s.radius + 0.18, s.radius + 0.52, 32),
      );
      this.structures.push({
        id: s.id,
        mesh,
        model: new Matrix4().makeTranslation(s.x, y, s.z),
        rangeMesh,
        rangeModel: rangeMesh ? new Matrix4().makeTranslation(s.x, y + 0.08, s.z) : null,
        ringBaseMesh,
        ringBaseModel: new Matrix4().makeTranslation(s.x, y + 0.09, s.z),
      });
    }

    this.runeRingMesh = this.renderer.uploadMesh(buildRingMesh('sw.rune.ring', 3.7, 4.0, 48));
    for (const a of map.blueprint.objectiveAnchors) {
      this.runeModels.push(
        new Matrix4().makeTranslation(a.x, map.getHeightAt(a.x, a.z) + 0.08, a.z),
      );
    }
    this.fountainRingMesh = this.renderer.uploadMesh(buildRingMesh('sw.fountain', 4.55, 5.0, 48));
    for (const sp of map.blueprint.spawnZones) {
      this.fountainEntries.push({
        model: new Matrix4().makeTranslation(sp.x, map.getHeightAt(sp.x, sp.z) + 0.09, sp.z),
        mat: sp.team === 'blue' ? this.blueRangeMat : this.redRangeMat,
      });
    }
    this.shopStallMesh = this.renderer.uploadMesh(buildShopStallMesh());
    this.shopRingMesh = this.renderer.uploadMesh(buildRingMesh('sw.shop.ring', 9.9, 10.5, 56));
    this.shopStallMat = new Material({
      id: 'sw.mat.shop.stall',
      shadingModel: 'pbr',
      baseColor: colorLin(0xd97706),
      roughness: 0.62,
      metallic: 0.22,
      castShadow: true,
      receiveShadow: true,
    });
    this.shopRingMat = new Material({
      id: 'sw.mat.shop.ring',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.58),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    for (const sz of map.blueprint.shopZones) {
      const sy = map.getHeightAt(sz.x, sz.z);
      const stY = map.getHeightAt(sz.stallX, sz.stallZ);
      this.shopEntries.push({
        stallModel: new Matrix4().makeTranslation(sz.stallX, stY, sz.stallZ),
        ringModel: new Matrix4().makeTranslation(sz.x, sy + 0.08, sz.z),
      });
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
      baseColor: colorLin(0x38bdf8, 0.9),
      castShadow: false,
      receiveShadow: false,
    });
    this.pingMesh = this.renderer.uploadMesh(buildRingMesh('sw.ping', 0.45, 0.72, 24));
    this.pingMat = new Material({
      id: 'sw.mat.ping',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38bdf8, 0.9),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.orderPingMesh = this.renderer.uploadMesh(buildRingMesh('sw.orderPing', 0.72, 0.96, 28));
    this.orderPingMoveMat = new Material({
      id: 'sw.mat.orderPingMove',
      shadingModel: 'unlit',
      baseColor: colorLin(0x4ade80, 0.92),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.orderPingAttackMat = new Material({
      id: 'sw.mat.orderPingAttack',
      shadingModel: 'unlit',
      baseColor: colorLin(0xff3b30, 0.96),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.attackRangeMat = new Material({
      id: 'sw.mat.attackRangeRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xef4444, 0.7),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });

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

  public static async create(
    canvas: HTMLCanvasElement,
    map: CompiledMap,
    forceWebGL2: boolean,
  ): Promise<ArenaRenderer> {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const handle = await createArenaBackend(
      canvas,
      Math.round(w * dpr),
      Math.round(h * dpr),
      forceWebGL2,
    );
    return new ArenaRenderer(handle, map, w, h);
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

  public getCameraPreset(): CameraViewPreset {
    return this.cameraPreset;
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

  public pickGround(screenX: number, screenY: number): { x: number; z: number } | null {
    const vp = {
      logicalWidth: Math.max(1, window.innerWidth),
      logicalHeight: Math.max(1, window.innerHeight),
    };
    this.camera.screenToRay(screenX, screenY, vp, this.scratchRay);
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

  public setHoveredTarget(unitId: number | null, structureId: string | null): void {
    this.hoveredUnitId = unitId;
    this.hoveredStructureId = structureId;
  }

  public setAttackTargetMode(active: boolean): void {
    this.attackTargetMode = active;
  }

  public spawnOrderPing(x: number, z: number, kind: 'move' | 'attack'): void {
    this.orderPingActive = true;
    this.orderPingX = x;
    this.orderPingZ = z;
    this.orderPingKind = kind;
    this.orderPingElapsed = 0;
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

    const vp = {
      logicalWidth: Math.max(1, window.innerWidth),
      logicalHeight: Math.max(1, window.innerHeight),
    };
    this.camera.screenToRay(screenX, screenY, vp, this.scratchRay);
    const ro = this.scratchRay.origin;
    const rd = this.scratchRay.direction;

    let best: SimUnitSnapshot | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam || u.id === excludeId) continue;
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
    const vp = {
      logicalWidth: Math.max(1, window.innerWidth),
      logicalHeight: Math.max(1, window.innerHeight),
    };
    this.camera.screenToRay(screenX, screenY, vp, this.scratchRay);
    const ro = this.scratchRay.origin;
    const rd = this.scratchRay.direction;

    let bestId: string | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < structures.length; i++) {
      const st = structures[i];
      if (!st || !st.alive || !st.vulnerable || st.def.team === activeTeam) continue;
      const baseY = Math.abs(st.def.x) >= 92 ? 2.4 : 0;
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
    this.renderer.environment.shadows.target.copy(this.cameraController.target);
    this.overlay.update(snapshot.visionVersion, snapshot.navVersion);

    const subs = this.submissions;
    subs.length = 0;
    subs.push({
      mesh: this.terrainMesh,
      material: this.terrainMat,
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
      mesh: this.piersMesh,
      material: this.piersMat,
      worldMatrix: this.identity,
      castShadow: false,
    });
    this.vista.appendSubmissions(subs);

    const waterM = new Matrix4().makeTranslation(0, this.map.blueprint.waterLevel, 0);
    subs.push({
      mesh: this.waterMesh,
      material: this.waterMat,
      worldMatrix: waterM,
      castShadow: false,
    });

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

    for (const bm of this.brushMeshes) {
      subs.push({
        mesh: bm,
        material: this.brushMat,
        worldMatrix: this.identity,
        castShadow: false,
      });
    }
    for (const rm of this.runeModels) {
      subs.push({
        mesh: this.runeRingMesh,
        material: this.runeMat,
        worldMatrix: rm,
        castShadow: false,
      });
    }
    for (const fe of this.fountainEntries) {
      subs.push({
        mesh: this.fountainRingMesh,
        material: fe.mat,
        worldMatrix: fe.model,
        castShadow: false,
      });
    }
    for (const se of this.shopEntries) {
      subs.push({
        mesh: this.shopStallMesh,
        material: this.shopStallMat,
        worldMatrix: se.stallModel,
        castShadow: true,
      });
      subs.push({
        mesh: this.shopRingMesh,
        material: this.shopRingMat,
        worldMatrix: se.ringModel,
        castShadow: false,
      });
    }

    for (let i = 0; i < snapshot.structures.length; i++) {
      const st = snapshot.structures[i];
      const entry = this.structures[i];
      if (!st || !entry || !st.alive) continue;
      const bodyMat =
        st.def.team === 'blue'
          ? st.vulnerable
            ? this.blueMat
            : this.blueLockedMat
          : st.vulnerable
            ? this.redMat
            : this.redLockedMat;
      subs.push({
        mesh: entry.mesh,
        material: bodyMat,
        worldMatrix: entry.model,
        castShadow: true,
      });
      if (st.vulnerable) {
        const isHoveredStruct = this.hoveredStructureId === st.def.id;
        subs.push({
          mesh: entry.ringBaseMesh,
          material: isHoveredStruct ? this.redRangeMat : this.vulnRingMat,
          worldMatrix: entry.ringBaseModel,
          castShadow: false,
        });
      }
      if (this.showTowerRanges && entry.rangeMesh && entry.rangeModel) {
        const rangeMat = st.def.team === 'blue' ? this.blueRangeMat : this.redRangeMat;
        subs.push({
          mesh: entry.rangeMesh,
          material: rangeMat,
          worldMatrix: entry.rangeModel,
          castShadow: false,
        });
      }
    }

    if ('units' in snapshot) {
      this.combatVisuals.appendSubmissions(
        subs,
        snapshot,
        alpha,
        dt,
        this.hoveredUnitId,
        snapshot.playerAttackTargetId,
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
      if (this.attackTargetMode) {
        const atkR = Math.max(1.5, snapshot.playerStats.attackRange);
        this.attackRangeModel.compose(
          { x: hx, y: hy + 0.14, z: hz },
          new Quaternion(),
          new Vector3(atkR, 1, atkR),
        );
        subs.push({
          mesh: this.orderPingMesh,
          material: this.attackRangeMat,
          worldMatrix: this.attackRangeModel,
          castShadow: false,
        });
      }
    }

    if (this.orderPingActive) {
      this.orderPingElapsed += dt;
      if (this.orderPingElapsed >= 0.42) {
        this.orderPingActive = false;
      } else {
        const t = this.orderPingElapsed / 0.42;
        const sc = 0.5 + (1 - (1 - t) * (1 - t)) * 1.45;
        const py = this.map.getHeightAt(this.orderPingX, this.orderPingZ) + 0.13;
        this.orderPingModel.compose(
          { x: this.orderPingX, y: py, z: this.orderPingZ },
          new Quaternion(),
          new Vector3(sc, 1, sc),
        );
        subs.push({
          mesh: this.orderPingMesh,
          material:
            this.orderPingKind === 'attack' ? this.orderPingAttackMat : this.orderPingMoveMat,
          worldMatrix: this.orderPingModel,
          castShadow: false,
        });
      }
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
      const ty = this.map.getHeightAt(h.targetX, h.targetZ) + 0.1;
      this.pingModel.makeTranslation(h.targetX, ty, h.targetZ);
      subs.push({
        mesh: this.pingMesh,
        material: this.pingMat,
        worldMatrix: this.pingModel,
        castShadow: false,
      });
    }

    const frameStats = this.renderer.renderFrame(
      this.camera.getViewSnapshot(),
      this.viewport,
      subs,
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

  public dispose(): void {
    this.renderer.dispose();
    this.handle.dispose();
  }
}
