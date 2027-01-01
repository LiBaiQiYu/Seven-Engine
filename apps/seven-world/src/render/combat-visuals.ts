import {
  createConeGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import {
  Material,
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type InstancedMeshBatch,
  type MeshHandle,
  type RenderSubmissionItem,
  type TextureHandle,
} from '@ure/renderer-core';
import type { SevenWorldQualityTier } from './quality-config';
import type {
  FluidBuildStage,
  SingularityMotionOverride,
  SingularityMotionTelemetry,
} from './living-singularity/singularity-types';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';
import { buildRingMesh } from './graybox-mesh-builder';
import { ImpactFxPool } from './impact-fx';
import type { IndicatorTextureAtlas } from './indicator-textures';
import {
  TerrainDiscMesh,
  TerrainQuadMesh,
  TerrainRingMesh,
  isTerrainSlopedAt,
} from './terrain-overlay';
import {
  buildArrowBoltMesh,
  buildCrystalPrismMesh,
  buildDireTowerBoltMesh,
  buildRadiantTowerBoltMesh,
  buildSeismicCrestMesh,
  buildShurikenMesh,
  buildSiegeShellMesh,
  buildVoidOrbMesh,
} from './vfx/vfx-atlas';
import { resolveProjectileVfxSpec } from './vfx/vfx-catalog';
import { VoxelRigRenderer } from './voxel-rig';

interface Shockwave {
  active: boolean;
  x: number;
  y: number;
  z: number;
  maxRadius: number;
  elapsed: number;
  duration: number;
  kind: 'wallSlam' | 'aoe' | 'shieldBreak' | 'structure' | 'meleeSlash';
}

interface TetherFx {
  active: boolean;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  elapsed: number;
  duration: number;
}

const MAX_SHOCKWAVES = 20;
const MAX_TETHERS = 6;
const TERRAIN_RING_POOL_SIZE = 48;
const TERRAIN_DISC_POOL_SIZE = 8;
const UNIT_TERRAIN_RING_POOL_SIZE = 48;
const UNIT_TERRAIN_SHADOW_POOL_SIZE = 28;
const RING_RIM_V = 0.86;
const UNIT_RING_RIM_V = 0.82;

function createUnitContactShadowTexture(
  renderer: ForwardRenderer,
  id: string,
  size = 64,
): TextureHandle {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r2 = (dx * dx + dy * dy) * 4;
      const alpha = r2 >= 1 ? 0 : Math.exp(-r2 * 3.1) * (1 - r2) * 0.58;
      const o = (y * size + x) * 4;
      data[o] = 8;
      data[o + 1] = 12;
      data[o + 2] = 18;
      data[o + 3] = Math.round(Math.max(0, Math.min(255, alpha * 255)));
    }
  }
  return renderer.uploadTexture({
    id,
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear',
    magFilter: 'linear',
    generateMipmaps: false,
    data,
  });
}

function colorLin(hex: number, a = 1, lift = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.r *= lift;
  c.g *= lift;
  c.b *= lift;
  c.a = a;
  return c;
}

/**
 * Pure render adapter for M1/M2 combat units (dummies & minions), projectiles,
 * delayed AOEs, shield/stun halos, Tidal Runes, tower aggro beams, and shockwaves.
 */
export class CombatVisualsLayer {
  private readonly voxelRig: VoxelRigRenderer;
  private enigmaMotionOverride: SingularityMotionOverride | null = null;
  private enigmaFluidStage: FluidBuildStage = 5;
  private readonly impactFx: ImpactFxPool;
  private readonly unitRingMesh: MeshHandle;
  private readonly contactShadowMesh: MeshHandle;
  private readonly contactShadowMat: Material;
  private readonly sphereMesh: MeshHandle;
  private readonly radTowerBoltMesh: MeshHandle;
  private readonly direTowerBoltMesh: MeshHandle;
  private readonly siegeShellMesh: MeshHandle;
  private readonly arrowBoltMesh: MeshHandle;
  private readonly shurikenMesh: MeshHandle;
  private readonly crystalPrismMesh: MeshHandle;
  private readonly seismicCrestMesh: MeshHandle;
  private readonly voidOrbMesh: MeshHandle;
  private readonly radTowerBoltMat: Material;
  private readonly direTowerBoltMat: Material;
  private readonly direTowerCoreMat: Material;
  private readonly siegeShellMat: Material;
  private readonly arrowMat: Material;
  private readonly pierceArrowMat: Material;
  private readonly shurikenMat: Material;
  private readonly arcanePrismMat: Material;
  private readonly enchanterPrismMat: Material;
  private readonly seismicCrestMat: Material;
  private readonly voidOrbMat: Material;
  private readonly aoeQuakeMat: Material;
  private readonly aoeFlameMat: Material;
  private readonly aoeFrostMat: Material;
  private readonly aoeAssassinMat: Material;
  private readonly aoeFlareMat: Material;
  private readonly unitMeta = new Map<number, { heroId: string | null; archetypeId: string }>();
  private readonly unitHaloMesh: MeshHandle;
  private readonly terrainRings: TerrainRingMesh[] = [];
  private readonly terrainDiscs: TerrainDiscMesh[] = [];
  private readonly unitTerrainRings: TerrainRingMesh[] = [];
  private readonly unitTerrainShadows: TerrainQuadMesh[] = [];
  private ringCursor = 0;
  private discCursor = 0;
  private unitRingCursor = 0;
  private unitShadowCursor = 0;
  private readonly identity = new Matrix4();

  private readonly unitBaseBlueMat: Material;
  private readonly unitBaseRedMat: Material;
  private readonly projBlueMat: Material;
  private readonly projRedMat: Material;
  private readonly projAutoMat: Material;
  private readonly projMagicMat: Material;
  private readonly projTrueMat: Material;
  private readonly aoeOuterMat: Material;
  private readonly aoeFillMat: Material;
  private readonly runeTelegraphMat: Material;
  private readonly runeActiveMat: Material;
  private readonly runeOrbMat: Material;
  private readonly runeShellMat: Material;
  private readonly runeGlowPoolMat: Material;
  private readonly runeGemMesh: MeshHandle;
  private readonly runeGlowPoolMesh: MeshHandle;
  private readonly waveWallMat: Material;
  private readonly waveAoeMat: Material;
  private readonly waveShieldMat: Material;
  private readonly waveStructMat: Material;
  private readonly zoneDamageMat: Material;
  private readonly zoneHealMat: Material;
  private readonly zoneVoidMat: Material;
  private readonly hoverRingMat: Material;
  private readonly allyHoverRingMat: Material;
  private readonly lockedRingMat: Material;
  private readonly activeSelectRingMat: Material;
  private readonly groupSelectRingMat: Material;
  private readonly previewSelectRingMat: Material;
  private readonly slashMat: Material;
  private readonly tethers: TetherFx[] = [];
  private readonly projCoreMat: Material;
  private lastEventTick = -1;

