import {
  Mesh,
  MeshPrimitive,
  createBoxGeometry,
  createCylinderGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
  createSphereGeometry,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, SeededRandom, Vector3 } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type InstancedMeshBatch,
  type ProceduralMaterialPreset,
} from '@ure/renderer-core';
import type { WaterFlowSample } from '@ure/water';
import type { CompiledMap } from '../sim/map-compiler';
import {
  buildDireCharredTreeMesh,
  buildDireCrimsonTreeMesh,
  buildDireDarkShrubMesh,
  buildDireThornBushMesh,
  createDireBotanicalCardPbr,
} from './env-assets/dire-vegetation-library';
import type { BorderBannerAnchor, BorderBrazierAnchor } from './env-assets/road-border-system';
import {
  buildFernGroundcoverMesh,
  buildLargeShrubMesh,
  buildMediumForestConiferMesh,
  buildMediumShrubMesh,
  buildSmallCliffAccentTreeMesh,
  buildTallCanopyOakMesh,
  createBotanicalLeafCardPbr,
} from './env-assets/vegetation-asset-library';
import { Stage1PbrTextureCache, type UploadedPbrTextureSet } from './stage1-pbr-cache';

/** Sculpted flat-bottomed multi-faceted river boulder cluster replacing spheres along shorelines. */
function buildRiverbankBoulderMesh(id: string): Mesh {
  const p = (m: Mesh) => {
    const prim = m.primitives[0];
    if (!prim) throw new Error(`Missing prim in ${m.id}`);
    return prim;
  };
  return mergeMeshes(id, id, [
    {
      primitive: p(
        createCylinderGeometry({
          radiusTop: 0.56,
          radiusBottom: 0.88,
          height: 0.62,
          radialSegments: 7,
        }),
      ),
      matrix: new Matrix4().compose(
        { x: 0, y: 0.16, z: 0 },
        new Quaternion().fromEuler(0.08, 0.35, -0.06),
        { x: 1.24, y: 0.88, z: 0.96 },
      ),
    },
    {
      primitive: p(
        createCylinderGeometry({
          radiusTop: 0.34,
          radiusBottom: 0.58,
          height: 0.44,
          radialSegments: 6,
        }),
      ),
      matrix: new Matrix4().compose(
        { x: 0.62, y: 0.08, z: 0.24 },
        new Quaternion().fromEuler(-0.08, 1.4, 0.1),
        { x: 1.05, y: 0.82, z: 0.88 },
      ),
    },
    {
      primitive: p(
        createCylinderGeometry({
          radiusTop: 0.26,
          radiusBottom: 0.42,
          height: 0.3,
          radialSegments: 6,
        }),
      ),
      matrix: new Matrix4().compose(
        { x: -0.52, y: 0.04, z: -0.22 },
        new Quaternion().fromEuler(0.12, -0.75, 0.08),
        { x: 0.98, y: 0.78, z: 0.92 },
      ),
    },
  ]);
}

function findRimZ(
  map: CompiledMap,
  x: number,
  side: -1 | 1,
  zMin: number,
  zMax: number,
): number | null {
  for (let z = zMin; z <= zMax; z += 0.35) {
    if (!map.isWalkable(x, side * z)) return z;
  }
  return null;
}

export interface BorderPropAnchors {
  readonly braziers: readonly BorderBrazierAnchor[];
  readonly banners: readonly BorderBannerAnchor[];
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

export interface BrazierAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly phase: number;
}

interface DriftLeaf {
  x: number;
  z: number;
  readonly phase: number;
  readonly speed: number;
  yaw: number;
  readonly scale: number;
}

interface DragonflyAnchor {
  readonly cx: number;
  readonly cz: number;
  readonly radius: number;
  readonly phase: number;
  readonly height: number;
}

/**
 * Dual-biome environmental props layer inspired by Dota 2 Radiant vs Dire riverbanks:
 * - Radiant side (`x < -12`): lush swaying pine & oak trees, emerald shrubs, sandstone braziers, blue banners
 * - Dire side (`x > +12`): twisted leafless charred dead trees, bright crimson shrubs, iron braziers, red banners
 * - Riverbanks: floating lotus lily pads, golden-brown cattails & mossy wet boulders
 *
 * Strictly placed outside walkable corridors (`!map.isWalkable` or safe cliff/bank offsets) with zero sim coupling.
 */
