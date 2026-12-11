import { clamp, smoothstep } from '@ure/math';
import type { TextureDesc } from './handles';
import {
  sampleForgedMetal,
  sampleOxidizedBronze,
  sampleTempleMarble,
  sampleWeatheredWood,
} from './procedural-materials-arch';
import {
  PROC_TWO_PI,
  type ProceduralSurfaceSample,
  fbmPeriodic,
  hash2Periodic,
  valueNoisePeriodic,
  voronoiPeriodic,
} from './procedural-noise';
export type { ProceduralSurfaceSample } from './procedural-noise';

/**
 * Pure-data, deterministic, mathematically periodic seamless procedural PBR material generator
 * tailored for stylized / Dota 2 painterly aesthetics (ADR-0025).
 * Produces matched `albedo`, `normal`, `metallicRoughness` (glTF `G=rough, B=metal`), and `height`.
 */

export type ProceduralMaterialPreset =
  | 'moss-grass'
  | 'packed-dirt'
  | 'stone-flagstone'
  | 'cliff-rock'
  | 'weathered-wood'
  | 'forged-metal'
  | 'oxidized-bronze'
  | 'temple-marble';

export interface ProceduralPbrTextureSet {
  readonly preset: ProceduralMaterialPreset;
  readonly albedo: TextureDesc;
  readonly normal: TextureDesc;
  readonly metallicRoughness: TextureDesc;
  readonly height: TextureDesc;
  readonly recommendedNormalStrength: number;
}

function sampleMossGrass(u: number, v: number, out: ProceduralSurfaceSample): void {
  const macro = fbmPeriodic(u, v, 4, 1.3);
  const stroke = valueNoisePeriodic(u + macro * 0.08, v - macro * 0.06, 12, 6, 5.1);
  const tuft = valueNoisePeriodic(u - stroke * 0.04, v + stroke * 0.04, 16, 16, 11.7);
  const clover = smoothstep(0.66, 0.9, fbmPeriodic(u + 0.25, v + 0.15, 6, 19.2));

  // Dota 2 painterly olive-emerald meadow: controlled saturation & mid-low value for unit readability
  const bladeLift = stroke * 0.55 + tuft * 0.45;
  out.r = clamp(54 + bladeLift * 32 + clover * 14 - (1 - macro) * 12, 0, 255);
  out.g = clamp(82 + bladeLift * 38 + macro * 14 + clover * 12, 0, 255);
  out.b = clamp(46 + bladeLift * 18 + (1 - macro) * 10, 0, 255);
  out.metallic = 0.0;
  out.roughness = clamp(0.9 - bladeLift * 0.1, 0.72, 0.97);
  out.height = clamp(0.24 + macro * 0.18 + bladeLift * 0.28, 0.1, 0.74);
}

function samplePackedDirt(u: number, v: number, out: ProceduralSurfaceSample): void {
  const soil = fbmPeriodic(u, v, 5, 3.7);
  const grit = fbmPeriodic(u, v, 14, 8.9);
  const pebbles = voronoiPeriodic(u, v, 7, 23.4);
  const pebbleMask = 1 - smoothstep(0.24, 0.38, pebbles.d1);
  const pebbleCrown = pebbleMask * smoothstep(0.38, 0.05, pebbles.d1);
  const pebbleShade = (pebbles.id - 0.5) * 32;

  const baseR = 114 + soil * 36 + (grit - 0.5) * 20;
  const baseG = 94 + soil * 30 + (grit - 0.5) * 18;
  const baseB = 72 + soil * 22 + (grit - 0.5) * 14;

  out.r = clamp(baseR + (132 + pebbleShade - baseR) * pebbleMask * 0.72, 0, 255);
  out.g = clamp(baseG + (124 + pebbleShade * 0.92 - baseG) * pebbleMask * 0.72, 0, 255);
  out.b = clamp(baseB + (112 + pebbleShade * 0.84 - baseB) * pebbleMask * 0.72, 0, 255);
  out.metallic = 0.02;
  out.roughness = clamp(0.89 - pebbleMask * 0.18 - grit * 0.06, 0.58, 0.96);
  out.height = clamp(0.28 + soil * 0.26 + grit * 0.12 + pebbleCrown * 0.36, 0.08, 0.95);
}

