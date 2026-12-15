import { createDynamicTreeGeometry } from '@ure/dynamics';
import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { DEG_TO_RAD, SeededRandom } from '@ure/math';
import {
  type ForwardRenderer,
  type InstancedMeshBatch,
  MESH_INSTANCE_FLOATS,
  Material,
  type TextureHandle,
  createFoliageWindParams,
  createProceduralPbrTextures,
  createStylizedMaterialParams,
  packMeshInstanceTRS,
} from '@ure/renderer-core';
import { type LoadedBuildingAsset, loadBuildingGlb, resolveMaterialForTeam } from './glb-loader';
import type { SevenWorldTerrainSystem } from './map-terrain';
import type { SevenWorldSceneConfig } from './scene-schema';

export interface VegetationAndPerimeterSystem {
  readonly instancedBatches: readonly InstancedMeshBatch[];
  readonly brushInstanceCount: number;
  readonly rockInstanceCount: number;
  readonly treeInstanceCount: number;
  readonly auditWarnings: number;
}

/** Build an organic, faceted boulder or cliff monolith mesh (seeded vertex perturbation, zero UVs distortion). */
function createSculptedRockMesh(
  id: string,
  rx: number,
  ry: number,
  rz: number,
  seed: number,
  flatBase: boolean,
): Mesh {
  const segW = 10;
  const segH = 7;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let iy = 0; iy <= segH; iy++) {
    const v = iy / segH;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let ix = 0; ix <= segW; ix++) {
      const u = ix / segW;
      const theta = u * Math.PI * 2;
      const dx = sinP * Math.cos(theta);
      const dy = cosP;
      const dz = sinP * Math.sin(theta);

      const n1 = Math.sin(theta * 3 + seed) * Math.sin(phi * 2 + seed * 0.7);
      const n2 = Math.cos(theta * 5 - seed * 1.3) * Math.sin(phi * 4);
      const disp = 1.0 + 0.19 * n1 + 0.09 * n2;

      let px = dx * rx * disp;
      let py = (dy * 0.5 + 0.5) * ry * disp;
      let pz = dz * rz * disp;
      if (flatBase && py < ry * 0.14) {
        py *= 0.45;
        px *= 1.12;
        pz *= 1.12;
      }
      pos.push(px, py, pz);
      const len = Math.hypot(dx, dy + 0.12, dz) || 1;
      norm.push(dx / len, (dy + 0.12) / len, dz / len);
      uv.push(u * 2, v * 2);
    }
  }

  const stride = segW + 1;
  for (let iy = 0; iy < segH; iy++) {
    for (let ix = 0; ix < segW; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, pos.length / 3),
    }),
  ]);
}

function isNearWalkable(
  terrainSys: SevenWorldTerrainSystem,
  x: number,
  z: number,
  radius: number,
): boolean {
  if (terrainSys.isWalkableAt(x, z)) return true;
  if (terrainSys.isWalkableAt(x + radius, z)) return true;
  if (terrainSys.isWalkableAt(x - radius, z)) return true;
  if (terrainSys.isWalkableAt(x, z + radius)) return true;
  if (terrainSys.isWalkableAt(x, z - radius)) return true;
  return false;
}

/**
 * Loads all 280 authored `VEG_brush_a/b/c.glb` brush cards from `scene.json` into 3 GPU instanced
 * batches AND populates every unwalkable exterior perimeter zone with sculpted cliff boulders,
 * rocky canyon outcrops, and 3-tier wind-swaying Pine & Oak forests (~9 total GPU draw calls!).
 */
