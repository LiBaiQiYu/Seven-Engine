import type { QualityTier } from '@ure/core';
import { GRASS_INSTANCE_STRIDE } from '@ure/dynamics';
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
  type GrassBatch,
  type GrassInteractorUniform,
  type InstancedMeshBatch,
  type MeshHandle,
} from '@ure/renderer-core';
import type { CompiledMap } from '../../sim/map-compiler';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';
import {
  buildBroadleafPlantMesh,
  buildBrushSkirtClumpMesh,
  buildMossCushionMesh,
} from './vegetation-asset-library';

export interface GroundCoverTextures {
  readonly mossTex?: UploadedPbrTextureSet | undefined;
  readonly broadleafTex?: UploadedPbrTextureSet | undefined;
  readonly wildflowerTex?: UploadedPbrTextureSet | undefined;
  readonly volcanicTex?: UploadedPbrTextureSet | undefined;
  readonly pebbleTex?: UploadedPbrTextureSet | undefined;
  readonly fallenLeafTex?: UploadedPbrTextureSet | undefined;
}

export interface GroundCoverPlacementStats {
  readonly xsBladeCount: number;
  readonly sBladeCount: number;
  readonly mossCount: number;
  readonly broadleafCount: number;
  readonly wildflowerCount: number;
  readonly volcanicCount: number;
  readonly pebbleCount: number;
  readonly fallenLeafCount: number;
  readonly centerLaneViolations: number;
}

interface PropTransform {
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

function hash2Int(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2Int(xi, yi, seed);
  const b = hash2Int(xi + 1, yi, seed);
  const c = hash2Int(xi, yi + 1, seed);
  const d = hash2Int(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function colonyMask(x: number, z: number): number {
  return (
    valueNoise2(x * 0.13 + 4.1, z * 0.17 - 1.9, 61) * 0.58 +
    valueNoise2(x * 0.31 - 2.3, z * 0.29 + 5.7, 97) * 0.42
  );
}

function getTierScale(tier: QualityTier): number {
  if (tier === 'performance') return 0.58;
  if (tier === 'balanced') return 1.0;
  return 1.24;
}

function findRimZ(
  map: CompiledMap,
  x: number,
  side: -1 | 1,
  zStart: number,
  zEnd: number,
): number | null {
  for (let z = zStart; z <= zEnd; z += 0.45) {
    if (!map.isWalkable(x, side * z)) return z;
  }
  return null;
}

/**
 * Compact double-faced outward-CCW 3-segment grass blade (`14` verts, `30` indices)
 * guaranteeing `ny > 0` on both faces so XS/S ground cover never turns black in shadows.
 */
export function buildGroundCoverBladeMesh(id = 'sw.gc.blade'): Mesh {
  const rows: readonly [number, number, number, number][] = [
    [0.0, 0.44, 0.0, 0.38],
    [0.34, 0.5, 0.08, 0.48],
    [0.7, 0.3, 0.24, 0.62],
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const ht = 0.006;

  // Front face (0..6)
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, ny] = r;
    pos.push(-hw, y, z + ht, hw, y, z + ht);
    norm.push(-0.28, ny, 0.88, 0.28, ny, 0.88);
    uv.push(0, y, 1, y);
  }
  pos.push(0, 1.0, 0.42 + ht);
  norm.push(0, 0.8, 0.6);
  uv.push(0.5, 1.0);
  idx.push(0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6);

  // Back face (7..13) — positive upward ny
  const bo = 7;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const [y, hw, z, ny] = r;
    pos.push(-hw, y, z - ht, hw, y, z - ht);
    norm.push(-0.28, ny * 0.92, -0.88, 0.28, ny * 0.92, -0.88);
    uv.push(0, y, 1, y);
  }
  pos.push(0, 1.0, 0.42 - ht);
  norm.push(0, 0.74, -0.67);
  uv.push(0.5, 1.0);
  idx.push(
    bo,
    bo + 2,
    bo + 1,
    bo + 1,
    bo + 2,
    bo + 3,
    bo + 2,
    bo + 4,
    bo + 3,
    bo + 3,
    bo + 4,
    bo + 5,
    bo + 4,
    bo + 6,
    bo + 5,
  );

  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(pos),
        Float32Array.from(norm),
        Float32Array.from(uv),
      ),
      indices: createIndexArray(idx, 14),
    }),
  ]);
}

