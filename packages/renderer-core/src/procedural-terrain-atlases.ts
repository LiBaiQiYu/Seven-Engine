import { clamp } from '@ure/math';
import type { TextureDesc } from './handles';
import {
  type ProceduralMaterialPreset,
  type ProceduralSurfaceSample,
  evaluateProceduralMaterialSample,
  getPresetNormalStrength,
} from './procedural-materials';

/**
 * Packed seamless terrain material atlas builders for `TerrainSplatParams` (ADR-0025, ADR-0135):
 * - Single-biome `2×2` atlas (4 layers: `0=TL, 1=TR, 2=BL, 3=BR`)
 * - Dual-biome `4×2` atlas (8 layers: Biome A in cols `0..1`, Biome B in cols `2..3`)
 * Central-difference normals wrap strictly within each `tileSize × tileSize` quadrant so
 * mip/bilinear boundaries stay seam-free.
 */

export type TerrainLayerQuad = readonly [
  ProceduralMaterialPreset,
  ProceduralMaterialPreset,
  ProceduralMaterialPreset,
  ProceduralMaterialPreset,
];

export const SANCTUARY_TERRAIN_ATLAS_LAYERS: TerrainLayerQuad = [
  'spring-meadow-turf',
  'woodland-loam-path',
  'moss-ashlar-paver',
  'riverbed-slate-shale',
];

export const BLIGHT_TERRAIN_ATLAS_LAYERS: TerrainLayerQuad = [
  'ashen-shale-ground',
  'scorched-rust-earth',
  'fractured-basalt-paver',
  'riverbed-slate-shale',
];

export interface TerrainAtlasTextureSet {
  readonly layers: TerrainLayerQuad;
  readonly tileSize: number;
  readonly albedoAtlas: TextureDesc;
  readonly normalHeightAtlas: TextureDesc;
}

export interface DualBiomeTerrainAtlasTextureSet {
  readonly biomeALayers: TerrainLayerQuad;
  readonly biomeBLayers: TerrainLayerQuad;
  readonly tileSize: number;
  readonly albedoAtlas: TextureDesc;
  readonly normalHeightAtlas: TextureDesc;
}