  private readonly shockwaves: Shockwave[] = [];
  private readonly matPool: Matrix4[] = [];
  private matCursor = 0;
  private readonly scratchQuat = new Quaternion();
  private readonly scratchScale = new Vector3(1, 1, 1);

  public constructor(
    renderer: ForwardRenderer,
    private readonly map: CompiledMap,
    indicators: IndicatorTextureAtlas,
  ) {
    this.voxelRig = new VoxelRigRenderer(renderer);
    this.impactFx = new ImpactFxPool(renderer);
    this.unitRingMesh = renderer.uploadMesh(buildRingMesh('sw.cv.unitFootRing', 0.66, 0.78, 36));
    this.contactShadowMesh = renderer.uploadMesh(
      createPlaneGeometry({ width: 1.65, depth: 1.65, id: 'sw.cv.contactShadow' }),
    );
    this.contactShadowMat = new Material({
      id: 'sw.cv.mat.contactShadow',
      shadingModel: 'unlit',
      baseColor: { r: 1, g: 1, b: 1, a: 0.78 },
      baseColorTexture: createUnitContactShadowTexture(renderer, 'sw.cv.contactShadowTex', 64),
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.sphereMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.45,
        widthSegments: 14,
        heightSegments: 10,
        id: 'sw.m1.proj',
      }),
    );
    this.radTowerBoltMesh = renderer.uploadMesh(buildRadiantTowerBoltMesh('sw.vfx.radTowerBolt'));
    this.direTowerBoltMesh = renderer.uploadMesh(buildDireTowerBoltMesh('sw.vfx.direTowerBolt'));
    this.siegeShellMesh = renderer.uploadMesh(buildSiegeShellMesh('sw.vfx.siegeShell'));
    this.arrowBoltMesh = renderer.uploadMesh(buildArrowBoltMesh('sw.vfx.arrowBolt'));
    this.shurikenMesh = renderer.uploadMesh(buildShurikenMesh('sw.vfx.shuriken'));
    this.crystalPrismMesh = renderer.uploadMesh(buildCrystalPrismMesh('sw.vfx.crystalPrism'));
    this.seismicCrestMesh = renderer.uploadMesh(buildSeismicCrestMesh('sw.vfx.seismicCrest'));
    this.voidOrbMesh = renderer.uploadMesh(buildVoidOrbMesh('sw.vfx.voidOrb'));
    this.radTowerBoltMat = new Material({
      id: 'sw.vfx.mat.radTowerBolt',
      shadingModel: 'pbr',
      baseColor: colorLin(0x7beeff),
      emissiveColor: { r: 0.45, g: 1.95, b: 2.55, a: 1 },
      roughness: 0.16,
      metallic: 0.35,
      castShadow: false,
      receiveShadow: false,
    });
    this.direTowerBoltMat = new Material({
      id: 'sw.vfx.mat.direTowerBolt',
      shadingModel: 'pbr',
      baseColor: colorLin(0x2d2428),
      emissiveColor: { r: 1.85, g: 0.42, b: 0.12, a: 1 },
      roughness: 0.62,
      metallic: 0.18,
      castShadow: false,
      receiveShadow: false,
    });
    this.direTowerCoreMat = new Material({
      id: 'sw.vfx.mat.direTowerCore',
      shadingModel: 'unlit',
      baseColor: { r: 2.85, g: 0.92, b: 0.24, a: 1 },
      castShadow: false,
      receiveShadow: false,
    });
    this.siegeShellMat = new Material({
      id: 'sw.vfx.mat.siegeShell',
      shadingModel: 'pbr',
      baseColor: colorLin(0x3b3532),
      emissiveColor: { r: 1.15, g: 0.38, b: 0.1, a: 1 },
      roughness: 0.42,
      metallic: 0.68,
      castShadow: false,
      receiveShadow: false,
    });
    this.arrowMat = new Material({
      id: 'sw.vfx.mat.arrow',
      shadingModel: 'pbr',
      baseColor: colorLin(0x27d89f),
      emissiveColor: { r: 0.24, g: 1.45, b: 0.85, a: 1 },
      roughness: 0.34,
      metallic: 0.45,
      castShadow: false,
      receiveShadow: false,
    });
    this.pierceArrowMat = new Material({
      id: 'sw.vfx.mat.pierceArrow',
      shadingModel: 'pbr',
      baseColor: colorLin(0x88ffcf),
      emissiveColor: { r: 0.38, g: 2.15, b: 1.25, a: 1 },
      roughness: 0.2,
      metallic: 0.55,
      castShadow: false,
      receiveShadow: false,
    });
    this.shurikenMat = new Material({
      id: 'sw.vfx.mat.shuriken',
      shadingModel: 'pbr',
      baseColor: colorLin(0x341524),
      emissiveColor: { r: 2.35, g: 0.26, b: 0.88, a: 1 },
      roughness: 0.25,
      metallic: 0.82,
      castShadow: false,
      receiveShadow: false,
    });
    this.arcanePrismMat = new Material({
      id: 'sw.vfx.mat.arcanePrism',
      shadingModel: 'pbr',
      baseColor: colorLin(0xc88cff),
      emissiveColor: { r: 1.52, g: 0.46, b: 2.45, a: 1 },
      roughness: 0.18,
      metallic: 0.3,
      castShadow: false,
      receiveShadow: false,
    });
    this.enchanterPrismMat = new Material({
      id: 'sw.vfx.mat.enchanterPrism',
      shadingModel: 'pbr',
      baseColor: colorLin(0x98f5ff),
      emissiveColor: { r: 0.52, g: 1.85, b: 2.25, a: 1 },
      roughness: 0.16,
      metallic: 0.28,
      castShadow: false,
      receiveShadow: false,
    });
    this.seismicCrestMat = new Material({
      id: 'sw.vfx.mat.seismicCrest',
      shadingModel: 'pbr',
      baseColor: colorLin(0x4b779b),
      emissiveColor: { r: 0.36, g: 1.25, b: 2.15, a: 1 },
      roughness: 0.48,
      metallic: 0.35,
      castShadow: false,
      receiveShadow: false,
    });
    this.voidOrbMat = new Material({
      id: 'sw.vfx.mat.voidOrb',
      shadingModel: 'pbr',
      baseColor: colorLin(0x1f1136),
      emissiveColor: { r: 1.05, g: 0.36, b: 2.38, a: 1 },
      roughness: 0.22,
      metallic: 0.62,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeQuakeMat = new Material({
      id: 'sw.vfx.mat.aoeQuake',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf59e0b, 0.32, 1.0),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeFlameMat = new Material({
      id: 'sw.vfx.mat.aoeFlame',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf97316, 0.3, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeFrostMat = new Material({
      id: 'sw.vfx.mat.aoeFrost',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38bdf8, 0.26, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeAssassinMat = new Material({
      id: 'sw.vfx.mat.aoeAssassin',
      shadingModel: 'unlit',
      baseColor: colorLin(0xec4899, 0.3, 1.0),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeFlareMat = new Material({
      id: 'sw.vfx.mat.aoeFlare',
      shadingModel: 'unlit',
      baseColor: colorLin(0x34d399, 0.28, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.unitHaloMesh = renderer.uploadMesh(buildRingMesh('sw.cv.unitSelectRing', 0.81, 0.97, 40));
    for (let i = 0; i < TERRAIN_RING_POOL_SIZE; i++) {
      this.terrainRings.push(new TerrainRingMesh(renderer, map, `sw.m1.terrainRing.${i}`, 80));
    }
    for (let i = 0; i < TERRAIN_DISC_POOL_SIZE; i++) {
      this.terrainDiscs.push(new TerrainDiscMesh(renderer, map, `sw.m1.terrainDisc.${i}`, 48, 8));
    }
    for (let i = 0; i < UNIT_TERRAIN_RING_POOL_SIZE; i++) {
      this.unitTerrainRings.push(
        new TerrainRingMesh(renderer, map, `sw.cv.unitTerrainRing.${i}`, 32),
      );
    }
    for (let i = 0; i < UNIT_TERRAIN_SHADOW_POOL_SIZE; i++) {
      this.unitTerrainShadows.push(
        new TerrainQuadMesh(renderer, map, `sw.cv.unitTerrainShadow.${i}`, 3),
      );
    }
    const topCone = createConeGeometry({ radius: 0.24, height: 0.29, radialSegments: 4 });
    const botCone = createConeGeometry({ radius: 0.24, height: 0.29, radialSegments: 4 });
    const topP = topCone.primitives[0];
    const botP = botCone.primitives[0];
    this.runeGemMesh =
      topP && botP
        ? renderer.uploadMesh(
            mergeMeshes('sw.m2.runeGem', 'sw.m2.runeGem', [
              { primitive: topP, matrix: new Matrix4().makeTranslation(0, 0.145, 0) },
              {
                primitive: botP,
                matrix: new Matrix4().compose(
                  new Vector3(0, -0.145, 0),
                  new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI),
                  new Vector3(1, 1, 1),
                ),
              },
            ]),
          )
        : this.sphereMesh;
    this.runeGlowPoolMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 1.24,
        radiusBottom: 1.24,
        height: 0.04,
        radialSegments: 28,
        id: 'sw.m2.runeGlowPool',
      }),
    );

    this.unitBaseBlueMat = new Material({
      id: 'sw.mat.m1.unitBaseBlue',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38bdf8, 0.78, 1.12),
      baseColorTexture: indicators.unitFootRing,
      uvScale: [1, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.unitBaseRedMat = new Material({
      id: 'sw.mat.m1.unitBaseRed',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf87171, 0.78, 1.12),
      baseColorTexture: indicators.unitFootRing,
      uvScale: [1, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.projBlueMat = new Material({
      id: 'sw.mat.m1.projBlue',
      shadingModel: 'unlit',
      baseColor: colorLin(0x38bdf8),
      castShadow: false,
      receiveShadow: false,
    });
    this.projRedMat = new Material({
      id: 'sw.mat.m1.projRed',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfb7185),
      castShadow: false,
      receiveShadow: false,
    });
    this.projAutoMat = new Material({
      id: 'sw.mat.m1.projAuto',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfde047),
      castShadow: false,
      receiveShadow: false,
    });
    this.projMagicMat = new Material({
      id: 'sw.mat.m3.projMagic',
      shadingModel: 'unlit',
      baseColor: colorLin(0xc084fc),
      castShadow: false,
      receiveShadow: false,
    });
    this.projTrueMat = new Material({
      id: 'sw.mat.m3.projTrue',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf8fafc),
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeOuterMat = new Material({
      id: 'sw.mat.m1.aoeOuter',
      shadingModel: 'unlit',
      baseColor: colorLin(0xd8b4fe, 0.28, 1.0),
      baseColorTexture: indicators.reticleRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.aoeFillMat = new Material({
      id: 'sw.mat.m1.aoeFill',
      shadingModel: 'unlit',
      baseColor: colorLin(0xa855f7, 0.1, 1.0),
      baseColorTexture: indicators.aoeDisc,
      uvScale: [4, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeTelegraphMat = new Material({
      id: 'sw.mat.m2.runeTele',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.32),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeActiveMat = new Material({
      id: 'sw.mat.m2.runeAct',
      shadingModel: 'unlit',
      baseColor: colorLin(0x22d3ee, 0.38, 1.04),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeOrbMat = new Material({
      id: 'sw.mat.m2.runeOrb',
      shadingModel: 'unlit',
      baseColor: colorLin(0xe6ff88),
      castShadow: false,
      receiveShadow: false,
    });
    this.runeShellMat = new Material({
      id: 'sw.mat.m2.runeShell',
      shadingModel: 'unlit',
      baseColor: colorLin(0x4ade80, 0.36),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.runeGlowPoolMat = new Material({
      id: 'sw.mat.m2.runeGlowPool',
      shadingModel: 'unlit',
      baseColor: colorLin(0x1dc4b8, 0.26),
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveWallMat = new Material({
      id: 'sw.mat.m1.waveWall',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf97316, 0.88),
      baseColorTexture: indicators.rangeBand,
      uvScale: [10, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveAoeMat = new Material({
      id: 'sw.mat.m1.waveAoe',
      shadingModel: 'unlit',
      baseColor: colorLin(0xe879f9, 0.82),
      baseColorTexture: indicators.rangeBand,
      uvScale: [10, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveShieldMat = new Material({
      id: 'sw.mat.m1.waveShield',
      shadingModel: 'unlit',
      baseColor: colorLin(0x7dd3fc, 0.85),
      baseColorTexture: indicators.rangeBand,
      uvScale: [10, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.waveStructMat = new Material({
      id: 'sw.mat.m2.waveStruct',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfbbf24, 0.92),
      baseColorTexture: indicators.rangeBand,
      uvScale: [10, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneDamageMat = new Material({
      id: 'sw.mat.m3.zoneDmg',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf472b6, 0.18, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneHealMat = new Material({
      id: 'sw.mat.m3.zoneHeal',
      shadingModel: 'unlit',
      baseColor: colorLin(0x5eead4, 0.18, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.zoneVoidMat = new Material({
      id: 'sw.mat.eni.zoneVoid',
      shadingModel: 'unlit',
      baseColor: colorLin(0x9b7cf8, 0.22, 1.0),
      baseColorTexture: indicators.rangeBand,
      uvScale: [12, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.hoverRingMat = new Material({
      id: 'sw.mat.m3.hoverRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xff4757, 0.96, 1.22),
      baseColorTexture: indicators.selectionRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.allyHoverRingMat = new Material({
      id: 'sw.mat.m3.allyHoverRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0x2dd4bf, 0.92, 1.16),
      baseColorTexture: indicators.selectionRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.lockedRingMat = new Material({
      id: 'sw.mat.m3.lockedRing',
      shadingModel: 'unlit',
      baseColor: colorLin(0xf97316, 0.94, 1.2),
      baseColorTexture: indicators.selectionRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.slashMat = new Material({
      id: 'sw.mat.m4.slash',
      shadingModel: 'unlit',
      baseColor: colorLin(0xe2e8f0, 0.85),
      baseColorTexture: indicators.rangeBand,
      uvScale: [10, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.projCoreMat = new Material({
      id: 'sw.mat.m4.projCore',
      shadingModel: 'unlit',
      baseColor: colorLin(0xffffff),
      castShadow: false,
      receiveShadow: false,
    });
    this.activeSelectRingMat = new Material({
      id: 'sw.mat.sel.active',
      shadingModel: 'unlit',
      baseColor: colorLin(0x34efb0, 0.94, 1.24),
      baseColorTexture: indicators.selectionRing,
      uvScale: [4, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.groupSelectRingMat = new Material({
      id: 'sw.mat.sel.group',
      shadingModel: 'unlit',
      baseColor: colorLin(0x2dd4bf, 0.74, 1.1),
      baseColorTexture: indicators.rangeBand,
      uvScale: [6, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    this.previewSelectRingMat = new Material({
      id: 'sw.mat.sel.preview',
      shadingModel: 'unlit',
      baseColor: colorLin(0xfde047, 0.86, 1.18),
      baseColorTexture: indicators.rangeBand,
      uvScale: [6, 1],
      alphaMode: 'blend',
      blendMode: 'alpha',
      depthWrite: false,
      doubleSided: true,
      castShadow: false,
      receiveShadow: false,
    });
    for (let i = 0; i < MAX_TETHERS; i++) {
      this.tethers.push({
        active: false,
        fromX: 0,
        fromZ: 0,
        toX: 0,
        toZ: 0,
        elapsed: 0,
        duration: 0.24,
      });
    }

    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        maxRadius: 3,
        elapsed: 0,
        duration: 0.45,
        kind: 'aoe',
      });
    }
    for (let i = 0; i < 128; i++) {
      this.matPool.push(new Matrix4());
    }
  }

  public setEnigmaMotionOverride(override: SingularityMotionOverride | null): void {
    this.enigmaMotionOverride = override;
  }

  public setEnigmaFluidStage(stage: FluidBuildStage): void {
    this.enigmaFluidStage = stage;
  }

  public getEnigmaMotionTelemetry(): SingularityMotionTelemetry | null {
    return this.voxelRig.getEnigmaMotionTelemetry();
  }

  public getPrewarmInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.voxelRig.getPrewarmInstancedBatches();
  }

  public getPrewarmBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.voxelRig.getPrewarmBillboardBatches();
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.voxelRig.getActiveInstancedBatches();
  }

  public getBillboardBatches(): readonly InstancedBillboardBatch[] {
    return this.voxelRig.getActiveBillboardBatches();
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const ring = this.terrainRings[0];
    const disc = this.terrainDiscs[0];
    const items: RenderSubmissionItem[] = [
      ...this.voxelRig.getPrewarmItems(),
      ...this.impactFx.getPrewarmItems(this.identity),
      { mesh: this.unitRingMesh, material: this.unitBaseBlueMat, worldMatrix: this.identity },
      { mesh: this.contactShadowMesh, material: this.contactShadowMat, worldMatrix: this.identity },
      { mesh: this.unitHaloMesh, material: this.waveShieldMat, worldMatrix: this.identity },
      { mesh: this.runeGemMesh, material: this.runeActiveMat, worldMatrix: this.identity },
      { mesh: this.runeGlowPoolMesh, material: this.runeGlowPoolMat, worldMatrix: this.identity },
      { mesh: this.sphereMesh, material: this.projBlueMat, worldMatrix: this.identity },
      { mesh: this.radTowerBoltMesh, material: this.radTowerBoltMat, worldMatrix: this.identity },
      { mesh: this.direTowerBoltMesh, material: this.direTowerBoltMat, worldMatrix: this.identity },
      { mesh: this.direTowerBoltMesh, material: this.direTowerCoreMat, worldMatrix: this.identity },
      { mesh: this.siegeShellMesh, material: this.siegeShellMat, worldMatrix: this.identity },
      { mesh: this.arrowBoltMesh, material: this.arrowMat, worldMatrix: this.identity },
      { mesh: this.arrowBoltMesh, material: this.pierceArrowMat, worldMatrix: this.identity },
      { mesh: this.shurikenMesh, material: this.shurikenMat, worldMatrix: this.identity },
      { mesh: this.crystalPrismMesh, material: this.arcanePrismMat, worldMatrix: this.identity },
      { mesh: this.crystalPrismMesh, material: this.enchanterPrismMat, worldMatrix: this.identity },
      { mesh: this.seismicCrestMesh, material: this.seismicCrestMat, worldMatrix: this.identity },
      { mesh: this.voidOrbMesh, material: this.voidOrbMat, worldMatrix: this.identity },
    ];
    if (ring) {
      items.push(
        { mesh: ring.mesh, material: this.aoeOuterMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.aoeQuakeMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.aoeFlameMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.aoeFrostMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.aoeAssassinMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.aoeFlareMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.zoneDamageMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.zoneVoidMat, worldMatrix: this.identity },
        { mesh: ring.mesh, material: this.runeActiveMat, worldMatrix: this.identity },
      );
    }
    if (disc) {
      items.push({ mesh: disc.mesh, material: this.aoeFillMat, worldMatrix: this.identity });
    }
    const unitRing = this.unitTerrainRings[0];
    if (unitRing) {
      items.push(
        { mesh: unitRing.mesh, material: this.unitBaseBlueMat, worldMatrix: this.identity },
        { mesh: unitRing.mesh, material: this.activeSelectRingMat, worldMatrix: this.identity },
      );
    }
    const unitShadow = this.unitTerrainShadows[0];
    if (unitShadow) {
      items.push({
        mesh: unitShadow.mesh,
        material: this.contactShadowMat,
        worldMatrix: this.identity,
      });
    }
    items.push(
      { mesh: this.unitHaloMesh, material: this.activeSelectRingMat, worldMatrix: this.identity },
      { mesh: this.unitHaloMesh, material: this.groupSelectRingMat, worldMatrix: this.identity },
      { mesh: this.unitHaloMesh, material: this.previewSelectRingMat, worldMatrix: this.identity },
    );
    return items;
  }

  public appendSubmissions(
    out: RenderSubmissionItem[],
    snapshot: SimWorldSnapshot,
    alpha: number,
    dt: number,
    hoveredUnitId: number | null = null,
    lockedUnitId: number | null = null,
    hoveredAllyId: number | null = null,
    camTargetX?: number,
    selectedIds?: readonly number[],
    activeUnitId: number | null = null,
    previewIds?: readonly number[],
    camPos?: { readonly x: number; readonly y: number; readonly z: number },
    qualityTier: SevenWorldQualityTier = 'high',
    isInspectMode = false,
  ): void {
    this.matCursor = 0;
    this.ringCursor = 0;
    this.discCursor = 0;
    this.unitRingCursor = 0;
    this.unitShadowCursor = 0;
    this.voxelRig.beginFrame();

    // Tick impact reaction springs (hit-flash, directional flinch & squash/stretch).
    this.impactFx.tick(dt);

    // Build quick lookup for unit positions & hero/archetype metadata before dispatching events.
    const rawUnitPos = new Map<number, { x: number; z: number }>();
    this.unitMeta.clear();
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u) continue;
      rawUnitPos.set(u.id, { x: u.x, z: u.z });
      this.unitMeta.set(u.id, { heroId: u.heroId, archetypeId: u.archetypeId });
    }

    if (snapshot.tick !== this.lastEventTick) {
      this.lastEventTick = snapshot.tick;
      for (let i = 0; i < snapshot.combatEvents.length; i++) {
        const ev = snapshot.combatEvents[i];
        if (!ev) continue;
        if (ev.kind === 'damage' && ev.amount > 0) {
          const srcPos = rawUnitPos.get(ev.sourceId);
          const dx = srcPos ? ev.x - srcPos.x : 0;
          const dz = srcPos ? ev.z - srcPos.z : 1;
          this.impactFx.triggerHit(ev.targetId, dx, dz, ev.amount);
        } else if (ev.kind === 'wallSlam') {
          this.spawnShockwave(ev.x, ev.y + 0.14, ev.z, 3.8, 0.45, 'wallSlam');
        } else if (ev.kind === 'aoeDetonate') {
          this.spawnShockwave(ev.x, ev.y + 0.12, ev.z, ev.radius + 0.8, 0.42, 'aoe');
        } else if (ev.kind === 'shieldBreak') {
          this.spawnShockwave(ev.x, ev.y + 0.35, ev.z, 2.8, 0.35, 'shieldBreak');
        } else if (ev.kind === 'structureDestroyed') {
          this.spawnShockwave(ev.x, ev.y + 0.3, ev.z, 8.8, 0.75, 'structure');
        } else if (ev.kind === 'structureHit' && ev.damage >= 45) {
          this.spawnShockwave(ev.x, ev.y + 0.12, ev.z, 2.2, 0.24, 'wallSlam');
        } else if (ev.kind === 'runeCaptured') {
          this.spawnShockwave(ev.x, ev.y + 0.2, ev.z, 6.2, 0.65, 'shieldBreak');
        } else if (ev.kind === 'dispel' && ev.removedCount > 0) {
          this.spawnShockwave(ev.x, ev.y + 0.28, ev.z, 2.8, 0.4, 'shieldBreak');
        } else if (ev.kind === 'meleeSlash') {
          this.impactFx.spawnSlash(ev.x, ev.y, ev.z, ev.yaw, ev.radius, ev.team, ev.style);
        } else if (ev.kind === 'pullTether') {
          this.spawnTether(ev.fromX, ev.fromZ, ev.toX, ev.toZ);
        } else if (ev.kind === 'maleficePulse') {
          this.spawnShockwave(ev.x, ev.y + 0.22, ev.z, 2.5, 0.36, 'aoe');
        } else if (ev.kind === 'vortexCollapse') {
          this.spawnShockwave(ev.x, ev.y + 0.25, ev.z, 6.2, 0.55, 'aoe');
        }
      }
    }

    // Gentle orbital UV drift for SDF battlefield rings (zero allocation).
    const tSim = snapshot.simTimeSec;
    this.hoverRingMat.uvOffset[0] = (-tSim * 0.45) % 1;
    this.allyHoverRingMat.uvOffset[0] = (tSim * 0.35) % 1;
    this.lockedRingMat.uvOffset[0] = (tSim * 0.25) % 1;
    this.activeSelectRingMat.uvOffset[0] = (tSim * 0.35) % 1;
    this.groupSelectRingMat.uvOffset[0] = (-tSim * 0.2) % 1;
    this.previewSelectRingMat.uvOffset[0] = (tSim * 0.45) % 1;
    this.aoeOuterMat.uvOffset[0] = (-tSim * 0.55) % 1;
    this.runeTelegraphMat.uvOffset[0] = (tSim * 0.14) % 1;
    this.runeActiveMat.uvOffset[0] = (-tSim * 0.18) % 1;
    this.zoneDamageMat.uvOffset[0] = (tSim * 0.16) % 1;
    this.zoneHealMat.uvOffset[0] = (-tSim * 0.12) % 1;
    this.zoneVoidMat.uvOffset[0] = (-tSim * 0.28) % 1;

    // Units (dummies, minions, player halos).
    const unitById = new Map<number, { x: number; y: number; z: number }>();
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam) continue;
      const ov = u.isPlayer ? this.enigmaMotionOverride : null;
      const ux = ov ? ov.x : u.prevX + (u.x - u.prevX) * alpha;
      const uy = ov ? ov.y : u.prevY + (u.y - u.prevY) * alpha;
      const uz = ov ? ov.z : u.prevZ + (u.z - u.prevZ) * alpha;
      unitById.set(u.id, { x: ux, y: uy, z: uz });
      if (camTargetX !== undefined && !u.isPlayer && Math.abs(ux - camTargetX) > 66) {
        continue;
      }
      let dyaw = u.yaw - u.prevYaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const uyaw = ov ? ov.yaw : u.prevYaw + dyaw * alpha;

      const sx = u.isHero
        ? 1.08
        : u.archetypeId === 'minion_siege'
          ? 0.85
          : u.archetypeId === 'minion_ranged'
            ? 0.56
            : 0.64;
      const teamMat = u.team === 'blue' ? this.unitBaseBlueMat : this.unitBaseRedMat;
      const onSlope = isTerrainSlopedAt(this.map, ux, uz, sx * 1.15);

      const shadowScale = u.isHero ? 1.48 : u.archetypeId === 'minion_siege' ? 1.32 : 1.08;
      if (onSlope) {
        const shadowQuad = this.unitTerrainShadows[this.unitShadowCursor];
        if (shadowQuad) {
          this.unitShadowCursor++;
          const halfExt = 0.825 * shadowScale;
          shadowQuad.update(ux, uz, halfExt, halfExt, 0, 0.032, 0.08);
          out.push({
            mesh: shadowQuad.mesh,
            material: this.contactShadowMat,
            worldMatrix: this.identity,
            castShadow: false,
          });
        } else {
          this.scratchQuat.identity();
          this.scratchScale.set(shadowScale, 1, shadowScale);
          const csM = this.allocMatrix().compose(
            { x: ux, y: uy + 0.032, z: uz },
            this.scratchQuat,
            this.scratchScale,
          );
          out.push({
            mesh: this.contactShadowMesh,
            material: this.contactShadowMat,
            worldMatrix: csM,
            castShadow: false,
          });
        }
      } else {
        this.scratchQuat.identity();
        this.scratchScale.set(shadowScale, 1, shadowScale);
        const csM = this.allocMatrix().compose(
          { x: ux, y: uy + 0.032, z: uz },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.contactShadowMesh,
          material: this.contactShadowMat,
          worldMatrix: csM,
          castShadow: false,
        });
      }

      this.submitUnitRing(
        out,
        ux,
        uy,
        uz,
        0.76 * sx,
        0.12 * sx,
        0.052,
        teamMat,
        Math.PI * 0.5 - uyaw,
        onSlope,
        true,
        sx,
      );

      this.voxelRig.appendUnit(
        out,
        u,
        ux,
        uy,
        uz,
        uyaw,
        ov ? ov.simTimeSec : snapshot.simTimeSec,
        dt,
        this.impactFx.getUnitReaction(u.id, uyaw),
        camPos?.x ?? 0,
        camPos?.y ?? 20,
        camPos?.z ?? 20,
        qualityTier,
        isInspectMode,
        ov?.vx,
        ov?.vz,
        ov?.yawRate,
        this.enigmaFluidStage,
      );

      if (lockedUnitId !== null && u.id === lockedUnitId) {
        const lockR = (0.98 + Math.sin(tSim * 7.5) * 0.025) * sx;
        this.submitUnitRing(
          out,
          ux,
          uy,
          uz,
          lockR,
          0.17 * sx,
          0.072,
          this.lockedRingMat,
          tSim * 0.25,
          onSlope,
          false,
          lockR / 0.94,
        );
      }
      if (hoveredUnitId !== null && u.id === hoveredUnitId) {
        this.submitUnitRing(
          out,
          ux,
          uy,
          uz,
          1.04 * sx,
          0.17 * sx,
          0.078,
          this.hoverRingMat,
          -tSim * 0.35,
          onSlope,
          false,
          (1.04 / 0.94) * sx,
        );
      } else if (hoveredAllyId !== null && u.id === hoveredAllyId) {
        this.submitUnitRing(
          out,
          ux,
          uy,
          uz,
          1.04 * sx,
          0.17 * sx,
          0.078,
          this.allyHoverRingMat,
          tSim * 0.3,
          onSlope,
          false,
          (1.04 / 0.94) * sx,
        );
      }

      const isActiveSel = activeUnitId !== null && u.id === activeUnitId;
      const isGroupSel = !isActiveSel && selectedIds !== undefined && selectedIds.includes(u.id);
      const isPreviewSel = previewIds !== undefined && previewIds.includes(u.id);
      if (isActiveSel || isGroupSel || isPreviewSel) {
        const selR = (isActiveSel ? 0.94 : isPreviewSel ? 0.95 : 0.92) * sx;
        const selBand = (isActiveSel ? 0.16 : isPreviewSel ? 0.14 : 0.13) * sx;
        const selLift = isActiveSel ? 0.064 : isPreviewSel ? 0.066 : 0.062;
        this.submitUnitRing(
          out,
          ux,
          uy,
          uz,
          selR,
          selBand,
          selLift,
          isPreviewSel
            ? this.previewSelectRingMat
            : isActiveSel
              ? this.activeSelectRingMat
              : this.groupSelectRingMat,
          isActiveSel ? tSim * 0.24 : 0,
          onSlope,
          false,
          selR / 0.94,
        );
      }

      // Shield & stun indicators are rendered via UnitStatusVfxLayer orbiting 3D atlas sprites (zero extra draws).
    }

    // Tower aggro beams & pull tethers are now rendered via Stage2VfxLayer HDR RibbonBatch.
    // Keep unit rendering, rune gem, shockwaves, and crescent slashes intact.

    // Tidal Rune visual telegraph / active orb (terrain-conforming ring).
    const tr = snapshot.tidalRune;
    if (tr.state !== 'cooldown') {
      const ry = this.map.getHeightAt(tr.x, tr.z);
      this.submitTerrainRing(
        out,
        tr.x,
        tr.z,
        tr.radius,
        0.26,
        0.16,
        tr.state === 'active' ? this.runeActiveMat : this.runeTelegraphMat,
        tSim * 0.05,
      );
      if (tr.state === 'active') {
        const bob = Math.sin(snapshot.simTimeSec * 2.8) * 0.1;
        const poolPulse = 0.94 + Math.sin(snapshot.simTimeSec * 3.4) * 0.1;
        this.scratchQuat.identity();
        this.scratchScale.set(poolPulse, 1, poolPulse);
        const poolM = this.allocMatrix().compose(
          { x: tr.x, y: ry + 0.07, z: tr.z },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.runeGlowPoolMesh,
          material: this.runeGlowPoolMat,
          worldMatrix: poolM,
          castShadow: false,
        });
        this.scratchQuat.fromAxisAngle(Vector3.UP, snapshot.simTimeSec * 1.4);
        this.scratchScale.set(1.05, 1.05, 1.05);
        const gemM = this.allocMatrix().compose(
          { x: tr.x, y: ry + 1.12 + bob, z: tr.z },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.runeGemMesh,
          material: this.runeOrbMat,
          worldMatrix: gemM,
          castShadow: false,
        });
        this.scratchScale.set(1.48, 1.48, 1.48);
        const shellM = this.allocMatrix().compose(
          { x: tr.x, y: ry + 1.12 + bob, z: tr.z },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.runeGemMesh,
          material: this.runeShellMat,
          worldMatrix: shellM,
          castShadow: false,
        });
        if (tr.captureProgress > 0.02) {
          this.submitTerrainRing(
            out,
            tr.x,
            tr.z,
            Math.max(0.2, tr.radius * tr.captureProgress),
            0.22,
            0.15,
            this.runeTelegraphMat,
            -tSim * 0.1,
          );
        }
      }
    }

    // Active projectiles (velocity-aligned stretched streaks + bright core).
    for (let i = 0; i < snapshot.projectiles.length; i++) {
      const p = snapshot.projectiles[i];
      if (!p) continue;
      const px = p.prevX + (p.x - p.prevX) * alpha;
      const pz = p.prevZ + (p.z - p.prevZ) * alpha;
      const vx = p.x - p.prevX;
      const vz = p.z - p.prevZ;
      const hasVel = Math.hypot(vx, vz) > 1e-3;
      const isSiegeShell = p.kind === 'siege-shell';
      const isStructBolt = p.kind === 'structure-bolt';
      const isTowerShot = p.kind === 'tower-shot';
      if (isTowerShot) {
        const yaw = hasVel ? Math.atan2(vx, vz) : 0;
        if (p.team === 'blue') {
          this.scratchQuat.fromEuler(0, yaw, tSim * 6.5 + p.id);
          this.scratchScale.set(1.22, 1.22, 1.38);
          const tm = this.allocMatrix().compose(
            { x: px, y: p.y, z: pz },
            this.scratchQuat,
            this.scratchScale,
          );
          out.push({
            mesh: this.radTowerBoltMesh,
            material: this.radTowerBoltMat,
            worldMatrix: tm,
            castShadow: false,
          });
          this.scratchScale.set(0.55, 0.55, 0.95);
          const cm = this.allocMatrix().compose(
            { x: px, y: p.y, z: pz },
            this.scratchQuat,
            this.scratchScale,
          );
          out.push({
            mesh: this.sphereMesh,
            material: this.projCoreMat,
            worldMatrix: cm,
            castShadow: false,
          });
        } else {
          this.scratchQuat.fromEuler(tSim * 5.2 + p.id, yaw, tSim * 3.8 + p.id);
          this.scratchScale.set(1.26, 1.26, 1.32);
          const tm = this.allocMatrix().compose(
            { x: px, y: p.y, z: pz },
            this.scratchQuat,
            this.scratchScale,
          );
          out.push({
            mesh: this.direTowerBoltMesh,
            material: this.direTowerBoltMat,
            worldMatrix: tm,
            castShadow: false,
          });
          this.scratchScale.set(0.46, 0.46, 0.58);
          const cm = this.allocMatrix().compose(
            { x: px, y: p.y, z: pz },
            this.scratchQuat,
            this.scratchScale,
          );
          out.push({
            mesh: this.sphereMesh,
            material: this.direTowerCoreMat,
            worldMatrix: cm,
            castShadow: false,
          });
        }
        continue;
      }
      if (isSiegeShell) {
        const yaw = hasVel ? Math.atan2(vx, vz) : 0;
        this.scratchQuat.fromEuler(tSim * 7.5 + p.id, yaw, tSim * 2.5);
        this.scratchScale.set(1.05, 1.05, 1.05);
        const sm = this.allocMatrix().compose(
          { x: px, y: p.y, z: pz },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.siegeShellMesh,
          material: this.siegeShellMat,
          worldMatrix: sm,
          castShadow: false,
        });
        continue;
      }
      const meta = this.unitMeta.get(p.sourceId);
      const spec = resolveProjectileVfxSpec(
        p.kind,
        p.team,
        p.damageType,
        p.isAutoAttack,
        p.abilityId,
        meta?.heroId ?? null,
        meta?.archetypeId ?? null,
      );
      if (spec.meshKind !== 'sphere') {
        const yaw = hasVel ? Math.atan2(vx, vz) : 0;
        const scaleMult = p.isAutoAttack ? 0.92 : Math.max(1.0, p.radius * 1.45);
        if (spec.spinMode === 'spin-y') {
          this.scratchQuat.fromAxisAngle(Vector3.UP, tSim * 18.0 + p.id);
          this.scratchScale.set(scaleMult * 1.05, scaleMult * 1.05, scaleMult * 1.05);
        } else if (spec.spinMode === 'roll-z') {
          this.scratchQuat.fromEuler(0, yaw, tSim * 7.2 + p.id);
          this.scratchScale.set(scaleMult, scaleMult, scaleMult * 1.08);
        } else if (spec.spinMode === 'tumble') {
          this.scratchQuat.fromEuler(tSim * 6.5 + p.id, yaw, tSim * 3.0);
          this.scratchScale.set(scaleMult, scaleMult, scaleMult);
        } else {
          this.scratchQuat.fromAxisAngle(Vector3.UP, yaw);
          this.scratchScale.set(
            scaleMult,
            scaleMult,
            scaleMult * (spec.meshKind === 'arrow-bolt' ? 1.18 : 1.0),
          );
        }
        const pmCustom = this.allocMatrix().compose(
          { x: px, y: p.y, z: pz },
          this.scratchQuat,
          this.scratchScale,
        );
        const meshCustom =
          spec.meshKind === 'arrow-bolt'
            ? this.arrowBoltMesh
            : spec.meshKind === 'shuriken'
              ? this.shurikenMesh
              : spec.meshKind === 'crystal-prism'
                ? this.crystalPrismMesh
                : spec.meshKind === 'seismic-crest'
                  ? this.seismicCrestMesh
                  : this.voidOrbMesh;
        const matCustom =
          spec.meshKind === 'arrow-bolt'
            ? p.isAutoAttack
              ? this.arrowMat
              : this.pierceArrowMat
            : spec.meshKind === 'shuriken'
              ? this.shurikenMat
              : spec.meshKind === 'crystal-prism'
                ? meta?.heroId === 'hero_enchanter'
                  ? this.enchanterPrismMat
                  : this.arcanePrismMat
                : spec.meshKind === 'seismic-crest'
                  ? this.seismicCrestMat
                  : this.voidOrbMat;
        out.push({
          mesh: meshCustom,
          material: matCustom,
          worldMatrix: pmCustom,
          castShadow: false,
        });
        continue;
      }
      const sc = p.isAutoAttack ? Math.max(0.36, p.radius * 1.15) : Math.max(0.56, p.radius * 1.7);
      if (hasVel) {
        this.scratchQuat.fromAxisAngle(Vector3.UP, Math.atan2(vx, vz));
        this.scratchScale.set(
          sc * 0.68,
          sc * 0.68,
          sc * (isStructBolt ? 2.15 : p.isAutoAttack ? 1.75 : 2.2),
        );
      } else {
        this.scratchQuat.identity();
        this.scratchScale.set(sc, sc * 0.85, sc);
      }
      const pm = this.allocMatrix().compose(
        { x: px, y: p.y, z: pz },
        this.scratchQuat,
        this.scratchScale,
      );
      const mat = p.isAutoAttack
        ? isStructBolt
          ? p.team === 'blue'
            ? this.projBlueMat
            : this.projRedMat
          : this.projAutoMat
        : p.damageType === 'true'
          ? this.projTrueMat
          : p.damageType === 'magical'
            ? this.projMagicMat
            : p.team === 'blue'
              ? this.projBlueMat
              : this.projRedMat;
      out.push({ mesh: this.sphereMesh, material: mat, worldMatrix: pm, castShadow: false });
      if (!p.isAutoAttack) {
        this.scratchScale.set(sc * 0.42, sc * 0.42, sc * 0.85);
        const coreM = this.allocMatrix().compose(
          { x: px, y: p.y, z: pz },
          this.scratchQuat,
          this.scratchScale,
        );
        out.push({
          mesh: this.sphereMesh,
          material: this.projCoreMat,
          worldMatrix: coreM,
          castShadow: false,
        });
      }
    }

    // Active delayed AOEs (terrain-conforming themed ring + subtle progress veil).
    for (let i = 0; i < snapshot.delayedAoes.length; i++) {
      const a = snapshot.delayedAoes[i];
      if (!a) continue;
      const progress = Math.max(0.05, Math.min(1, 1 - a.remainingSec / Math.max(0.01, a.delaySec)));
      const ringBand = Math.max(0.18, Math.min(0.32, a.radius * 0.045));
      const aoeMat =
        a.abilityId === 'van_e_quake'
          ? this.aoeQuakeMat
          : a.abilityId === 'bru_r_cleave'
            ? this.aoeFlameMat
            : a.abilityId === 'mar_w_flare'
              ? this.aoeFlareMat
              : a.abilityId === 'ass_w_step' || a.abilityId === 'ass_r_execute'
                ? this.aoeAssassinMat
                : this.aoeOuterMat;
      this.submitTerrainRing(
        out,
        a.x,
        a.z,
        Math.max(0.8, a.radius),
        ringBand,
        0.18,
        aoeMat,
        tSim * 0.1,
      );
      this.submitTerrainDisc(
        out,
        a.x,
        a.z,
        Math.max(0.15, a.radius * Math.max(0.08, progress)),
        0.14,
        this.aoeFillMat,
        0,
      );
    }

    // Active persistent ground zones (hero-themed M3 + Enigma Midnight Pulse void zones).
    for (let i = 0; i < snapshot.zones.length; i++) {
      const z = snapshot.zones[i];
      if (!z) continue;
      if (z.visualStyle === 'void' || z.abilityId === 'eni_e_pulse') continue;
      const mat =
        z.abilityId === 'bru_w_maelstrom'
          ? this.aoeFlameMat
          : z.abilityId === 'con_e_frost'
            ? this.aoeFrostMat
            : z.abilityId === 'mar_r_volley'
              ? this.aoeFlareMat
              : z.abilityId === 'ass_e_smoke'
                ? this.aoeAssassinMat
                : z.isHealZone || z.abilityId === 'enc_r_sanctuary'
                  ? this.zoneHealMat
                  : this.zoneDamageMat;
      this.submitTerrainRing(out, z.x, z.z, z.radius, 0.2, 0.15, mat, z.id * 0.67 + tSim * 0.06);
    }

    // Consume legacy tether slots cleanly (HDR energy chains rendered by Stage2VfxLayer).
    for (let i = 0; i < this.tethers.length; i++) {
      const th = this.tethers[i];
      if (th && th.active) {
        th.elapsed += dt;
        if (th.elapsed >= th.duration) th.active = false;
      }
    }

    // 3D voxel impact sparks & sweeping crescent slash blades.
    this.impactFx.appendSubmissions(out, dt);

    // Transient impact shockwaves.
    for (let i = 0; i < this.shockwaves.length; i++) {
      const w = this.shockwaves[i];
      if (!w || !w.active) continue;
      w.elapsed += dt;
      if (w.elapsed >= w.duration) {
        w.active = false;
        continue;
      }
      const t = w.elapsed / w.duration;
      const r = 0.5 + (w.maxRadius - 0.5) * (1 - (1 - t) * (1 - t));
      const mat =
        w.kind === 'wallSlam'
          ? this.waveWallMat
          : w.kind === 'shieldBreak'
            ? this.waveShieldMat
            : w.kind === 'structure'
              ? this.waveStructMat
              : w.kind === 'meleeSlash'
                ? this.slashMat
                : this.waveAoeMat;
      this.submitTerrainRing(
        out,
        w.x,
        w.z,
        r,
        Math.max(0.06, Math.min(0.42, r * 0.09) * (1 - t * 0.72)),
        0.16,
        mat,
        w.elapsed * 1.4,
      );
    }
  }

  private submitUnitRing(
    out: RenderSubmissionItem[],
    ux: number,
    uy: number,
    uz: number,
    radius: number,
    bandWidth: number,
    baseLift: number,
    material: Material,
    angleOffset: number,
    onSlope: boolean,
    isFootRing: boolean,
    flatScale: number,
  ): void {
    if (onSlope) {
      const ring = this.unitTerrainRings[this.unitRingCursor];
      if (ring) {
        this.unitRingCursor++;
        const innerR = Math.max(0.05, radius - bandWidth * UNIT_RING_RIM_V);
        const outerR = radius + bandWidth * (1 - UNIT_RING_RIM_V);
        ring.update(ux, uz, innerR, outerR, baseLift, angleOffset, 0.08);
        out.push({
          mesh: ring.mesh,
          material,
          worldMatrix: this.identity,
          castShadow: false,
        });
        return;
      }
    }
    this.scratchQuat.fromAxisAngle(Vector3.UP, -angleOffset);
    this.scratchScale.set(flatScale, 1, flatScale);
    const m = this.allocMatrix().compose(
      { x: ux, y: uy + baseLift, z: uz },
      this.scratchQuat,
      this.scratchScale,
    );
    out.push({
      mesh: isFootRing ? this.unitRingMesh : this.unitHaloMesh,
      material,
      worldMatrix: m,
      castShadow: false,
    });
  }

  private submitTerrainRing(
    out: RenderSubmissionItem[],
    cx: number,
    cz: number,
    radius: number,
    bandWidth: number,
    baseLift: number,
    material: Material,
    angleOffset = 0,
  ): void {
    const ring = this.terrainRings[this.ringCursor];
    if (!ring) return;
    this.ringCursor++;
    const innerR = Math.max(0.05, radius - bandWidth * RING_RIM_V);
    const outerR = radius + bandWidth * (1 - RING_RIM_V);
    ring.update(cx, cz, innerR, outerR, baseLift, angleOffset);
    out.push({
      mesh: ring.mesh,
      material,
      worldMatrix: this.identity,
      castShadow: false,
    });
  }

  private submitTerrainDisc(
    out: RenderSubmissionItem[],
    cx: number,
    cz: number,
    radius: number,
    baseLift: number,
    material: Material,
    angleOffset = 0,
  ): void {
    const disc = this.terrainDiscs[this.discCursor];
    if (!disc) return;
    this.discCursor++;
    disc.update(cx, cz, radius, baseLift, angleOffset);
    out.push({
      mesh: disc.mesh,
      material,
      worldMatrix: this.identity,
      castShadow: false,
    });
  }

  private spawnTether(fromX: number, fromZ: number, toX: number, toZ: number): void {
    for (let i = 0; i < this.tethers.length; i++) {
      const th = this.tethers[i];
      if (th && !th.active) {
        th.active = true;
        th.fromX = fromX;
        th.fromZ = fromZ;
        th.toX = toX;
        th.toZ = toZ;
        th.elapsed = 0;
        th.duration = 0.24;
        return;
      }
    }
  }

  private spawnShockwave(
    x: number,
    y: number,
    z: number,
    maxRadius: number,
    duration: number,
    kind: Shockwave['kind'],
  ): void {
    for (let i = 0; i < this.shockwaves.length; i++) {
      const w = this.shockwaves[i];
      if (!w) continue;
      if (!w.active) {
        w.active = true;
        w.x = x;
        w.y = y;
        w.z = z;
        w.maxRadius = maxRadius;
        w.elapsed = 0;
        w.duration = duration;
        w.kind = kind;
        return;
      }
    }
  }

  private allocMatrix(): Matrix4 {
    if (this.matCursor >= this.matPool.length) {
      const m = new Matrix4();
      this.matPool.push(m);
      this.matCursor++;
      return m;
    }
    const m = this.matPool[this.matCursor];
    this.matCursor++;
    return m ?? new Matrix4();
  }
}
