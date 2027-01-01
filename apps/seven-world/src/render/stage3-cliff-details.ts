import {
  type Mesh,
  type MeshPrimitive,
  createBoxGeometry,
  createConeGeometry,
  createCylinderGeometry,
  mergeMeshes,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, SeededRandom } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  createStylizedMaterialParams,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type InstancedMeshBatch,
  type MeshHandle,
  type RenderSubmissionItem,
} from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';
import { buildMediumShrubMesh } from './env-assets/vegetation-asset-library';
import type { Stage1PbrTextureCache, UploadedPbrTextureSet } from './stage1-pbr-cache';

interface InstanceTransform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly tintHex?: number | undefined;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

/** Tapered jagged forked volcanic lava fissure ribbon flanked by recessed dark rock shoulders. */
function buildEmbeddedLavaCrackMesh(id: string): Mesh {
  return mergeMeshes(id, id, [
    // Flanking dark volcanic basalt shoulder slabs recessing the glowing vein inside stone
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.24, height: 3.1, depth: 0.14 })),
      matrix: new Matrix4().compose({ x: 0, y: 0, z: 0 }, new Quaternion().fromEuler(0, 0, 0.18), {
        x: 1,
        y: 1,
        z: 1,
      }),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.16, height: 1.75, depth: 0.12 })),
      matrix: new Matrix4().compose(
        { x: 0.36, y: 0.78, z: -0.04 },
        new Quaternion().fromEuler(0, 0, -0.52),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.14, height: 1.45, depth: 0.12 })),
      matrix: new Matrix4().compose(
        { x: -0.32, y: -0.85, z: -0.04 },
        new Quaternion().fromEuler(0, 0, 0.44),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

function buildLavaRockFrameMesh(id: string): Mesh {
  return mergeMeshes(id, id, [
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.36, height: 3.3, depth: 0.26 })),
      matrix: new Matrix4().compose(
        { x: -0.26, y: 0.05, z: -0.06 },
        new Quaternion().fromEuler(0, 0.08, 0.18),
        { x: 1, y: 1, z: 1 },
      ),
    },
    {
      primitive: reqPrim(createBoxGeometry({ width: 0.34, height: 3.2, depth: 0.26 })),
      matrix: new Matrix4().compose(
        { x: 0.28, y: -0.08, z: -0.06 },
        new Quaternion().fromEuler(0, -0.08, 0.16),
        { x: 1, y: 1, z: 1 },
      ),
    },
  ]);
}

function reqPrim(mesh: Mesh): MeshPrimitive {
  const p = mesh.primitives[0];
  if (!p) throw new Error(`Missing primitive in ${mesh.id}`);
  return p;
}

function isInDireLavaPocket(x: number): boolean {
  return (
    (x >= 24 && x <= 36) || (x >= 52 && x <= 66) || (x >= 84 && x <= 96) || (x >= 114 && x <= 128)
  );
}

function makeBatch(
  id: string,
  mesh: MeshHandle,
  material: Material,
  transforms: readonly InstanceTransform[],
): InstancedMeshBatch | null {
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
    castShadow: false,
    version: 1,
  };
}

/**
 * Stage 3 Cliff-Rim Details (visual-only, zero sim coupling):
 * - Radiant sculpted limestone overhangs/shelves & hanging emerald moss/vine curtains below rim
 * - Dire jagged diagonal obsidian basalt shards & 4 coherent embedded cliffside lava fracture pockets
 * - Waterfalls moved to dedicated physically lit `WaterfallSystem`
 */
