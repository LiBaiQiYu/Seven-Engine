import { describe, expect, it } from 'vitest';
import { ForwardRenderer, MockRenderBackend, type WaterMaterialParams } from '@ure/renderer-core';
import { ARENA_V1_BLUEPRINT } from '../../apps/seven-world/src/data/map-blueprint';
import { compileMap } from '../../apps/seven-world/src/sim/map-compiler';
import { Stage1WaterLayer } from '../../apps/seven-world/src/render/stage1-water';

describe('Seven World river water dielectric tuning & debug views', () => {
  it('uses physical water IOR/Fresnel, softened roughness and brighter teal volume', () => {
    const renderer = new ForwardRenderer(new MockRenderBackend());
    const map = compileMap(ARENA_V1_BLUEPRINT);
    const layer = new Stage1WaterLayer(renderer, map);
    const mat = (
      layer as unknown as {
        waterMat: { water: WaterMaterialParams | null; normalScale: number };
      }
    ).waterMat;
    const w = mat.water;
    if (!w) throw new Error('Expected Seven World water material params');
    expect(mat.normalScale).toBe(1.0);
    expect(w.normalDetailStrength).toBe(0.58);
    expect(w.normalDetailScaleB).toBe(1.4);
    expect(w.turbidity).toBe(0.48);
    expect(w.ior).toBe(1.333);
    expect(w.fresnelF0).toBe(0.02);
    expect(w.fresnelPower).toBe(5);
    expect(w.specularRoughness).toBeGreaterThanOrEqual(0.12);
    expect(w.specularRoughness).toBeLessThanOrEqual(0.2);
    expect(w.sunGlitterIntensity).toBeGreaterThan(0.2);
    expect(w.submergedLightScatter).toBeGreaterThan(0.3);
    expect(w.reflectionIntensity).toBeGreaterThan(0.5);
    expect(w.shoreEdgeDarken).toBeLessThanOrEqual(0.2);
    expect(w.canopyReflectionOcclusion).toBeLessThan(0.7);
    expect(w.shallowColor.g).toBeGreaterThan(w.deepColor.g);
    expect(w.deepColor.b).toBeGreaterThan(w.deepColor.r);
    expect(w.debugView).toBe('final');
    expect(layer.getDebugView()).toBe('final');
    layer.setDebugView('direct-specular');
    expect(layer.getDebugView()).toBe('direct-specular');
    expect(w.debugView).toBe('direct-specular');
    layer.setDebugView('final');
    expect(w.debugView).toBe('final');
    renderer.dispose();
  });
});
