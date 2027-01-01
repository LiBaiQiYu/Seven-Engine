import type { QualityTier } from '@ure/core';
import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { Color, SeededRandom } from '@ure/math';
import {
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstanceTRS,
  type ForwardRenderer,
  type InstancedMeshBatch,
} from '@ure/renderer-core';
import type { CompiledMap } from '../../sim/map-compiler';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';
import type { PlacedBorderModuleInfo } from './road-border-system';
import { buildCliffOverhangFoliageMesh } from './vegetation-asset-library';

export interface TerrainBoundaryStats {
  readonly boulderCount: number;
  readonly overhangCount: number;
  readonly riverCobbleCount: number;
  readonly walkableViolations: number;
}

interface PropInstance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly tintHex: number;
}

function colorLin(hex: number, a = 1): Color {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  c.a = a;
  return c;
}

function buildRoundedRockMesh(
  id: string,
  rx: number,
  ry: number,
  rz: number,
  phase: number,
  flattenTop: number,
  baseSkirtY: number,
  lobeOffset = 0,
): Mesh {
  const rings = 5;
  const segs = 10;
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (let ir = 0; ir <= rings; ir++) {
    const v = ir / rings;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let is = 0; is <= segs; is++) {
      const u = is / segs;
      const th = u * Math.PI * 2;
      const dx = Math.cos(th) * sinP;
      const dz = Math.sin(th) * sinP;
      const dy = cosP;
      // Layered organic crag displacement (periodic across seam is=0/segs)
      const n1 = Math.sin(th * 2 + phase + dy * 1.9) * Math.cos(th * 3 - phase * 0.7) * 0.14;
      const n2 = Math.sin(dy * 4.2 + phase * 1.3 + dx * 2.4) * 0.08;
      const disp = 1.0 + n1 + n2;
      let px = dx * rx * disp + (dy > -0.1 ? lobeOffset * Math.max(0, dx) : 0);
      let py = dy * ry * (1.0 + n2 * 0.5);
      let pz = dz * rz * disp;
      if (dy > 0.35) py -= (dy - 0.35) * ry * flattenTop;
      if (ir === rings || py < baseSkirtY) {
        py = baseSkirtY;
        const shrink = ir === rings ? 0.42 : 1.0;
        px *= shrink;
        pz *= shrink;
      }
      pos.push(px, py, pz);
      const nl = Math.hypot(dx / rx, Math.max(0.18, dy / ry + 0.25), dz / rz) || 1;
      norm.push(dx / rx / nl, Math.max(0.18, dy / ry + 0.25) / nl, dz / rz / nl);
      uv.push(u * 1.5, v);
    }
  }

  const row = segs + 1;
  for (let ir = 0; ir < rings; ir++) {
    for (let is = 0; is < segs; is++) {
      const a = ir * row + is;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // Outward-CCW winding (b-a) x (c-a) points radially outward along sphere surface.
      idx.push(a, b, c, b, d, c);
    }
  }

  const vCount = pos.length / 3;
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, vCount),
    }),
  ]);
}

function buildTwinHeadlandBoulderMesh(id: string): Mesh {
  const main = buildRoundedRockMesh(`${id}.a`, 1.18, 0.72, 0.92, 0.4, 0.24, -0.62, 0.14);
  const sub = buildRoundedRockMesh(`${id}.b`, 0.74, 0.5, 0.62, 2.3, 0.18, -0.58, -0.06);
  const pA = main.primitives[0];
  const pB = sub.primitives[0];
  if (!pA || !pB) return main;

  const stride = pA.vertices.strideBytes / 4;
  const countA = pA.vertices.vertexCount;
  const countB = pB.vertices.vertexCount;
  const mergedData = new Float32Array((countA + countB) * stride);
  mergedData.set(pA.vertices.data, 0);
  for (let i = 0; i < countB; i++) {
    const src = i * stride;
    const dst = (countA + i) * stride;
    mergedData[dst] = (pB.vertices.data[src] ?? 0) + 0.92;
    mergedData[dst + 1] = (pB.vertices.data[src + 1] ?? 0) - 0.12;
    mergedData[dst + 2] = (pB.vertices.data[src + 2] ?? 0) + 0.34;
    mergedData[dst + 3] = pB.vertices.data[src + 3] ?? 0;
    mergedData[dst + 4] = pB.vertices.data[src + 4] ?? 1;
    mergedData[dst + 5] = pB.vertices.data[src + 5] ?? 0;
    mergedData[dst + 6] = pB.vertices.data[src + 6] ?? 0;
    mergedData[dst + 7] = pB.vertices.data[src + 7] ?? 0;
  }
  const idxA = pA.indices ?? [];
  const idxB = pB.indices ?? [];
  const mergedIdx: number[] = [];
  for (let i = 0; i < idxA.length; i++) mergedIdx.push(idxA[i] ?? 0);
  for (let i = 0; i < idxB.length; i++) mergedIdx.push((idxB[i] ?? 0) + countA);

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: {
        data: mergedData,
        vertexCount: countA + countB,
        strideBytes: stride * 4,
        attributes: pA.vertices.attributes,
      },
      indices: createIndexArray(mergedIdx, countA + countB),
    }),
  ]);
}

