import {
  Mesh,
  MeshPrimitive,
  VERTEX_ATTRIBUTE_LOCATIONS,
  createBoxGeometry,
  createCapsuleGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createIndexArray,
  createInterleavedVertexBuffer,
  createPlaneGeometry,
  mergeMeshes,
  type VertexAttributeDesc,
  type VertexBufferData,
} from '@ure/geometry';
import { Color, Matrix4, Quaternion, Vector3 } from '@ure/math';
import type { TextureDesc } from '@ure/renderer-core';
import type { BrushZoneDef, MapBlueprint, StructureKind } from '../data/map-blueprint';
import type { CompiledMap } from '../sim/map-compiler';

/** Procedural Stage 0 Graybox mesh and grid-texture generator (zero external `.glb`). */

function hexToLinearRgb(hex: number): [number, number, number] {
  const c = new Color().fromHex(hex).convertSRGBToLinear();
  return [c.r, c.g, c.b];
}

const CLIFF_RADIANT = hexToLinearRgb(0x556252);
const CLIFF_DIRE = hexToLinearRgb(0x2b2e35);
const ABYSS_RADIANT = hexToLinearRgb(0x222b30);
const ABYSS_DIRE = hexToLinearRgb(0x13171e);

// Dual-biome geological rock-and-earth cliff palette (5-tier: moss overhang -> root soil -> weathered rock -> slate -> mist).
const CLIFF_RAD_BROW_MOSS = hexToLinearRgb(0x3a4e26);
const CLIFF_RAD_BROW_SOIL = hexToLinearRgb(0x544736);
const CLIFF_RAD_RIM = hexToLinearRgb(0x747c80);
const CLIFF_RAD_MID = hexToLinearRgb(0x545f6b);
const CLIFF_RAD_DEEP = hexToLinearRgb(0x546a82);

const CLIFF_RIVER_MID = hexToLinearRgb(0x5d7274);
const CLIFF_RIVER_DEEP = hexToLinearRgb(0x182834);

const CLIFF_DIRE_BROW_ASH = hexToLinearRgb(0x59463c);
const CLIFF_DIRE_BROW_SOIL = hexToLinearRgb(0x5e4237);
const CLIFF_DIRE_RIM = hexToLinearRgb(0x5c5352);
const CLIFF_DIRE_RUST = hexToLinearRgb(0x7a4e3d);
const CLIFF_DIRE_MID = hexToLinearRgb(0x363642);
const CLIFF_DIRE_DEEP = hexToLinearRgb(0x131622);

// Radiant (Blue side: mossy limestone, sunlit forest turf, sandstone courtyard)
const RAD_ROAD = hexToLinearRgb(0xb6b8a2);
const RAD_ROAD_MOSS = hexToLinearRgb(0x8b9b68);
const RAD_TURF_A = hexToLinearRgb(0x6f903e);
const RAD_TURF_B = hexToLinearRgb(0x8ea44c);
const RAD_DIRT = hexToLinearRgb(0x9d8c5b);
const RAD_COURT = hexToLinearRgb(0xc6c3ad);

// Dire (Red side: dark basalt stone, scorched volcanic ash earth, obsidian fortress)
const DIRE_ROAD = hexToLinearRgb(0x585b62);
const DIRE_ROAD_DUST = hexToLinearRgb(0x47423e);
const DIRE_ASH_A = hexToLinearRgb(0x5c4a3d);
const DIRE_ASH_B = hexToLinearRgb(0x423832);
const DIRE_COURT = hexToLinearRgb(0x474a53);

// Riverbed (wet mossy stones & shallow banks)
const RIVER_DEEP = hexToLinearRgb(0x213530);
const RIVER_SHALLOW = hexToLinearRgb(0x3e5446);

function terrainNoise(x: number, z: number): number {
  const n1 = Math.sin(x * 0.21 + z * 0.17) * Math.cos(x * 0.13 - z * 0.23);
  const n2 = Math.sin(x * 0.53 - z * 0.41) * 0.5;
  return Math.max(0, Math.min(1, 0.5 + n1 * 0.35 + n2 * 0.2));
}

const CLIFF_SPINE_HALF_LEN = 136;
const CLIFF_CAP_RADIUS = 18;
const CLIFF_PERIMETER = 4 * CLIFF_SPINE_HALF_LEN + 2 * Math.PI * CLIFF_CAP_RADIUS;
const CLIFF_U_SCALE = Math.round(CLIFF_PERIMETER * 0.075) / CLIFF_PERIMETER;

/**
 * Continuous stadium-perimeter arc-length UV projection for arena cliff walls.
 * Eliminates the 45° diagonal shear of `(wx + wz)` on north/south faces and guarantees
 * an exact integer tile count wrap at the far-west base cap (zero visible seam).
 */
