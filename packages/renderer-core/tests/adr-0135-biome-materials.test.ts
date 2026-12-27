import { describe, expect, it } from 'vitest';
import {
  BLIGHT_TERRAIN_ATLAS_LAYERS,
  SANCTUARY_TERRAIN_ATLAS_LAYERS,
  createDualBiomeTerrainAtlasTextures,
  createProceduralEmissiveTexture,
  createProceduralPbrTextures,
  createTerrainSplatParams,
  evaluateProceduralEmissiveSample,
  evaluateProceduralMaterialSample,
  getPresetNormalStrength,
  type ProceduralMaterialPreset,
} from '../src';

const NEW_PRESETS: readonly ProceduralMaterialPreset[] = [
  'spring-meadow-turf',
  'moss-ashlar-paver',
  'woodland-loam-path',
  'carved-sanctuary-limestone',
  'verdigris-sun-inlay',
  'sakura-blossom-cluster',
  'fractured-basalt-paver',
  'ashen-shale-ground',
  'scorched-rust-earth',
  'molten-fissure-basalt',
  'charred-deadwood-bark',
  'crimson-thorn-foliage',
  'riverbed-slate-shale',
];

describe('ADR-0135 image-faithful Sanctuary & Blight procedural PBR library', () => {
  it('generates bounded, periodic, relief-rich samples for all 13 new presets', () => {
    const a = { r: 0, g: 0, b: 0, metallic: 0, roughness: 0, height: 0 };
    const b = { r: 0, g: 0, b: 0, metallic: 0, roughness: 0, height: 0 };

    for (const preset of NEW_PRESETS) {
      expect(getPresetNormalStrength(preset)).toBeGreaterThanOrEqual(1.4);
      const heights: number[] = [];
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      const samples = 64;

      for (let i = 0; i < samples; i++) {
        const u = ((i % 8) + 0.5) / 8;
        const v = (Math.floor(i / 8) + 0.5) / 8;
        evaluateProceduralMaterialSample(preset, u, v, a);
        expect(Number.isFinite(a.r)).toBe(true);
        expect(Number.isFinite(a.g)).toBe(true);
        expect(Number.isFinite(a.b)).toBe(true);
        expect(a.r).toBeGreaterThanOrEqual(0);
        expect(a.r).toBeLessThanOrEqual(255);
        expect(a.g).toBeGreaterThanOrEqual(0);
        expect(a.g).toBeLessThanOrEqual(255);
        expect(a.b).toBeGreaterThanOrEqual(0);
        expect(a.b).toBeLessThanOrEqual(255);
        expect(a.metallic).toBeGreaterThanOrEqual(0);
        expect(a.metallic).toBeLessThanOrEqual(1);
        expect(a.roughness).toBeGreaterThanOrEqual(0.4);
        expect(a.roughness).toBeLessThanOrEqual(0.98);
        expect(a.height).toBeGreaterThanOrEqual(0.0);
        expect(a.height).toBeLessThanOrEqual(1.0);
        heights.push(a.height);
        sumR += a.r;
        sumG += a.g;
        sumB += a.b;
      }

      // Periodicity check at exact opposite edges (u=0 vs u=1, v=0 vs v=1).
      for (let k = 0; k < 5; k++) {
        const t = (k + 0.5) / 5;
        evaluateProceduralMaterialSample(preset, 0, t, a);
        evaluateProceduralMaterialSample(preset, 1, t, b);
        expect(Math.abs(a.r - b.r)).toBeLessThan(1e-3);
        expect(Math.abs(a.height - b.height)).toBeLessThan(1e-3);
        evaluateProceduralMaterialSample(preset, t, 0, a);
        evaluateProceduralMaterialSample(preset, t, 1, b);
        expect(Math.abs(a.g - b.g)).toBeLessThan(1e-3);
        expect(Math.abs(a.height - b.height)).toBeLessThan(1e-3);
      }

      expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.18);

      // Verify key chromatic identities matching reference art.
      const meanR = sumR / samples;
      const meanG = sumG / samples;
      const meanB = sumB / samples;
      if (preset === 'spring-meadow-turf') {
        expect(meanG).toBeGreaterThan(meanR);
        expect(meanG).toBeGreaterThan(meanB * 1.8);
      } else if (preset === 'sakura-blossom-cluster') {
        expect(meanR).toBeGreaterThan(meanG);
        expect(meanB).toBeGreaterThan(meanG * 0.9);
      } else if (preset === 'crimson-thorn-foliage') {
        expect(meanR).toBeGreaterThan(meanG * 2);
      } else if (preset === 'scorched-rust-earth') {
        expect(meanR).toBeGreaterThan(meanG);
      } else if (preset === 'fractured-basalt-paver') {
        expect(meanB).toBeGreaterThanOrEqual(meanR);
      }
    }
  });

  it('produces aligned emissive magma map only for molten-fissure-basalt', () => {
    const emTex = createProceduralEmissiveTexture('magma-test', 'molten-fissure-basalt', 32);
    expect(emTex.width).toBe(32);
    expect(emTex.height).toBe(32);
    expect(emTex.colorSpace).toBe('srgb');

    const emData = emTex.data;
    if (!emData) throw new Error('Expected emissive pixel data');
    let litPixels = 0;
    let darkPixels = 0;
    for (let i = 0; i < 32 * 32; i++) {
      const o = i * 4;
      const r = emData[o] ?? 0;
      if (r > 120) litPixels++;
      if (r === 0) darkPixels++;
    }
    expect(litPixels).toBeGreaterThan(0);
    expect(darkPixels).toBeGreaterThan(litPixels);

    const black: [number, number, number] = [99, 99, 99];
    evaluateProceduralEmissiveSample('spring-meadow-turf', 0.5, 0.5, black);
    expect(black).toEqual([0, 0, 0]);

    const pbr = createProceduralPbrTextures('inlay', 'verdigris-sun-inlay', 16);
    expect(pbr.albedo.width).toBe(16);
    expect(pbr.normal.width).toBe(16);
  });

  it('packs dual-biome 4x2 terrain atlas and defaults/toggles dualBiome param', () => {
    expect(createTerrainSplatParams().dualBiome).toBe(false);
    expect(createTerrainSplatParams({ dualBiome: true }).dualBiome).toBe(true);

    const atlas = createDualBiomeTerrainAtlasTextures(
      'dual-test',
      SANCTUARY_TERRAIN_ATLAS_LAYERS,
      BLIGHT_TERRAIN_ATLAS_LAYERS,
      16,
    );
    expect(atlas.albedoAtlas.width).toBe(64);
    expect(atlas.albedoAtlas.height).toBe(32);
    expect(atlas.normalHeightAtlas.width).toBe(64);
    expect(atlas.normalHeightAtlas.height).toBe(32);
    expect(atlas.albedoAtlas.maxAnisotropy).toBe(8);
    expect(atlas.normalHeightAtlas.maxAnisotropy).toBe(8);

    const atlasData = atlas.albedoAtlas.data;
    if (!atlasData) throw new Error('Expected dual-biome atlas pixel data');
    // Biome A TL (spring-meadow-turf) should be green-dominant vs Biome B TL (ashen-shale-ground) cool grey-blue.
    const sampleCell = (qx: number, qy: number): [number, number, number] => {
      const x = qx * 16 + 8;
      const y = qy * 16 + 8;
      const i = (y * 64 + x) * 4;
      return [atlasData[i] ?? 0, atlasData[i + 1] ?? 0, atlasData[i + 2] ?? 0];
    };
    const [radR, radG] = sampleCell(0, 0);
    const [direR, , direB] = sampleCell(2, 0);
    expect(radG).toBeGreaterThan(radR);
    expect(direB).toBeGreaterThanOrEqual(direR - 4);
  });
});