export async function buildVegetationAndPerimeter(
  signal: AbortSignal,
  config: SevenWorldSceneConfig,
  terrainSys: SevenWorldTerrainSystem,
  renderer: ForwardRenderer,
  materials: Map<string, Material>,
  sharedTextureCache: Map<string, TextureHandle>,
): Promise<VegetationAndPerimeterSystem> {
  const instancedBatches: InstancedMeshBatch[] = [];
  let brushInstanceCount = 0;
  let auditWarnings = 0;

  // =========================================================================
  // 1. Authored VEG_brush_a/b/c.glb (280 instances from scene.json vegetation[])
  // =========================================================================
  const vegGroups = config.vegetation ?? [];
  const loadedVeg = new Map<string, LoadedBuildingAsset>();
  await Promise.all(
    vegGroups.map(async (grp) => {
      if (loadedVeg.has(grp.asset)) return;
      const loaded = await loadBuildingGlb(signal, grp.asset, renderer, sharedTextureCache);
      loadedVeg.set(grp.asset, loaded);
      auditWarnings += loaded.auditWarnings;
    }),
  );

  signal.throwIfAborted();
  const tintRng = new SeededRandom(4207);
  for (const grp of vegGroups) {
    const loaded = loadedVeg.get(grp.asset);
    const prim = loaded?.meshPrimitives[0]?.[0];
    if (!loaded || !prim || grp.instances.length === 0) continue;

    const baseMat = resolveMaterialForTeam(
      loaded,
      prim.materialIndex,
      'neutral',
      [],
      config.meta.teamColors,
      materials,
    );
    // Enable crisp alpha-cutout mask + gentle wind rustling on all brush clusters
    baseMat.alphaMode = 'mask';
    baseMat.alphaCutoff = 0.5;
    baseMat.castShadow = false;
    baseMat.foliageWind = createFoliageWindParams({
      trunkStrength: 0.08,
      branchStrength: 0.16,
      flutterStrength: 0.24,
      treeHeight: 1.55,
      phaseOffset: 0.5,
    });

    const count = grp.instances.length;
    const buffer = new Float32Array(count * MESH_INSTANCE_FLOATS);
    for (let i = 0; i < count; i++) {
      const inst = grp.instances[i];
      if (!inst) continue;
      const gy = terrainSys.sampleGroundY(inst.pos[0], inst.pos[2]);
      const shade = 0.86 + tintRng.nextFloat() * 0.26;
      const warm = 0.94 + tintRng.nextFloat() * 0.14;
      packMeshInstanceTRS(
        buffer,
        i,
        { x: inst.pos[0], y: gy - 0.04, z: inst.pos[2] },
        inst.rotY * DEG_TO_RAD,
        inst.scale,
        inst.scale,
        inst.scale,
        { r: shade * warm, g: shade * 1.04, b: shade * 0.92, a: 1 },
      );
    }

    instancedBatches.push({
      id: `sw:inst:${grp.asset}`,
      mesh: prim.handle,
      material: baseMat,
      instanceData: buffer,
      instanceCount: count,
      castShadow: false,
      version: 1,
    });
    brushInstanceCount += count;
  }

  // =========================================================================
  // 2. Unwalkable Perimeter Blockers: Cliff Boulders, Monoliths & Wind Forest
  // =========================================================================
  const rockPack = createProceduralPbrTextures('sw:perimeter-rock', 'cliff-rock', 256);
  const rockAlbedo = renderer.uploadTexture(rockPack.albedo);
  const rockNormal = renderer.uploadTexture(rockPack.normal);
  const rockMat = new Material({
    id: 'mat:sw-perimeter-rock',
    name: 'PerimeterCliffRock',
    shadingModel: 'pbr',
    baseColor: { r: 0.78, g: 0.8, b: 0.83, a: 1 },
    baseColorTexture: rockAlbedo,
    normalTexture: rockNormal,
    normalScale: 1.15,
    metallic: 0.04,
    roughness: 0.9,
    stylized: createStylizedMaterialParams({
      triplanarScale: 0.42,
      gradientStrength: 0.46,
      gradientMinY: 0,
      gradientMaxY: 4.5,
      gradientBottomColor: { r: 0.52, g: 0.56, b: 0.62, a: 1 },
      gradientTopColor: { r: 1.08, g: 1.12, b: 1.04, a: 1 },
      rimColor: { r: 0.58, g: 0.72, b: 0.86, a: 1 },
      rimIntensity: 0.28,
      rimPower: 3.4,
    }),
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(rockMat.id, rockMat);

  const boulderHandle = renderer.uploadMesh(
    createSculptedRockMesh('sw:rock-boulder', 2.4, 2.2, 2.0, 17, true),
  );
  const monolithHandle = renderer.uploadMesh(
    createSculptedRockMesh('sw:rock-monolith', 2.2, 5.4, 1.9, 53, true),
  );

  // Dynamic 3-tier Wind Trees (Pine + Oak from @ure/dynamics)
  const pineGeom = createDynamicTreeGeometry({
    id: 'sw:tree-pine',
    archetype: 'pine',
    height: 8.6,
    seed: 301,
  });
  const oakGeom = createDynamicTreeGeometry({
    id: 'sw:tree-oak',
    archetype: 'oak',
    height: 7.4,
    seed: 709,
  });
  const pineTrunkHandle = renderer.uploadMesh(pineGeom.trunkMesh);
  const pineCanopyHandle = renderer.uploadMesh(pineGeom.canopyMesh);
  const oakTrunkHandle = renderer.uploadMesh(oakGeom.trunkMesh);
  const oakCanopyHandle = renderer.uploadMesh(oakGeom.canopyMesh);

  const barkMat = new Material({
    id: 'mat:sw-tree-bark',
    shadingModel: 'pbr',
    baseColor: { r: 0.34, g: 0.25, b: 0.19, a: 1 },
    roughness: 0.92,
    metallic: 0.02,
    foliageWind: createFoliageWindParams({
      trunkStrength: 0.14,
      branchStrength: 0.14,
      flutterStrength: 0.03,
      treeHeight: 8.2,
      phaseOffset: 0.2,
    }),
    castShadow: true,
    receiveShadow: true,
  });
  const pineCanopyMat = new Material({
    id: 'mat:sw-pine-canopy',
    shadingModel: 'pbr',
    baseColor: { r: 0.17, g: 0.34, b: 0.22, a: 1 },
    roughness: 0.86,
    metallic: 0.0,
    stylized: createStylizedMaterialParams({
      gradientStrength: 0.48,
      gradientMinY: 1.5,
      gradientMaxY: 8.6,
      gradientBottomColor: { r: 0.48, g: 0.58, b: 0.54, a: 1 },
      gradientTopColor: { r: 1.12, g: 1.16, b: 1.0, a: 1 },
      rimColor: { r: 0.54, g: 0.82, b: 0.62, a: 1 },
      rimIntensity: 0.3,
      rimPower: 3.2,
    }),
    foliageWind: createFoliageWindParams({
      trunkStrength: 0.16,
      branchStrength: 0.26,
      flutterStrength: 0.22,
      treeHeight: 8.6,
      phaseOffset: 0.8,
    }),
    castShadow: true,
    receiveShadow: true,
  });
  const oakCanopyMat = new Material({
    id: 'mat:sw-oak-canopy',
    shadingModel: 'pbr',
    baseColor: { r: 0.23, g: 0.4, b: 0.18, a: 1 },
    roughness: 0.85,
    metallic: 0.0,
    stylized: createStylizedMaterialParams({
      gradientStrength: 0.5,
      gradientMinY: 2.0,
      gradientMaxY: 7.4,
      gradientBottomColor: { r: 0.52, g: 0.58, b: 0.48, a: 1 },
      gradientTopColor: { r: 1.12, g: 1.16, b: 0.96, a: 1 },
      rimColor: { r: 0.64, g: 0.86, b: 0.52, a: 1 },
      rimIntensity: 0.3,
      rimPower: 3.2,
    }),
    foliageWind: createFoliageWindParams({
      trunkStrength: 0.16,
      branchStrength: 0.28,
      flutterStrength: 0.26,
      treeHeight: 7.4,
      phaseOffset: 1.7,
    }),
    castShadow: true,
    receiveShadow: true,
  });
  materials.set(barkMat.id, barkMat);
  materials.set(pineCanopyMat.id, pineCanopyMat);
  materials.set(oakCanopyMat.id, oakCanopyMat);

  interface PlacedProp {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly yaw: number;
    readonly sx: number;
    readonly sy: number;
    readonly sz: number;
    readonly r: number;
    readonly g: number;
    readonly b: number;
  }

  const boulders: PlacedProp[] = [];
  const monoliths: PlacedProp[] = [];
  const pines: PlacedProp[] = [];
  const oaks: PlacedProp[] = [];

  const rng = new SeededRandom(90771);
  // Keep ONLY the playable river fords (z in [-18.5, 18]) and waterfall plunge (z in [18, 34]) unobstructed
  const inPlayableRiverOrWaterfall = (x: number, z: number): boolean =>
    Math.abs(x) <= 17.5 && z >= -18.5 && z <= 34;

  // Helper: biome tint shifts smoothly from cool Radiant forest (Blue, -X) to warm Dire stone/autumn (Red, +X)
  const sideFactor = (x: number): number => Math.max(0, Math.min(1, (x + 70) / 140));

  // A. North Cliff Wall (side = -1) & South Canyon Drop-Off (side = +1) along x in [-118, 118]
  for (let gx = -118; gx <= 118; gx += 5.2) {
    for (const side of [-1, 1] as const) {
      const bands = side < 0 ? [15.8, 20.0, 25.0, 32.0, 40.0] : [16.2, 20.8, 26.2, 33.5, 42.0];
      for (const bandZ of bands) {
        const x = gx + (rng.nextFloat() - 0.5) * 3.6;
        const z = side * (bandZ + (rng.nextFloat() - 0.5) * 2.2);
        if (inPlayableRiverOrWaterfall(x, z)) continue;
        if (isNearWalkable(terrainSys, x, z, 1.35)) continue;
        const gy = terrainSys.heightmap.getHeightAt(x, z);
        if (gy < -12.0) continue;

        const sf = sideFactor(x);
        const yaw = rng.nextFloat() * Math.PI * 2;
        const roll = rng.nextFloat();
        const isSouthAbyss = side > 0 && gy < -2.0;

        if (bandZ <= 20.8) {
          // Dense rocky ridge framing both north cliff wall & south drop-off rim
          const isTall = roll < (isSouthAbyss ? 0.58 : 0.34);
          const sc = (isTall ? 0.85 : 0.74) + rng.nextFloat() * 0.62;
          const shade = 0.76 + rng.nextFloat() * 0.28;
          const prop: PlacedProp = {
            x,
            y: gy - (isSouthAbyss ? 0.9 : 0.45),
            z,
            yaw,
            sx: sc * (0.95 + rng.nextFloat() * 0.4),
            sy: sc * (isSouthAbyss ? 1.25 + rng.nextFloat() * 0.65 : 0.85 + rng.nextFloat() * 0.45),
            sz: sc * (0.95 + rng.nextFloat() * 0.4),
            r: shade * (0.94 + sf * 0.08),
            g: shade * (0.98 - sf * 0.08),
            b: shade * (1.04 - sf * 0.14),
          };
          if (isTall) monoliths.push(prop);
          else boulders.push(prop);
        } else {
          // Outer canyon walls & deep valley crags: tall rocky spires + wind-swaying Pine & Oak forest
          const rockChance = isSouthAbyss ? 0.46 : 0.24;
          if (roll < rockChance) {
            const sc = (isSouthAbyss ? 1.25 : 0.95) + rng.nextFloat() * 0.85;
            const shade = 0.72 + rng.nextFloat() * 0.28;
            monoliths.push({
              x,
              y: gy - 1.1,
              z,
              yaw,
              sx: sc * 1.1,
              sy:
                sc * (isSouthAbyss ? 1.45 + rng.nextFloat() * 0.65 : 0.95 + rng.nextFloat() * 0.48),
              sz: sc * 1.1,
              r: shade * (0.94 + sf * 0.08),
              g: shade * (0.96 - sf * 0.08),
              b: shade * (1.02 - sf * 0.12),
            });
          } else if (roll < rockChance + 0.42) {
            const sc = (isSouthAbyss ? 1.05 : 0.85) + rng.nextFloat() * 0.52;
            const v = 0.82 + rng.nextFloat() * 0.28;
            pines.push({
              x,
              y: gy - 0.35,
              z,
              yaw,
              sx: sc,
              sy:
                sc * (isSouthAbyss ? 1.22 + rng.nextFloat() * 0.3 : 0.94 + rng.nextFloat() * 0.24),
              sz: sc,
              r: v * (0.86 + sf * 0.24),
              g: v * (1.04 - sf * 0.2),
              b: v * (0.96 - sf * 0.16),
            });
          } else {
            const sc = (isSouthAbyss ? 0.98 : 0.82) + rng.nextFloat() * 0.45;
            const v = 0.82 + rng.nextFloat() * 0.26;
            oaks.push({
              x,
              y: gy - 0.3,
              z,
              yaw,
              sx: sc,
              sy: sc * (isSouthAbyss ? 1.15 : 0.94),
              sz: sc,
              r: v * (0.88 + sf * 0.38),
              g: v * (1.02 - sf * 0.26),
              b: v * (0.86 - sf * 0.18),
            });
          }
        }
      }
    }
  }

  // B. Rear Perimeter behind Blue Base Wall (x <= -119) & Red Base Wall (x >= 119)
  for (const endSide of [-1, 1] as const) {
    for (let gz = -34; gz <= 34; gz += 5.4) {
      for (const bandX of [120, 125.5, 132]) {
        const x = endSide * (bandX + (rng.nextFloat() - 0.5) * 2.2);
        const z = gz + (rng.nextFloat() - 0.5) * 3.0;
        if (isNearWalkable(terrainSys, x, z, 1.8)) continue;
        const gy = terrainSys.heightmap.getHeightAt(x, z);
        const sf = endSide > 0 ? 1 : 0;
        const yaw = rng.nextFloat() * Math.PI * 2;
        if (bandX === 120) {
          const sc = 0.9 + rng.nextFloat() * 0.55;
          monoliths.push({
            x,
            y: gy - 0.5,
            z,
            yaw,
            sx: sc,
            sy: sc * 1.15,
            sz: sc,
            r: 0.84 + sf * 0.08,
            g: 0.88 - sf * 0.08,
            b: 0.94 - sf * 0.12,
          });
        } else if (rng.nextFloat() < 0.58) {
          const sc = 0.9 + rng.nextFloat() * 0.48;
          pines.push({
            x,
            y: gy - 0.2,
            z,
            yaw,
            sx: sc,
            sy: sc * 1.05,
            sz: sc,
            r: 0.88 + sf * 0.22,
            g: 1.04 - sf * 0.2,
            b: 0.94 - sf * 0.14,
          });
        } else {
          const sc = 0.88 + rng.nextFloat() * 0.44;
          oaks.push({
            x,
            y: gy - 0.2,
            z,
            yaw,
            sx: sc,
            sy: sc,
            sz: sc,
            r: 0.9 + sf * 0.38,
            g: 1.04 - sf * 0.26,
            b: 0.84 - sf * 0.18,
          });
        }
      }
    }
  }

  // C. Upstream River Gorge Blockade (z <= -18.8, x in [-16, +16]): natural stepped rock weir,
  // half-submerged rapids monoliths, and gorge-side boulders/pines clearly sealing the unwalkable headwaters
  const weirRowX = [-14.2, -10.8, -7.2, -3.6, 0.2, 3.8, 7.4, 11.0, 14.2];
  for (let i = 0; i < weirRowX.length; i++) {
    const bx = (weirRowX[i] ?? 0) + (rng.nextFloat() - 0.5) * 1.1;
    const bz = -19.2 - (i % 2) * 1.35 - rng.nextFloat() * 0.7;
    const gy = terrainSys.heightmap.getHeightAt(bx, bz);
    const isOuter = Math.abs(bx) > 8.5;
    const sc = (isOuter ? 1.05 : 0.85) + rng.nextFloat() * 0.42;
    const shade = 0.72 + rng.nextFloat() * 0.24;
    const prop: PlacedProp = {
      x: bx,
      y: gy - 0.35,
      z: bz,
      yaw: rng.nextFloat() * Math.PI * 2,
      sx: sc * (1.05 + rng.nextFloat() * 0.3),
      sy: sc * (isOuter ? 1.15 : 0.82 + rng.nextFloat() * 0.35),
      sz: sc * (0.95 + rng.nextFloat() * 0.28),
      r: shade * 0.86,
      g: shade * 0.94,
      b: shade * 1.02,
    };
    if (isOuter || i % 3 === 0) monoliths.push(prop);
    else boulders.push(prop);
  }
  for (let gz = -23.5; gz >= -44; gz -= 4.2) {
    for (let gx = -14.5; gx <= 14.5; gx += 4.8) {
      const x = gx + (rng.nextFloat() - 0.5) * 2.4;
      const z = gz + (rng.nextFloat() - 0.5) * 2.0;
      const gy = terrainSys.heightmap.getHeightAt(x, z);
      const yaw = rng.nextFloat() * Math.PI * 2;
      const isBank = Math.abs(x) >= 10.5;
      const sc = 0.95 + rng.nextFloat() * 0.65;
      const shade = 0.7 + rng.nextFloat() * 0.25;
      if (isBank && rng.nextFloat() < 0.55) {
        pines.push({
          x,
          y: gy - 0.2,
          z,
          yaw,
          sx: sc * 0.92,
          sy: sc * 1.08,
          sz: sc * 0.92,
          r: 0.84,
          g: 1.0,
          b: 0.94,
        });
      } else {
        monoliths.push({
          x,
          y: gy - 0.5,
          z,
          yaw,
          sx: sc * 1.1,
          sy: sc * (0.9 + rng.nextFloat() * 0.65),
          sz: sc * 1.05,
          r: shade * 0.86,
          g: shade * 0.94,
          b: shade * 1.02,
        });
      }
    }
  }

  const pushInstancedPropBatch = (
    id: string,
    mesh: typeof boulderHandle,
    mat: Material,
    list: readonly PlacedProp[],
    useWhiteTint: boolean = false,
  ): void => {
    if (list.length === 0) return;
    const data = new Float32Array(list.length * MESH_INSTANCE_FLOATS);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p) continue;
      packMeshInstanceTRS(
        data,
        i,
        { x: p.x, y: p.y, z: p.z },
        p.yaw,
        p.sx,
        p.sy,
        p.sz,
        useWhiteTint ? { r: 1, g: 1, b: 1, a: 1 } : { r: p.r, g: p.g, b: p.b, a: 1 },
      );
    }
    instancedBatches.push({
      id,
      mesh,
      material: mat,
      instanceData: data,
      instanceCount: list.length,
      castShadow: true,
      version: 1,
    });
  };

  pushInstancedPropBatch('sw:inst:boulders', boulderHandle, rockMat, boulders);
  pushInstancedPropBatch('sw:inst:monoliths', monolithHandle, rockMat, monoliths);
  pushInstancedPropBatch('sw:inst:pine-trunks', pineTrunkHandle, barkMat, pines, true);
  pushInstancedPropBatch('sw:inst:pine-canopies', pineCanopyHandle, pineCanopyMat, pines);
  pushInstancedPropBatch('sw:inst:oak-trunks', oakTrunkHandle, barkMat, oaks, true);
  pushInstancedPropBatch('sw:inst:oak-canopies', oakCanopyHandle, oakCanopyMat, oaks);

  return {
    instancedBatches,
    brushInstanceCount,
    rockInstanceCount: boulders.length + monoliths.length,
    treeInstanceCount: pines.length + oaks.length,
    auditWarnings,
  };
}
