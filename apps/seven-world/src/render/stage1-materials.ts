import { type Mesh, createBoxGeometry, createPlaneGeometry, mergeMeshes } from '@ure/geometry';
import { Matrix4 } from '@ure/math';
import type { TextureDesc } from '@ure/renderer-core';

/**
 * Procedural Stage 1 PBR surface textures and voxel vegetation meshes (zero external `.glb`).
 * - Weathered stone masonry albedo (retaining crisp 1m / 5m ruler grid lines)
 * - Matching tangent-space stone normal map for directional lighting bevels
 * - Seamless water ripple normal map for scrolling river surface sheen
 * - Local-origin multi-blade voxel brush reed cluster mesh
 */

function hash2(x: number, y: number, seed = 1337): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbmTileable(u: number, v: number, baseFreq: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  for (let i = 0; i < 4; i++) {
    sum += smoothNoise(u * freq, v * freq, freq, seed + i * 31) * amp;
    freq *= 2;
    amp *= 0.5;
  }
  return sum;
}

function stoneHeightAt(u: number, v: number): number {
  const rows = 4;
  const cols = 3;
  const warpU = u + (fbmTileable(u, v, 4, 31) - 0.5) * 0.04;
  const warpV = v + (fbmTileable(u, v, 4, 57) - 0.5) * 0.04;
  const row = Math.floor((((warpV % 1) + 1) % 1) * rows);
  const rowShift = row % 2 === 1 ? 0.5 : (row % 3) * 0.23;
  const bu = (((warpU * cols + rowShift) % 1) + 1) % 1;
  const bv = (((warpV * rows) % 1) + 1) % 1;

  const seamX = Math.min(bu, 1 - bu);
  const seamY = Math.min(bv, 1 - bv);
  const cornerRound = Math.hypot(Math.max(0, 0.14 - seamX), Math.max(0, 0.14 - seamY));
  const rawDist = Math.min(seamX, seamY) - cornerRound * 0.45;
  const bevel = Math.max(0, Math.min(1, (rawDist - 0.015) / 0.085));
  const blockIdX = Math.floor((((warpU * cols + rowShift) % cols) + cols) % cols);
  const blockTone = (hash2(blockIdX, row, 19) - 0.5) * 0.18;
  const grain = (fbmTileable(u, v, 10, 7) - 0.5) * 0.24;
  const microPits = Math.max(0, fbmTileable(u, v, 16, 73) - 0.68) * -0.35;
  return bevel * 0.92 + blockTone + grain + microPits;
}

export function buildStage1StoneTextures(size = 512): {
  albedo: TextureDesc;
  normal: TextureDesc;
} {
  const albedoData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const h = stoneHeightAt(u, v);
      heights[y * size + x] = h;

      // Hand-laid Dota 2 weathered flagstones with soft mortar grooves & subtle organic grit.
      const mortar = Math.max(0, Math.min(1, (0.36 - h) / 0.36));
      const blotch = (fbmTileable(u, v, 6, 43) - 0.5) * 28;
      const baseShade = 196 + h * 54 + blotch - mortar * 48;
      const mossCrevice = mortar * Math.max(0, fbmTileable(u, v, 8, 97) - 0.42) * 1.1;

      const r = Math.max(26, Math.min(255, Math.round(baseShade * (1.0 - mossCrevice * 0.22))));
      const g = Math.max(28, Math.min(255, Math.round(baseShade * (1.0 + mossCrevice * 0.08))));
      const b = Math.max(28, Math.min(255, Math.round(baseShade * (0.98 - mossCrevice * 0.14))));

      const o = (y * size + x) * 4;
      albedoData[o] = r;
      albedoData[o + 1] = g;
      albedoData[o + 2] = b;
      albedoData[o + 3] = 255;
    }
  }

  const strength = 3.6;
  for (let y = 0; y < size; y++) {
    const y0 = (y - 1 + size) % size;
    const y1 = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const x0 = (x - 1 + size) % size;
      const x1 = (x + 1) % size;
      const hL = heights[y * size + x0] ?? 0;
      const hR = heights[y * size + x1] ?? 0;
      const hD = heights[y0 * size + x] ?? 0;
      const hU = heights[y1 * size + x] ?? 0;
      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const len = Math.hypot(dx, dy, 1) || 1;
      const o = (y * size + x) * 4;
      normalData[o] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      normalData[o + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      normalData[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      normalData[o + 3] = 255;
    }
  }

  return {
    albedo: {
      id: 'sw.stage1.stone.albedo',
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
      data: albedoData,
    },
    normal: {
      id: 'sw.stage1.stone.normal',
      width: size,
      height: size,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 8,
      data: normalData,
    },
  };
}

