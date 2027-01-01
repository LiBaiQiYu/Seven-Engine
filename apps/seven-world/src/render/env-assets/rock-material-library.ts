import { clamp, smoothstep } from '@ure/math';
import type { ForwardRenderer } from '@ure/renderer-core';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';

export type GeologicalCliffStyle =
  'canyon-slate' | 'radiant-mountain' | 'alpine-ridge' | 'dire-basalt' | 'bastion-masonry';

export interface GeologicalCliffBuffers {
  readonly size: number;
  readonly albedoData: Uint8Array;
  readonly normalData: Uint8Array;
  readonly mrData: Uint8Array;
}

function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  let n = Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function wrap01(t: number): number {
  return ((t % 1) + 1) % 1;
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

function fbmPeriodic(u: number, v: number, fx: number, fy: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let rx = fx;
  let ry = fy;
  for (let i = 0; i < 4; i++) {
    sum += valueNoisePeriodic(u, v, rx, ry, seed + i * 31) * amp;
    rx *= 2;
    ry *= 2;
    amp *= 0.5;
  }
  return sum;
}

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
      const jx = 0.14 + hash2Periodic(cx, cy, cellsX, cellsY, seed) * 0.72;
      const jy = 0.14 + hash2Periodic(cx, cy, cellsX, cellsY, seed + 19) * 0.72;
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
  return { d1: sd1, edge: Math.sqrt(d2) - sd1, id };
}

function bakeSobelNormalMap(
  heights: Float32Array,
  size: number,
  normalStrength: number,
): Uint8Array {
  const normalData = new Uint8Array(size * size * 4);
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
  return normalData;
}

/**
 * Pure CPU seamless geological rock & sanctuary masonry generator (P1):
 * - `canyon-slate` / `radiant-mountain`: 4-layer cool slate body rock + weathered mid-grey strata +
 *   warm ochre-brown exposed fractures + deep olive moss tucked into horizontal ledges.
 * - `dire-basalt`: fractured charcoal-basalt with subtle burnt-umber fracture seams.
 * - `bastion-masonry`: heavy weathered cut sanctuary stonework with dark joints & selective moss.
 */
