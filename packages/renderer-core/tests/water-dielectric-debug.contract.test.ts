import { describe, expect, it } from 'vitest';
import {
  WATER_DEBUG_VIEWS,
  createDefaultWaterMaterialParams,
  parseWaterDebugView,
  waterDebugViewToInt,
} from '../src';

describe('water dielectric shading params & local debug view contract', () => {
  it('defaults to final view and preserves physical water defaults', () => {
    const def = createDefaultWaterMaterialParams();
    expect(def.debugView).toBe('final');
    expect(def.ior).toBe(1.333);
    expect(def.fresnelF0).toBe(0.02);
    expect(def.fresnelPower).toBe(5);
    expect(def.specularRoughness).toBe(0.024);
    expect(def.shallowColor.g).toBeGreaterThan(def.shallowColor.r);
    expect(def.deepColor.b).toBeGreaterThan(def.deepColor.g);
    expect(createDefaultWaterMaterialParams({ debugView: 'normal' }).debugView).toBe('normal');
  });

  it('maps all nine debug views to stable shader integer codes', () => {
    expect(WATER_DEBUG_VIEWS).toEqual([
      'final',
      'base-color',
      'normal',
      'roughness',
      'metallic',
      'fresnel',
      'environment-reflection',
      'direct-specular',
      'water-depth',
    ]);
    for (let i = 0; i < WATER_DEBUG_VIEWS.length; i++) {
      const view = WATER_DEBUG_VIEWS[i];
      if (!view) continue;
      expect(waterDebugViewToInt(view)).toBe(i);
    }
    expect(waterDebugViewToInt(undefined)).toBe(0);
  });

  it('parses URL query tokens case-insensitively with safe final fallback', () => {
    expect(parseWaterDebugView(null)).toBe('final');
    expect(parseWaterDebugView('')).toBe('final');
    expect(parseWaterDebugView('NORMAL')).toBe('normal');
    expect(parseWaterDebugView('baseColor')).toBe('base-color');
    expect(parseWaterDebugView('environment_reflection')).toBe('environment-reflection');
    expect(parseWaterDebugView('env-reflection')).toBe('environment-reflection');
    expect(parseWaterDebugView('specular')).toBe('direct-specular');
    expect(parseWaterDebugView('depth')).toBe('water-depth');
    expect(parseWaterDebugView('unknown-layer')).toBe('final');
  });
});
