import { describe, expect, it } from 'vitest';
import { Material } from '@ure/renderer-core/material';
import {
  FEATHER_LIFT_COUNT,
  FEATHER_PALETTE_COUNT,
  FEATHER_SHADOW_FLOATS,
  FEATHER_UNIFORM_FLOATS,
  cloneFeatherParams,
  createFeatherMaterial,
  createFeatherParams,
  getFeatherParams,
  isFeatherMaterial,
  packFeatherUniforms,
} from '@ure/renderer-core/experimental';

describe('Feather material model (ADR-0107)', () => {
  it('creates identity defaults and deep-clones feather parameters', () => {
    const params = createFeatherParams();
    expect(params.lift).toHaveLength(FEATHER_LIFT_COUNT);
    expect(params.palette).toHaveLength(FEATHER_PALETTE_COUNT * 9);
    expect(Array.from(params.lift)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(params.wingSpread)).toEqual([0, 0]);
    expect(Array.from(params.wingSpan)).toEqual([0, 0, -1]);
    expect(Array.from(params.wingChord)).toEqual([0, 1, 0]);
    expect(params.flash).toBe(1);
    expect(params.glint).toBe(1);
    for (let m = 0; m < FEATHER_PALETTE_COUNT; m++) {
      expect(params.palette[m * 9]).toBe(1);
      expect(params.palette[m * 9 + 4]).toBe(1);
      expect(params.palette[m * 9 + 8]).toBe(1);
      expect(params.palette[m * 9 + 1]).toBe(0);
    }
    params.fluff = 0.4;
    params.lift[3] = 0.7;
    params.palette[2] = 0.25;
    const copy = cloneFeatherParams(params);
    copy.lift[3] = -1;
    copy.palette[2] = -1;
    expect(copy.fluff).toBe(0.4);
    expect(params.lift[3] ?? 0).toBeCloseTo(0.7, 6);
    expect(params.palette[2] ?? 0).toBeCloseTo(0.25, 6);
  });

  it('constructs a double-sided alpha-to-coverage feather material and clones it safely', () => {
    const mat = createFeatherMaterial({
      id: 'plumage',
      feather: {
        fluff: 0.15,
        lift: new Float32Array([0.1, 0.2, 0, 0, 0, 0, 0, 0]),
        gorget: 0.3,
        wingSpread: [0.25, 0.75],
        flash: 1.4,
      },
    });
    expect(isFeatherMaterial(mat)).toBe(true);
    expect(mat.alphaMode).toBe('opaque');
    expect(mat.alphaToCoverage).toBe(true);
    expect(mat.cullMode).toBe('none');
    expect(mat.castShadow).toBe(true);
    expect(mat.receiveShadow).toBe(true);
    const matFeather = getFeatherParams(mat);
    expect(matFeather?.fluff).toBe(0.15);
    expect(matFeather?.lift[1] ?? 0).toBeCloseTo(0.2, 6);
    expect(matFeather?.wingSpread).toEqual([0.25, 0.75]);
    expect(mat.getPipelineState().alphaToCoverage).toBe(true);
    const twin = mat.clone('plumage-copy');
    const twinFeather = getFeatherParams(twin);
    expect(twinFeather).not.toBe(matFeather);
    expect(twinFeather?.lift).not.toBe(matFeather?.lift);
    expect(twinFeather?.palette).not.toBe(matFeather?.palette);
    if (twinFeather) twinFeather.lift[0] = 9;
    expect(matFeather?.lift[0] ?? 0).toBeCloseTo(0.1, 6);
    const plain = new Material({ id: 'plain' });
    expect(isFeatherMaterial(plain)).toBe(false);
    expect(getFeatherParams(plain)).toBeNull();
    const single = createFeatherMaterial({ id: 'single', doubleSided: false });
    expect(single.cullMode).toBe('back');
  });

  it('packs the 80-float feather block with 16-byte mat3 columns', () => {
    const params = createFeatherParams({
      fluff: 0.5,
      gorget: 0.25,
      crest: 0.75,
      flash: 1.5,
      glint: 0.8,
      lift: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]),
      wingSpread: [0.1, 0.2],
      wingLift: [0.3, 0.4],
      wingOut: [0.5, 0.6, 0.7, 0.8],
      wingPivot: [1.1, 1.2, 1.3],
      wingSpan: [2.1, 2.2, 2.3],
      wingChord: [3.1, 3.2, 3.3],
    });
    for (let m = 0; m < FEATHER_PALETTE_COUNT; m++) {
      params.palette[m * 9] = m + 0.1;
      params.palette[m * 9 + 1] = m + 0.2;
      params.palette[m * 9 + 2] = m + 0.3;
      params.palette[m * 9 + 3] = m + 0.4;
      params.palette[m * 9 + 4] = m + 0.5;
      params.palette[m * 9 + 5] = m + 0.6;
      params.palette[m * 9 + 6] = m + 0.7;
      params.palette[m * 9 + 7] = m + 0.8;
      params.palette[m * 9 + 8] = m + 0.9;
    }
    const out = new Float32Array(FEATHER_UNIFORM_FLOATS + 4);
    packFeatherUniforms(out, 2, params);
    expect(FEATHER_SHADOW_FLOATS).toBe(12);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(0);
    expect(Array.from(out.subarray(2, 6))).toEqual([0.5, 0.25, 0.75, 1.5]);
    expect(Array.from(out.subarray(6, 14))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const close = (actual: Float32Array, expected: readonly number[]) => {
      expect(actual).toHaveLength(expected.length);
      expected.forEach((value, i) => expect(actual[i] ?? NaN).toBeCloseTo(value, 5));
    };
    close(out.subarray(14, 18), [0.1, 0.2, 0.3, 0.4]);
    close(out.subarray(18, 22), [0.5, 0.6, 0.7, 0.8]);
    close(out.subarray(22, 26), [1.1, 1.2, 1.3, 0.8]);
    close(out.subarray(26, 30), [2.1, 2.2, 2.3, 0]);
    close(out.subarray(30, 34), [3.1, 3.2, 3.3, 0]);
    // First palette matrix starts at offset 34 (2 + 32), 12 floats per matrix with column padding.
    close(out.subarray(34, 46), [0.1, 0.2, 0.3, 0, 0.4, 0.5, 0.6, 0, 0.7, 0.8, 0.9, 0]);
    expect(out[80] ?? 0).toBeCloseTo(3.9, 5);
    expect(out[2 + FEATHER_UNIFORM_FLOATS - 1]).toBe(0);
  });
});
