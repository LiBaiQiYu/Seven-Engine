import { clamp, smoothstep } from '@ure/math';
import type { ForwardRenderer } from '@ure/renderer-core';
import type { UploadedPbrTextureSet } from './stage1-pbr-cache';

export type CliffRockStyle = 'canyon' | 'radiant-mountain' | 'dire-mountain';

const TWO_PI = Math.PI * 2;

function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  let n = Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoisePeriodic(u: number, v: number, fx: number, fy: number, seed: number): number {
  const x = u * fx;
  const y = v * fy;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fxf = x - ix;
  const fyf = y - iy;
  const ux = fxf * fxf * (3 - 2 * fxf);
  const uy = fyf * fyf * (3 - 2 * fyf);
  const a = hash2Periodic(ix, iy, fx, fy, seed);
  const b = hash2Periodic(ix + 1, iy, fx, fy, seed);
  const c = hash2Periodic(ix, iy + 1, fx, fy, seed);
  const d = hash2Periodic(ix + 1, iy + 1, fx, fy, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbmPeriodic(
  u: number,
  v: number,
  baseFreqX: number,
  baseFreqY: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let i = 0; i < 4; i++) {
    sum += valueNoisePeriodic(u, v, fx, fy, seed + i * 31) * amp;
    fx *= 2;
    fy *= 2;
    amp *= 0.5;
  }
  return sum;
}

/** Fast periodic anisotropic Voronoi returning nearest distance `d1`, edge gap `edge`, and cell `id`. */
function voronoiPeriodic(
  u: number,
  v: number,
  cellsX: number,
  cellsY: number,
  seed: number,
): { d1: number; edge: number; id: number } {
  const gx = u * cellsX;
  const gy = v * cellsY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;

  let d1 = 99;
  let d2 = 99;
  let id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const jx = 0.16 + hash2Periodic(cx, cy, cellsX, cellsY, seed) * 0.68;
      const jy = 0.16 + hash2Periodic(cx, cy, cellsX, cellsY, seed + 19) * 0.68;
      const dx = ox + jx - fx;
      const dy = oy + jy - fy;
      const dist = dx * dx + dy * dy;
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        id = hash2Periodic(cx, cy, cellsX, cellsY, seed + 47);
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  const sd1 = Math.sqrt(d1);
  const sd2 = Math.sqrt(d2);
  return { d1: sd1, edge: sd2 - sd1, id };
}

/**
 * Generates realistic, seamless, non-striped rock-and-earth cliff & mountain PBR textures:
 * - Irregular domain-warped fractured rock blocks (2.2:1 horizontal geological stratification)
 * - Recessed matte soil/clay-loam erosion pockets, scree gravel & moss/ash shelves
 * - Sharp vertical joint fractures, pitted micro-grain & high-relief Sobel normal map
 * Uses integer-hash periodic noise only (zero `Math.sin` in pixel loops).
 */
export function createCliffEarthRockPbr(
  renderer: ForwardRenderer,
  idPrefix: string,
  style: CliffRockStyle,
  size = 384,
): UploadedPbrTextureSet {
  const albedoData = new Uint8Array(size * size * 4);
  const mrData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);

  const seed = style === 'canyon' ? 101 : style === 'radiant-mountain' ? 211 : 313;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Irregular angled domain warp breaks any horizontal regularity / zebra striping
      const warpX = (fbmPeriodic(u, v, 3, 3, seed) - 0.5) * 0.14;
      const warpY = (fbmPeriodic(u + 0.41, v - 0.27, 3, 4, seed + 17) - 0.5) * 0.18;
      const shear = (fbmPeriodic(u, v, 2, 2, seed + 29) - 0.5) * 0.08;
      const wu = (((u + warpX) % 1) + 1) % 1;
      const wv = (((v + warpY + shear * Math.cos(u * TWO_PI)) % 1) + 1) % 1;

      // 1. Macro fractured rock slabs (~2.2:1 horizontal elongation)
      const macro = voronoiPeriodic(wu, wv, 4, 9, seed + 5);
      // 2. Secondary angular rock fracture joints & chips
      const meso = voronoiPeriodic(wu + warpY * 0.35, wv - warpX * 0.2, 8, 16, seed + 41);
      // 3. Multi-scale rock weathering, grit & scree grain
      const macroTone = fbmPeriodic(u, v, 4, 4, seed + 73);
      const midGrain = fbmPeriodic(u, v, 10, 12, seed + 97);
      const grit = valueNoisePeriodic(u, v, 48, 48, seed + 131);

      const macroCrack = 1 - smoothstep(0.025, 0.14, macro.edge);
      const mesoCrack = 1 - smoothstep(0.015, 0.1, meso.edge);
      const crackMask = clamp(macroCrack * 0.92 + mesoCrack * 0.52, 0, 1);

      // Soil/earth erosion pockets tucked into horizontal strata seams & flatter rock recesses
      const ledgeBias = 1 - smoothstep(0.06, 0.26, macro.edge);
      const erosionNoise = fbmPeriodic(u + 0.19, v * 1.5 - 0.11, 5, 10, seed + 167);
      const soilMask = clamp(
        smoothstep(0.54, 0.78, erosionNoise + ledgeBias * 0.28 + (1 - macro.id) * 0.1) *
          (1 - macroCrack * 0.35),
        0,
        1,
      );
      const lichenNoise = fbmPeriodic(u - 0.33, v + 0.21, 6, 8, seed + 199);
      const lichenMask =
        style === 'dire-mountain'
          ? 0
          : clamp(
              smoothstep(0.62, 0.84, lichenNoise + ledgeBias * 0.18) * (1 - crackMask * 0.7),
              0,
              1,
            );

      // Rock face bevel height
      const slabH = 0.52 + macro.id * 0.28 + (meso.id - 0.5) * 0.12;
      const chip = (midGrain - 0.5) * 0.16 + (grit - 0.5) * 0.08;
      const rawH =
        slabH +
        chip -
        macroCrack * 0.42 -
        mesoCrack * 0.2 -
        soilMask * 0.14 +
        (grit - 0.5) * soilMask * 0.09;
      const h = clamp(rawH, 0.04, 1.0);
      heights[y * size + x] = h;

      // Palette per geological style
      const blockVar =
        (macro.id - 0.5) * 34 + (macroTone - 0.5) * 26 + (midGrain - 0.5) * 20 + (grit - 0.5) * 14;
      let r: number;
      let g: number;
      let b: number;
      let soilR: number;
      let soilG: number;
      let soilB: number;
      let crackDark: number;
      let metallic = 0.03;

      if (style === 'canyon') {
        // Neutral-warm weathered limestone/slate rock + rich damp umber loam (multiplied by COLOR_0!)
        r = 148 + blockVar;
        g = 143 + blockVar * 0.96;
        b = 132 + blockVar * 0.9;
        soilR = 104 + (midGrain - 0.5) * 22 + (grit - 0.5) * 12;
        soilG = 86 + (midGrain - 0.5) * 18 + (grit - 0.5) * 10;
        soilB = 68 + (midGrain - 0.5) * 14 + (grit - 0.5) * 8;
        crackDark = 0.46;
      } else if (style === 'radiant-mountain') {
        // Cool-warm alpine granite, ochre scree bands & mossy high ledges
        r = 128 + blockVar * 0.9;
        g = 134 + blockVar * 0.92;
        b = 132 + blockVar * 0.88;
        soilR = 108 + (midGrain - 0.5) * 24;
        soilG = 96 + (midGrain - 0.5) * 20;
        soilB = 76 + (midGrain - 0.5) * 16;
        crackDark = 0.48;
      } else {
        // Dark fractured charcoal-basalt, dusty terracotta volcanic earth & iron-oxide streaks
        r = 76 + blockVar * 0.68;
        g = 72 + blockVar * 0.62;
        b = 76 + blockVar * 0.6;
        soilR = 102 + (midGrain - 0.5) * 26;
        soilG = 66 + (midGrain - 0.5) * 16;
        soilB = 54 + (midGrain - 0.5) * 14;
        crackDark = 0.36;
        metallic = clamp(0.06 + (1 - soilMask) * 0.06 * (1 - crackMask), 0.04, 0.14);
      }

      // Blend recessed matte soil pockets
      r += (soilR - r) * soilMask * 0.82;
      g += (soilG - g) * soilMask * 0.82;
      b += (soilB - b) * soilMask * 0.82;

      // Subtle olive-moss / lichen crust on canyon & Radiant alpine shelves
      if (lichenMask > 0.01) {
        const mStrength = style === 'canyon' ? 0.34 : 0.42;
        r += (92 - r) * lichenMask * mStrength;
        g += (118 - g) * lichenMask * mStrength;
        b += (72 - b) * lichenMask * mStrength;
      }

      // Sharp AO darkening inside rock fractures & strata seams
      const ao = 1 - crackMask * (1 - crackDark);
      r = clamp(r * ao, 12, 235);
      g = clamp(g * ao, 12, 235);
      b = clamp(b * ao, 12, 235);

      const rough = clamp(
        0.74 + (1 - macro.id) * 0.12 + soilMask * 0.18 + crackMask * 0.12 + (grit - 0.5) * 0.06,
        0.68,
        0.98,
      );

      const o = (y * size + x) * 4;
      albedoData[o] = Math.round(r);
      albedoData[o + 1] = Math.round(g);
      albedoData[o + 2] = Math.round(b);
      albedoData[o + 3] = 255;

      mrData[o] = 255;
      mrData[o + 1] = Math.round(rough * 255);
      mrData[o + 2] = Math.round(metallic * 255);
      mrData[o + 3] = 255;
    }
  }

  // Wrapped 3×3 Sobel relief normal map for crisp geological crags under directional light
  const normalStrength = style === 'dire-mountain' ? 4.4 : 4.0;
  const hAt = (ix: number, iy: number): number => {
    const wx = ((ix % size) + size) % size;
    const wy = ((iy % size) + size) % size;
    return heights[wy * size + wx] ?? 0.5;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * normalStrength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * normalStrength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const o = (y * size + x) * 4;
      normalData[o] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      normalData[o + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      normalData[o + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      normalData[o + 3] = 255;
    }
  }

  return {
    albedo: renderer.uploadTexture({
      id: `${idPrefix}.albedo`,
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
    }),
    normal: renderer.uploadTexture({
      id: `${idPrefix}.normal`,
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
    }),
    mr: renderer.uploadTexture({
      id: `${idPrefix}.mr`,
      width: size,
      height: size,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: mrData,
    }),
  };
}