export function computeCliffPerimeterU(wx: number, wz: number): number {
  let s: number;
  if (wx > CLIFF_SPINE_HALF_LEN) {
    s = CLIFF_SPINE_HALF_LEN + Math.atan2(wx - CLIFF_SPINE_HALF_LEN, -wz) * CLIFF_CAP_RADIUS;
    if (wz > 0 && wx - CLIFF_SPINE_HALF_LEN < 1e-6) {
      s = CLIFF_SPINE_HALF_LEN + Math.PI * CLIFF_CAP_RADIUS;
    }
  } else if (wx < -CLIFF_SPINE_HALF_LEN) {
    s =
      3 * CLIFF_SPINE_HALF_LEN +
      Math.PI * CLIFF_CAP_RADIUS +
      Math.atan2(-CLIFF_SPINE_HALF_LEN - wx, wz) * CLIFF_CAP_RADIUS;
  } else if (wz < 0) {
    s = wx;
  } else {
    s = CLIFF_SPINE_HALF_LEN + Math.PI * CLIFF_CAP_RADIUS + (CLIFF_SPINE_HALF_LEN - wx);
  }
  return s * CLIFF_U_SCALE;
}

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** Crisp 512x512 tiling texture representing a 5m x 5m architectural ruler grid (1m + 5m lines). */
export function buildMeterGridTexture(): TextureDesc {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const subCell = size / 5;

  for (let y = 0; y < size; y++) {
    const distMajorY = Math.min(y, size - y);
    const distMinorY = Math.min(y % subCell, subCell - (y % subCell));
    for (let x = 0; x < size; x++) {
      const distMajorX = Math.min(x, size - x);
      const distMinorX = Math.min(x % subCell, subCell - (x % subCell));

      let shade = 250;
      if (distMajorX <= 2.5 || distMajorY <= 2.5) {
        shade = 178;
      } else if (distMinorX <= 1.0 || distMinorY <= 1.0) {
        shade = 222;
      }
      const o = (y * size + x) * 4;
      data[o] = shade;
      data[o + 1] = shade;
      data[o + 2] = Math.min(255, shade + 2);
      data[o + 3] = 255;
    }
  }

  return {
    id: 'sw.graybox.grid',
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'srgb',
    wrapS: 'repeat',
    wrapT: 'repeat',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 8,
    data,
  };
}

function createTerrainAttributes(strideFloats: number): VertexAttributeDesc[] {
  return [
    {
      semantic: 'POSITION',
      location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
      components: 3,
      type: 'float32',
      strideBytes: strideFloats * 4,
      offsetBytes: 0,
    },
    {
      semantic: 'NORMAL',
      location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
      components: 3,
      type: 'float32',
      strideBytes: strideFloats * 4,
      offsetBytes: 12,
    },
    {
      semantic: 'TEXCOORD_0',
      location: VERTEX_ATTRIBUTE_LOCATIONS.TEXCOORD_0,
      components: 2,
      type: 'float32',
      strideBytes: strideFloats * 4,
      offsetBytes: 24,
    },
    {
      semantic: 'COLOR_0',
      location: VERTEX_ATTRIBUTE_LOCATIONS.COLOR_0,
      components: 4,
      type: 'float32',
      strideBytes: strideFloats * 4,
      offsetBytes: 32,
    },
  ];
}

function compactSubmesh(
  id: string,
  srcData: Float32Array,
  stride: number,
  srcIndices: readonly number[],
  totalVertices: number,
): Mesh {
  const remap = new Int32Array(totalVertices);
  remap.fill(-1);
  const compactIdx = new Array<number>(srcIndices.length);
  const compactVerts: number[] = [];
  let nextVert = 0;

  for (let i = 0; i < srcIndices.length; i++) {
    const src = srcIndices[i] ?? 0;
    let dst = remap[src] ?? -1;
    if (dst === -1) {
      dst = nextVert++;
      remap[src] = dst;
      const base = src * stride;
      for (let c = 0; c < stride; c++) {
        compactVerts.push(srcData[base + c] ?? 0);
      }
    }
    compactIdx[i] = dst;
  }

  const vertices: VertexBufferData = {
    data: new Float32Array(compactVerts),
    vertexCount: nextVert,
    strideBytes: stride * 4,
    attributes: createTerrainAttributes(stride),
  };
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(compactIdx, nextVert),
    }),
  ]);
}