export function buildStage1WaterNormalTexture(size = 512): TextureDesc {
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Elongated domain-warped flowing river wavelets stretched gently along current (+Z/+V).
      const warpX = (fbmTileable(u, v, 4, 37) - 0.5) * 0.16;
      const warpY = (fbmTileable(u + 0.31, v + 0.17, 4, 61) - 0.5) * 0.12;
      const wu = u + warpX;
      const wv = v + warpY;
      const broad = fbmTileable(wu, wv * 0.5, 6, 91) * 0.58;
      const ripples = fbmTileable(wu * 2.0, wv, 8, 127) * 0.34;
      const streaks =
        Math.sin((wu * 8 + Math.sin(wv * Math.PI * 2 * 2) * 0.35) * Math.PI * 2) * 0.08;
      heights[y * size + x] = broad + ripples + streaks;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    const y0 = (y - 1 + size) % size;
    const y1 = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const x0 = (x - 1 + size) % size;
      const x1 = (x + 1) % size;
      const dx = ((heights[y * size + x0] ?? 0) - (heights[y * size + x1] ?? 0)) * strength;
      const dy = ((heights[y0 * size + x] ?? 0) - (heights[y1 * size + x] ?? 0)) * strength;
      const len = Math.hypot(dx, dy, 1) || 1;
      const o = (y * size + x) * 4;
      data[o] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }

  return {
    id: 'sw.stage1.water.normal',
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 8,
    data,
  };
}

/** Local-origin multi-blade voxel brush reed cluster mesh (pivoted at base y=0 for wind sway). */
export function buildBrushReedClusterMesh(): Mesh {
  const blades = [
    { x: 0, z: 0, w: 0.16, h: 1.45, d: 0.16 },
    { x: -0.28, z: 0.16, w: 0.14, h: 1.12, d: 0.14 },
    { x: 0.26, z: -0.18, w: 0.15, h: 1.24, d: 0.15 },
    { x: -0.16, z: -0.28, w: 0.12, h: 0.96, d: 0.12 },
    { x: 0.22, z: 0.26, w: 0.13, h: 1.05, d: 0.13 },
  ];
  const entries = blades.map((b, idx) => {
    const box = createBoxGeometry({ width: b.w, height: b.h, depth: b.d, id: `sw.reed:${idx}` });
    const prim = box.primitives[0];
    if (!prim) throw new Error('Missing reed box primitive');
    return {
      primitive: prim,
      matrix: new Matrix4().makeTranslation(b.x, b.h * 0.5, b.z),
    };
  });
  return mergeMeshes('sw.stage1.reed', 'sw.stage1.reed', entries);
}

/** Flat horizontal directional line strip quad for ground skill aiming preview (local origin, +Z). */
export function buildAimLineQuadMesh(): Mesh {
  const plane = createPlaneGeometry({ width: 1, depth: 1, id: 'sw.stage1.aimQuad' });
  const prim = plane.primitives[0];
  if (!prim) return plane;
  return mergeMeshes('sw.stage1.aimQuad', 'sw.stage1.aimQuad', [
    { primitive: prim, matrix: new Matrix4().makeTranslation(0, 0, 0.5) },
  ]);
}