/** Compact cluster of 5 smooth ground-hugging stones/pebbles (`y: -0.02..+0.09m`). */
export function buildPebbleClusterMesh(id = 'sw.gc.pebbles'): Mesh {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const stones: readonly [number, number, number, number, number][] = [
    [0.0, 0.0, 0.14, 0.075, 0.11],
    [0.18, 0.09, 0.095, 0.055, 0.085],
    [-0.16, 0.08, 0.105, 0.06, 0.09],
    [0.06, -0.16, 0.085, 0.048, 0.075],
    [-0.12, -0.12, 0.07, 0.042, 0.065],
  ];
  const segs = 6;
  for (let s = 0; s < stones.length; s++) {
    const st = stones[s];
    if (!st) continue;
    const [cx, cz, rx, ry, rz] = st;
    const baseV = pos.length / 3;
    pos.push(cx, ry, cz);
    norm.push(0, 1, 0);
    uv.push(0.5, 0.5);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2 + s * 0.7;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      pos.push(cx + dx * rx, -0.02, cz + dz * rz);
      const nl = Math.hypot(dx * 0.75, 0.65, dz * 0.75) || 1;
      norm.push((dx * 0.75) / nl, 0.65 / nl, (dz * 0.75) / nl);
      uv.push(0.5 + dx * 0.4, 0.5 + dz * 0.4);
    }
    for (let i = 0; i < segs; i++) {
      idx.push(baseV, baseV + i + 2, baseV + i + 1);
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

/** Scatter of 6 tiny ground-resting fallen leaves (`y: +0.012..+0.028m`) around turf & brush bases. */
export function buildFallenLeafScatterMesh(id = 'sw.gc.fallenLeaves'): Mesh {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const leaves: readonly [number, number, number, number][] = [
    [0.0, 0.0, 0.2, 0.14],
    [0.26, 0.18, 1.35, 0.11],
    [-0.24, 0.16, 2.48, 0.12],
    [0.14, -0.24, -0.82, 0.13],
    [-0.2, -0.2, 3.85, 0.1],
    [0.34, -0.06, 0.72, 0.095],
  ];
  for (let i = 0; i < leaves.length; i++) {
    const lv = leaves[i];
    if (!lv) continue;
    const [cx, cz, yaw, len] = lv;
    const ca = Math.cos(yaw);
    const sa = Math.sin(yaw);
    const sx = -sa;
    const sz = ca;
    const hw = len * 0.44;
    const yBase = 0.014 + (i % 3) * 0.005;
    const baseV = pos.length / 3;
    pos.push(
      cx + ca * len,
      yBase + 0.01,
      cz + sa * len,
      cx + sx * hw,
      yBase,
      cz + sz * hw,
      cx - ca * len * 0.9,
      yBase + 0.008,
      cz - sa * len * 0.9,
      cx - sx * hw,
      yBase,
      cz - sz * hw,
    );
    norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    uv.push(0.5, 1, 0, 0.5, 0.5, 0, 1, 0.5);
    idx.push(baseV, baseV + 3, baseV + 2, baseV, baseV + 2, baseV + 1);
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

function makePropBatch(
  id: string,
  mesh: MeshHandle,
  tex: UploadedPbrTextureSet | undefined,
  list: readonly PropTransform[],
  roughness: number,
): InstancedMeshBatch | null {
  if (!tex || list.length === 0) return null;
  const mat = new Material({
    id: `${id}.mat`,
    shadingModel: 'pbr',
    baseColor: { r: 1, g: 1, b: 1, a: 1 },
    baseColorTexture: tex.albedo,
    normalTexture: tex.normal,
    normalScale: 0.9,
    metallicRoughnessTexture: tex.mr,
    alphaMode: 'mask',
    alphaCutoff: 0.4,
    doubleSided: true,
    roughness,
    metallic: 0,
    castShadow: false,
    receiveShadow: true,
  });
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
    material: mat,
    instanceData: data,
    instanceCount: list.length,
    castShadow: false,
    version: 1,
  };
}

/**
 * Independent XS / S Ground Cover System bridging stone roads, shoulders, riverbanks & rock bases:
 * - Organic colony-noise placement (ZERO uniform grids, ZERO straight green strips)
 * - Strictly excludes central paved carriageway (`|z| < 4.2` lane, `|z| < 3.6` bridge/ramps)
 * - Strictly excludes tactical brush interiors (complements `TacticalBrushVisualSystem`)
 */
export class GroundCoverSystem {
  private readonly bladeMesh: MeshHandle;
  private readonly xsData: Float32Array;
  private readonly xsCount: number;
  private readonly sData: Float32Array;
  private readonly sCount: number;
  private readonly batches: InstancedMeshBatch[] = [];
  private readonly stats: GroundCoverPlacementStats;

  private readonly xsBaseColor = colorLin(0x203820);
  private readonly xsTipColor = colorLin(0x4c6b36);
  private readonly xsSssColor = colorLin(0x6a8a48);
  private readonly sBaseColor = colorLin(0x1b321e);
  private readonly sTipColor = colorLin(0x446434);
  private readonly sSssColor = colorLin(0x628244);

  public constructor(
    renderer: ForwardRenderer,
    map: CompiledMap,
    qualityTier: QualityTier = 'balanced',
    textures: GroundCoverTextures = {},
  ) {
    this.bladeMesh = renderer.uploadMesh(buildGroundCoverBladeMesh('sw.gc.blade'));
    const rng = new SeededRandom(0x6c002026);
    const scale = getTierScale(qualityTier);
    const waterY = map.blueprint.waterLevel;

    const xsMax = Math.round(2400 * scale);
    const sMax = Math.round(2200 * scale);
    const xsBuf = new Float32Array(xsMax * GRASS_INSTANCE_STRIDE);
    const sBuf = new Float32Array(sMax * GRASS_INSTANCE_STRIDE);
    let xsPlaced = 0;
    let sPlaced = 0;
    let centerLaneViolations = 0;

    const pushGrass = (
      buf: Float32Array,
      cursor: number,
      max: number,
      cx: number,
      cz: number,
      count: number,
      spreadR: number,
      minH: number,
      maxH: number,
      minW: number,
      maxW: number,
    ): number => {
      let c = cursor;
      for (let i = 0; i < count && c < max; i++) {
        const a = rng.nextFloat() * Math.PI * 2;
        const r = Math.sqrt(rng.nextFloat()) * spreadR;
        const bx = cx + Math.cos(a) * r;
        const bz = cz + Math.sin(a) * r;
        if (Math.abs(bx) < 92 && Math.abs(bz) < 4.2 && Math.abs(bx) >= 18) continue;
        if (Math.abs(bx) < 18 && Math.abs(bz) < 4.0) continue;
        if (map.getBrushAt(bx, bz) !== null) continue;
        const by = map.getHeightAt(bx, bz);
        if (by < waterY - 0.04) continue;
        const o = c * GRASS_INSTANCE_STRIDE;
        buf[o] = bx;
        buf[o + 1] = by - 0.015;
        buf[o + 2] = bz;
        buf[o + 3] = rng.nextFloat() * Math.PI * 2;
        buf[o + 4] = minH + rng.nextFloat() * (maxH - minH);
        buf[o + 5] = minW + rng.nextFloat() * (maxW - minW);
        buf[o + 6] = rng.nextFloat() * 0.58;
        buf[o + 7] = 0.22 + rng.nextFloat() * 0.34;
        c++;
      }
      return c;
    };

    const mossList: PropTransform[] = [];
    const broadleafList: PropTransform[] = [];
    const wildflowerList: PropTransform[] = [];
    const volcanicList: PropTransform[] = [];
    const pebbleList: PropTransform[] = [];
    const fallenLeafList: PropTransform[] = [];

    const recordCenterCheck = (z: number): void => {
      if (Math.abs(z) < 3.5) centerLaneViolations++;
    };

    // 1. Radiant organic colonies: XS stone-edge specks, S turf-shoulder clumps, moss, broadleaf & wildflowers
    for (let x = -140; x <= -15; x += 2.3) {
      const absX = Math.abs(x);
      for (const side of [-1, 1] as const) {
        const jx = x + (rng.nextFloat() - 0.5) * 1.7;
        const rim = findRimZ(map, jx, side, absX >= 92 ? 11.0 : 8.0, 18.0);
        if (rim === null) continue;

        const m = colonyMask(jx, side * rim);
        // XS mortar/flagstone edge tufts (sparse natural colonies strictly outside central lane)
        if (m > 0.44 && xsPlaced < xsMax) {
          const edgeZ = side * (4.3 + rng.nextFloat() * Math.max(0.8, rim - 4.7));
          if (map.isWalkable(jx, edgeZ) && map.getBrushAt(jx, edgeZ) === null) {
            const extra = m > 0.64 ? 6 : 4;
            xsPlaced = pushGrass(
              xsBuf,
              xsPlaced,
              xsMax,
              jx,
              edgeZ,
              extra,
              0.42,
              0.14,
              0.3,
              0.06,
              0.095,
            );
          }
        }
        // XS dense tufts tucked right against parapet base
        if (m > 0.38 && xsPlaced < xsMax) {
          const pz = side * (rim - 0.25 + (rng.nextFloat() - 0.5) * 0.55);
          xsPlaced = pushGrass(xsBuf, xsPlaced, xsMax, jx, pz, 5, 0.38, 0.16, 0.32, 0.065, 0.1);
        }

        // S fuller clumps along shoulder turf & parapet edges (strictly |z| >= 5.2!)
        if (m > 0.48 && sPlaced < sMax) {
          const sz = side * (rim - 0.18 + (rng.nextFloat() - 0.5) * 0.6);
          if (Math.abs(sz) >= 5.2) {
            sPlaced = pushGrass(
              sBuf,
              sPlaced,
              sMax,
              jx,
              sz,
              8 + Math.floor(rng.nextFloat() * 6),
              0.52,
              0.34,
              0.7,
              0.09,
              0.145,
            );
          }
        }
        if (absX >= 18 && absX <= 86 && m > 0.56 && sPlaced < sMax) {
          const shoulderZ = side * (6.3 + rng.nextFloat() * Math.max(0.6, rim - 6.8));
          if (map.isWalkable(jx, shoulderZ) && map.getBrushAt(jx, shoulderZ) === null) {
            sPlaced = pushGrass(
              sBuf,
              sPlaced,
              sMax,
              jx,
              shoulderZ,
              8 + Math.floor(rng.nextFloat() * 5),
              0.58,
              0.34,
              0.68,
              0.09,
              0.145,
            );
          }
        }

        // Damp Radiant moss cushions tucked inward onto the flat green turf shoulder
        if (m > 0.42 && rng.nextFloat() < 0.78 * Math.min(1, scale + 0.15)) {
          const mz = side * Math.max(5.2, rim - 0.45 - rng.nextFloat() * 0.85);
          const my = map.getHeightAt(jx, mz);
          if (my >= -0.25 && map.getBrushAt(jx, mz) === null && Math.abs(mz) >= 4.2) {
            recordCenterCheck(mz);
            mossList.push({
              x: jx,
              y: my - 0.01,
              z: mz,
              yaw: rng.nextFloat() * Math.PI * 2,
              sx: 0.82 + rng.nextFloat() * 0.58,
              sy: 0.85 + rng.nextFloat() * 0.45,
              sz: 0.82 + rng.nextFloat() * 0.58,
              tintHex: rng.nextFloat() > 0.5 ? 0x8ea964 : 0x728e4e,
            });
          }
        }

        // Broadleaf rosettes & sunny wildflower pockets on flat turf shoulder (zero central lane overlap)
        if (m > 0.42 && rng.nextFloat() < 0.78 * scale) {
          const px = jx + (rng.nextFloat() - 0.5) * 0.7;
          const pz = side * Math.max(5.2, rim - 0.45 - rng.nextFloat() * 0.85);
          const py = map.getHeightAt(px, pz);
          if (py >= -0.25 && map.getBrushAt(px, pz) === null) {
            recordCenterCheck(pz);
            if (rng.nextFloat() < 0.58) {
              broadleafList.push({
                x: px,
                y: py - 0.02,
                z: pz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.88 + rng.nextFloat() * 0.44,
                sy: 0.82 + rng.nextFloat() * 0.4,
                sz: 0.88 + rng.nextFloat() * 0.44,
                tintHex: rng.nextFloat() > 0.5 ? 0xd6e0c2 : 0xbac8a0,
              });
            } else {
              wildflowerList.push({
                x: px,
                y: py - 0.02,
                z: pz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.86 + rng.nextFloat() * 0.44,
                sy: 0.8 + rng.nextFloat() * 0.4,
                sz: 0.86 + rng.nextFloat() * 0.44,
                tintHex: rng.nextFloat() > 0.5 ? 0xe8ebd4 : 0xcfd6b8,
              });
            }
          }
        }
        // Subtle scattered stone pebbles & fallen leaves bridging shoulder flagstones to turf
        if (m > 0.34 && rng.nextFloat() < 0.62 * scale) {
          const sx = jx + (rng.nextFloat() - 0.5) * 1.1;
          const sz = side * Math.max(4.4, rim - 0.65 - rng.nextFloat() * 2.1);
          const sy = map.getHeightAt(sx, sz);
          if (sy >= -0.25 && map.getBrushAt(sx, sz) === null) {
            recordCenterCheck(sz);
            if (rng.nextFloat() < 0.52) {
              pebbleList.push({
                x: sx,
                y: sy,
                z: sz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.82 + rng.nextFloat() * 0.62,
                sy: 0.78 + rng.nextFloat() * 0.44,
                sz: 0.82 + rng.nextFloat() * 0.62,
                tintHex: rng.nextFloat() > 0.5 ? 0x8e9688 : 0x767d76,
              });
            } else {
              fallenLeafList.push({
                x: sx,
                y: sy,
                z: sz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.9 + rng.nextFloat() * 0.65,
                sy: 1.0,
                sz: 0.9 + rng.nextFloat() * 0.65,
                tintHex: rng.nextFloat() > 0.48 ? 0x8a7d46 : 0x9b663c,
              });
            }
          }
        }
      }
    }

    // 2. Central riverbank wet edge moss, pebbles & broadleaf (strictly outside waterbed & central bridge deck)
    for (const side of [-1, 1] as const) {
      for (const bx of [-16.2, -14.8, -11.4, -8.8, -5.0, -3.9, 4.4, 8.6, 11.6, 15.2]) {
        const bz = side * (bx < 0 ? 15.6 + rng.nextFloat() * 1.4 : 15.8 + rng.nextFloat() * 1.2);
        const by = map.getHeightAt(bx, bz);
        if (by < waterY - 0.04 || map.getBrushAt(bx, bz) !== null) continue;
        recordCenterCheck(bz);
        mossList.push({
          x: bx,
          y: by - 0.01,
          z: bz,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: 0.8 + rng.nextFloat() * 0.45,
          sy: 0.82 + rng.nextFloat() * 0.32,
          sz: 0.8 + rng.nextFloat() * 0.45,
          tintHex: bx < 0 ? 0x84a45e : 0x4f5a50,
        });
        pebbleList.push({
          x: bx + (rng.nextFloat() - 0.5) * 0.9,
          y: by,
          z: bz + (rng.nextFloat() - 0.5) * 0.65,
          yaw: rng.nextFloat() * Math.PI * 2,
          sx: 0.78 + rng.nextFloat() * 0.46,
          sy: 0.75 + rng.nextFloat() * 0.35,
          sz: 0.78 + rng.nextFloat() * 0.46,
          tintHex: bx < 0 ? 0x6c7c72 : 0x525a60,
        });
        if (bx < 0 && rng.nextFloat() < 0.75) {
          broadleafList.push({
            x: bx + (rng.nextFloat() - 0.5) * 0.6,
            y: by - 0.02,
            z: bz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.85 + rng.nextFloat() * 0.35,
            sy: 0.82 + rng.nextFloat() * 0.32,
            sz: 0.85 + rng.nextFloat() * 0.35,
            tintHex: 0xdce4ca,
          });
        }
      }
    }

    // 3. Dire volcanic ground cover & dark basalt cliff-base moss (strictly off central lane)
    for (let x = 16; x <= 140; x += 2.9) {
      const absX = Math.abs(x);
      for (const side of [-1, 1] as const) {
        const jx = x + (rng.nextFloat() - 0.5) * 1.8;
        const rim = findRimZ(map, jx, side, absX >= 92 ? 11.0 : 8.0, 18.0);
        if (rim === null) continue;
        const m = colonyMask(jx + 11.7, side * rim - 3.3);
        if (m < 0.48) continue;

        const pz = side * (rim + 0.1 + (rng.nextFloat() - 0.5) * 0.85);
        const py = map.getHeightAt(jx, pz);
        if (py < waterY - 0.05 || map.getBrushAt(jx, pz) !== null || Math.abs(pz) < 5.2) continue;
        recordCenterCheck(pz);

        if (rng.nextFloat() < 0.58 * scale) {
          volcanicList.push({
            x: jx,
            y: py - 0.02,
            z: pz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.78 + rng.nextFloat() * 0.48,
            sy: 0.74 + rng.nextFloat() * 0.42,
            sz: 0.78 + rng.nextFloat() * 0.48,
            tintHex: rng.nextFloat() > 0.45 ? 0xe0ccc2 : 0xbca096,
          });
        } else {
          mossList.push({
            x: jx,
            y: py - 0.01,
            z: pz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.72 + rng.nextFloat() * 0.52,
            sy: 0.75 + rng.nextFloat() * 0.4,
            sz: 0.72 + rng.nextFloat() * 0.52,
            tintHex: rng.nextFloat() > 0.5 ? 0x465046 : 0x52463e,
          });
        }
        if (rng.nextFloat() < 0.44 * scale) {
          pebbleList.push({
            x: jx + (rng.nextFloat() - 0.5) * 0.85,
            y: py,
            z: side * Math.max(4.6, rim - 0.7 - rng.nextFloat() * 1.4),
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.78 + rng.nextFloat() * 0.58,
            sy: 0.72 + rng.nextFloat() * 0.4,
            sz: 0.78 + rng.nextFloat() * 0.58,
            tintHex: rng.nextFloat() > 0.5 ? 0x5a5860 : 0x4c4444,
          });
        }
      }
    }

    // 4. River-to-lane grass corner apron dressing (breaks bare smooth green strip beside river brushes)
    for (const xSign of [-1, 1] as const) {
      const isDire = xSign > 0;
      for (const zSign of [-1, 1] as const) {
        for (let i = 0; i < Math.round(14 * scale); i++) {
          const px = xSign * (15.0 + rng.nextFloat() * 5.8);
          const pz = zSign * (10.8 + rng.nextFloat() * 5.2);
          if (map.getBrushVolumeAt(px, pz) !== null) continue;
          const py = map.getHeightAt(px, pz);
          if (py < waterY + 0.1 || py < -0.55) continue;
          recordCenterCheck(pz);
          if (!isDire) {
            if (i % 3 === 0 && xsPlaced < xsMax) {
              xsPlaced = pushGrass(xsBuf, xsPlaced, xsMax, px, pz, 5, 0.45, 0.18, 0.38, 0.08, 0.12);
            } else if (i % 3 === 1) {
              mossList.push({
                x: px,
                y: py - 0.01,
                z: pz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.9 + rng.nextFloat() * 0.55,
                sy: 0.85 + rng.nextFloat() * 0.35,
                sz: 0.9 + rng.nextFloat() * 0.55,
                tintHex: rng.nextFloat() > 0.5 ? 0x6f8c4e : 0x5d7a42,
              });
            } else {
              broadleafList.push({
                x: px,
                y: py - 0.02,
                z: pz,
                yaw: rng.nextFloat() * Math.PI * 2,
                sx: 0.88 + rng.nextFloat() * 0.42,
                sy: 0.82 + rng.nextFloat() * 0.36,
                sz: 0.88 + rng.nextFloat() * 0.42,
                tintHex: rng.nextFloat() > 0.5 ? 0xd2e0c0 : 0xb8cca4,
              });
            }
          } else if (i % 2 === 0) {
            volcanicList.push({
              x: px,
              y: py - 0.02,
              z: pz,
              yaw: rng.nextFloat() * Math.PI * 2,
              sx: 0.82 + rng.nextFloat() * 0.42,
              sy: 0.78 + rng.nextFloat() * 0.35,
              sz: 0.82 + rng.nextFloat() * 0.42,
              tintHex: rng.nextFloat() > 0.5 ? 0xd6c0b8 : 0xb6968e,
            });
          } else {
            pebbleList.push({
              x: px,
              y: py,
              z: pz,
              yaw: rng.nextFloat() * Math.PI * 2,
              sx: 0.85 + rng.nextFloat() * 0.52,
              sy: 0.78 + rng.nextFloat() * 0.38,
              sz: 0.85 + rng.nextFloat() * 0.52,
              tintHex: 0x52525c,
            });
          }
        }
      }
    }

    // 5. Wet riverbank pebbles & fallen leaves around all 4 river brush bases
    for (const vol of map.brushVolumes) {
      if (!vol.biomeSlot.endsWith('river')) continue;
      const b = vol.bounds;
      const isDire = vol.biomeSlot === 'dire-river';
      for (let i = 0; i < 6; i++) {
        const px = b.minX - 0.6 + (b.maxX - b.minX + 1.2) * rng.nextFloat();
        const pz = b.minZ - 0.5 + (b.maxZ - b.minZ + 1.0) * rng.nextFloat();
        if (map.getBrushVolumeAt(px, pz) !== null) continue;
        const py = map.getHeightAt(px, pz);
        if (py < waterY - 0.04 || Math.abs(pz) < 4.2) continue;
        recordCenterCheck(pz);
        if (i < 3) {
          pebbleList.push({
            x: px,
            y: py,
            z: pz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.8 + rng.nextFloat() * 0.55,
            sy: 0.75 + rng.nextFloat() * 0.4,
            sz: 0.8 + rng.nextFloat() * 0.55,
            tintHex: isDire ? 0x484d52 : 0x627368,
          });
        } else {
          fallenLeafList.push({
            x: px,
            y: py,
            z: pz,
            yaw: rng.nextFloat() * Math.PI * 2,
            sx: 0.92 + rng.nextFloat() * 0.58,
            sy: 1.0,
            sz: 0.92 + rng.nextFloat() * 0.58,
            tintHex: isDire ? 0x6b4436 : 0x867d46,
          });
        }
      }
    }

    this.xsData = xsPlaced === xsMax ? xsBuf : xsBuf.subarray(0, xsPlaced * GRASS_INSTANCE_STRIDE);
    this.xsCount = xsPlaced;
    this.sData = sPlaced === sMax ? sBuf : sBuf.subarray(0, sPlaced * GRASS_INSTANCE_STRIDE);
    this.sCount = sPlaced;

    const push = (b: InstancedMeshBatch | null): void => {
      if (b) this.batches.push(b);
    };
    if (mossList.length > 0 && textures.mossTex) {
      push(
        makePropBatch(
          'sw.gc.moss',
          renderer.uploadMesh(buildMossCushionMesh('sw.gc.moss')),
          textures.mossTex,
          mossList,
          0.92,
        ),
      );
    }
    if (broadleafList.length > 0 && textures.broadleafTex) {
      push(
        makePropBatch(
          'sw.gc.broadleaf',
          renderer.uploadMesh(buildBroadleafPlantMesh('sw.gc.broadleaf')),
          textures.broadleafTex,
          broadleafList,
          0.86,
        ),
      );
    }
    if (wildflowerList.length > 0 && textures.wildflowerTex) {
      push(
        makePropBatch(
          'sw.gc.wildflowers',
          renderer.uploadMesh(buildBrushSkirtClumpMesh('sw.gc.wildflowers')),
          textures.wildflowerTex,
          wildflowerList,
          0.84,
        ),
      );
    }
    if (volcanicList.length > 0 && textures.volcanicTex) {
      push(
        makePropBatch(
          'sw.gc.volcanicPlants',
          renderer.uploadMesh(buildBroadleafPlantMesh('sw.gc.volcanicPlants')),
          textures.volcanicTex,
          volcanicList,
          0.9,
        ),
      );
    }
    if (pebbleList.length > 0 && textures.pebbleTex) {
      const pebbleData = new Float32Array(pebbleList.length * MESH_INSTANCE_FLOATS);
      for (let i = 0; i < pebbleList.length; i++) {
        const t = pebbleList[i];
        if (!t) continue;
        packMeshInstanceTRS(
          pebbleData,
          i,
          { x: t.x, y: t.y, z: t.z },
          t.yaw,
          t.sx,
          t.sy,
          t.sz,
          colorLin(t.tintHex),
        );
      }
      this.batches.push({
        id: 'sw.gc.pebbles',
        mesh: renderer.uploadMesh(buildPebbleClusterMesh('sw.gc.pebbles')),
        material: new Material({
          id: 'sw.gc.pebbles.mat',
          shadingModel: 'pbr',
          baseColor: { r: 1, g: 1, b: 1, a: 1 },
          baseColorTexture: textures.pebbleTex.albedo,
          normalTexture: textures.pebbleTex.normal,
          normalScale: 1.0,
          metallicRoughnessTexture: textures.pebbleTex.mr,
          roughness: 0.86,
          metallic: 0.02,
          castShadow: false,
          receiveShadow: true,
        }),
        instanceData: pebbleData,
        instanceCount: pebbleList.length,
        castShadow: false,
        version: 1,
      });
    }
    if (fallenLeafList.length > 0 && textures.fallenLeafTex) {
      const leafData = new Float32Array(fallenLeafList.length * MESH_INSTANCE_FLOATS);
      for (let i = 0; i < fallenLeafList.length; i++) {
        const t = fallenLeafList[i];
        if (!t) continue;
        packMeshInstanceTRS(
          leafData,
          i,
          { x: t.x, y: t.y, z: t.z },
          t.yaw,
          t.sx,
          t.sy,
          t.sz,
          colorLin(t.tintHex),
        );
      }
      this.batches.push({
        id: 'sw.gc.fallenLeaves',
        mesh: renderer.uploadMesh(buildFallenLeafScatterMesh('sw.gc.fallenLeaves')),
        material: new Material({
          id: 'sw.gc.fallenLeaves.mat',
          shadingModel: 'pbr',
          baseColor: { r: 1, g: 1, b: 1, a: 1 },
          roughness: 0.82,
          metallic: 0,
          castShadow: false,
          receiveShadow: true,
        }),
        instanceData: leafData,
        instanceCount: fallenLeafList.length,
        castShadow: false,
        version: 1,
      });
    }

    this.stats = {
      xsBladeCount: xsPlaced,
      sBladeCount: sPlaced,
      mossCount: mossList.length,
      broadleafCount: broadleafList.length,
      wildflowerCount: wildflowerList.length,
      volcanicCount: volcanicList.length,
      pebbleCount: pebbleList.length,
      fallenLeafCount: fallenLeafList.length,
      centerLaneViolations,
    };
  }

  public appendGrassBatches(
    out: GrassBatch[],
    interactors: readonly GrassInteractorUniform[],
  ): void {
    if (this.xsCount > 0) {
      out.push({
        id: 'sw.gc.xsTufts',
        bladeMesh: this.bladeMesh,
        instanceData: this.xsData,
        instanceCount: this.xsCount,
        instanceVersion: 1,
        baseColor: this.xsBaseColor,
        tipColor: this.xsTipColor,
        subsurfaceColor: this.xsSssColor,
        subsurfaceStrength: 0.78,
        windStrength: 0.72,
        roughness: 0.64,
        interactors,
      });
    }
    if (this.sCount > 0) {
      out.push({
        id: 'sw.gc.sClumps',
        bladeMesh: this.bladeMesh,
        instanceData: this.sData,
        instanceCount: this.sCount,
        instanceVersion: 1,
        baseColor: this.sBaseColor,
        tipColor: this.sTipColor,
        subsurfaceColor: this.sSssColor,
        subsurfaceStrength: 0.82,
        windStrength: 0.94,
        roughness: 0.62,
        interactors,
      });
    }
  }

  public getInstancedBatches(): readonly InstancedMeshBatch[] {
    return this.batches;
  }

  public getPlacementStats(): GroundCoverPlacementStats {
    return this.stats;
  }
}