export class Stage1BiomePropsLayer {
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly flameBatch: InstancedMeshBatch;
  private readonly flameAnchors: BrazierAnchor[] = [];
  private readonly flameData: Float32Array;
  private readonly coreFlameBatch: InstancedMeshBatch;
  private readonly coreFlameData: Float32Array;
  private readonly leafBatch: InstancedMeshBatch;
  private readonly leafData: Float32Array;
  private readonly leaves: DriftLeaf[] = [];
  private readonly dragonflyBatch: InstancedMeshBatch;
  private readonly dragonflyData: Float32Array;
  private readonly dragonflyShadowBatch: InstancedMeshBatch;
  private readonly dragonflyShadowData: Float32Array;
  private readonly dragonflies: DragonflyAnchor[] = [];
  private readonly waterLevel: number;
  private readonly flowSample: WaterFlowSample = { vx: 0, vz: 0, speed: 0, relief: 0.5 };
  private lastSimTime = 0;
  private flameVersion = 1;

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    pbrCache?: Stage1PbrTextureCache,
    borderAnchors?: BorderPropAnchors,
    canyonRockTex?: UploadedPbrTextureSet,
    direRockTex?: UploadedPbrTextureSet,
  ) {
    const cache = pbrCache ?? new Stage1PbrTextureCache(renderer);
    const bp = map.blueprint;
    this.waterLevel = bp.waterLevel;
    const rng = new SeededRandom(0xd07a2026);

    // 1. P2 sculpted angular tree & shrub asset suite (zero sphere canopies!)
    const tallOak = buildTallCanopyOakMesh('sw.bio.tallOak');
    const conifer = buildMediumForestConiferMesh('sw.bio.conifer');
    const cliffAccent = buildSmallCliffAccentTreeMesh('sw.bio.cliffAccent');
    const direCrimson = buildDireCrimsonTreeMesh('sw.bio.direCrimson');
    const direCharred = buildDireCharredTreeMesh('sw.bio.direCharred');

    const pineTrunkMesh = renderer.uploadMesh(conifer.trunk);
    const pineCanopyMesh = renderer.uploadMesh(conifer.canopy);
    const oakTrunkMesh = renderer.uploadMesh(tallOak.trunk);
    const oakCanopyMesh = renderer.uploadMesh(tallOak.canopy);
    const accentTrunkMesh = renderer.uploadMesh(cliffAccent.trunk);
    const accentCanopyMesh = renderer.uploadMesh(cliffAccent.canopy);
    const direCrimsonTrunkMesh = renderer.uploadMesh(direCrimson.trunk);
    const direCrimsonCanopyMesh = renderer.uploadMesh(direCrimson.canopy);
    const direCharredTrunkMesh = renderer.uploadMesh(direCharred.trunk);
    const direCharredCanopyMesh = renderer.uploadMesh(direCharred.canopy);
    const direDarkShrubMesh = renderer.uploadMesh(buildDireDarkShrubMesh('sw.bio.direDarkShrub'));
    const direThornBushMesh = renderer.uploadMesh(buildDireThornBushMesh('sw.bio.direThornBush'));

    const requirePrim = (mesh: ReturnType<typeof createBoxGeometry>) => {
      const p = mesh.primitives[0];
      if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
      return p;
    };

    const largeShrubMesh = renderer.uploadMesh(buildLargeShrubMesh('sw.bio.largeShrub'));
    const mediumShrubMesh = renderer.uploadMesh(buildMediumShrubMesh('sw.bio.mediumShrub'));
    const fernMesh = renderer.uploadMesh(buildFernGroundcoverMesh('sw.bio.fern'));

    const rockMesh = renderer.uploadMesh(buildRiverbankBoulderMesh('sw.bio.riverBoulder'));
    const lilyPadMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 0.44,
        radiusBottom: 0.44,
        height: 0.022,
        radialSegments: 14,
        thetaStart: 0.28,
        thetaLength: Math.PI * 1.82,
        id: 'sw.bio.lily',
      }),
    );
    const cattailMesh = renderer.uploadMesh(
      mergeMeshes('sw.bio.cattail', 'sw.bio.cattail', [
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.025,
              radiusBottom: 0.032,
              height: 1.5,
              radialSegments: 6,
            }),
          ),
          matrix: new Matrix4().makeTranslation(0, 0.75, 0),
        },
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.068,
              radiusBottom: 0.068,
              height: 0.32,
              radialSegments: 8,
            }),
          ),
          matrix: new Matrix4().makeTranslation(0, 1.24, 0),
        },
      ]),
    );

    const brazierMesh = renderer.uploadMesh(
      mergeMeshes('sw.bio.brazier', 'sw.bio.brazier', [
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.76, height: 0.32, depth: 0.76 })),
          matrix: new Matrix4().makeTranslation(0, 0.16, 0),
        },
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.24,
              radiusBottom: 0.32,
              height: 1.05,
              radialSegments: 8,
            }),
          ),
          matrix: new Matrix4().makeTranslation(0, 0.82, 0),
        },
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.44,
              radiusBottom: 0.24,
              height: 0.28,
              radialSegments: 8,
            }),
          ),
          matrix: new Matrix4().makeTranslation(0, 1.48, 0),
        },
      ]),
    );

    const bannerMesh = renderer.uploadMesh(
      mergeMeshes('sw.bio.banner', 'sw.bio.banner', [
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.08, height: 3.1, depth: 0.08 })),
          matrix: new Matrix4().makeTranslation(0, 1.55, 0),
        },
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.9, height: 0.08, depth: 0.08 })),
          matrix: new Matrix4().makeTranslation(0, 2.95, 0),
        },
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.76, height: 1.45, depth: 0.04 })),
          matrix: new Matrix4().makeTranslation(0, 2.2, 0),
        },
      ]),
    );

    const flameMesh = renderer.uploadMesh(
      createSphereGeometry({
        radius: 0.28,
        widthSegments: 8,
        heightSegments: 6,
        id: 'sw.bio.flame',
      }),
    );

    // Upload @ure/renderer-core procedural PBR texture sets (ADR-0135)
    const uploadPbr = (id: string, preset: ProceduralMaterialPreset, size = 256) =>
      cache.getOrUpload(id, preset, size);
    const woodTex = uploadPbr('sw.bio.wood', 'weathered-wood');
    const deadwoodTex = uploadPbr('sw.bio.deadwood', 'charred-deadwood-bark');
    const limestoneTex = uploadPbr('sw.bio.limestone', 'carved-sanctuary-limestone');
    const basaltTex = uploadPbr('sw.bio.basalt', 'fractured-basalt-paver');
    const shaleTex = uploadPbr('sw.bio.shale', 'ashen-shale-ground');
    const direCrimsonLeaf = createDireBotanicalCardPbr(
      renderer,
      'sw.dire.crimsonLeaf',
      'dire-crimson-canopy',
      256,
    );
    const direDarkShrubLeaf = createDireBotanicalCardPbr(
      renderer,
      'sw.dire.darkShrubLeaf',
      'dire-dark-shrub',
      256,
    );
    const oliveOakLeaf = createBotanicalLeafCardPbr(renderer, 'sw.p2.leafOak', 'olive-oak', 256);
    const alpinePineLeaf = createBotanicalLeafCardPbr(
      renderer,
      'sw.p2.leafPine',
      'alpine-pine',
      256,
    );
    const oliveShrubLeaf = createBotanicalLeafCardPbr(
      renderer,
      'sw.p2.leafShrub',
      'olive-shrub',
      256,
    );
    const fernLeaf = createBotanicalLeafCardPbr(renderer, 'sw.p2.leafFern', 'fern-frond', 256);

    // Materials (matte organic roughness 0.84-0.92, alpha-cutout leaf cards with wind & SSS)
    const radBarkMat = new Material({
      id: 'sw.bio.mat.radBark',
      shadingModel: 'pbr',
      baseColor: colorLin(0x7c6f5e),
      baseColorTexture: woodTex.albedo,
      normalTexture: woodTex.normal,
      normalScale: 1.15,
      metallicRoughnessTexture: woodTex.mr,
      roughness: 0.94,
      metallic: 0,
    });
    const radPineMat = new Material({
      id: 'sw.bio.mat.radPine',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: alpinePineLeaf.albedo,
      normalTexture: alpinePineLeaf.normal,
      normalScale: 1.0,
      metallicRoughnessTexture: alpinePineLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.86,
      metallic: 0,
      subsurface: { strength: 0.45, color: colorLin(0x7c9638), power: 3.2, distortion: 0.4 },
      foliageWind: {
        trunkStrength: 0.09,
        branchStrength: 0.11,
        flutterStrength: 0.08,
        treeHeight: 7.0,
        phaseOffset: 0,
      },
    });
    const radOakMat = new Material({
      id: 'sw.bio.mat.radOak',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: oliveOakLeaf.albedo,
      normalTexture: oliveOakLeaf.normal,
      normalScale: 1.0,
      metallicRoughnessTexture: oliveOakLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.86,
      metallic: 0,
      subsurface: { strength: 0.45, color: colorLin(0x7c9638), power: 3.2, distortion: 0.4 },
      foliageWind: {
        trunkStrength: 0.09,
        branchStrength: 0.11,
        flutterStrength: 0.08,
        treeHeight: 7.0,
        phaseOffset: 0,
      },
    });
    const direBarkMat = new Material({
      id: 'sw.bio.mat.direBark',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: deadwoodTex.albedo,
      normalTexture: deadwoodTex.normal,
      normalScale: 1.2,
      metallicRoughnessTexture: deadwoodTex.mr,
      roughness: 0.94,
      metallic: 0.02,
    });
    const radShrubMat = new Material({
      id: 'sw.bio.mat.radShrub',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: oliveShrubLeaf.albedo,
      normalTexture: oliveShrubLeaf.normal,
      normalScale: 0.95,
      metallicRoughnessTexture: oliveShrubLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.86,
      metallic: 0,
      subsurface: { strength: 0.45, color: colorLin(0x7c9638), power: 3.2, distortion: 0.4 },
      foliageWind: {
        trunkStrength: 0.02,
        branchStrength: 0.04,
        flutterStrength: 0.05,
        treeHeight: 1.5,
        phaseOffset: 0.7,
      },
    });
    const radFernMat = new Material({
      id: 'sw.bio.mat.radFern',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: fernLeaf.albedo,
      normalTexture: fernLeaf.normal,
      normalScale: 0.9,
      metallicRoughnessTexture: fernLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.86,
      metallic: 0,
      castShadow: false,
      subsurface: { strength: 0.45, color: colorLin(0x7c9638), power: 3.2, distortion: 0.4 },
      foliageWind: {
        trunkStrength: 0.02,
        branchStrength: 0.04,
        flutterStrength: 0.05,
        treeHeight: 1.5,
        phaseOffset: 0.7,
      },
    });
    const direCrimsonCanopyMat = new Material({
      id: 'sw.bio.mat.direCrimsonCanopy',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: direCrimsonLeaf.albedo,
      normalTexture: direCrimsonLeaf.normal,
      normalScale: 1.05,
      metallicRoughnessTexture: direCrimsonLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.86,
      metallic: 0,
      castShadow: false,
      subsurface: { strength: 0.42, color: colorLin(0xa8402a), power: 3.1, distortion: 0.38 },
      foliageWind: {
        trunkStrength: 0.08,
        branchStrength: 0.1,
        flutterStrength: 0.08,
        treeHeight: 6.4,
        phaseOffset: 2.1,
      },
    });
    const direCharredCanopyMat = new Material({
      id: 'sw.bio.mat.direCharredCanopy',
      shadingModel: 'pbr',
      baseColor: colorLin(0xb88c7c),
      baseColorTexture: direCrimsonLeaf.albedo,
      normalTexture: direCrimsonLeaf.normal,
      normalScale: 1.0,
      metallicRoughnessTexture: direCrimsonLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.88,
      metallic: 0,
      castShadow: false,
    });
    const direDarkShrubMat = new Material({
      id: 'sw.bio.mat.direDarkShrub',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: direDarkShrubLeaf.albedo,
      normalTexture: direDarkShrubLeaf.normal,
      normalScale: 1.0,
      metallicRoughnessTexture: direDarkShrubLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.88,
      metallic: 0,
      castShadow: false,
      foliageWind: {
        trunkStrength: 0.02,
        branchStrength: 0.04,
        flutterStrength: 0.05,
        treeHeight: 1.3,
        phaseOffset: 1.4,
      },
    });
    const direThornBushMat = new Material({
      id: 'sw.bio.mat.direThornBush',
      shadingModel: 'pbr',
      baseColor: colorLin(0xaa8a94),
      baseColorTexture: direDarkShrubLeaf.albedo,
      normalTexture: direDarkShrubLeaf.normal,
      normalScale: 1.05,
      metallicRoughnessTexture: direDarkShrubLeaf.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.42,
      doubleSided: true,
      roughness: 0.9,
      metallic: 0,
      castShadow: false,
    });
    const boulderTex = canyonRockTex ?? direRockTex ?? shaleTex;
    const rockMat = new Material({
      id: 'sw.bio.mat.rock',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: boulderTex.albedo,
      normalTexture: boulderTex.normal,
      normalScale: 1.2,
      metallicRoughnessTexture: boulderTex.mr,
      roughness: 0.84,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: true,
    });
    const lilyMat = new Material({
      id: 'sw.bio.mat.lily',
      shadingModel: 'pbr',
      baseColor: colorLin(0x264423),
      roughness: 0.64,
      metallic: 0,
    });
    const cattailMat = new Material({
      id: 'sw.bio.mat.cattail',
      shadingModel: 'pbr',
      baseColor: colorLin(0x6e4a27),
      roughness: 0.85,
      metallic: 0,
    });
    const radBrazierMat = new Material({
      id: 'sw.bio.mat.radBrazier',
      shadingModel: 'pbr',
      baseColor: colorLin(0xc2bcb0),
      baseColorTexture: limestoneTex.albedo,
      normalTexture: limestoneTex.normal,
      normalScale: 1.15,
      metallicRoughnessTexture: limestoneTex.mr,
      roughness: 0.84,
      metallic: 0.06,
    });
    const direBrazierMat = new Material({
      id: 'sw.bio.mat.direBrazier',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: basaltTex.albedo,
      normalTexture: basaltTex.normal,
      normalScale: 1.15,
      metallicRoughnessTexture: basaltTex.mr,
      roughness: 0.8,
      metallic: 0.12,
    });
    const blueBannerMat = new Material({
      id: 'sw.bio.mat.blueBanner',
      shadingModel: 'pbr',
      baseColor: colorLin(0x315c74),
      roughness: 0.9,
      metallic: 0.03,
    });
    const redBannerMat = new Material({
      id: 'sw.bio.mat.redBanner',
      shadingModel: 'pbr',
      baseColor: colorLin(0x7d231e),
      roughness: 0.9,
      metallic: 0.03,
    });
    const flameOuterMat = new Material({
      id: 'sw.bio.mat.flameOuter',
      shadingModel: 'unlit',
      baseColor: colorLin(0xff8c24),
      castShadow: false,
      receiveShadow: false,
    });
    const flameCoreMat = new Material({
      id: 'sw.bio.mat.flameCore',
      shadingModel: 'unlit',
      baseColor: colorLin(0xffe066),
      castShadow: false,
      receiveShadow: false,
    });

    // Helper: push packed TRS buffers cleanly
    const makeBatch = (
      id: string,
      mesh: ReturnType<ForwardRenderer['uploadMesh']>,
      material: Material,
      transforms: readonly {
        x: number;
        y: number;
        z: number;
        yaw: number;
        sx: number;
        sy: number;
        sz: number;
        tintHex?: number;
      }[],
      castShadow = true,
    ): InstancedMeshBatch | null => {
      if (transforms.length === 0) return null;
      const data = new Float32Array(transforms.length * MESH_INSTANCE_FLOATS);
      for (let i = 0; i < transforms.length; i++) {
        const t = transforms[i];
        if (!t) continue;
        packMeshInstanceTRS(
          data,
          i,
          { x: t.x, y: t.y, z: t.z },
          t.yaw,
          t.sx,
          t.sy,
          t.sz,
          t.tintHex !== undefined ? colorLin(t.tintHex) : undefined,
        );
      }
      return {
        id,
        mesh,
        material,
        instanceData: data,
        instanceCount: transforms.length,
        castShadow,
        version: 1,
      };
    };

    type T = {
      x: number;
      y: number;
      z: number;
      yaw: number;
      sx: number;
      sy: number;
      sz: number;
      tintHex?: number;
    };

    const radPines: T[] = [];
    const radOaks: T[] = [];
    const radAccents: T[] = [];
    const direCrimsonTrees: T[] = [];
    const direCharredTrees: T[] = [];
    const radLargeShrubs: T[] = [];
    const radMediumShrubs: T[] = [];
    const radFerns: T[] = [];
    const direDarkShrubs: T[] = [];
    const direThornBushes: T[] = [];
    const radRocks: T[] = [];
    const direRocks: T[] = [];
    const lilies: T[] = [];
    const cattails: T[] = [];
    const radBraziers: T[] = [];
    const direBraziers: T[] = [];
    const blueBanners: T[] = [];
    const redBanners: T[] = [];

    // 2. Asymmetric multi-height botanical groves separated by intentional open parapet vistas.
    //    Enforces rimZ + 1.45m clearance for trees and rimZ + 0.85m for shrubs (zero parapet clipping).
    const radGroves: readonly [number, number, number][] = [
      [-136, -18.5, 4],
      [-120, 19.2, 4],
      [-104, -18.8, 3],
      [-80, 18.0, 3],
      [-62, -18.8, 4],
      [-40, 18.4, 3],
      [-23, -19.2, 3],
      [-25, 19.5, 3],
    ];
    for (const [gx, gz, count] of radGroves) {
      const side = Math.sign(gz) < 0 ? -1 : 1;
      for (let i = 0; i < count; i++) {
        const jx = gx + (rng.nextFloat() - 0.5) * 11.5;
        const rim = findRimZ(map, jx, side, Math.abs(jx) >= 92 ? 11.0 : 8.0, 18.5) ?? 15.0;
        const jz = side * Math.max(rim + 1.45, Math.abs(gz) + (rng.nextFloat() - 0.5) * 3.6);
        if (map.isWalkable(jx, jz)) continue;
        const y = map.getHeightAt(jx, jz);
        if (y < -4.2) continue;
        const sc = 0.82 + rng.nextFloat() * 0.44;
        const yaw = rng.nextFloat() * Math.PI * 2;
        const roll = rng.nextFloat();
        if (roll < 0.46) {
          radPines.push({ x: jx, y: y - 0.12, z: jz, yaw, sx: sc, sy: sc * 1.06, sz: sc });
        } else if (roll < 0.82) {
          radOaks.push({ x: jx, y: y - 0.12, z: jz, yaw, sx: sc, sy: sc, sz: sc });
        } else {
          radAccents.push({
            x: jx,
            y: y - 0.14,
            z: jz,
            yaw: jz < 0 ? 0.3 : -2.6,
            sx: sc,
            sy: sc,
            sz: sc,
          });
        }
        // Understory shrub & fern cluster hugging tree trunks (outside parapet line!)
        const sx = jx + (rng.nextFloat() - 0.5) * 3.0;
        const sRim = findRimZ(map, sx, side, Math.abs(sx) >= 92 ? 11.0 : 8.0, 18.5) ?? rim;
        const sz = side * Math.max(sRim + 0.85, Math.abs(jz) - 1.2 - rng.nextFloat() * 1.2);
        if (!map.isWalkable(sx, sz)) {
          const sy = map.getHeightAt(sx, sz);
          if (sy >= -3.2) {
            if (rng.nextFloat() < 0.55) {
              radLargeShrubs.push({
                x: sx,
                y: sy - 0.1,
                z: sz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.78 + rng.nextFloat() * 0.44,
                sy: 0.72 + rng.nextFloat() * 0.38,
                sz: 0.78 + rng.nextFloat() * 0.44,
                tintHex: rng.nextFloat() > 0.5 ? 0xd9dec8 : 0xbec9a8,
              });
            } else {
              radMediumShrubs.push({
                x: sx,
                y: sy - 0.1,
                z: sz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.82 + rng.nextFloat() * 0.4,
                sy: 0.76 + rng.nextFloat() * 0.34,
                sz: 0.82 + rng.nextFloat() * 0.4,
              });
            }
            if (rng.nextFloat() < 0.68) {
              const fx = sx + (rng.nextFloat() - 0.5) * 1.8;
              const fz = sz + side * (0.2 + rng.nextFloat() * 0.5);
              if (!map.isWalkable(fx, fz)) {
                const fy = map.getHeightAt(fx, fz);
                if (fy >= -2.6) {
                  radFerns.push({
                    x: fx,
                    y: fy - 0.08,
                    z: fz,
                    yaw: rng.nextFloat() * Math.PI * 2,
                    sx: 0.92 + rng.nextFloat() * 0.42,
                    sy: 0.86 + rng.nextFloat() * 0.36,
                    sz: 0.92 + rng.nextFloat() * 0.42,
                    tintHex: rng.nextFloat() > 0.5 ? 0xd2dcbe : 0xbbc9a0,
                  });
                }
              }
            }
          }
        }
      }
    }
    // Solitary cliff-leaning accent trees framing open rock escarpments (clear of parapets)
    for (const [ax, az, ayaw] of [
      [-92, 16.8, -2.1],
      [-51, 17.8, -1.7],
      [-72, -17.2, 1.5],
      [-128, 17.4, -2.4],
      [-146.8, -6.5, -0.3],
      [-146.8, 6.2, 0.3],
    ] as const) {
      if (map.isWalkable(ax, az)) continue;
      const ay = map.getHeightAt(ax, az);
      if (ay < -4.2) continue;
      const sc = 0.88 + rng.nextFloat() * 0.32;
      radAccents.push({ x: ax, y: ay - 0.14, z: az, yaw: ayaw, sx: sc, sy: sc, sz: sc });
    }
    // Dire rim charred deadwood & crimson canopy groves hugging the cliff brow along lane + base
    const direGroves: readonly [number, number, number][] = [
      [24, -15.5, 3],
      [38, 15.5, 3],
      [52, -15.5, 3],
      [66, 15.5, 3],
      [84, -15.0, 2],
      [104, -16.8, 3],
      [124, 16.8, 3],
    ];
    for (const [gx, gz, count] of direGroves) {
      const side = Math.sign(gz) < 0 ? -1 : 1;
      for (let i = 0; i < count; i++) {
        const jx = gx + (rng.nextFloat() - 0.5) * 9.5;
        const rim = findRimZ(map, jx, side, Math.abs(jx) >= 92 ? 11.0 : 8.0, 18.5) ?? 15.0;
        const jz = side * (rim + 1.25 + rng.nextFloat() * 1.1);
        if (map.isWalkable(jx, jz)) continue;
        const y = map.getHeightAt(jx, jz);
        if (y < -6.8) continue;
        const deckY = map.getHeightAt(jx, side * Math.max(4.0, rim - 0.8));
        const treeY = Math.max(y - 0.15, deckY - 1.8);
        const sc = 0.88 + rng.nextFloat() * 0.42;
        const yaw = rng.nextFloat() * Math.PI * 2;
        if (i % 2 === 0) {
          direCrimsonTrees.push({
            x: jx,
            y: treeY,
            z: jz,
            yaw,
            sx: sc,
            sy: sc * (0.94 + rng.nextFloat() * 0.16),
            sz: sc,
            tintHex: rng.nextFloat() < 0.5 ? 0xf2e4df : 0xdcb4aa,
          });
        } else {
          direCharredTrees.push({
            x: jx,
            y: treeY,
            z: jz,
            yaw,
            sx: sc,
            sy: sc * (0.98 + rng.nextFloat() * 0.14),
            sz: sc,
            tintHex: rng.nextFloat() < 0.5 ? 0xd2b8aa : 0xaa8e84,
          });
        }
        // Understory Dark Shrubs & thorny brambles tucked beside Dire roots (zero parapet overlap)
        const sx = jx + (rng.nextFloat() - 0.5) * 2.6;
        const sRim = findRimZ(map, sx, side, Math.abs(sx) >= 92 ? 11.0 : 8.0, 18.5) ?? rim;
        const sz = side * (sRim + 0.65 + rng.nextFloat() * 0.75);
        if (!map.isWalkable(sx, sz)) {
          const sy = map.getHeightAt(sx, sz);
          if (sy >= -4.8) {
            const sDeckY = map.getHeightAt(sx, side * Math.max(4.0, sRim - 0.8));
            const entry: T = {
              x: sx,
              y: Math.max(sy - 0.08, sDeckY - 0.9),
              z: sz,
              yaw: rng.nextFloat() * Math.PI * 2,
              sx: 0.95 + rng.nextFloat() * 0.4,
              sy: 0.95 + rng.nextFloat() * 0.38,
              sz: 0.95 + rng.nextFloat() * 0.4,
              tintHex: rng.nextFloat() < 0.5 ? 0xffffff : 0xdab8be,
            };
            if (rng.nextFloat() < 0.55) direDarkShrubs.push(entry);
            else direThornBushes.push(entry);
          }
        }
      }
    }

    // 3. Natural riverbank boulder shorelines (strictly outside brush polygons, runes & ramps).
    for (const side of [-1, 1] as const) {
      // Varied-size sculpted boulders breaking straight river-wall transitions
      const shorelineBoulders: readonly [number, number, number][] = [
        [-4.5, side * 14.3, 0.92],
        [-4.4, side * 15.8, 0.68],
        [-8.4, side * 16.4, 0.84],
        [-10.6, side * 17.1, 0.72],
        [-13.8, side * 17.2, 0.95],
        [-16.2, side * 16.1, 0.88],
        [-11.8, side * 6.9, 0.76],
        [-14.6, side * 7.1, 0.68],
        [4.5, side * 14.3, 0.9],
        [4.4, side * 15.8, 0.66],
        [8.4, side * 16.4, 0.82],
        [10.6, side * 17.1, 0.72],
        [13.8, side * 17.2, 0.94],
        [16.2, side * 16.1, 0.86],
        [11.8, side * 6.9, 0.74],
        [14.6, side * 7.1, 0.66],
      ];
      for (const [bx, bz, bs] of shorelineBoulders) {
        if (map.getBrushAt(bx, bz) !== null) continue;
        if (Math.hypot(bx, bz - side * 12) <= 4.2) continue;
        if (Math.abs(bx) > 10.2 && Math.abs(bz) > 8.6 && Math.abs(bz) < 15.2) continue;
        const by = map.getHeightAt(bx, bz);
        if (by < bp.waterLevel - 0.85 || by > bp.waterLevel + 1.0) continue;
        const entry: T = {
          x: bx,
          y: by - 0.14,
          z: bz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: bs * (0.95 + rng.nextFloat() * 0.35),
          sy: bs * (0.72 + rng.nextFloat() * 0.28),
          sz: bs * (0.9 + rng.nextFloat() * 0.32),
          tintHex: bx < 0 ? 0xa6aea4 : 0x646a74,
        };
        if (bx < 0) radRocks.push(entry);
        else direRocks.push(entry);
      }

      // Clustered V-notched lotus lily pads nestled in calm outer coves (|x| in [4.2, 9.5])
      const alcoves: readonly [number, number][] = [
        [-8.4, side * 14.2],
        [-5.1, side * 14.4],
        [-4.5, side * 12.6],
        [4.8, side * 14.3],
        [8.4, side * 14.1],
        [4.4, side * 12.6],
      ];
      for (const [ax, az] of alcoves) {
        const count = 3 + (rng.nextFloat() > 0.45 ? 1 : 0);
        for (let k = 0; k < count; k++) {
          const lx = ax + (rng.nextFloat() - 0.5) * 1.6;
          const lz = az + (rng.nextFloat() - 0.5) * 1.3;
          if (Math.hypot(lx, lz - side * 12) <= 4.0) continue;
          const s = 0.62 + rng.nextFloat() * 0.54;
          lilies.push({
            x: lx,
            y: bp.waterLevel + 0.025,
            z: lz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: s,
            sy: 1,
            sz: s,
          });
        }
      }

      // Small natural cattail clusters tucked beside bridge abutments (|x| in [8.4, 10.1], |z| in [6.6, 7.6])
      for (const cx of [-9.2, 9.2]) {
        for (let k = 0; k < 3; k++) {
          const ox = (rng.nextFloat() - 0.5) * 1.1;
          const oz = (rng.nextFloat() - 0.5) * 0.65;
          cattails.push({
            x: cx + ox,
            y: bp.waterLevel - 0.45,
            z: side * 7.1 + oz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 1,
            sy: 0.8 + rng.nextFloat() * 0.42,
            sz: 1,
          });
        }
      }
    }

    // 4. Braziers & banners seated strictly on `RoadBorderSystem` pilaster anchors (zero floating props!)
    if (borderAnchors) {
      for (let i = 0; i < borderAnchors.braziers.length; i++) {
        const b = borderAnchors.braziers[i];
        if (!b) continue;
        if (b.team === 'blue') {
          radBraziers.push({ x: b.x, y: b.y, z: b.z, yaw: 0, sx: 0.92, sy: 0.88, sz: 0.92 });
        } else {
          direBraziers.push({ x: b.x, y: b.y, z: b.z, yaw: 0, sx: 0.92, sy: 0.88, sz: 0.92 });
        }
        this.flameAnchors.push({ x: b.x, y: b.y + 1.54, z: b.z, phase: i * 1.7 + 0.4 });
      }
      for (const bn of borderAnchors.banners) {
        if (bn.team === 'blue') {
          blueBanners.push({ x: bn.x, y: bn.y, z: bn.z, yaw: bn.yaw, sx: 1, sy: 1, sz: 1 });
        } else {
          redBanners.push({ x: bn.x, y: bn.y, z: bn.z, yaw: bn.yaw, sx: 1, sy: 1, sz: 1 });
        }
      }
    }

    const maybePush = (b: InstancedMeshBatch | null): void => {
      if (b) this.batches.push(b);
    };
    maybePush(makeBatch('sw.bio.pineTrunk', pineTrunkMesh, radBarkMat, radPines));
    maybePush(makeBatch('sw.bio.pineCanopy', pineCanopyMesh, radPineMat, radPines, false));
    maybePush(makeBatch('sw.bio.oakTrunk', oakTrunkMesh, radBarkMat, radOaks));
    maybePush(makeBatch('sw.bio.oakCanopy', oakCanopyMesh, radOakMat, radOaks, false));
    maybePush(makeBatch('sw.bio.accentTrunk', accentTrunkMesh, radBarkMat, radAccents, false));
    maybePush(makeBatch('sw.bio.accentCanopy', accentCanopyMesh, radOakMat, radAccents, false));
    maybePush(
      makeBatch('sw.bio.direCrimsonTrunk', direCrimsonTrunkMesh, direBarkMat, direCrimsonTrees),
    );
    maybePush(
      makeBatch(
        'sw.bio.direCrimsonCanopy',
        direCrimsonCanopyMesh,
        direCrimsonCanopyMat,
        direCrimsonTrees,
        false,
      ),
    );
    maybePush(
      makeBatch(
        'sw.bio.direCharredTrunk',
        direCharredTrunkMesh,
        direBarkMat,
        direCharredTrees,
        false,
      ),
    );
    maybePush(
      makeBatch(
        'sw.bio.direCharredCanopy',
        direCharredCanopyMesh,
        direCharredCanopyMat,
        direCharredTrees,
        false,
      ),
    );
    maybePush(
      makeBatch('sw.bio.radLargeShrubs', largeShrubMesh, radShrubMat, radLargeShrubs, false),
    );
    maybePush(
      makeBatch('sw.bio.radMediumShrubs', mediumShrubMesh, radShrubMat, radMediumShrubs, false),
    );
    maybePush(makeBatch('sw.bio.radFerns', fernMesh, radFernMat, radFerns, false));
    maybePush(
      makeBatch(
        'sw.bio.direDarkShrubs',
        direDarkShrubMesh,
        direDarkShrubMat,
        direDarkShrubs,
        false,
      ),
    );
    maybePush(
      makeBatch(
        'sw.bio.direThornBushes',
        direThornBushMesh,
        direThornBushMat,
        direThornBushes,
        false,
      ),
    );
    maybePush(makeBatch('sw.bio.rocks', rockMesh, rockMat, [...radRocks, ...direRocks], false));
    maybePush(makeBatch('sw.bio.lilies', lilyPadMesh, lilyMat, lilies, false));
    maybePush(makeBatch('sw.bio.cattails', cattailMesh, cattailMat, cattails, false));
    maybePush(makeBatch('sw.bio.radBraziers', brazierMesh, radBrazierMat, radBraziers, false));
    maybePush(makeBatch('sw.bio.direBraziers', brazierMesh, direBrazierMat, direBraziers, false));
    maybePush(makeBatch('sw.bio.blueBanners', bannerMesh, blueBannerMat, blueBanners, false));
    maybePush(makeBatch('sw.bio.redBanners', bannerMesh, redBannerMat, redBanners, false));

    this.flameData = new Float32Array(this.flameAnchors.length * MESH_INSTANCE_FLOATS);
    this.coreFlameData = new Float32Array(this.flameAnchors.length * MESH_INSTANCE_FLOATS);
    this.flameBatch = {
      id: 'sw.bio.flameOuter',
      mesh: flameMesh,
      material: flameOuterMat,
      instanceData: this.flameData,
      instanceCount: this.flameAnchors.length,
      castShadow: false,
      version: 1,
    };
    this.coreFlameBatch = {
      id: 'sw.bio.flameCore',
      mesh: flameMesh,
      material: flameCoreMat,
      instanceData: this.coreFlameData,
      instanceCount: this.flameAnchors.length,
      castShadow: false,
      version: 1,
    };

    // 6. Close-up riverbank ruins: chunky weathered stone pedestals, stair blocks & mossy fallen logs.
    const pillarMesh = renderer.uploadMesh(
      mergeMeshes('sw.bio.pillar', 'sw.bio.pillar', [
        {
          primitive: requirePrim(createBoxGeometry({ width: 1.05, height: 0.56, depth: 1.05 })),
          matrix: new Matrix4().makeTranslation(0, 0.28, 0),
        },
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.94, height: 0.62, depth: 0.94 })),
          matrix: new Matrix4().makeTranslation(0.04, 0.87, -0.03),
        },
        {
          primitive: requirePrim(createBoxGeometry({ width: 1.08, height: 0.34, depth: 1.08 })),
          matrix: new Matrix4().makeTranslation(-0.02, 1.35, 0.02),
        },
      ]),
    );
    // Wide 5-step multi-slab weathered stone river staircase dipping bottom 2 steps below waterLevel.
    const stairParts: { primitive: ReturnType<typeof requirePrim>; matrix: Matrix4 }[] = [];
    for (let step = 0; step < 5; step++) {
      const yTop = step * 0.24 - 0.14;
      const zBack = -step * 0.56;
      const slabs = step % 2 === 0 ? 4 : 3;
      const totalW = 3.7 - step * 0.08;
      const slabW = totalW / slabs;
      for (let b = 0; b < slabs; b++) {
        const jitterX = (Math.sin(step * 5.7 + b * 13.1) - 0.0) * 0.035;
        const jitterY = Math.cos(step * 3.3 + b * 7.9) * 0.018;
        const jitterYaw = Math.sin(step * 9.1 + b * 4.3) * 0.035;
        const bx = -totalW * 0.5 + slabW * (b + 0.5) + jitterX;
        const box = createBoxGeometry({
          width: slabW - 0.05,
          height: 0.3,
          depth: 0.64,
        });
        stairParts.push({
          primitive: requirePrim(box),
          matrix: new Matrix4().compose(
            new Vector3(bx, yTop + jitterY, zBack),
            new Quaternion().fromAxisAngle(Vector3.UP, jitterYaw),
            new Vector3(1, 1, 1),
          ),
        });
      }
    }
    const stairMesh = renderer.uploadMesh(
      mergeMeshes('sw.bio.riverStair', 'sw.bio.riverStair', stairParts),
    );
    const logSideMesh = renderer.uploadMesh(
      mergeMeshes('sw.bio.logSide', 'sw.bio.logSide', [
        {
          primitive: requirePrim(
            createCylinderGeometry({
              radiusTop: 0.25,
              radiusBottom: 0.33,
              height: 3.1,
              radialSegments: 8,
            }),
          ),
          matrix: new Matrix4().compose(
            Vector3.ZERO,
            new Quaternion().fromAxisAngle(new Vector3(0, 0, 1), Math.PI * 0.48),
            new Vector3(1, 1, 1),
          ),
        },
      ]),
    );
    // Slender tapered lanceolate willow-leaf blade matching reference river surface drift.
    const leafVerts = createInterleavedVertexBuffer(
      [0, 0.0, 0.24, -0.068, 0.008, 0.03, 0, 0.012, -0.24, 0.068, 0.008, 0.03],
      [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      [0.5, 1, 0, 0.5, 0.5, 0, 1, 0.5],
    );
    const leafMesh = renderer.uploadMesh(
      new Mesh('sw.bio.leaf', 'sw.bio.leaf', [
        new MeshPrimitive({
          id: 'sw.bio.leaf:0',
          vertices: leafVerts,
          indices: createIndexArray([0, 3, 2, 0, 2, 1], leafVerts.vertexCount),
        }),
      ]),
    );
    const dragonflyMesh = renderer.uploadMesh(
      mergeMeshes('sw.bio.dragonfly', 'sw.bio.dragonfly', [
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.032, height: 0.026, depth: 0.3 })),
          matrix: new Matrix4(),
        },
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.34, height: 0.01, depth: 0.045 })),
          matrix: new Matrix4().compose(
            new Vector3(0, 0.015, 0.045),
            new Quaternion().fromAxisAngle(Vector3.UP, 0.18),
            new Vector3(1, 1, 1),
          ),
        },
        {
          primitive: requirePrim(createBoxGeometry({ width: 0.28, height: 0.01, depth: 0.042 })),
          matrix: new Matrix4().compose(
            new Vector3(0, 0.012, -0.02),
            new Quaternion().fromAxisAngle(Vector3.UP, -0.18),
            new Vector3(1, 1, 1),
          ),
        },
      ]),
    );
    const dragonflyShadowMesh = renderer.uploadMesh(
      createCylinderGeometry({
        radiusTop: 0.2,
        radiusBottom: 0.2,
        height: 0.015,
        radialSegments: 10,
        id: 'sw.bio.dragonflyShadow',
      }),
    );

    const radStoneMat = new Material({
      id: 'sw.bio.mat.radStone',
      shadingModel: 'pbr',
      baseColor: colorLin(0x868c80),
      baseColorTexture: limestoneTex.albedo,
      normalTexture: limestoneTex.normal,
      normalScale: 1.15,
      metallicRoughnessTexture: limestoneTex.mr,
      roughness: 0.88,
      metallic: 0.03,
    });
    const direStoneMat = new Material({
      id: 'sw.bio.mat.direStone',
      shadingModel: 'pbr',
      baseColor: colorLin(0x686e74),
      baseColorTexture: shaleTex.albedo,
      normalTexture: shaleTex.normal,
      normalScale: 1.2,
      metallicRoughnessTexture: shaleTex.mr,
      roughness: 0.89,
      metallic: 0.05,
    });
    const logMat = new Material({
      id: 'sw.bio.mat.log',
      shadingModel: 'pbr',
      baseColor: colorLin(0xa8927c),
      baseColorTexture: woodTex.albedo,
      normalTexture: woodTex.normal,
      normalScale: 1.1,
      metallicRoughnessTexture: woodTex.mr,
      roughness: 0.94,
      metallic: 0,
    });
    const leafMat = new Material({
      id: 'sw.bio.mat.leaf',
      shadingModel: 'pbr',
      baseColor: colorLin(0xd49b2f),
      roughness: 0.62,
      metallic: 0,
      castShadow: false,
    });
    const dragonflyMat = new Material({
      id: 'sw.bio.mat.dragonfly',
      shadingModel: 'unlit',
      baseColor: colorLin(0xc8dfe2),
      castShadow: false,
      receiveShadow: false,
    });
    const dragonflyShadowMat = new Material({
      id: 'sw.bio.mat.dragonflyShadow',
      shadingModel: 'unlit',
      baseColor: colorLin(0x0b1616, 0.38),
      alphaMode: 'blend',
      depthWrite: false,
      castShadow: false,
      receiveShadow: false,
    });

    const radPillars: T[] = [];
    const direPillars: T[] = [];
    const radStairs: T[] = [];
    const direStairs: T[] = [];
    const fallenLogs: T[] = [];

    for (const side of [-1, 1]) {
      // Flanking stair pillars strictly outside tactical river brush polygons (x=±5.2, ±8.3, z=±15.5)
      for (const [px, pz] of [
        [-8.3, side * 15.5],
        [-5.2, side * 15.5],
      ] as const) {
        radPillars.push({
          x: px,
          y: bp.waterLevel - 0.16,
          z: pz,
          yaw: side * 0.12,
          sx: 0.92,
          sy: 0.98,
          sz: 0.92,
        });
      }
      for (const [px, pz] of [
        [8.3, side * 15.5],
        [5.2, side * 15.5],
      ] as const) {
        direPillars.push({
          x: px,
          y: bp.waterLevel - 0.16,
          z: pz,
          yaw: -side * 0.14,
          sx: 0.92,
          sy: 0.96,
          sz: 0.92,
        });
      }
      const stairYaw = side > 0 ? Math.PI : 0;
      radStairs.push({
        x: -7.2,
        y: bp.waterLevel - 0.16,
        z: side * 14.3,
        yaw: stairYaw,
        sx: 1,
        sy: 1,
        sz: 1,
      });
      direStairs.push({
        x: 7.2,
        y: bp.waterLevel - 0.16,
        z: side * 14.3,
        yaw: stairYaw,
        sx: 1,
        sy: 1,
        sz: 1,
      });

      // Fallen mossy logs resting on Radiant forest rim.
      for (const lx of [-24, -44, -68]) {
        const lz = side * (16.8 + rng.nextFloat() * 1.8);
        if (map.isWalkable(lx, lz)) continue;
        fallenLogs.push({
          x: lx,
          y: map.getHeightAt(lx, lz) + 0.18,
          z: lz,
          yaw: rng.nextFloat() * Math.PI,
          sx: 1,
          sy: 1,
          sz: 1,
        });
      }
    }

    maybePush(makeBatch('sw.bio.radPillars', pillarMesh, radStoneMat, radPillars, false));
    maybePush(makeBatch('sw.bio.direPillars', pillarMesh, direStoneMat, direPillars, false));
    maybePush(makeBatch('sw.bio.radStairs', stairMesh, radStoneMat, radStairs, false));
    maybePush(makeBatch('sw.bio.direStairs', stairMesh, direStoneMat, direStairs, false));
    maybePush(makeBatch('sw.bio.logs', logSideMesh, logMat, fallenLogs, false));

    // Drifting golden autumn leaves on the shallow river surface.
    for (let i = 0; i < 18; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.leaves.push({
        x: (rng.nextFloat() - 0.5) * 20,
        z: side * (7.2 + rng.nextFloat() * 9.5),
        phase: rng.nextFloat() * Math.PI * 2,
        speed: 0.25 + rng.nextFloat() * 0.35,
        yaw: rng.nextFloat() * Math.PI * 2,
        scale: 0.8 + rng.nextFloat() * 0.55,
      });
    }
    this.leafData = new Float32Array(this.leaves.length * MESH_INSTANCE_FLOATS);
    this.leafBatch = {
      id: 'sw.bio.riverLeaves',
      mesh: leafMesh,
      material: leafMat,
      instanceData: this.leafData,
      instanceCount: this.leaves.length,
      castShadow: false,
      version: 1,
    };

    // Skimming luminous river dragonflies near both rune pools.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        this.dragonflies.push({
          cx: (rng.nextFloat() - 0.5) * 9,
          cz: side * (11.5 + (rng.nextFloat() - 0.5) * 4.2),
          radius: 0.8 + rng.nextFloat() * 1.4,
          phase: rng.nextFloat() * Math.PI * 2,
          height: bp.waterLevel + 0.52 + rng.nextFloat() * 0.55,
        });
      }
    }
    this.dragonflyData = new Float32Array(this.dragonflies.length * MESH_INSTANCE_FLOATS);
    this.dragonflyShadowData = new Float32Array(this.dragonflies.length * MESH_INSTANCE_FLOATS);
    this.dragonflyBatch = {
      id: 'sw.bio.dragonflies',
      mesh: dragonflyMesh,
      material: dragonflyMat,
      instanceData: this.dragonflyData,
      instanceCount: this.dragonflies.length,
      castShadow: false,
      version: 1,
    };
    this.dragonflyShadowBatch = {
      id: 'sw.bio.dragonflyShadows',
      mesh: dragonflyShadowMesh,
      material: dragonflyShadowMat,
      instanceData: this.dragonflyShadowData,
      instanceCount: this.dragonflies.length,
      castShadow: false,
      version: 1,
    };

    this.updateFlames(0);
    this.batches.push(
      this.flameBatch,
      this.coreFlameBatch,
      this.leafBatch,
      this.dragonflyBatch,
      this.dragonflyShadowBatch,
    );
  }

  public getBrazierAnchors(): readonly BrazierAnchor[] {
    return this.flameAnchors;
  }

  public getInstancedBatches(
    simTimeSec: number,
    flowSampler?: { sampleFlow(x: number, z: number, out: WaterFlowSample): WaterFlowSample },
  ): readonly InstancedMeshBatch[] {
    this.updateFlames(simTimeSec, flowSampler);
    return this.batches;
  }

  private updateFlames(
    t: number,
    flowSampler?: { sampleFlow(x: number, z: number, out: WaterFlowSample): WaterFlowSample },
  ): void {
    const dt = Math.max(0, Math.min(0.05, t - this.lastSimTime));
    this.lastSimTime = t;
    this.flameVersion++;
    for (let i = 0; i < this.flameAnchors.length; i++) {
      const a = this.flameAnchors[i];
      if (!a) continue;
      const flicker =
        0.88 + Math.sin(t * 11.5 + a.phase) * 0.14 + Math.cos(t * 17.3 + a.phase) * 0.08;
      packMeshInstanceTRS(
        this.flameData,
        i,
        { x: a.x, y: a.y + (flicker - 1) * 0.08, z: a.z },
        t * 1.8 + a.phase,
        0.92 * flicker,
        1.48 * flicker,
        0.92 * flicker,
      );
      packMeshInstanceTRS(
        this.coreFlameData,
        i,
        { x: a.x, y: a.y - 0.04, z: a.z },
        -t * 2.4 + a.phase,
        0.52 * flicker,
        0.88 * flicker,
        0.52 * flicker,
      );
    }
    for (let i = 0; i < this.leaves.length; i++) {
      const lf = this.leaves[i];
      if (!lf) continue;
      if (flowSampler && dt > 0) {
        const fs = flowSampler.sampleFlow(lf.x, lf.z, this.flowSample);
        lf.x += (fs.vx * 0.85 + Math.sin(t * 0.8 + lf.phase) * 0.08) * dt;
        lf.z += (fs.vz * 0.85 + Math.cos(t * 0.7 + lf.phase) * 0.06) * dt;
        lf.yaw += (0.28 + fs.speed * 0.25) * dt;
        if (lf.z > 16.8 || Math.abs(lf.x) > 13.5) {
          lf.z = -16.2;
          lf.x = (lf.phase / (Math.PI * 2) - 0.5) * 18.0;
        }
      }
      const lx = lf.x + Math.sin(t * lf.speed * 0.55 + lf.phase) * 0.12;
      const lz = lf.z + Math.cos(t * lf.speed * 0.45 + lf.phase) * 0.1;
      packMeshInstanceTRS(
        this.leafData,
        i,
        { x: lx, y: this.waterLevel + 0.032 + Math.sin(t * 2.1 + lf.phase) * 0.006, z: lz },
        lf.yaw,
        lf.scale,
        1,
        lf.scale,
      );
    }
    for (let i = 0; i < this.dragonflies.length; i++) {
      const df = this.dragonflies[i];
      if (!df) continue;
      const ang = t * 1.9 + df.phase;
      const dx = df.cx + Math.cos(ang) * df.radius;
      const dz = df.cz + Math.sin(ang * 1.4) * df.radius * 0.72;
      const dy = df.height + Math.sin(t * 4.2 + df.phase) * 0.14;
      packMeshInstanceTRS(this.dragonflyData, i, { x: dx, y: dy, z: dz }, -ang, 1, 1, 1);
      packMeshInstanceTRS(
        this.dragonflyShadowData,
        i,
        { x: dx + 0.18, y: this.waterLevel + 0.025, z: dz + 0.14 },
        -ang,
        1.05,
        1,
        0.78,
      );
    }
    this.flameBatch.version = this.flameVersion;
    this.coreFlameBatch.version = this.flameVersion;
    this.leafBatch.version = this.flameVersion;
    this.dragonflyBatch.version = this.flameVersion;
    this.dragonflyShadowBatch.version = this.flameVersion;
  }
}