function sampleStoneFlagstone(u: number, v: number, out: ProceduralSurfaceSample): void {
  // Hand-hewn ashlar temple flagstones with varied course widths, subtle FBM chipped edges & tight mortar
  const rows = 4;
  const chipWarpX = (fbmPeriodic(u, v, 8, 21.4) - 0.5) * 0.016;
  const chipWarpY = (fbmPeriodic(u + 0.37, v + 0.19, 8, 27.9) - 0.5) * 0.016;

  const gy = ((((v + chipWarpY) * rows) % rows) + rows) % rows;
  const row = Math.floor(gy);
  const fy = gy - row;

  // Alternate 4-slab and 3-slab running-bond courses for authentic non-repetitive ancient masonry
  const cols = (row & 1) === 0 ? 4 : 3;
  const stagger = row === 1 ? 0.38 : row === 2 ? 0.52 : row === 3 ? 0.72 : 0.0;
  const gx = ((((u + chipWarpX) * cols + stagger) % cols) + cols) % cols;
  const col = Math.floor(gx);
  const fx = gx - col;

  const hCell = hash2Periodic(col, row, cols, rows, 7.3);
  const hCell2 = hash2Periodic(col + 3, row + 1, cols, rows, 17.9);
  const edgeX = Math.min(fx, 1 - fx) * (3.5 / cols);
  const edgeY = Math.min(fy, 1 - fy);
  const edgeDist = Math.min(edgeX, edgeY);
  const cornerDist = Math.hypot(Math.max(0, 0.09 - edgeX), Math.max(0, 0.09 - edgeY));
  const shapedEdge = edgeDist - Math.max(0, cornerDist - 0.035) * 0.38;

  // Tight recessed mortar seams + crisp chamfered stone bevels
  const bevel = smoothstep(0.026, 0.095, shapedEdge);
  const mortar = 1 - smoothstep(0.018, 0.056, shapedEdge);
  const chisel = fbmPeriodic(u, v, 8, 31.1);
  const fineGrain = valueNoisePeriodic(u, v, 24, 24, 43.7);
  const crack =
    hCell2 > 0.68
      ? 1 -
        smoothstep(0.011, 0.034, Math.abs(fx - 0.5 + (fy - 0.46) * 0.52 + (chisel - 0.5) * 0.07))
      : 0;

  const slabTone = (hCell - 0.5) * 26;
  const wear = Math.sin(fx * Math.PI) * Math.sin(fy * Math.PI);
  const edgeHighlight = (bevel - smoothstep(0.08, 0.16, shapedEdge)) * 18;

  // Restrained weathered Dota 2 limestone/sandstone value (~138) so shadows, highlights & units pop
  const stoneR = 142 + slabTone + (chisel - 0.5) * 22 + (fineGrain - 0.5) * 10 + edgeHighlight;
  const stoneG =
    136 + slabTone * 0.94 + (chisel - 0.5) * 20 + (fineGrain - 0.5) * 10 + edgeHighlight * 0.94;
  const stoneB =
    124 + slabTone * 0.82 + (chisel - 0.5) * 16 + (fineGrain - 0.5) * 9 + edgeHighlight * 0.84;

  const seamMask = clamp(mortar + crack * 0.52 * bevel, 0, 1);
  const mossSeam = smoothstep(0.58, 0.86, chisel) * mortar;
  out.r = clamp(stoneR + (52 - mossSeam * 8 - stoneR) * seamMask, 0, 255);
  out.g = clamp(stoneG + (56 + mossSeam * 12 - stoneG) * seamMask, 0, 255);
  out.b = clamp(stoneB + (48 - mossSeam * 6 - stoneB) * seamMask, 0, 255);
  out.metallic = 0.03;
  out.roughness = clamp(0.78 - wear * 0.14 + seamMask * 0.18, 0.5, 0.96);

  const slabBase = 0.74 + hCell * 0.18 + wear * 0.055;
  const mortarBed = 0.1 + fineGrain * 0.08;
  const rawH =
    mortarBed + (slabBase + (chisel - 0.5) * 0.08 - mortarBed) * bevel - crack * 0.22 * bevel;
  out.height = clamp(rawH, 0.05, 1.0);
}

function sampleCliffRock(u: number, v: number, out: ProceduralSurfaceSample): void {
  const strataWarp = fbmPeriodic(u, v, 4, 52.3) * 0.16;
  const strataPhase = ((v + strataWarp) * 5) % 1;
  const strataBand = Math.sin(strataPhase * PROC_TWO_PI) * 0.5 + 0.5;
  const ledgeCrack = 1 - smoothstep(0.03, 0.12, Math.min(strataPhase, 1 - strataPhase));

  const blocks = voronoiPeriodic(u, v * 0.75 + strataWarp * 0.35, 5, 61.9);
  const fracture = 1 - smoothstep(0.04, 0.14, blocks.d2 - blocks.d1);
  const chisel = fbmPeriodic(u, v, 10, 73.1);
  const lichen = smoothstep(0.68, 0.88, fbmPeriodic(u + 0.3, v + 0.1, 6, 81.4)) * (1 - ledgeCrack);

  const shade = (blocks.id - 0.5) * 26 + strataBand * 22 + (chisel - 0.5) * 20;
  const crease = clamp(ledgeCrack * 0.78 + fracture * 0.55, 0, 1);

  let r = 104 + shade - crease * 44;
  let g = 108 + shade * 0.96 - crease * 42;
  let b = 114 + shade * 0.92 - crease * 38;
  r += (88 - r) * lichen * 0.36;
  g += (116 - g) * lichen * 0.36;
  b += (82 - b) * lichen * 0.36;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.metallic = 0.04;
  out.roughness = clamp(0.84 - strataBand * 0.08 + crease * 0.12, 0.62, 0.96);
  out.height = clamp(0.42 + strataBand * 0.32 + chisel * 0.22 - crease * 0.42, 0.04, 0.98);
}

