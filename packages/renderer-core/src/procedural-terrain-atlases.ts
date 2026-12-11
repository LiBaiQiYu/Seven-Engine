import { clamp } from '@ure/math';
import type { TextureDesc } from './handles';
import {
  type ProceduralMaterialPreset,
  type ProceduralSurfaceSample,
  evaluateProceduralMaterialSample,
  getPresetNormalStrength,
} from './procedural-materials';

/**
 * 2×2 packed seamless terrain material atlas builder for `TerrainSplatParams` (ADR-0025).
 * Packs 4 material layers (`0=TL, 1=TR, 2=BL, 3=BR`) into:
 * - `albedoAtlas`: sRGB RGBA8 (`RGB = baseColor`)
 * - `normalHeightAtlas`: linear RGBA8 (`R = tangent normal X, G = tangent normal Y, B = roughness, A = height`)
 * Central-difference normals wrap strictly within each quadrant so mip/bilinear boundaries stay seam-free.
 */

export interface TerrainAtlasTextureSet {
  readonly layers: readonly [
    ProceduralMaterialPreset,
    ProceduralMaterialPreset,
    ProceduralMaterialPreset,
    ProceduralMaterialPreset,
  ];
  readonly tileSize: number;
  readonly albedoAtlas: TextureDesc;
  readonly normalHeightAtlas: TextureDesc;
}

export function createTerrainAtlasTextures(
  idPrefix: string,
  layers: readonly [
    ProceduralMaterialPreset,
    ProceduralMaterialPreset,
    ProceduralMaterialPreset,
    ProceduralMaterialPreset,
  ] = ['moss-grass', 'packed-dirt', 'stone-flagstone', 'cliff-rock'],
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
    const qx = (layerIdx & 1) * t;
    const qy = (layerIdx >> 1) * t;
    const normalGain = getPresetNormalStrength(preset);

    for (let y = 0; y < t; y++) {
      const v = (y + 0.5) / t;
      for (let x = 0; x < t; x++) {
        const u = (x + 0.5) / t;
        evaluateProceduralMaterialSample(preset, u, v, sample);
        const lp = y * t + x;
        quadHeights[lp] = sample.height;
        quadRough[lp] = sample.roughness;

        const ax = qx + x;
        const ay = qy + y;
        const ai = (ay * atlasSize + ax) * 4;
        albedoData[ai] = Math.round(sample.r);
        albedoData[ai + 1] = Math.round(sample.g);
        albedoData[ai + 2] = Math.round(sample.b);
        albedoData[ai + 3] = 255;
      }
    }

    for (let y = 0; y < t; y++) {
      const yPrev = (y - 1 + t) % t;
      const yNext = (y + 1) % t;
      for (let x = 0; x < t; x++) {
        const xPrev = (x - 1 + t) % t;
        const xNext = (x + 1) % t;
        const hL = quadHeights[y * t + xPrev] ?? 0.5;
        const hR = quadHeights[y * t + xNext] ?? 0.5;
        const hD = quadHeights[yPrev * t + x] ?? 0.5;
        const hU = quadHeights[yNext * t + x] ?? 0.5;
        const nx = (hL - hR) * normalGain;
        const ny = (hD - hU) * normalGain;
        const invLen = 1 / Math.hypot(nx, ny, 1);

        const lp = y * t + x;
        const ax = qx + x;
        const ay = qy + y;
        const ai = (ay * atlasSize + ax) * 4;
        nhData[ai] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
        nhData[ai + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
        nhData[ai + 2] = Math.round(clamp(quadRough[lp] ?? 0.8, 0.04, 1) * 255);
        nhData[ai + 3] = Math.round(clamp(quadHeights[lp] ?? 0.5, 0, 1) * 255);
      }
    }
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
      data: nhData,
    },
  };
}