function bakeAtlasQuadInto(
  preset: ProceduralMaterialPreset,
  tileSize: number,
  atlasWidth: number,
  qx: number,
  qy: number,
  albedoData: Uint8Array,
  nhData: Uint8Array,
  quadHeights: Float32Array,
  quadRough: Float32Array,
  sample: ProceduralSurfaceSample,
): void {
  const normalGain = getPresetNormalStrength(preset);
  for (let y = 0; y < tileSize; y++) {
    const v = (y + 0.5) / tileSize;
    for (let x = 0; x < tileSize; x++) {
      const u = (x + 0.5) / tileSize;
      evaluateProceduralMaterialSample(preset, u, v, sample);
      const lp = y * tileSize + x;
      quadHeights[lp] = sample.height;
      quadRough[lp] = sample.roughness;

      const ai = ((qy + y) * atlasWidth + (qx + x)) * 4;
      albedoData[ai] = Math.round(sample.r);
      albedoData[ai + 1] = Math.round(sample.g);
      albedoData[ai + 2] = Math.round(sample.b);
      albedoData[ai + 3] = 255;
    }
  }

  for (let y = 0; y < tileSize; y++) {
    const yPrev = (y - 1 + tileSize) % tileSize;
    const yNext = (y + 1) % tileSize;
    for (let x = 0; x < tileSize; x++) {
      const xPrev = (x - 1 + tileSize) % tileSize;
      const xNext = (x + 1) % tileSize;
      const hL = quadHeights[y * tileSize + xPrev] ?? 0.5;
      const hR = quadHeights[y * tileSize + xNext] ?? 0.5;
      const hD = quadHeights[yPrev * tileSize + x] ?? 0.5;
      const hU = quadHeights[yNext * tileSize + x] ?? 0.5;
      const nx = (hL - hR) * normalGain;
      const ny = (hD - hU) * normalGain;
      const invLen = 1 / Math.hypot(nx, ny, 1);

      const lp = y * tileSize + x;
      const ai = ((qy + y) * atlasWidth + (qx + x)) * 4;
      nhData[ai] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      nhData[ai + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      nhData[ai + 2] = Math.round(clamp(quadRough[lp] ?? 0.8, 0.04, 1) * 255);
      nhData[ai + 3] = Math.round(clamp(quadHeights[lp] ?? 0.5, 0, 1) * 255);
    }
  }
}

export function createTerrainAtlasTextures(
  idPrefix: string,
  layers: TerrainLayerQuad = ['moss-grass', 'packed-dirt', 'stone-flagstone', 'cliff-rock'],
  tileSize: number = 256,
): TerrainAtlasTextureSet {
  const t = Math.max(16, Math.floor(tileSize));
  const atlasSize = t * 2;
  const albedoData = new Uint8Array(atlasSize * atlasSize * 4);
  const nhData = new Uint8Array(atlasSize * atlasSize * 4);
  const quadHeights = new Float32Array(t * t);
  const quadRough = new Float32Array(t * t);
  const sample: ProceduralSurfaceSample = {
    r: 0,
    g: 0,
    b: 0,
    metallic: 0,
    roughness: 0.8,
    height: 0.5,
  };

  for (let layerIdx = 0; layerIdx < 4; layerIdx++) {
    const preset = layers[layerIdx];
    if (!preset) continue;
    bakeAtlasQuadInto(
      preset,
      t,
      atlasSize,
      (layerIdx & 1) * t,
      (layerIdx >> 1) * t,
      albedoData,
      nhData,
      quadHeights,
      quadRough,
      sample,
    );
  }

  return {
    layers,
    tileSize: t,
    albedoAtlas: {
      id: `${idPrefix}:albedo-atlas`,
      width: atlasSize,
      height: atlasSize,
      format: 'rgba8',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy: 8,
      data: albedoData,
    },
    normalHeightAtlas: {
      id: `${idPrefix}:normal-height-atlas`,
      width: atlasSize,
      height: atlasSize,
      format: 'rgba8',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy: 8,
      data: nhData,
    },
  };
}

/**
 * Pack two 4-layer biomes into a single `4×2` atlas (`(4 * tileSize) × (2 * tileSize)`),
 * allowing height-blended dual-biome terrain splatting with zero extra GPU texture bindings.
 */
export function createDualBiomeTerrainAtlasTextures(
  idPrefix: string,
  biomeALayers: TerrainLayerQuad = SANCTUARY_TERRAIN_ATLAS_LAYERS,
  biomeBLayers: TerrainLayerQuad = BLIGHT_TERRAIN_ATLAS_LAYERS,
  tileSize: number = 256,
): DualBiomeTerrainAtlasTextureSet {
  const t = Math.max(16, Math.floor(tileSize));
  const atlasWidth = t * 4;
  const atlasHeight = t * 2;
  const albedoData = new Uint8Array(atlasWidth * atlasHeight * 4);
  const nhData = new Uint8Array(atlasWidth * atlasHeight * 4);
  const quadHeights = new Float32Array(t * t);
  const quadRough = new Float32Array(t * t);
  const sample: ProceduralSurfaceSample = {
    r: 0,
    g: 0,
    b: 0,
    metallic: 0,
    roughness: 0.8,
    height: 0.5,
  };

  for (let i = 0; i < 4; i++) {
    const presetA = biomeALayers[i];
    if (presetA) {
      bakeAtlasQuadInto(
        presetA,
        t,
        atlasWidth,
        (i & 1) * t,
        (i >> 1) * t,
        albedoData,
        nhData,
        quadHeights,
        quadRough,
        sample,
      );
    }
    const presetB = biomeBLayers[i];
    if (presetB && presetB === presetA) {
      const srcX = (i & 1) * t;
      const dstX = (2 + (i & 1)) * t;
      const yBase = (i >> 1) * t;
      const rowBytes = t * 4;
      for (let y = 0; y < t; y++) {
        const srcOff = ((yBase + y) * atlasWidth + srcX) * 4;
        const dstOff = ((yBase + y) * atlasWidth + dstX) * 4;
        albedoData.copyWithin(dstOff, srcOff, srcOff + rowBytes);
        nhData.copyWithin(dstOff, srcOff, srcOff + rowBytes);
      }
    } else if (presetB) {
      bakeAtlasQuadInto(
        presetB,
        t,
        atlasWidth,
        (2 + (i & 1)) * t,
        (i >> 1) * t,
        albedoData,
        nhData,
        quadHeights,
        quadRough,
        sample,
      );
    }
  }

  return {
    biomeALayers,
    biomeBLayers,
    tileSize: t,
    albedoAtlas: {
      id: `${idPrefix}:dual-albedo-atlas`,
      width: atlasWidth,
      height: atlasHeight,
      format: 'rgba8',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy: 8,
      data: albedoData,
    },
    normalHeightAtlas: {
      id: `${idPrefix}:dual-normal-height-atlas`,
      width: atlasWidth,
      height: atlasHeight,
      format: 'rgba8',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy: 8,
      data: nhData,
    },
  };
}