function makeBatch(
  id: string,
  mesh: ReturnType<ForwardRenderer['uploadMesh']>,
  material: Material,
  list: readonly PropInstance[],
): InstancedMeshBatch | null {
  if (list.length === 0) return null;
  const data = new Float32Array(list.length * MESH_INSTANCE_FLOATS);
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t) continue;
    packMeshInstanceTRS(
      data,
      i,
      { x: t.x, y: t.y, z: t.z },
      t.yaw,
      t.sx,
      t.sy,
      t.sz,
      colorLin(t.tintHex),
    );
  }
  return {
    id,
    mesh,
    material,
    instanceData: data,
    instanceCount: list.length,
    castShadow: false,
    version: 1,
  };
}

function computeOutwardCliffYaw(map: CompiledMap, x: number, z: number): number {
  const gx = map.getHeightAt(x + 1.0, z) - map.getHeightAt(x - 1.0, z);
  const gz = map.getHeightAt(x, z + 1.0) - map.getHeightAt(x, z - 1.0);
  const len = Math.hypot(gx, gz);
  if (len < 1e-4) return z < 0 ? Math.PI : 0;
  return Math.atan2(-gx / len, -gz / len);
}

function findOuterVoidEdgeZ(
  map: CompiledMap,
  x: number,
  side: -1 | 1,
  zStart: number,
  zEnd: number,
): number | null {
  for (let z = zStart; z <= zEnd; z += 0.35) {
    if (map.sampleAt(x, side * z).zone === 'void') return z;
  }
  return null;
}

/**
 * Multi-tier terrain boundary rounding & grass/rock/water transition layer:
 * 1. Three distinct asymmetric rounded mossy cliff-brow boulders (`A`, `B`, `C`) breaking up
 *    right-angle rims, river-to-lane corners, behind river brushes, and broken parapet gaps
 * 2. Lush overhanging cliff-lip broadleaf/fern foliage & vines draping softly down cliff faces
 * 3. Smooth wet riverbank stones & partially submerged mossy river cobbles under clear teal water
 * Zero gameplay impact (`castShadow: false`, strictly outside walkable lanes).
 */