export class Stage3CliffDetailsLayer {
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly lavaVeinMat: Material;

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    pbrCache: Stage1PbrTextureCache,
    canyonRockTex?: UploadedPbrTextureSet,
    direMountainTex?: UploadedPbrTextureSet,
    oliveShrubTex?: UploadedPbrTextureSet,
  ) {
    const rng = new SeededRandom(0xc11ff3);
    const hm = map.heightmap;

    const rockTex = canyonRockTex ?? pbrCache.getOrUpload('sw.s3.rock', 'cliff-rock', 256);
    const basaltTex =
      direMountainTex ?? pbrCache.getOrUpload('sw.s3.basalt', 'fractured-basalt-paver', 256);
    const moltenTex = pbrCache.getOrUpload('sw.s3.molten', 'molten-fissure-basalt', 256);

    // 1. Multi-tiered angular horizontal-strata rock buttress (3 interlocking fractured slabs)
    const cragA = createCylinderGeometry({
      radiusTop: 1.05,
      radiusBottom: 1.95,
      height: 2.2,
      radialSegments: 6,
    }).primitives[0];
    const cragB = createCylinderGeometry({
      radiusTop: 0.78,
      radiusBottom: 1.38,
      height: 2.6,
      radialSegments: 5,
    }).primitives[0];
    const cragC = createConeGeometry({
      radius: 1.15,
      height: 3.4,
      radialSegments: 5,
    }).primitives[0];
    const shelfMesh = renderer.uploadMesh(
      cragA && cragB && cragC
        ? mergeMeshes('sw.s3.shelf', 'CliffButtressCrag', [
            {
              primitive: cragA,
              matrix: new Matrix4().compose(
                { x: 0, y: -0.25, z: -0.4 },
                new Quaternion().fromEuler(-0.18, 0.25, 0.05),
                { x: 1.32, y: 1.0, z: 0.96 },
              ),
            },
            {
              primitive: cragB,
              matrix: new Matrix4().compose(
                { x: 0.45, y: -1.75, z: -0.58 },
                new Quaternion().fromEuler(-0.24, 1.05, -0.09),
                { x: 1.18, y: 1.0, z: 0.85 },
              ),
            },
            {
              primitive: cragC,
              matrix: new Matrix4().compose(
                { x: -0.55, y: -1.25, z: -0.22 },
                new Quaternion().fromEuler(-0.28, -0.65, 0.14),
                { x: 1.0, y: 1.0, z: 0.8 },
              ),
            },
          ])
        : createConeGeometry({ radius: 1.4, height: 4.6, radialSegments: 5 }),
    );

    const vineA = createConeGeometry({ radius: 0.22, height: 2.6, radialSegments: 5 })
      .primitives[0];
    const vineB = createConeGeometry({ radius: 0.16, height: 3.3, radialSegments: 5 })
      .primitives[0];
    const vineC = createConeGeometry({ radius: 0.14, height: 2.1, radialSegments: 5 })
      .primitives[0];
    const flipX = new Quaternion().fromEuler(Math.PI, 0, 0.08);
    const mossDrapeMesh = renderer.uploadMesh(
      vineA && vineB && vineC
        ? mergeMeshes('sw.s3.mossDrape', 'CliffMossDrape', [
            {
              primitive: vineA,
              matrix: new Matrix4().compose({ x: 0, y: -1.4, z: 0 }, flipX, {
                x: 1,
                y: 1,
                z: 0.55,
              }),
            },
            {
              primitive: vineB,
              matrix: new Matrix4().compose(
                { x: -0.34, y: -1.75, z: 0.04 },
                new Quaternion().fromEuler(Math.PI, 0.4, -0.06),
                { x: 1, y: 1, z: 0.52 },
              ),
            },
            {
              primitive: vineC,
              matrix: new Matrix4().compose(
                { x: 0.36, y: -1.15, z: -0.04 },
                new Quaternion().fromEuler(Math.PI, -0.3, 0.1),
                { x: 1, y: 1, z: 0.52 },
              ),
            },
          ])
        : createConeGeometry({ radius: 0.24, height: 2.4, radialSegments: 5 }),
    );
    const cliffBushMesh = renderer.uploadMesh(buildMediumShrubMesh('sw.s3.cliffBush'));

    const shardCone = createConeGeometry({
      radius: 1.05,
      height: 5.2,
      radialSegments: 6,
    }).primitives[0];
    const shardBase = createCylinderGeometry({
      radiusTop: 0.9,
      radiusBottom: 1.45,
      height: 2.4,
      radialSegments: 6,
    }).primitives[0];
    const shardMesh = renderer.uploadMesh(
      shardCone && shardBase
        ? mergeMeshes('sw.s3.obsidianShard', 'ObsidianShard', [
            {
              primitive: shardBase,
              matrix: new Matrix4().compose(
                { x: 0, y: 0, z: 0 },
                new Quaternion().fromEuler(0.35, 0, 0.14),
                { x: 1, y: 1, z: 1 },
              ),
            },
            {
              primitive: shardCone,
              matrix: new Matrix4().compose(
                { x: 0.25, y: 2.9, z: 0.85 },
                new Quaternion().fromEuler(0.45, 0.3, -0.1),
                { x: 0.95, y: 1, z: 0.95 },
              ),
            },
          ])
        : createConeGeometry({ radius: 1.1, height: 5.0, radialSegments: 6 }),
    );

    const veinMesh = renderer.uploadMesh(buildEmbeddedLavaCrackMesh('sw.s3.lavaCrack'));
    const lavaFrameMesh = renderer.uploadMesh(buildLavaRockFrameMesh('sw.s3.lavaFrame'));

    // 2. Materials (fast standard UVs — zero triplanar overdraw on cliff props)
    const shelfMat = new Material({
      id: 'sw.s3.mat.shelf',
      shadingModel: 'pbr',
      baseColor: colorLin(0x7d8a72),
      baseColorTexture: rockTex.albedo,
      normalTexture: rockTex.normal,
      normalScale: 1.25,
      metallicRoughnessTexture: rockTex.mr,
      uvScale: [1.6, 1.8],
      roughness: 0.92,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: true,
    });

    const mossDrapeMat = new Material({
      id: 'sw.s3.mat.mossDrape',
      shadingModel: 'pbr',
      baseColor: colorLin(0x3a4e28),
      roughness: 0.94,
      metallic: 0,
      castShadow: false,
      receiveShadow: true,
    });
    const cliffBushMat = new Material({
      id: 'sw.s3.mat.cliffBush',
      shadingModel: 'pbr',
      baseColor: oliveShrubTex ? { r: 1, g: 1, b: 1, a: 1 } : colorLin(0x4b5e31),
      baseColorTexture: oliveShrubTex?.albedo ?? null,
      normalTexture: oliveShrubTex?.normal ?? null,
      normalScale: 0.9,
      metallicRoughnessTexture: oliveShrubTex?.mr ?? null,
      ...(oliveShrubTex
        ? { alphaMode: 'mask' as const, alphaCutoff: 0.42, doubleSided: true }
        : {}),
      roughness: 0.88,
      metallic: 0,
      castShadow: false,
      receiveShadow: true,
    });

    const shardMat = new Material({
      id: 'sw.s3.mat.obsidianShard',
      shadingModel: 'pbr',
      baseColor: colorLin(0x3a3e4d),
      baseColorTexture: basaltTex.albedo,
      normalTexture: basaltTex.normal,
      normalScale: 1.3,
      metallicRoughnessTexture: basaltTex.mr,
      uvScale: [1.6, 2.0],
      roughness: 0.72,
      metallic: 0.16,
      castShadow: false,
      receiveShadow: true,
      stylized: createStylizedMaterialParams({
        triplanarScale: 0,
        rimColor: colorLin(0x9b5a46),
        rimIntensity: 0.22,
        rimPower: 3.2,
      }),
    });

    this.lavaVeinMat = new Material({
      id: 'sw.s3.mat.lavaVein',
      shadingModel: 'unlit',
      baseColor: { r: 1.75, g: 0.5, b: 0.11, a: 1 },
      baseColorTexture: moltenTex.albedo,
      castShadow: false,
      receiveShadow: false,
    });

    // 3. Deterministic cliff-perimeter scan (strictly outside walkable zones!)
    const shelfTransforms: InstanceTransform[] = [];
    const mossTransforms: InstanceTransform[] = [];
    const cliffBushTransforms: InstanceTransform[] = [];
    const direLedgeTransforms: InstanceTransform[] = [];
    const shardTransforms: InstanceTransform[] = [];
    const lavaTransforms: InstanceTransform[] = [];

    const minX = hm.originX + 4;
    const maxX = hm.originX + (hm.widthSamples - 1) * hm.cellSizeX - 4;
    const minZ = hm.originZ + 4;
    const maxZ = hm.originZ + (hm.depthSamples - 1) * hm.cellSizeZ - 4;

    for (let x = minX; x <= maxX; x += 6.2) {
      for (let z = minZ; z <= maxZ; z += 4.6) {
        const jx = x + (rng.nextFloat() - 0.5) * 3.2;
        const jz = z + (rng.nextFloat() - 0.5) * 2.4;
        const s = map.sampleAt(jx, jz);
        if (s.zone !== 'void' || s.height < -11.5 || s.height > -1.8) continue;

        // Avoid blocking the central North/South waterfall spillways
        const inWaterfallSlot =
          Math.abs(jx + 0.5) < 7.2 && Math.abs(jz) >= 15.0 && Math.abs(jz) <= 23.0;
        if (inWaterfallSlot) continue;

        const outYaw = jz < 0 ? Math.PI : 0;

        if (jx < -8) {
          if (s.height <= -4.8 && s.height >= -13.5 && rng.nextFloat() < 0.36) {
            shelfTransforms.push({
              x: jx,
              y: s.height - 0.55,
              z: jz + (jz < 0 ? 0.45 : -0.45),
              yaw: outYaw + (rng.nextFloat() - 0.5) * 0.65,
              sx: 0.8 + rng.nextFloat() * 0.65,
              sy: 0.85 + rng.nextFloat() * 0.75,
              sz: 0.75 + rng.nextFloat() * 0.5,
              tintHex: rng.nextFloat() > 0.45 ? 0x9aa88a : 0x76866a,
            });
          }
          if (s.height >= -5.6 && s.height <= -3.0 && rng.nextFloat() < 0.36) {
            mossTransforms.push({
              x: jx,
              y: Math.min(-2.9, s.height),
              z: jz + (jz < 0 ? 0.15 : -0.15),
              yaw: outYaw + (rng.nextFloat() - 0.5) * 0.45,
              sx: 0.8 + rng.nextFloat() * 0.75,
              sy: 0.72 + rng.nextFloat() * 0.68,
              sz: 0.85,
              tintHex: rng.nextFloat() > 0.5 ? 0x3a5c2a : 0x2f4d22,
            });
          }
          if (s.height >= -10.5 && s.height <= -3.2 && rng.nextFloat() < 0.26) {
            cliffBushTransforms.push({
              x: jx,
              y: s.height - 0.15,
              z: jz + (jz < 0 ? -0.25 : 0.25),
              yaw: rng.nextFloat() * Math.PI * 2,
              sx: 0.85 + rng.nextFloat() * 0.72,
              sy: 0.72 + rng.nextFloat() * 0.52,
              sz: 0.8 + rng.nextFloat() * 0.6,
              tintHex: rng.nextFloat() > 0.45 ? 0x566936 : 0x3b4d27,
            });
          }
        } else if (jx > 8) {
          if (s.height <= -3.2 && s.height >= -11.2 && rng.nextFloat() < 0.36) {
            shardTransforms.push({
              x: jx,
              y: s.height - 0.6,
              z: jz,
              yaw: outYaw + (rng.nextFloat() - 0.5) * 0.85,
              sx: 0.75 + rng.nextFloat() * 0.8,
              sy: 0.72 + rng.nextFloat() * 0.9,
              sz: 0.75 + rng.nextFloat() * 0.65,
              tintHex: rng.nextFloat() > 0.5 ? 0x5c6174 : 0x424452,
            });
          }
          if (
            jx >= 32 &&
            jx <= 96 &&
            s.height <= -3.6 &&
            s.height >= -12.8 &&
            rng.nextFloat() < 0.42
          ) {
            direLedgeTransforms.push({
              x: jx,
              y: s.height - 0.5,
              z: jz + (jz < 0 ? 0.5 : -0.5),
              yaw: outYaw + (rng.nextFloat() - 0.5) * 0.5,
              sx: 0.95 + rng.nextFloat() * 0.8,
              sy: 0.85 + rng.nextFloat() * 0.65,
              sz: 0.85 + rng.nextFloat() * 0.5,
              tintHex: rng.nextFloat() > 0.5 ? 0x525666 : 0x3b3d4a,
            });
          }
          if (
            isInDireLavaPocket(jx) &&
            s.height <= -4.5 &&
            s.height >= -13.5 &&
            rng.nextFloat() < 0.52
          ) {
            // Compute local cliff outward normal from heightmap gradient & embed flush (-0.12m inward)
            const gx = map.getHeightAt(jx + 1.0, jz) - map.getHeightAt(jx - 1.0, jz);
            const gz = map.getHeightAt(jx, jz + 1.0) - map.getHeightAt(jx, jz - 1.0);
            const nLen = Math.hypot(gx, gz) || 1;
            const outX = -gx / nLen;
            const outZ = -gz / nLen;
            lavaTransforms.push({
              x: jx - outX * 0.12,
              y: s.height,
              z: jz - outZ * 0.12,
              yaw: Math.atan2(outX, outZ),
              sx: 0.8 + rng.nextFloat() * 0.65,
              sy: 0.85 + rng.nextFloat() * 0.95,
              sz: 1.0,
            });
          }
        }
      }
    }

    const b1 = makeBatch('sw.s3.shelves', shelfMesh, shelfMat, shelfTransforms);
    const b2 = makeBatch('sw.s3.mossDrapes', mossDrapeMesh, mossDrapeMat, mossTransforms);
    const b5 = makeBatch('sw.s3.cliffBushes', cliffBushMesh, cliffBushMat, cliffBushTransforms);
    const b3 = makeBatch('sw.s3.obsidianShards', shardMesh, shardMat, shardTransforms);
    const b7 = makeBatch('sw.s3.direLedges', shelfMesh, shardMat, direLedgeTransforms);
    const b4 = makeBatch('sw.s3.lavaVeins', veinMesh, this.lavaVeinMat, lavaTransforms);
    const b6 = makeBatch('sw.s3.lavaFrames', lavaFrameMesh, shardMat, lavaTransforms);
    if (b1) this.batches.push(b1);
    if (b2) this.batches.push(b2);
    if (b5) this.batches.push(b5);
    if (b3) this.batches.push(b3);
    if (b7) this.batches.push(b7);
    if (b4) this.batches.push(b4);
    if (b6) this.batches.push(b6);
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.batches;
  }

  public getPrewarmItems(): readonly RenderSubmissionItem[] {
    return [];
  }

  public appendSubmissions(
    _out: RenderSubmissionItem[],
    simTimeSec: number,
    nightFactor: number,
  ): void {
    // Restrained glowing molten pulse recessed inside dark basalt rock shoulders
    const lavaPulse = 0.86 + Math.sin(simTimeSec * 2.2) * 0.14;
    const boost = 1 + nightFactor * 0.72;
    this.lavaVeinMat.baseColor.r = 1.75 * boost * lavaPulse;
    this.lavaVeinMat.baseColor.g = 0.5 * boost * lavaPulse;
    this.lavaVeinMat.baseColor.b = 0.11 * boost * lavaPulse;
  }
}