function smoothStep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-4, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function buildTerrainGridData(map: CompiledMap): {
  w: number;
  d: number;
  vCount: number;
  stride: number;
  playableData: Float32Array;
  cliffData: Float32Array;
  isVoid: Uint8Array;
} {
  const hm = map.heightmap;
  const w = hm.widthSamples;
  const d = hm.depthSamples;
  const vCount = w * d;
  const stride = 12; // pos(3) + normal(3) + uv(2) + color(4)
  const playableData = new Float32Array(vCount * stride);
  const cliffData = new Float32Array(vCount * stride);
  const isVoid = new Uint8Array(vCount);

  const sampleH = (ix: number, iz: number): number => {
    const cx = Math.max(0, Math.min(w - 1, ix));
    const cz = Math.max(0, Math.min(d - 1, iz));
    return hm.heights[cz * w + cx] ?? 0;
  };

  for (let iz = 0; iz < d; iz++) {
    const wz = hm.originZ + iz * hm.cellSizeZ;
    for (let ix = 0; ix < w; ix++) {
      const idx = iz * w + ix;
      const wx = hm.originX + ix * hm.cellSizeX;
      isVoid[idx] = map.sampleAt(wx, wz).zone === 'void' ? 1 : 0;
    }
  }

  const samplePlayableH = (ix: number, iz: number, fallback: number): number => {
    const cx = Math.max(0, Math.min(w - 1, ix));
    const cz = Math.max(0, Math.min(d - 1, iz));
    const vIdx = cz * w + cx;
    return isVoid[vIdx] === 1 ? fallback : (hm.heights[vIdx] ?? fallback);
  };

  for (let iz = 0; iz < d; iz++) {
    const wz = hm.originZ + iz * hm.cellSizeZ;
    for (let ix = 0; ix < w; ix++) {
      const vIdx = iz * w + ix;
      const wx = hm.originX + ix * hm.cellSizeX;
      const wy = sampleH(ix, iz);

      // Unclamped heightmap normal matches HEAD cliff lighting exactly.
      const hL = sampleH(ix - 1, iz);
      const hR = sampleH(ix + 1, iz);
      const hD = sampleH(ix, iz - 1);
      const hU = sampleH(ix, iz + 1);
      const nxRaw = (hL - hR) / (2 * hm.cellSizeX);
      const nzRaw = (hD - hU) / (2 * hm.cellSizeZ);
      const nLen = Math.hypot(nxRaw, 1.0, nzRaw) || 1;
      const nx = nxRaw / nLen;
      const ny = 1.0 / nLen;
      const nz = nzRaw / nLen;

      // Playable-only normal prevents outer void drop-off from painting cobble triplanar onto rim tops.
      const pL = samplePlayableH(ix - 1, iz, wy);
      const pR = samplePlayableH(ix + 1, iz, wy);
      const pD = samplePlayableH(ix, iz - 1, wy);
      const pU = samplePlayableH(ix, iz + 1, wy);
      const pNxRaw = (pL - pR) / (2 * hm.cellSizeX);
      const pNzRaw = (pD - pU) / (2 * hm.cellSizeZ);
      const pNLen = Math.hypot(pNxRaw, 1.0, pNzRaw) || 1;
      const pNx = pNxRaw / pNLen;
      const pNy = 1.0 / pNLen;
      const pNz = pNzRaw / pNLen;

      const sample = map.sampleAt(wx, wz);
      const direT = Math.max(0, Math.min(1, (wx + 10) / 20)); // 0 = Radiant (-10), 1 = Dire (+10)
      const n = terrainNoise(wx, wz);
      const absZ = Math.abs(wz);
      let r: number;
      let g: number;
      let b: number;
      const uvX = ix / Math.max(1, w - 1);
      const uvY = iz / Math.max(1, d - 1);

      if (sample.zone === 'void') {
        const rim = lerpRgb(CLIFF_RADIANT, CLIFF_DIRE, direT);
        const abyss = lerpRgb(ABYSS_RADIANT, ABYSS_DIRE, direT);
        const tDeep = Math.max(0, Math.min(1, (-wy - 2.6) / 14.0));
        const rock = lerpRgb(rim, abyss, tDeep);
        const rockShade = 0.7 + ny * 0.34 + (n - 0.5) * 0.14;
        r = rock[0] * rockShade;
        g = rock[1] * rockShade;
        b = rock[2] * rockShade;
      } else if (sample.zone === 'river') {
        const shoreT = Math.max(0, Math.min(1, (absZ - 7.0) / 10.0));
        const bankTint = lerpRgb(RIVER_DEEP, RIVER_SHALLOW, shoreT * 0.65 + n * 0.35);
        r = bankTint[0] * (0.86 + n * 0.24);
        g = bankTint[1] * (0.86 + n * 0.24);
        b = bankTint[2] * (0.86 + n * 0.24);
      } else {
        // Radiant half vs Dire half organic biome blend
        const radTurf = lerpRgb(RAD_TURF_A, RAD_TURF_B, n);
        const radShoulder = lerpRgb(
          RAD_DIRT,
          radTurf,
          Math.max(0, Math.min(1, (absZ - 4.4) / 3.8)),
        );
        const radRoad = lerpRgb(RAD_ROAD, RAD_ROAD_MOSS, Math.max(0, n - 0.38) * 1.15);
        const radLane =
          sample.zone === 'highground'
            ? lerpRgb(RAD_COURT, radTurf, Math.max(0, Math.min(1, (absZ - 9.0) / 6.0)) * 0.65)
            : lerpRgb(radRoad, radShoulder, Math.max(0, Math.min(1, (absZ - 4.2) / 3.2)));

        const direAsh = lerpRgb(DIRE_ASH_A, DIRE_ASH_B, n);
        const direRoad = lerpRgb(DIRE_ROAD, DIRE_ROAD_DUST, Math.max(0, n - 0.35) * 1.1);
        const direLane =
          sample.zone === 'highground'
            ? lerpRgb(DIRE_COURT, direAsh, Math.max(0, Math.min(1, (absZ - 9.0) / 6.0)) * 0.58)
            : lerpRgb(direRoad, direAsh, Math.max(0, Math.min(1, (absZ - 4.2) / 3.2)));

        const baseRgb = lerpRgb(radLane, direLane, direT);
        const cliffRgb = lerpRgb(CLIFF_RADIANT, CLIFF_DIRE, direT);
        const cliffMix = ny < 0.84 ? Math.min(1, (0.84 - ny) / 0.34) : 0;
        const vary = 0.92 + n * 0.16;
        r = (baseRgb[0] + (cliffRgb[0] - baseRgb[0]) * cliffMix) * vary;
        g = (baseRgb[1] + (cliffRgb[1] - baseRgb[1]) * cliffMix) * vary;
        b = (baseRgb[2] + (cliffRgb[2] - baseRgb[2]) * cliffMix) * vary;
      }

      const dst = vIdx * stride;
      playableData[dst] = wx;
      playableData[dst + 1] = wy;
      playableData[dst + 2] = wz;
      playableData[dst + 3] = isVoid[vIdx] === 1 ? nx : pNx;
      playableData[dst + 4] = isVoid[vIdx] === 1 ? ny : pNy;
      playableData[dst + 5] = isVoid[vIdx] === 1 ? nz : pNz;
      playableData[dst + 6] = uvX;
      playableData[dst + 7] = uvY;
      playableData[dst + 8] = r;
      playableData[dst + 9] = g;
      playableData[dst + 10] = b;
      playableData[dst + 11] = 1;

      // Dual-biome rounded earthen brow -> fractured rock-and-earth cliff tint (preserves rim seams).
      const biomeT = smoothStep(-10, 10, wx);
      const riverCenter = Math.max(0, 1 - Math.abs(wx) / 16);
      const rimRefY =
        Math.abs(wx) >= map.blueprint.baseStartX
          ? 2.4
          : Math.abs(wx) <= map.blueprint.riverRampEndX &&
              Math.abs(wz) >= map.blueprint.riverRampInnerZ
            ? -1.4
            : 0.0;
      const dropBelowRim = rimRefY - wy;
      const rockExpose = smoothStep(2.0, 4.6, dropBelowRim);
      const browBlend = smoothStep(0.35, 2.25, dropBelowRim);
      const tMid = smoothStep(-3.4, -12.0, wy);
      const tDeep = smoothStep(-11.0, -21.0, wy);
      const strataPatch = terrainNoise(wx * 0.14 + 3.1, wy * 0.25 + wz * 0.11);

      const radBrow = lerpRgb(CLIFF_RAD_BROW_MOSS, CLIFF_RAD_BROW_SOIL, browBlend);
      const radWall = lerpRgb(CLIFF_RAD_RIM, CLIFF_RAD_MID, tMid);
      const radExposed = lerpRgb(radBrow, radWall, rockExpose);
      const radCol = lerpRgb(radExposed, CLIFF_RAD_DEEP, tDeep);

      const direBrow = lerpRgb(CLIFF_DIRE_BROW_ASH, CLIFF_DIRE_BROW_SOIL, browBlend);
      const direWall = lerpRgb(
        lerpRgb(CLIFF_DIRE_RIM, CLIFF_DIRE_RUST, strataPatch * 0.56 * (1 - tDeep)),
        CLIFF_DIRE_MID,
        tMid,
      );
      const direExposed = lerpRgb(direBrow, direWall, rockExpose);
      const direCol = lerpRgb(direExposed, CLIFF_DIRE_DEEP, tDeep);

      let cliffCol = lerpRgb(radCol, direCol, biomeT);
      if (riverCenter > 0.01) {
        const rivCol = lerpRgb(CLIFF_RIVER_MID, CLIFF_RIVER_DEEP, smoothStep(-3.0, -17.5, wy));
        cliffCol = lerpRgb(cliffCol, rivCol, riverCenter * 0.58);
      }
      // Calibrate multiplier around ~0.75-1.25 linear over the 384px canyon rock-and-earth albedo.
      const strataTone = 0.88 + strataPatch * 0.24;
      const rimGain = (2.45 - tDeep * 1.75) * (0.74 + ny * 0.3) * strataTone;
      const cr = Math.min(1.28, cliffCol[0] * rimGain);
      const cg = Math.min(1.28, cliffCol[1] * rimGain);
      const cb = Math.min(1.28, cliffCol[2] * rimGain);

      // Monumental canyon-scale wall UVs (fast 1-sample PBR, zero triplanar cost).
      cliffData[dst] = wx;
      cliffData[dst + 1] = wy;
      cliffData[dst + 2] = wz;
      cliffData[dst + 3] = nx;
      cliffData[dst + 4] = ny;
      cliffData[dst + 5] = nz;
      cliffData[dst + 6] = computeCliffPerimeterU(wx, wz);
      cliffData[dst + 7] = wy * 0.088;
      cliffData[dst + 8] = cr;
      cliffData[dst + 9] = cg;
      cliffData[dst + 10] = cb;
      cliffData[dst + 11] = 1;
    }
  }

  // Watertight organic contour rounding & earthen brow bevel on rim vertices (strictly visual only;
  // zero change to map.heightmap or navGrid, and identical displaced pos written to BOTH meshes).
  const isRim = new Uint8Array(vCount);
  const rimDispX = new Float32Array(vCount);
  const rimDispY = new Float32Array(vCount);
  const rimDispZ = new Float32Array(vCount);
  for (let iz = 1; iz < d - 1; iz++) {
    const wz = hm.originZ + iz * hm.cellSizeZ;
    for (let ix = 1; ix < w - 1; ix++) {
      const idx = iz * w + ix;
      if (isVoid[idx] === 1) continue;
      const wx = hm.originX + ix * hm.cellSizeX;
      // Keep central bridge & wingwall connection edges strictly rectilinear (zero wavy displacement).
      if (Math.abs(wx) <= 16.0 && Math.abs(wz) <= 7.0) continue;
      // Keep central river shoreline flush with water plane
      if (Math.abs(wx) <= 13.5 && map.sampleAt(wx, wz).zone === 'river') continue;
      let touchesVoid = false;
      for (let dz = -1; dz <= 1 && !touchesVoid; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          if (isVoid[(iz + dz) * w + (ix + dx)] === 1) {
            touchesVoid = true;
            break;
          }
        }
      }
      if (!touchesVoid) continue;
      isRim[idx] = 1;
      const dst = idx * stride;
      rimDispX[idx] = playableData[dst] ?? wx;
      rimDispY[idx] = playableData[dst + 1] ?? 0;
      rimDispZ[idx] = playableData[dst + 2] ?? wz;
    }
  }
  const tmpX = new Float32Array(rimDispX);
  const tmpZ = new Float32Array(rimDispZ);
  for (let pass = 0; pass < 2; pass++) {
    for (let iz = 1; iz < d - 1; iz++) {
      for (let ix = 1; ix < w - 1; ix++) {
        const idx = iz * w + ix;
        if (isRim[idx] !== 1) continue;
        let sx = 0;
        let sz = 0;
        let cnt = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            const nIdx = (iz + dz) * w + (ix + dx);
            if (isRim[nIdx] === 1) {
              sx += rimDispX[nIdx] ?? 0;
              sz += rimDispZ[nIdx] ?? 0;
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          tmpX[idx] = (rimDispX[idx] ?? 0) * 0.62 + (sx / cnt) * 0.38;
          tmpZ[idx] = (rimDispZ[idx] ?? 0) * 0.62 + (sz / cnt) * 0.38;
        }
      }
    }
    rimDispX.set(tmpX);
    rimDispZ.set(tmpZ);
  }
  for (let iz = 1; iz < d - 1; iz++) {
    const wz = hm.originZ + iz * hm.cellSizeZ;
    for (let ix = 1; ix < w - 1; ix++) {
      const idx = iz * w + ix;
      if (isRim[idx] !== 1) continue;
      const dst = idx * stride;
      const origX = playableData[dst] ?? 0;
      const origY = playableData[dst + 1] ?? 0;
      const origZ = playableData[dst + 2] ?? wz;
      // Local outward normal pointing into adjacent void drop-off
      let ox = 0;
      let oz = 0;
      let minNbrY = origY;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nIdx = (iz + dz) * w + (ix + dx);
          if (isVoid[nIdx] === 1) {
            ox += dx;
            oz += dz;
            const nyVal = hm.heights[nIdx] ?? origY;
            if (nyVal < minNbrY) minNbrY = nyVal;
          }
        }
      }
      const oLen = Math.hypot(ox, oz) || 1;
      ox /= oLen;
      oz /= oLen;
      const headlandWave = (terrainNoise(origX * 0.24 + 1.9, origZ * 0.24 - 2.3) - 0.5) * 0.56;
      const targetX = (rimDispX[idx] ?? origX) + ox * Math.max(-0.12, headlandWave);
      const targetZ = (rimDispZ[idx] ?? origZ) + oz * Math.max(-0.12, headlandWave);
      const dX = Math.max(-0.42, Math.min(0.42, targetX - origX));
      const dZ = Math.max(-0.42, Math.min(0.42, targetZ - origZ));
      const drop = Math.max(0, origY - minNbrY);
      const bevelY = Math.min(0.22, Math.max(0, drop - 0.5) * 0.085);
      const finalX = origX + dX;
      const finalY = origY - bevelY;
      const finalZ = origZ + dZ;

      playableData[dst] = finalX;
      playableData[dst + 1] = finalY;
      playableData[dst + 2] = finalZ;
      cliffData[dst] = finalX;
      cliffData[dst + 1] = finalY;
      cliffData[dst + 2] = finalZ;
      cliffData[dst + 6] = computeCliffPerimeterU(finalX, finalZ);
      cliffData[dst + 7] = finalY * 0.088;

      // Soften rim visual normal slightly outward so green shelf rounds softly into moss/soil lip
      const fNx = (playableData[dst + 3] ?? 0) * 0.62 + (cliffData[dst + 3] ?? 0) * 0.38;
      const fNy = (playableData[dst + 4] ?? 1) * 0.62 + (cliffData[dst + 4] ?? 1) * 0.38;
      const fNz = (playableData[dst + 5] ?? 0) * 0.62 + (cliffData[dst + 5] ?? 0) * 0.38;
      const fnLen = Math.hypot(fNx, fNy, fNz) || 1;
      playableData[dst + 3] = fNx / fnLen;
      playableData[dst + 4] = fNy / fnLen;
      playableData[dst + 5] = fNz / fnLen;
      // Blend rim cliff tint toward mossy root overhang directly matching playable edge
      if (origX < 6) {
        const edgeMix = 0.32;
        cliffData[dst + 8] =
          (cliffData[dst + 8] ?? 0) * (1 - edgeMix) + CLIFF_RAD_BROW_MOSS[0] * edgeMix;
        cliffData[dst + 9] =
          (cliffData[dst + 9] ?? 0) * (1 - edgeMix) + CLIFF_RAD_BROW_MOSS[1] * edgeMix;
        cliffData[dst + 10] =
          (cliffData[dst + 10] ?? 0) * (1 - edgeMix) + CLIFF_RAD_BROW_MOSS[2] * edgeMix;
      }
      rimDispY[idx] = bevelY;
    }
  }

  // Strictly interior void micro-crag sculpting + plunging abyss skirt + organic XZ smoothing.
  const sculpted = new Uint8Array(vCount);
  for (let iz = 1; iz < d - 1; iz++) {
    for (let ix = 1; ix < w - 1; ix++) {
      const idx = iz * w + ix;
      if (isVoid[idx] !== 1) continue;
      if (
        isVoid[idx - 1] !== 1 ||
        isVoid[idx + 1] !== 1 ||
        isVoid[idx - w] !== 1 ||
        isVoid[idx + w] !== 1
      ) {
        continue;
      }
      const dst = idx * stride;
      const wx = cliffData[dst] ?? 0;
      const wy = cliffData[dst + 1] ?? 0;
      const wz = cliffData[dst + 2] ?? 0;
      const rimRefY =
        Math.abs(wx) >= map.blueprint.baseStartX
          ? 2.4
          : Math.abs(wx) <= map.blueprint.riverRampEndX &&
              Math.abs(wz) >= map.blueprint.riverRampInnerZ
            ? -1.4
            : 0.0;
      if (wy >= rimRefY - 1.3) continue;
      const nx = cliffData[dst + 3] ?? 0;
      const nz = cliffData[dst + 5] ?? 0;
      const nA = terrainNoise(wx * 1.4 + 5.7, wz * 1.4 - 3.1) - 0.5;
      // Warped horizontal geological strata benches & vertical recessed fracture chutes
      const strataDip = Math.sin(wx * 0.11 + wz * 0.08) * 1.25;
      const benchPhase = (wy + strataDip) * 0.42;
      const strataBench =
        (Math.floor(benchPhase) * 0.5 + (benchPhase - Math.floor(benchPhase) > 0.72 ? 0.35 : 0)) *
        0.32;
      const nB = Math.round((terrainNoise(wx * 0.72, wz * 0.72 + 9.2) - 0.5) * 4) * 0.28;
      const chute = Math.abs(Math.sin(wx * 0.31 + wz * 0.24)) < 0.2 ? -0.52 : 0.22;
      const depthMask = Math.min(1, (rimRefY - 1.3 - wy) / 3.2);
      const dy = (nA * 0.48 + nB * 0.38) * depthMask;
      const extraDrop = wy < -13.5 ? Math.pow(Math.max(0, (-wy - 13.5) / 7.0), 1.6) * 14.0 : 0;
      const finalY = wy + dy - extraDrop;
      const disp = (nA * 0.78 + chute * 0.65 + (strataBench % 0.65) - 0.2) * depthMask;
      cliffData[dst] = wx + nx * disp;
      cliffData[dst + 1] = finalY;
      cliffData[dst + 2] = wz + nz * disp;
      cliffData[dst + 6] = (wx + nx * disp + wz + nz * disp) * 0.068;
      cliffData[dst + 7] = finalY * 0.088;
      // Subtle vertical water-erosion staining below river spillways & warm/cool strata breakup
      const strataTint = 0.92 + Math.sin((wy + strataDip) * 0.88) * 0.09;
      cliffData[dst + 8] =
        (cliffData[dst + 8] ?? 0) * strataTint * (1 + (chute > 0 ? 0.05 : -0.06));
      cliffData[dst + 9] =
        (cliffData[dst + 9] ?? 0) * (strataTint * 0.98) * (1 + (chute > 0 ? 0.03 : -0.05));
      cliffData[dst + 10] = (cliffData[dst + 10] ?? 0) * (2 - strataTint) * 0.98;
      if (Math.abs(wx) < 16 && wy < -2.4) {
        const runoff = 0.82 + 0.18 * (0.5 + 0.5 * Math.sin(wx * 1.15));
        cliffData[dst + 8] = (cliffData[dst + 8] ?? 0) * runoff;
        cliffData[dst + 9] = (cliffData[dst + 9] ?? 0) * (runoff + 0.03);
        cliffData[dst + 10] = (cliffData[dst + 10] ?? 0) * (runoff + 0.05);
      }
      // Dissolve plunged skirt smoothly into luminous alpine valley mist (Radiant) or dark ash fog (Dire).
      if (finalY < -14.0) {
        const fade = smoothStep(-14.0, -30.0, finalY);
        const biomeDire = smoothStep(-10, 10, wx);
        const mistR = 0.18 + (0.06 - 0.18) * biomeDire;
        const mistG = 0.27 + (0.08 - 0.27) * biomeDire;
        const mistB = 0.38 + (0.12 - 0.38) * biomeDire;
        cliffData[dst + 8] = (cliffData[dst + 8] ?? 0) * (1 - fade) + mistR * fade;
        cliffData[dst + 9] = (cliffData[dst + 9] ?? 0) * (1 - fade) + mistG * fade;
        cliffData[dst + 10] = (cliffData[dst + 10] ?? 0) * (1 - fade) + mistB * fade;
      }
      sculpted[idx] = 1;
    }
  }
  // 1-pass organic XZ Laplacian relaxation on sculpted interior cliff vertices to remove grid steps.
  const smoothX = new Float32Array(vCount);
  const smoothZ = new Float32Array(vCount);
  for (let iz = 1; iz < d - 1; iz++) {
    for (let ix = 1; ix < w - 1; ix++) {
      const idx = iz * w + ix;
      if (sculpted[idx] !== 1) continue;
      const dL = (idx - 1) * stride;
      const dR = (idx + 1) * stride;
      const dD = (idx - w) * stride;
      const dU = (idx + w) * stride;
      const avgX =
        ((cliffData[dL] ?? 0) +
          (cliffData[dR] ?? 0) +
          (cliffData[dD] ?? 0) +
          (cliffData[dU] ?? 0)) *
        0.25;
      const avgZ =
        ((cliffData[dL + 2] ?? 0) +
          (cliffData[dR + 2] ?? 0) +
          (cliffData[dD + 2] ?? 0) +
          (cliffData[dU + 2] ?? 0)) *
        0.25;
      const dst = idx * stride;
      smoothX[idx] = (cliffData[dst] ?? 0) * 0.6 + avgX * 0.4;
      smoothZ[idx] = (cliffData[dst + 2] ?? 0) * 0.6 + avgZ * 0.4;
    }
  }
  for (let iz = 1; iz < d - 1; iz++) {
    for (let ix = 1; ix < w - 1; ix++) {
      const idx = iz * w + ix;
      if (sculpted[idx] !== 1) continue;
      const dst = idx * stride;
      cliffData[dst] = smoothX[idx] ?? cliffData[dst] ?? 0;
      cliffData[dst + 2] = smoothZ[idx] ?? cliffData[dst + 2] ?? 0;
      cliffData[dst + 6] = ((cliffData[dst] ?? 0) + (cliffData[dst + 2] ?? 0)) * 0.068;
    }
  }
  for (let iz = 1; iz < d - 1; iz++) {
    for (let ix = 1; ix < w - 1; ix++) {
      const idx = iz * w + ix;
      if (sculpted[idx] !== 1) continue;
      const hL = cliffData[(idx - 1) * stride + 1] ?? 0;
      const hR = cliffData[(idx + 1) * stride + 1] ?? 0;
      const hD = cliffData[(idx - w) * stride + 1] ?? 0;
      const hU = cliffData[(idx + w) * stride + 1] ?? 0;
      const nxRaw = (hL - hR) / (2 * hm.cellSizeX);
      const nzRaw = (hD - hU) / (2 * hm.cellSizeZ);
      const nLen = Math.hypot(nxRaw, 1.0, nzRaw) || 1;
      const dst = idx * stride;
      cliffData[dst + 3] = nxRaw / nLen;
      cliffData[dst + 4] = 1.0 / nLen;
      cliffData[dst + 5] = nzRaw / nLen;
    }
  }

  return { w, d, vCount, stride, playableData, cliffData, isVoid };
}