export class TerrainBoundarySystem {
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly stats: TerrainBoundaryStats;

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    qualityTier: QualityTier = 'balanced',
    canyonRockTex: UploadedPbrTextureSet,
    direRockTex: UploadedPbrTextureSet,
    broadleafTex: UploadedPbrTextureSet,
    fernTex: UploadedPbrTextureSet,
    volcanicTex: UploadedPbrTextureSet,
    placedBorderModules: readonly PlacedBorderModuleInfo[] = [],
  ) {
    const rng = new SeededRandom(0x7e44a14b);
    const tierMul = qualityTier === 'performance' ? 0.65 : qualityTier === 'balanced' ? 1.0 : 1.25;
    const waterY = map.blueprint.waterLevel;

    // Filter solid parapet walls/pillars so boulders never collide with intact masonry
    const solidWalls: PlacedBorderModuleInfo[] = [];
    for (const m of placedBorderModules) {
      if (m.kind === 'straight' || m.kind === 'pillar' || m.kind === 'corner') {
        solidWalls.push(m);
      }
    }
    const isNearSolidWall = (x: number, z: number, pad = 1.28): boolean => {
      for (let i = 0; i < solidWalls.length; i++) {
        const w = solidWalls[i];
        if (w && Math.hypot(x - w.x, z - w.z) < pad) return true;
      }
      return false;
    };

    const boulderAMesh = renderer.uploadMesh(
      buildRoundedRockMesh('sw.tb.boulderA', 1.32, 0.78, 0.96, 0.2, 0.28, -0.68, 0.08),
    );
    const boulderBMesh = renderer.uploadMesh(
      buildRoundedRockMesh('sw.tb.boulderB', 0.96, 0.94, 0.88, 1.85, 0.34, -0.72, -0.1),
    );
    const boulderCMesh = renderer.uploadMesh(buildTwinHeadlandBoulderMesh('sw.tb.boulderC'));
    const overhangMesh = renderer.uploadMesh(buildCliffOverhangFoliageMesh('sw.tb.overhang'));
    const cobbleMesh = renderer.uploadMesh(
      buildRoundedRockMesh('sw.tb.cobble', 0.78, 0.34, 0.64, 1.1, 0.36, -0.32, 0.05),
    );

    const boulderMat = new Material({
      id: 'sw.tb.mat.boulder',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: canyonRockTex.albedo,
      normalTexture: canyonRockTex.normal,
      normalScale: 1.35,
      metallicRoughnessTexture: canyonRockTex.mr,
      uvScale: [1.4, 1.2],
      roughness: 0.91,
      metallic: 0.02,
      castShadow: false,
      receiveShadow: true,
    });

    const direBoulderMat = new Material({
      id: 'sw.tb.mat.direBoulder',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: direRockTex.albedo,
      normalTexture: direRockTex.normal,
      normalScale: 1.38,
      metallicRoughnessTexture: direRockTex.mr,
      uvScale: [1.4, 1.2],
      roughness: 0.89,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: true,
    });

    const overhangMat = new Material({
      id: 'sw.tb.mat.overhang',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: broadleafTex.albedo,
      normalTexture: broadleafTex.normal,
      normalScale: 0.92,
      metallicRoughnessTexture: broadleafTex.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.4,
      doubleSided: true,
      roughness: 0.82,
      metallic: 0,
      castShadow: false,
      receiveShadow: true,
      foliageWind: {
        trunkStrength: 0.015,
        branchStrength: 0.03,
        flutterStrength: 0.045,
        treeHeight: 1.4,
        phaseOffset: 1.1,
      },
    });

    const overhangFernMat = new Material({
      id: 'sw.tb.mat.overhangFern',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: fernTex.albedo,
      normalTexture: fernTex.normal,
      normalScale: 0.9,
      metallicRoughnessTexture: fernTex.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.4,
      doubleSided: true,
      roughness: 0.84,
      metallic: 0,
      castShadow: false,
      receiveShadow: true,
    });

    const direOverhangMat = new Material({
      id: 'sw.tb.mat.direOverhang',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: volcanicTex.albedo,
      normalTexture: volcanicTex.normal,
      normalScale: 0.92,
      metallicRoughnessTexture: volcanicTex.mr,
      alphaMode: 'mask',
      alphaCutoff: 0.4,
      doubleSided: true,
      roughness: 0.88,
      metallic: 0,
      castShadow: false,
      receiveShadow: true,
    });

    const cobbleMat = new Material({
      id: 'sw.tb.mat.cobble',
      shadingModel: 'pbr',
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      baseColorTexture: canyonRockTex.albedo,
      normalTexture: canyonRockTex.normal,
      normalScale: 1.05,
      metallicRoughnessTexture: canyonRockTex.mr,
      uvScale: [1.6, 1.4],
      roughness: 0.36,
      metallic: 0.04,
      castShadow: false,
      receiveShadow: true,
    });

    const bouldersA: PropInstance[] = [];
    const bouldersB: PropInstance[] = [];
    const bouldersC: PropInstance[] = [];
    const direBoulders: PropInstance[] = [];
    const overhangsRad: PropInstance[] = [];
    const overhangsFern: PropInstance[] = [];
    const overhangsDire: PropInstance[] = [];
    const riverCobbles: PropInstance[] = [];
    let walkableViolations = 0;

    const pushBoulder = (x: number, z: number, scale: number, skipWallCheck = false): boolean => {
      if (map.isWalkable(x, z)) return false;
      if (!skipWallCheck && isNearSolidWall(x, z, 1.32)) return false;
      const y = map.getHeightAt(x, z);
      if (y < -4.5) return false;
      const yaw = computeOutwardCliffYaw(map, x, z) + (rng.nextFloat() - 0.5) * 0.95;
      const isDire = x > 8;
      if (map.isWalkable(x, z)) walkableViolations++;
      const inst: PropInstance = {
        x,
        y: y + 0.04,
        z,
        yaw,
        sx: scale * (0.86 + rng.nextFloat() * 0.34),
        sy: scale * (0.76 + rng.nextFloat() * 0.36),
        sz: scale * (0.84 + rng.nextFloat() * 0.32),
        tintHex: isDire
          ? rng.nextFloat() > 0.5
            ? 0x5c5b66
            : 0x4b4752
          : rng.nextFloat() > 0.5
            ? 0x9aa292
            : 0x7e8a7c,
      };
      if (isDire) {
        direBoulders.push(inst);
      } else {
        const pick = rng.nextFloat();
        if (pick < 0.38) bouldersA.push(inst);
        else if (pick < 0.72) bouldersB.push(inst);
        else bouldersC.push(inst);
      }
      return true;
    };

    const pushOverhang = (x: number, z: number, scale: number, yBias = 0.05): void => {
      if (map.isWalkable(x, z)) return;
      const y = map.getHeightAt(x, z);
      if (y < -4.8) return;
      const yaw = computeOutwardCliffYaw(map, x, z) + (rng.nextFloat() - 0.5) * 0.45;
      const inst: PropInstance = {
        x,
        y: y + yBias,
        z,
        yaw,
        sx: scale * (0.9 + rng.nextFloat() * 0.28),
        sy: scale * (0.88 + rng.nextFloat() * 0.26),
        sz: scale * (0.9 + rng.nextFloat() * 0.28),
        tintHex:
          x > 8
            ? rng.nextFloat() > 0.5
              ? 0xc4a498
              : 0xa6867e
            : rng.nextFloat() > 0.5
              ? 0xd6e2c2
              : 0xbed0a8,
      };
      if (x > 8) overhangsDire.push(inst);
      else if (rng.nextFloat() < 0.62) overhangsRad.push(inst);
      else overhangsFern.push(inst);
    };

    // 1. Hero river-to-lane grass corners & flanks behind the 4 river brushes (exact focal vistas!)
    for (const xSign of [-1, 1] as const) {
      for (const zSign of [-1, 1] as const) {
        // Curved river-to-lane headland corner boulders (aligned to smoothed 14.6->11.0 plaza taper)
        const cornerPts: readonly [number, number, number][] = [
          [16.4, 17.4, 1.06],
          [17.6, 16.5, 1.08],
          [18.8, 15.6, 1.18],
          [19.9, 14.8, 1.12],
          [21.2, 13.8, 1.02],
          [22.4, 13.0, 0.96],
          [23.8, 12.2, 0.92],
          [11.8, 17.9, 0.98],
          [9.4, 17.9, 1.04],
          [13.8, 17.9, 0.92],
        ];
        for (const [ax, az, sc] of cornerPts) {
          const wx = xSign * (ax + (rng.nextFloat() - 0.5) * 0.35);
          const wz = zSign * (az + (rng.nextFloat() - 0.5) * 0.25);
          const ok = pushBoulder(wx, wz, sc, true);
          if (ok || Math.abs(ax) < 19.6) {
            pushOverhang(wx, wz, 1.08 + rng.nextFloat() * 0.24, 0.24);
          }
        }
        // Extra lush corner drape right at the grass-to-cliff tip flanking blue_river_north
        pushOverhang(xSign * 18.0, zSign * 14.3, 1.24, 0.26);
        pushOverhang(xSign * 16.5, zSign * 16.2, 1.2, 0.26);
        pushOverhang(xSign * 18.9, zSign * 12.8, 1.15, 0.22);
      }
    }

    // 2. Organic lane & base cliff-rim boulders + draping edge foliage (avoiding intact walls)
    const rimStep = 3.8 / Math.max(0.75, tierMul * 0.92);
    for (const xSign of [-1, 1] as const) {
      for (const zSign of [-1, 1] as const) {
        for (let ax = 22.5; ax <= 141.0; ax += rimStep) {
          const jx = xSign * (ax + (rng.nextFloat() - 0.5) * 1.4);
          const zStart = ax >= 92 ? 12.0 : ax >= 81 ? 6.8 : 8.5;
          const edgeZ = findOuterVoidEdgeZ(map, jx, zSign, zStart, 18.5);
          if (edgeZ === null) continue;
          const rz = zSign * (edgeZ + 0.15 + rng.nextFloat() * 0.65);

          // Skip central waterfall spillway slot
          if (Math.abs(jx) < 7.5 && edgeZ > 15.0) continue;

          const wave = Math.sin(ax * 0.37 + zSign * 1.4) * 0.5 + 0.5;
          if (wave > 0.3 || rng.nextFloat() < 0.45) {
            pushBoulder(jx, rz, 0.72 + rng.nextFloat() * 0.74);
          }
          if (rng.nextFloat() < (xSign < 0 ? 0.64 : 0.34) && !isNearSolidWall(jx, rz, 1.0)) {
            pushOverhang(
              jx + (rng.nextFloat() - 0.5) * 0.65,
              zSign * (edgeZ - 0.05 + rng.nextFloat() * 0.42),
              0.88 + rng.nextFloat() * 0.38,
              0.16,
            );
          }
        }
      }
    }

    // 3. Smooth wet riverbank stones & partially submerged mossy river cobbles
    for (const zSign of [-1, 1] as const) {
      // Bank-edge transition cobbles strictly on non-walkable outer riverbank cliff lip (skip spillway)
      const bankXs = [-16.6, -15.4, -13.8, -11.4, -9.2, -7.2, 7.6, 10.2, 12.8, 15.6];
      for (const bx of bankXs) {
        const cx = bx + (rng.nextFloat() - 0.5) * 0.55;
        const cz = zSign * (17.5 + rng.nextFloat() * 0.65);
        if (map.isWalkable(cx, cz)) continue;
        const by = map.getHeightAt(cx, cz);
        riverCobbles.push({
          x: cx,
          y: by - 0.05,
          z: cz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: 0.78 + rng.nextFloat() * 0.58,
          sy: 0.72 + rng.nextFloat() * 0.42,
          sz: 0.74 + rng.nextFloat() * 0.48,
          tintHex: bx < 0 ? (rng.nextFloat() > 0.5 ? 0x5c7064 : 0x4b5e58) : 0x3b4448,
        });
      }

      // Grounded wet shoreline stones hugging outer stone bridge wall (clear of cutwater piers ±10.2, ±3.4)
      const bridgeSeamXs = [-8.1, -5.6, -1.3, 1.3, 5.6, 8.1];
      for (const bx of bridgeSeamXs) {
        const cx = bx + (rng.nextFloat() - 0.5) * 0.45;
        const cz = zSign * (6.28 + rng.nextFloat() * 0.52);
        if (Math.abs(Math.abs(cx) - 10.2) < 1.2 || Math.abs(Math.abs(cx) - 3.4) < 1.2) continue;
        const by = map.getHeightAt(cx, cz);
        riverCobbles.push({
          x: cx,
          y: by - 0.03,
          z: cz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: 0.55 + rng.nextFloat() * 0.44,
          sy: 0.52 + rng.nextFloat() * 0.28,
          sz: 0.52 + rng.nextFloat() * 0.38,
          tintHex: bx < 0 ? 0x627368 : 0x4b5458,
        });
      }

      // Partially submerged mossy cobbles resting on the shallow teal riverbed
      const subCount = Math.round(34 * tierMul);
      for (let i = 0; i < subCount; i++) {
        const sx = (rng.nextFloat() * 2 - 1) * 14.5;
        const sz = zSign * (7.2 + rng.nextFloat() * 7.8);
        if (Math.abs(sx) < 2.2 && Math.abs(sz - zSign * 12.0) < 2.4) continue; // Keep tidal rune clear
        const by = map.getHeightAt(sx, sz);
        if (by > waterY - 0.16) continue;
        riverCobbles.push({
          x: sx,
          y: by - 0.02,
          z: sz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: 0.58 + rng.nextFloat() * 0.64,
          sy: 0.52 + rng.nextFloat() * 0.36,
          sz: 0.54 + rng.nextFloat() * 0.56,
          tintHex:
            rng.nextFloat() > 0.45 ? (sx < 0 ? 0x4d685e : 0x3c4d4e) : sx < 0 ? 0x5f7466 : 0x465252,
        });
      }
    }

    const push = (b: InstancedMeshBatch | null): void => {
      if (b) this.batches.push(b);
    };
    push(makeBatch('sw.tb.bouldersA', boulderAMesh, boulderMat, bouldersA));
    push(makeBatch('sw.tb.bouldersB', boulderBMesh, boulderMat, bouldersB));
    push(makeBatch('sw.tb.bouldersC', boulderCMesh, boulderMat, bouldersC));
    push(makeBatch('sw.tb.direBoulders', boulderAMesh, direBoulderMat, direBoulders));
    push(makeBatch('sw.tb.overhangRad', overhangMesh, overhangMat, overhangsRad));
    push(makeBatch('sw.tb.overhangFern', overhangMesh, overhangFernMat, overhangsFern));
    push(makeBatch('sw.tb.overhangDire', overhangMesh, direOverhangMat, overhangsDire));
    push(makeBatch('sw.tb.riverCobbles', cobbleMesh, cobbleMat, riverCobbles));

    this.stats = {
      boulderCount: bouldersA.length + bouldersB.length + bouldersC.length + direBoulders.length,
      overhangCount: overhangsRad.length + overhangsFern.length + overhangsDire.length,
      riverCobbleCount: riverCobbles.length,
      walkableViolations,
    };
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.batches;
  }

  public getStats(): TerrainBoundaryStats {
    return this.stats;
  }
}