export function generateGeologicalCliffBuffers(
  style: GeologicalCliffStyle,
  size = 384,
): GeologicalCliffBuffers {
  const s = Math.max(16, Math.floor(size));
  const albedoData = new Uint8Array(s * s * 4);
  const mrData = new Uint8Array(s * s * 4);
  const heights = new Float32Array(s * s);

  const seed =
    style === 'canyon-slate'
      ? 131
      : style === 'radiant-mountain'
        ? 257
        : style === 'alpine-ridge'
          ? 311
          : style === 'dire-basalt'
            ? 389
            : 521;

  for (let y = 0; y < s; y++) {
    const v = y / s;
    for (let x = 0; x < s; x++) {
      const u = x / s;
      const o = (y * s + x) * 4;

      if (style === 'bastion-masonry') {
        const warpX = (fbmPeriodic(u, v, 5, 5, seed) - 0.5) * 0.018;
        const warpY = (fbmPeriodic(u + 0.23, v - 0.19, 5, 5, seed + 13) - 0.5) * 0.018;
        const wu = wrap01(u + warpX);
        const wv = wrap01(v + warpY);
        const rows = 5;
        const gy = wv * rows;
        const row = Math.floor(gy) % rows;
        const fy = gy - Math.floor(gy);
        const cols = (row & 1) === 0 ? 3 : 4;
        const rowShift = row * 0.37;
        const gx = wrap01(wu + rowShift) * cols;
        const col = Math.floor(gx) % cols;
        const fx = gx - Math.floor(gx);
        const idA = hash2Periodic(col, row, cols, rows, seed + 29);
        const idB = hash2Periodic(col + 2, row + 1, cols, rows, seed + 53);

        const dx = Math.min(fx, 1 - fx) * (1 / cols);
        const dy = Math.min(fy, 1 - fy) * (1 / rows);
        const rawEdge = Math.min(dx, dy);
        const joint = 1 - smoothstep(0.005, 0.014, rawEdge);
        const bevel = smoothstep(0.007, 0.025, rawEdge);
        const grain = fbmPeriodic(u, v, 12, 12, seed + 79);
        const pit = valueNoisePeriodic(u, v, 36, 36, seed + 107);
        const mossPatch = clamp(
          smoothstep(0.58, 0.82, fbmPeriodic(u - 0.13, v + 0.29, 4, 4, seed + 139)) *
            (joint * 0.85 + (1 - bevel) * 0.55),
          0,
          1,
        );

        const tone = 106 + idA * 32 + (idB - 0.5) * 14 + (grain - 0.5) * 18 + (pit - 0.5) * 8;
        let r = tone;
        let g = tone + 2;
        let b = tone - 3;
        r += (45 - r) * joint * 0.88;
        g += (48 - g) * joint * 0.88;
        b += (42 - b) * joint * 0.88;
        r += (64 - r) * mossPatch * 0.78;
        g += (82 - g) * mossPatch * 0.78;
        b += (44 - b) * mossPatch * 0.78;

        const rough = clamp(
          0.76 + joint * 0.18 + mossPatch * 0.14 + (grain - 0.5) * 0.08,
          0.74,
          0.96,
        );
        const h = clamp(
          0.14 + (0.64 + idA * 0.18 + (grain - 0.5) * 0.07) * bevel - joint * 0.08,
          0.08,
          0.96,
        );
        heights[y * s + x] = h;
        albedoData[o] = Math.round(clamp(r, 16, 220));
        albedoData[o + 1] = Math.round(clamp(g, 16, 220));
        albedoData[o + 2] = Math.round(clamp(b, 16, 220));
        albedoData[o + 3] = 255;
        mrData[o] = 255;
        mrData[o + 1] = Math.round(rough * 255);
        mrData[o + 2] = Math.round(0.03 * 255);
        mrData[o + 3] = 255;
        continue;
      }

      // Multi-directional geological fracturing: oblique strictly-periodic bedding + glacial couloirs + isotropic facets
      const warpX = (fbmPeriodic(u, v, 3, 3, seed) - 0.5) * 0.14;
      const warpY = (fbmPeriodic(u + 0.37, v - 0.21, 3, 3, seed + 17) - 0.5) * 0.14;
      const wu = wrap01(u + warpX);
      const wv = wrap01(v + warpY);

      // Integer-slope diagonal coords stay 100% seamless on [0, 1]^2 while tilting strata obliquely
      const faultMask = smoothstep(0.32, 0.68, fbmPeriodic(u, v, 2, 2, seed + 29));
      const diagA = fbmPeriodic(wrap01(wu + wv), wrap01(wv - wu), 3, 5, seed + 7);
      const horizStrata = fbmPeriodic(wu, wv, 2, 8, seed + 149);
      const diagB = fbmPeriodic(wrap01(wu + 2 * wv), wv, 2, 4, seed + 43);
      const strataBand =
        diagA * faultMask * 0.55 + horizStrata * 0.45 + diagB * (1 - faultMask) * 0.55;

      // Vertical glacial couloirs & water-erosion runoff channels breaking up dark slabs
      const couloirA = fbmPeriodic(wu + warpY * 0.22, wv, 7, 2, seed + 71);
      const couloirB = fbmPeriodic(wu - warpX * 0.18, wv + 0.19, 13, 3, seed + 83);
      const vertGully = couloirA * 0.62 + couloirB * 0.38;
      const waterStreak = smoothstep(0.6, 0.86, fbmPeriodic(wu, wv, 11, 2, seed + 293));

      // Isotropic angular rock fracture facets (no wireframe black borders)
      const facetMacro = voronoiPeriodic(wu, wv, 4, 4, seed + 61);
      const facetMicro = voronoiPeriodic(wrap01(wu + 0.27), wrap01(wv - 0.19), 9, 9, seed + 113);
      const macroTone = fbmPeriodic(u, v, 4, 4, seed + 97);
      const midGrain = fbmPeriodic(u, v, 10, 10, seed + 127);
      const grit = valueNoisePeriodic(u, v, 48, 48, seed + 157);

      const faultSeam = 1 - smoothstep(0.05, 0.24, Math.abs(diagA * 2 - 1));
      const gullyCrevice = 1 - smoothstep(0.04, 0.22, Math.abs(vertGully * 2 - 1));
      const facetCrease = (1 - smoothstep(0.0, 0.1, facetMacro.edge)) * 0.45;
      const crackMask = clamp(faultSeam * 0.42 + gullyCrevice * 0.48 + facetCrease, 0, 1);

      const ledgeBand =
        smoothstep(0.46, 0.82, strataBand) *
        smoothstep(0.35, 0.78, fbmPeriodic(u + 0.15, v, 5, 5, seed + 193));
      const warmExposure = smoothstep(0.52, 0.8, fbmPeriodic(u - 0.29, v + 0.17, 4, 4, seed + 223));

      let r: number;
      let g: number;
      let b: number;
      let rough = 0.85;
      let metallic = 0.02;

      if (style === 'dire-basalt') {
        // Fractured charcoal-basalt (#383b44..#555862) + subtle burnt-umber fracture seams
        const slabVar =
          (strataBand - 0.5) * 24 +
          (vertGully - 0.5) * 20 +
          (facetMacro.id - 0.5) * 18 +
          (macroTone - 0.5) * 18 +
          (midGrain - 0.5) * 14;
        r = 68 + slabVar;
        g = 70 + slabVar * 0.96;
        b = 76 + slabVar * 0.98;
        const umberMask = clamp(warmExposure * 0.58 + ledgeBand * 0.26, 0, 0.76);
        r += (98 - r) * umberMask * 0.55;
        g += (68 - g) * umberMask * 0.55;
        b += (56 - b) * umberMask * 0.55;
        const ao = 1 - crackMask * 0.34;
        r *= ao * (1 - waterStreak * 0.18);
        g *= ao * (1 - waterStreak * 0.18);
        b *= ao * (1 - waterStreak * 0.15);
        rough = clamp(
          0.78 -
            waterStreak * 0.1 +
            (1 - strataBand) * 0.08 +
            umberMask * 0.1 +
            crackMask * 0.08 +
            (grit - 0.5) * 0.04,
          0.68,
          0.95,
        );
        metallic = 0.04;
      } else {
        // 4-Layer Dota 2 Radiant Alpine Escarpment (cool slate, pale granite, warm ochre talus, olive lichen)
        const isAlpine = style === 'alpine-ridge';
        const isMountain = style === 'radiant-mountain' || isAlpine;
        const contrast = isAlpine ? 1.24 : 1.0;
        const baseVar =
          ((strataBand - 0.5) * 22 +
            (vertGully - 0.5) * 24 +
            (facetMacro.id - 0.5) * 20 +
            (facetMicro.id - 0.5) * 10 +
            (macroTone - 0.5) * 18 +
            (midGrain - 0.5) * 12) *
          contrast;
        const lift = isAlpine ? 18 : isMountain ? 22 : 4;
        // Layer 1: Cool alpine slate-grey body rock (#5a6672..#7d8a96)
        const bodyR = 96 + lift + baseVar * 0.88;
        const bodyG = 106 + lift + baseVar * 0.9;
        const bodyB = 116 + lift + baseVar * 0.92;
        // Layer 2: Weathered pale granite facet highlights (#8f979c)
        const graniteMix = smoothstep(0.38, 0.82, facetMacro.id * 0.55 + (1 - vertGully) * 0.45);
        r = bodyR + (143 + (isAlpine ? 10 : 0) + (midGrain - 0.5) * 14 - bodyR) * graniteMix * 0.48;
        g = bodyG + (151 + (isAlpine ? 10 : 0) + (midGrain - 0.5) * 14 - bodyG) * graniteMix * 0.48;
        b = bodyB + (156 + (isAlpine ? 10 : 0) + (midGrain - 0.5) * 14 - bodyB) * graniteMix * 0.48;
        // Layer 3: Warm ochre/umber talus & exposed fracture planes (#7d6c58)
        const warmMask = clamp(
          warmExposure * (0.34 + gullyCrevice * 0.44) * (1 - graniteMix * 0.25),
          0,
          0.66,
        );
        r += (125 + lift * 0.3 + (midGrain - 0.5) * 14 - r) * warmMask * 0.56;
        g += (108 + lift * 0.25 + (midGrain - 0.5) * 12 - g) * warmMask * 0.56;
        b += (88 + lift * 0.2 + (midGrain - 0.5) * 10 - b) * warmMask * 0.56;
        // Layer 4: Damp olive-moss / lichen ledges (#445734)
        const mossNoise = fbmPeriodic(u + 0.19, v - 0.27, 6, 6, seed + 263);
        const mossStrength = isAlpine ? 0.52 : isMountain ? 0.62 : 0.72;
        const mossMask = clamp(
          smoothstep(0.52, 0.8, mossNoise + ledgeBand * 0.32) * (1 - gullyCrevice * 0.45),
          0,
          1,
        );
        r += (68 + (midGrain - 0.5) * 12 - r) * mossMask * mossStrength;
        g += (87 + (midGrain - 0.5) * 14 - g) * mossMask * mossStrength;
        b += (52 + (midGrain - 0.5) * 10 - b) * mossMask * mossStrength;

        // Soft AO darkening inside fractures & damp vertical water-erosion streaks
        const ao = 1 - crackMask * 0.24;
        r *= ao * (1 - waterStreak * 0.16);
        g *= ao * (1 - waterStreak * 0.15);
        b *= ao * (1 - waterStreak * 0.12);
        rough = clamp(
          0.81 -
            waterStreak * 0.12 +
            (1 - strataBand) * 0.08 +
            mossMask * 0.1 +
            crackMask * 0.07 +
            (grit - 0.5) * 0.04,
          0.68,
          0.98,
        );
        metallic = 0.02;
      }

      const rawH =
        0.5 +
        (strataBand - 0.5) * 0.24 +
        (vertGully - 0.5) * 0.28 +
        (facetMacro.id - 0.5) * 0.22 +
        (facetMicro.id - 0.5) * 0.1 +
        (midGrain - 0.5) * 0.1 +
        (grit - 0.5) * 0.05 -
        crackMask * 0.2;
      heights[y * s + x] = clamp(rawH, 0.08, 0.96);

      albedoData[o] = Math.round(clamp(r, 20, 220));
      albedoData[o + 1] = Math.round(clamp(g, 20, 220));
      albedoData[o + 2] = Math.round(clamp(b, 20, 220));
      albedoData[o + 3] = 255;

      mrData[o] = 255;
      mrData[o + 1] = Math.round(rough * 255);
      mrData[o + 2] = Math.round(metallic * 255);
      mrData[o + 3] = 255;
    }
  }

  const normalStrength =
    style === 'alpine-ridge'
      ? 1.9
      : style === 'radiant-mountain'
        ? 2.2
        : style === 'canyon-slate'
          ? 2.7
          : style === 'dire-basalt'
            ? 2.8
            : 3.8;
  const normalData = bakeSobelNormalMap(heights, s, normalStrength);

  return { size: s, albedoData, normalData, mrData };
}