/** Build terrain mesh from the exact compiled Heightmap samples with zone elevation vertex colors. */
export function buildGrayboxTerrainMesh(map: CompiledMap): Mesh {
  const hm = map.heightmap;
  const grid = buildTerrainGridData(map);
  const idxCount = hm.cellsX * hm.cellsZ * 6;
  const rawIdx: number[] = new Array<number>(idxCount);
  let k = 0;
  for (let iz = 0; iz < hm.cellsZ; iz++) {
    for (let ix = 0; ix < hm.cellsX; ix++) {
      const i00 = iz * grid.w + ix;
      const i10 = i00 + 1;
      const i01 = i00 + grid.w;
      const i11 = i01 + 1;
      // Match Heightmap diagonal split: (0,0)-(0,1)-(1,1) / (0,0)-(1,1)-(1,0).
      rawIdx[k++] = i00;
      rawIdx[k++] = i01;
      rawIdx[k++] = i11;
      rawIdx[k++] = i00;
      rawIdx[k++] = i11;
      rawIdx[k++] = i10;
    }
  }
  const vertices: VertexBufferData = {
    data: grid.playableData,
    vertexCount: grid.vCount,
    strideBytes: grid.stride * 4,
    attributes: createTerrainAttributes(grid.stride),
  };
  return new Mesh('sw.terrain', 'sw.terrain', [
    new MeshPrimitive({
      id: 'sw.terrain:p',
      vertices,
      indices: createIndexArray(rawIdx, grid.vCount),
    }),
  ]);
}