/** Evaluate a single periodic `(u, v)` sample for any built-in procedural PBR material preset. */
export function evaluateProceduralMaterialSample(
  preset: ProceduralMaterialPreset,
  u: number,
  v: number,
  out: ProceduralSurfaceSample,
): void {
  switch (preset) {
    case 'moss-grass':
      sampleMossGrass(u, v, out);
      break;
    case 'packed-dirt':
      samplePackedDirt(u, v, out);
      break;
    case 'stone-flagstone':
      sampleStoneFlagstone(u, v, out);
      break;
    case 'cliff-rock':
      sampleCliffRock(u, v, out);
      break;
    case 'weathered-wood':
      sampleWeatheredWood(u, v, out);
      break;
    case 'forged-metal':
      sampleForgedMetal(u, v, out);
      break;
    case 'oxidized-bronze':
      sampleOxidizedBronze(u, v, out);
      break;
    case 'temple-marble':
      sampleTempleMarble(u, v, out);
      break;
  }
}

export function getPresetNormalStrength(preset: ProceduralMaterialPreset): number {
  switch (preset) {
    case 'stone-flagstone':
      return 3.4;
    case 'cliff-rock':
      return 3.8;
    case 'weathered-wood':
      return 2.4;
    case 'moss-grass':
      return 1.5;
    case 'packed-dirt':
      return 2.2;
    case 'forged-metal':
      return 1.9;
    case 'oxidized-bronze':
      return 2.1;
    case 'temple-marble':
      return 1.8;
  }
}

function makeRepeatTextureDesc(id: string, size: number, data: Uint8Array): TextureDesc {
  return {
    id,
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
    data,
  };
}

/**
 * Generate a complete 4-texture seamless tileable PBR material bundle (`albedo`, `normal`,
 * `metallicRoughness`, `height`) for immediate upload to any URE `ForwardRenderer`.
 */
export function createProceduralPbrTextures(
  idPrefix: string,
  preset: ProceduralMaterialPreset,
  size: number = 256,
): ProceduralPbrTextureSet {
  const s = Math.max(16, Math.floor(size));
  const pixelCount = s * s;
  const albedoData = new Uint8Array(pixelCount * 4);
  const mrData = new Uint8Array(pixelCount * 4);
  const heightData = new Uint8Array(pixelCount * 4);
  const heights = new Float32Array(pixelCount);
  const sample: ProceduralSurfaceSample = {
    r: 0,
    g: 0,
    b: 0,
    metallic: 0,
    roughness: 0.7,
    height: 0.5,
  };

  for (let y = 0; y < s; y++) {
    const v = (y + 0.5) / s;
    for (let x = 0; x < s; x++) {
      const u = (x + 0.5) / s;
      evaluateProceduralMaterialSample(preset, u, v, sample);
      const p = y * s + x;
      const i = p * 4;
      albedoData[i] = Math.round(sample.r);
      albedoData[i + 1] = Math.round(sample.g);
      albedoData[i + 2] = Math.round(sample.b);
      albedoData[i + 3] = 255;

      mrData[i] = 255;
      mrData[i + 1] = Math.round(clamp(sample.roughness, 0.04, 1) * 255);
      mrData[i + 2] = Math.round(clamp(sample.metallic, 0, 1) * 255);
      mrData[i + 3] = 255;

      const hByte = Math.round(clamp(sample.height, 0, 1) * 255);
      heights[p] = sample.height;
      heightData[i] = hByte;
      heightData[i + 1] = hByte;
      heightData[i + 2] = hByte;
      heightData[i + 3] = 255;
    }
  }

  const normalStrength = getPresetNormalStrength(preset);
  const normalData = new Uint8Array(pixelCount * 4);
  for (let y = 0; y < s; y++) {
    const yPrev = (y - 1 + s) % s;
    const yNext = (y + 1) % s;
    for (let x = 0; x < s; x++) {
      const xPrev = (x - 1 + s) % s;
      const xNext = (x + 1) % s;
      const hL = heights[y * s + xPrev] ?? 0.5;
      const hR = heights[y * s + xNext] ?? 0.5;
      const hD = heights[yPrev * s + x] ?? 0.5;
      const hU = heights[yNext * s + x] ?? 0.5;
      const nx = (hL - hR) * normalStrength;
      const ny = (hD - hU) * normalStrength;
      const invLen = 1 / Math.hypot(nx, ny, 1);
      const i = (y * s + x) * 4;
      normalData[i] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      normalData[i + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      normalData[i + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      normalData[i + 3] = 255;
    }
  }

  return {
    preset,
    albedo: makeRepeatTextureDesc(`${idPrefix}:albedo`, s, albedoData),
    normal: makeRepeatTextureDesc(`${idPrefix}:normal`, s, normalData),
    metallicRoughness: makeRepeatTextureDesc(`${idPrefix}:mr`, s, mrData),
    height: makeRepeatTextureDesc(`${idPrefix}:height`, s, heightData),
    recommendedNormalStrength: normalStrength,
  };
}
