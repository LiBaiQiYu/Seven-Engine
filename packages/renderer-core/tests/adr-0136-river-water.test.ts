import { describe, expect, it } from 'vitest';
import {
  createDefaultWaterMaterialParams,
  createWaterNormalMapDesc,
  evaluateProceduralMaterialSample,
  getPresetNormalStrength,
} from '../src';

describe('ADR-0136 river normal map, riverbed boulders & extended WaterMaterialParams', () => {
  it('generates periodic linear river and ocean normal maps with maxAnisotropy=8', () => {
    for (const style of ['river', 'ocean'] as const) {
      const desc = createWaterNormalMapDesc(`norm-${style}`, { size: 32, style, strength: 2.2 });
      expect(desc.width).toBe(32);
      expect(desc.height).toBe(32);
      expect(desc.colorSpace).toBe('linear');
      expect(desc.maxAnisotropy).toBe(8);
      const data = desc.data;
      if (!data) throw new Error('Expected normal map pixels');

      let minX = 255;
      let maxX = 0;
      for (let i = 0; i < 32 * 32; i++) {
        const nx = data[i * 4] ?? 128;
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
      }
      expect(maxX - minX).toBeGreaterThan(30);
    }
  });

  it('defaults and clamps new river WaterMaterialParams fields', () => {
    const def = createDefaultWaterMaterialParams();
    expect(def.flowTexture).toBeNull();
    expect(def.flowStrength).toBe(0);
    expect(def.flowCyclePeriod).toBe(3.2);
    expect(def.canopyReflectionOcclusion).toBe(0);
    expect(def.bedReliefDepthScale).toBe(0);
    expect(def.specularRoughness).toBe(0.024);
    expect(def.submergedLightScatter).toBe(1);
    expect(def.sunGlitterIntensity).toBe(1);
    expect(def.turbidity).toBe(0);

    const clamped = createDefaultWaterMaterialParams({
      flowStrength: -1,
      flowCyclePeriod: 0.1,
      canopyReflectionOcclusion: 2,
      bedReliefDepthScale: 4,
      specularRoughness: 0.9,
      submergedLightScatter: 5,
      sunGlitterIntensity: 4,
      turbidity: -0.5,
      canopyColor: { r: 0.02, g: 0.05, b: 0.05, a: 1 },
    });
    expect(clamped.flowStrength).toBe(0);
    expect(clamped.flowCyclePeriod).toBe(0.5);
    expect(clamped.canopyReflectionOcclusion).toBe(1);
    expect(clamped.bedReliefDepthScale).toBe(2);
    expect(clamped.specularRoughness).toBe(0.35);
    expect(clamped.submergedLightScatter).toBe(3);
    expect(clamped.sunGlitterIntensity).toBe(2);
    expect(clamped.turbidity).toBe(0);
    expect(clamped.canopyColor).toEqual({ r: 0.02, g: 0.05, b: 0.05, a: 1 });
  });

  it('gives riverbed-slate-shale high boulder-to-silt height contrast', () => {
    expect(getPresetNormalStrength('riverbed-slate-shale')).toBe(3.5);
    const s = { r: 0, g: 0, b: 0, metallic: 0, roughness: 0, height: 0 };
    let minH = 1;
    let maxH = 0;
    for (let i = 0; i < 64; i++) {
      evaluateProceduralMaterialSample(
        'riverbed-slate-shale',
        ((i % 8) + 0.5) / 8,
        (Math.floor(i / 8) + 0.5) / 8,
        s,
      );
      if (s.height < minH) minH = s.height;
      if (s.height > maxH) maxH = s.height;
    }
    expect(maxH - minH).toBeGreaterThan(0.45);
  });
});