/**
 * Split the compiled heightmap into:
 * - `playable`: lane/highground/ramp/bridge/river triangles (for Stage 1 terrainSplat)
 * - `cliff`: all outer drop-off & abyss triangles touching `zone === 'void'` (exact original matte slate cliff PBR)
 * Shared rim vertices keep identical positions for zero cracks and zero overlap.
 */
export function buildGrayboxTerrainAndCliffMeshes(map: CompiledMap): {
  playable: Mesh;
  cliff: Mesh;
} {
  const hm = map.heightmap;
  const grid = buildTerrainGridData(map);
  const playableIdx: number[] = [];
  const cliffIdx: number[] = [];
  const pushTri = (a: number, b: number, c: number): void => {
    if (grid.isVoid[a] === 1 || grid.isVoid[b] === 1 || grid.isVoid[c] === 1) {
      // Skip flat outer abyss floor triangles (y <= -18.2) to open the true bottomless 3D chasm.
      const ha = hm.heights[a] ?? 0;
      const hb = hm.heights[b] ?? 0;
      const hc = hm.heights[c] ?? 0;
      if (ha <= -18.2 && hb <= -18.2 && hc <= -18.2) return;
      cliffIdx.push(a, b, c);
    } else {
      playableIdx.push(a, b, c);
    }
  };
  for (let iz = 0; iz < hm.cellsZ; iz++) {
    for (let ix = 0; ix < hm.cellsX; ix++) {
      const i00 = iz * grid.w + ix;
      const i10 = i00 + 1;
      const i01 = i00 + grid.w;
      const i11 = i01 + 1;
      // Match Heightmap diagonal split: (0,0)-(0,1)-(1,1) / (0,0)-(1,1)-(1,0).
      pushTri(i00, i01, i11);
      pushTri(i00, i11, i10);
    }
  }
  return {
    playable: compactSubmesh(
      'sw.terrain',
      grid.playableData,
      grid.stride,
      playableIdx,
      grid.vCount,
    ),
    cliff: compactSubmesh('sw.cliff', grid.cliffData, grid.stride, cliffIdx, grid.vCount),
  };
}