/** Upload a pre-generated P1 geological rock or masonry PBR texture buffer set. */
export function uploadGeologicalCliffPbr(
  renderer: ForwardRenderer,
  idPrefix: string,
  buf: GeologicalCliffBuffers,
  maxAnisotropy = 8,
): UploadedPbrTextureSet {
  return {
    albedo: renderer.uploadTexture({
      id: `${idPrefix}.albedo`,
      width: buf.size,
      height: buf.size,
      format: 'rgba8',
      colorSpace: 'srgb',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy,
      data: buf.albedoData,
    }),
    normal: renderer.uploadTexture({
      id: `${idPrefix}.normal`,
      width: buf.size,
      height: buf.size,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy,
      data: buf.normalData,
    }),
    mr: renderer.uploadTexture({
      id: `${idPrefix}.mr`,
      width: buf.size,
      height: buf.size,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: Math.min(4, maxAnisotropy),
      data: buf.mrData,
    }),
  };
}

/** Generate and upload a seamless P1 geological rock or masonry PBR texture set. */
export function createGeologicalCliffPbr(
  renderer: ForwardRenderer,
  idPrefix: string,
  style: GeologicalCliffStyle,
  size = 384,
): UploadedPbrTextureSet {
  return uploadGeologicalCliffPbr(renderer, idPrefix, generateGeologicalCliffBuffers(style, size));
}
