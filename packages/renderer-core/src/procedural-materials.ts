import { clamp } from '@ure/math';
import type { TextureDesc } from './handles';
import {
  sampleForgedMetal,
  sampleOxidizedBronze,
  sampleRiverCobble,
  sampleTempleMarble,
  sampleWeatheredWood,
} from './procedural-materials-arch';
import {
  sampleAshenShaleGround,
  sampleCharredDeadwoodBark,
  sampleCrimsonThornFoliage,
  sampleFracturedBasaltPaver,
  sampleMoltenFissureBasalt,
  sampleMoltenFissureEmissive,
  sampleRiverbedSlateShale,
  sampleScorchedRustEarth,
} from './procedural-materials-blight';
import {
  sampleCliffRock,
  sampleMossGrass,
  samplePackedDirt,
  sampleStoneFlagstone,
} from './procedural-materials-classic';
import {
  sampleCarvedSanctuaryLimestone,
  sampleMossAshlarPaver,
  sampleSakuraBlossomCluster,
  sampleSpringMeadowTurf,
  sampleVerdigrisSunInlay,
  sampleWoodlandLoamPath,
} from './procedural-materials-sanctuary';
import type { ProceduralSurfaceSample } from './procedural-noise';
export type { ProceduralSurfaceSample } from './procedural-noise';

/**
 * Pure-data, deterministic, mathematically periodic seamless procedural PBR material generator
 * tailored for stylized / dual-biome painterly aesthetics (ADR-0025, ADR-0135).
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
  | 'temple-marble'
  | 'river-cobble'
  | 'spring-meadow-turf'
  | 'moss-ashlar-paver'
  | 'woodland-loam-path'
  | 'carved-sanctuary-limestone'
  | 'verdigris-sun-inlay'
  | 'sakura-blossom-cluster'
  | 'fractured-basalt-paver'
  | 'ashen-shale-ground'
  | 'scorched-rust-earth'
  | 'molten-fissure-basalt'
  | 'charred-deadwood-bark'
  | 'crimson-thorn-foliage'
  | 'riverbed-slate-shale';

export interface ProceduralPbrTextureSet {
  readonly preset: ProceduralMaterialPreset;
  readonly albedo: TextureDesc;
  readonly normal: TextureDesc;
  readonly metallicRoughness: TextureDesc;
  readonly height: TextureDesc;
  readonly recommendedNormalStrength: number;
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
    case 'river-cobble':
      sampleRiverCobble(u, v, out);
      break;
    case 'spring-meadow-turf':
      sampleSpringMeadowTurf(u, v, out);
      break;
    case 'moss-ashlar-paver':
      sampleMossAshlarPaver(u, v, out);
      break;
    case 'woodland-loam-path':
      sampleWoodlandLoamPath(u, v, out);
      break;
    case 'carved-sanctuary-limestone':
      sampleCarvedSanctuaryLimestone(u, v, out);
      break;
    case 'verdigris-sun-inlay':
      sampleVerdigrisSunInlay(u, v, out);
      break;
    case 'sakura-blossom-cluster':
      sampleSakuraBlossomCluster(u, v, out);
      break;
    case 'fractured-basalt-paver':
      sampleFracturedBasaltPaver(u, v, out);
      break;
    case 'ashen-shale-ground':
      sampleAshenShaleGround(u, v, out);
      break;
    case 'scorched-rust-earth':
      sampleScorchedRustEarth(u, v, out);
      break;
    case 'molten-fissure-basalt':
      sampleMoltenFissureBasalt(u, v, out);
      break;
    case 'charred-deadwood-bark':
      sampleCharredDeadwoodBark(u, v, out);
      break;
    case 'crimson-thorn-foliage':
      sampleCrimsonThornFoliage(u, v, out);
      break;
    case 'riverbed-slate-shale':
      sampleRiverbedSlateShale(u, v, out);
      break;
  }
}

/** Evaluate procedural emissive RGB (`0..255`) for emissive presets (black for non-emissive). */
export function evaluateProceduralEmissiveSample(
  preset: ProceduralMaterialPreset,
  u: number,
  v: number,
  outRgb: [number, number, number],
): void {
  if (preset === 'molten-fissure-basalt') {
    sampleMoltenFissureEmissive(u, v, outRgb);
    return;
  }
  outRgb[0] = 0;
  outRgb[1] = 0;
  outRgb[2] = 0;
}

export function getPresetNormalStrength(preset: ProceduralMaterialPreset): number {
  switch (preset) {
    case 'stone-flagstone':
      return 3.4;
    case 'cliff-rock':
      return 3.8;
    case 'river-cobble':
      return 3.2;
    case 'riverbed-slate-shale':
      return 3.5;
    case 'weathered-wood':
    case 'sakura-blossom-cluster':
      return 2.4;
    case 'moss-grass':
      return 1.5;
    case 'packed-dirt':
    case 'scorched-rust-earth':
      return 2.2;
    case 'forged-metal':
      return 1.9;
    case 'oxidized-bronze':
      return 2.1;
    case 'temple-marble':
      return 1.8;
    case 'spring-meadow-turf':
      return 1.4;
    case 'moss-ashlar-paver':
      return 3.5;
    case 'woodland-loam-path':
      return 2.0;
    case 'carved-sanctuary-limestone':
      return 2.8;
    case 'verdigris-sun-inlay':
    case 'ashen-shale-ground':
      return 3.0;
    case 'fractured-basalt-paver':
    case 'molten-fissure-basalt':
      return 3.6;
    case 'charred-deadwood-bark':
      return 3.4;
    case 'crimson-thorn-foliage':
      return 2.5;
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

/** Generate a seamless tileable emissive map (`rgba8`, sRGB-encoded) for emissive PBR presets. */
export function createProceduralEmissiveTexture(
  idPrefix: string,
  preset: ProceduralMaterialPreset,
  size: number = 256,
): TextureDesc {
  const s = Math.max(16, Math.floor(size));
  const data = new Uint8Array(s * s * 4);
  const rgb: [number, number, number] = [0, 0, 0];
  for (let y = 0; y < s; y++) {
    const v = (y + 0.5) / s;
    for (let x = 0; x < s; x++) {
      const u = (x + 0.5) / s;
      evaluateProceduralEmissiveSample(preset, u, v, rgb);
      const i = (y * s + x) * 4;
      data[i] = Math.round(rgb[0]);
      data[i + 1] = Math.round(rgb[1]);
      data[i + 2] = Math.round(rgb[2]);
      data[i + 3] = 255;
    }
  }
  return { ...makeRepeatTextureDesc(`${idPrefix}:emissive`, s, data), colorSpace: 'srgb' };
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