export function buildBridgeParapetMesh(bp: MapBlueprint): Mesh {
  const bridge = bp.bridges[0];
  const halfLen = bridge?.halfLengthX ?? 10;
  const halfZ = bridge?.halfWidthZ ?? 4.5;
  const yBase = bridge?.deckHeight ?? 0;

  // Solid low carved parapet with -0.6m base lip anchoring cleanly into the bridge deck (zero floating gap)
  const skirtP = createBoxGeometry({ width: halfLen * 2, height: 0.6, depth: 0.68 }).primitives[0];
  const wallP = createBoxGeometry({ width: halfLen * 2, height: 0.72, depth: 0.56 }).primitives[0];
  const railP = createBoxGeometry({ width: halfLen * 2, height: 0.14, depth: 0.68 }).primitives[0];
  const midPostP = createBoxGeometry({ width: 0.78, height: 0.94, depth: 0.74 }).primitives[0];
  const midCapP = createBoxGeometry({ width: 0.94, height: 0.14, depth: 0.9 }).primitives[0];
  if (!skirtP || !wallP || !railP || !midPostP || !midCapP) {
    return createBoxGeometry({ width: halfLen * 2, height: 0.72, depth: 0.6 });
  }

  const parts: { primitive: MeshPrimitive; matrix: Matrix4 }[] = [];
  const zSides: readonly number[] = [-(halfZ + 0.28), halfZ + 0.28];
  const midPostXs: readonly number[] = [-halfLen * 0.5, 0, halfLen * 0.5];

  for (const zs of zSides) {
    parts.push({ primitive: skirtP, matrix: new Matrix4().makeTranslation(0, yBase - 0.3, zs) });
    parts.push({ primitive: wallP, matrix: new Matrix4().makeTranslation(0, yBase + 0.36, zs) });
    parts.push({ primitive: railP, matrix: new Matrix4().makeTranslation(0, yBase + 0.79, zs) });
    for (const px of midPostXs) {
      parts.push({
        primitive: midPostP,
        matrix: new Matrix4().makeTranslation(px, yBase + 0.47, zs),
      });
      parts.push({
        primitive: midCapP,
        matrix: new Matrix4().makeTranslation(px, yBase + 1.01, zs),
      });
    }
  }

  return mergeMeshes('sw.bridge.parapets', 'BridgeParapets', parts);
}

