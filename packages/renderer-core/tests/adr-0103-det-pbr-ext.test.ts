import { describe, expect, it } from 'vitest';
import { Matrix4 } from '@ure/math';
import {
  MAX_RECT_AREA_LIGHTS,
  Material,
  createDefaultEnvironment,
  createRectAreaLight,
  resolveTransformPipelineState,
} from '../src/index';

describe('ADR-0103 det<0 cull flip, PBR extensions & RectAreaLight', () => {
  it('flips cull mode automatically on negative-determinant transforms without mutating input', () => {
    const base = {
      depthTest: true,
      depthWrite: true,
      depthCompare: 'less' as const,
      cullMode: 'back' as const,
      blend: false,
    };
    const pos = new Matrix4().makeScale(2, 2, 2);
    expect(resolveTransformPipelineState(base, pos.elements).cullMode).toBe('back');

    const neg = new Matrix4().makeScale(-1, 1, 1);
    const flipped = resolveTransformPipelineState(base, neg.elements);
    expect(flipped.cullMode).toBe('front');
    expect(base.cullMode).toBe('back');

    const dbl = { ...base, cullMode: 'none' as const };
    expect(resolveTransformPipelineState(dbl, neg.elements).cullMode).toBe('none');
  });

  it('clones sheen, iridescence, anisotropy and creates RectAreaLight safely', () => {
    const mat = new Material({
      id: 'velvet',
      sheenColor: { r: 0.8, g: 0.4, b: 0.6, a: 1 },
      sheenRoughness: 0.35,
      iridescence: 0.7,
      iridescenceIor: 1.5,
      anisotropy: 0.6,
      anisotropyRotation: 0.4,
    });
    const copy = mat.clone('velvet_2');
    copy.sheenColor.r = 0;
    expect(mat.sheenColor.r).toBeCloseTo(0.8);
    expect(copy.iridescence).toBeCloseTo(0.7);
    expect(copy.anisotropy).toBeCloseTo(0.6);

    const env = createDefaultEnvironment();
    expect(MAX_RECT_AREA_LIGHTS).toBe(4);
    expect(env.rectAreaLights).toEqual([]);
    const area = createRectAreaLight(
      { x: 0, y: 4, z: 0 },
      { x: 0, y: -1, z: 0 },
      { r: 1, g: 0.9, b: 0.8, a: 1 },
      12,
      3,
      1.5,
      'softbox',
    );
    expect(area.width).toBe(3);
    expect(area.height).toBe(1.5);
    expect(area.direction.y).toBeCloseTo(-1);
    expect(area.right.length()).toBeCloseTo(1);
  });
});