export function buildWaterPlaneMesh(bp: MapBlueprint): Mesh {
  return createPlaneGeometry({
    width: bp.riverRampEndX * 2 + 2,
    depth: bp.riverOuterZ * 2 + 2,
    widthSegments: 1,
    depthSegments: 1,
    id: 'sw.water',
  });
}

export function buildBrushVolumeMesh(brush: BrushZoneDef, map: CompiledMap): Mesh {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [px, pz] of brush.polygon) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const y = map.getHeightAt(cx, cz);
  const mesh = createBoxGeometry({
    width: Math.max(0.5, maxX - minX),
    height: 1.05,
    depth: Math.max(0.5, maxZ - minZ),
    id: `sw.brush.${brush.id}`,
  });
  const p = mesh.primitives[0];
  if (!p) return mesh;
  return mergeMeshes(`sw.brush.${brush.id}`, brush.id, [
    { primitive: p, matrix: new Matrix4().makeTranslation(cx, y + 0.525, cz) },
  ]);
}

export function buildRingMesh(id: string, innerR: number, outerR: number, segments = 48): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pos.push(ca * innerR, 0, sa * innerR, ca * outerR, 0, sa * outerR);
    nor.push(0, 1, 0, 0, 1, 0);
    uv.push(i / segments, 0, i / segments, 1);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const vertices = createInterleavedVertexBuffer(pos, nor, uv);
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      vertices,
      indices: createIndexArray(idx, vertices.vertexCount),
    }),
  ]);
}

export function buildStructureBodyMesh(kind: StructureKind, radius: number, height: number): Mesh {
  const plinth = createCylinderGeometry({
    radiusTop: radius * 0.92,
    radiusBottom: radius,
    height: 0.7,
    radialSegments: 16,
  });
  const plinthP = plinth.primitives[0];
  const plinthM = new Matrix4().makeTranslation(0, 0.35, 0);
  if (kind === 'nexus') {
    const core = createConeGeometry({ radius: radius * 0.78, height, radialSegments: 8 });
    const coreP = core.primitives[0];
    if (!plinthP || !coreP) return plinth;
    return mergeMeshes(`sw.struct.${kind}`, `Structure:${kind}`, [
      { primitive: plinthP, matrix: plinthM },
      { primitive: coreP, matrix: new Matrix4().makeTranslation(0, height * 0.5 + 0.5, 0) },
    ]);
  }
  if (kind === 'crystal') {
    const crystal = createBoxGeometry({
      width: radius * 1.1,
      height,
      depth: radius * 1.1,
    });
    const crystalP = crystal.primitives[0];
    if (!plinthP || !crystalP) return plinth;
    const rotY = new Quaternion().fromAxisAngle(Vector3.UP, Math.PI * 0.25);
    const crystalM = new Matrix4().compose({ x: 0, y: height * 0.5 + 0.5, z: 0 }, rotY, {
      x: 1,
      y: 1,
      z: 1,
    });
    return mergeMeshes(`sw.struct.${kind}`, `Structure:${kind}`, [
      { primitive: plinthP, matrix: plinthM },
      { primitive: crystalP, matrix: crystalM },
    ]);
  }
  const shaft = createCylinderGeometry({
    radiusTop: radius * 0.45,
    radiusBottom: radius * 0.68,
    height,
    radialSegments: 12,
  });
  const shaftP = shaft.primitives[0];
  if (!plinthP || !shaftP) return plinth;
  return mergeMeshes(`sw.struct.${kind}`, `Structure:${kind}`, [
    { primitive: plinthP, matrix: plinthM },
    { primitive: shaftP, matrix: new Matrix4().makeTranslation(0, height * 0.5 + 0.3, 0) },
  ]);
}

export function buildHeroAvatarMeshes(): { body: Mesh; arrow: Mesh; ring: Mesh } {
  const capsule = createCapsuleGeometry({ radius: 0.46, length: 1.05, id: 'sw.hero.cap' });
  const capP = capsule.primitives[0];
  const body = capP
    ? mergeMeshes('sw.hero.body', 'HeroBody', [
        { primitive: capP, matrix: new Matrix4().makeTranslation(0, 1.0, 0) },
      ])
    : capsule;
  const cone = createConeGeometry({ radius: 0.34, height: 0.75, radialSegments: 4 });
  const coneP = cone.primitives[0];
  const rotX = new Quaternion().fromAxisAngle(Vector3.RIGHT, Math.PI * 0.5);
  const arrowM = new Matrix4().compose({ x: 0, y: 0.28, z: 0.92 }, rotX, { x: 1, y: 1, z: 1 });
  const arrow = coneP
    ? mergeMeshes('sw.hero.arrow', 'HeroArrow', [{ primitive: coneP, matrix: arrowM }])
    : cone;
  const ring = buildRingMesh('sw.hero.ring', 0.58, 0.82, 32);
  return { body, arrow, ring };
}

export function buildPathLineMesh(
  id: string,
  maxSegments: number,
): { mesh: Mesh; data: Float32Array } {
  const vertexCount = maxSegments * 2;
  const stride = 6; // pos(3) + normal(3)
  const data = new Float32Array(vertexCount * stride);
  const vertices: VertexBufferData = {
    data,
    vertexCount,
    strideBytes: stride * 4,
    attributes: [
      {
        semantic: 'POSITION',
        location: VERTEX_ATTRIBUTE_LOCATIONS.POSITION,
        components: 3,
        type: 'float32',
        strideBytes: stride * 4,
        offsetBytes: 0,
      },
      {
        semantic: 'NORMAL',
        location: VERTEX_ATTRIBUTE_LOCATIONS.NORMAL,
        components: 3,
        type: 'float32',
        strideBytes: stride * 4,
        offsetBytes: 12,
      },
    ],
  };
  const mesh = new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:p`,
      topology: 'lines',
      vertices,
    }),
  ]);
  return { mesh, data };
}
