import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PBR_FRAGMENT_SHADER } from '@ure/renderer-webgl2';
import { WGSL_PBR_SHADER } from '@ure/renderer-webgpu';
import { glslD, wgslD } from '../../tools/graphics/ggx-source';
import {
  at,
  analyze,
  reference,
  legacy,
  samples,
  stride,
  roughness,
} from '../../tools/graphics/ggx-model';

const { pairs, weights } = samples();
function evaluate(fn: (r: number, x: number) => number) {
  return Float32Array.from(weights, (_, i) => fn(at(pairs, i * 2), at(pairs, i * 2 + 1)));
}

describe('G001 fragment readback', () => {
  it('extracts the exact public production expressions, rejecting missing and ambiguous blocks', () => {
    const gl = glslD(PBR_FRAGMENT_SHADER);
    const wg = wgslD(WGSL_PBR_SHADER);
    expect(PBR_FRAGMENT_SHADER).toContain(gl.slice(gl.indexOf('float distributionGGX')));
    expect(WGSL_PBR_SHADER).toContain(wg);
    expect(() => wgslD('')).toThrow(/exactly one/);
    expect(() => glslD(PBR_FRAGMENT_SHADER.repeat(2))).toThrow(/exactly one/);
    expect(() => wgslD(WGSL_PBR_SHADER.replace('let d=distributionGGX', 'let d=other'))).toThrow(
      /exactly one/,
    );
  });
  it('samples each side of the clipping boundary, including both endpoints and adjacent floats', () => {
    expect(roughness).toContain(0.274);
    expect(roughness).toContain(0.275);
    expect(weights.length).toBe(90167);
    for (let i = 0; i < weights.length; i += stride) {
      const tail = i + stride - 5;
      expect(Array.from({ length: 5 }, (_, j) => pairs[2 * (tail + j) + 1])).toEqual([
        0,
        1,
        1 - 2 ** -24,
        1 - 2 ** -23,
        0.5,
      ]);
      expect(weights.slice(tail, tail + 5)).toEqual(new Float64Array(5));
    }
  });
  it('verifies normalization, monotone peaks and independent analytical limits', () => {
    const result = analyze(evaluate(reference));
    expect(result.matchesStandard).toBe(true);
    expect(result.matchesLegacy).toBe(false);
    for (const row of result.rows) expect(row.peak / row.expectedPeak).toBeCloseTo(1, 6);
    expect(reference(1, 0)).toBeCloseTo(1 / Math.PI, 12);
  });
  it('two equal implementations can both violate GGX', () => {
    const values = evaluate(legacy);
    const result = analyze(values, values);
    expect(result.cross?.relative.error).toBe(0);
    expect(result.matchesLegacy).toBe(true);
    expect(result.matchesStandard).toBe(false);
    expect(result.normalized).toBe(false);
    expect(result.decreasingPeaks).toBe(false);
    const row = result.rows.find((row) => row.r === 0.2);
    if (!row) throw Error('Missing r=0.2');
    expect(row.area).toBeCloseTo(0.485938, 5);
    expect(row.peak).toBeCloseTo(16, 4);
  });
  it('replays both archived Intel readbacks against the same ordered inputs', () => {
    const file = new URL('../../docs/graphics/evidence/G001-intel.json.gz', import.meta.url);
    const raw = gunzipSync(readFileSync(file));
    expect(createHash('sha256').update(raw).digest('hex')).toBe(
      'fc3d33116458c7e90b6be6518a891aa4fa00268fc92f486eb51d2fbddbbe3995',
    );
    const capture: {
      inputSha256: string;
      results: { actual: string; snippet: string; bits: number[] }[];
    } = JSON.parse(raw.toString('utf8'));
    expect(capture.inputSha256).toBe(createHash('sha256').update(pairs).digest('hex'));
    expect(capture.results.map((t) => t.actual)).toEqual(['webgl2', 'webgpu']);
    for (const target of capture.results) {
      const result = analyze(new Float32Array(Uint32Array.from(target.bits).buffer));
      expect(result).toMatchObject({
        count: 90167,
        negative: 0,
        nonFinite: 0,
        matchesLegacy: true,
        matchesStandard: false,
      });
    }
  });
  it('binds corrected readbacks to production D and verifies the normalized sharp peak', () => {
    const raw = gunzipSync(
      readFileSync(
        new URL('../../docs/graphics/evidence/G001-standard-intel.json.gz', import.meta.url),
      ),
    );
    expect(createHash('sha256').update(raw).digest('hex')).toBe(
      '7e033ad5b1515d578648796d63ae5c085b25c6e5a1f11051a16016802f4a38f0',
    );
    const capture: {
      inputSha256: string;
      results: { actual: string; snippet: string; bits: number[] }[];
    } = JSON.parse(raw.toString('utf8'));
    expect(capture.inputSha256).toBe(createHash('sha256').update(pairs).digest('hex'));
    expect(capture.results.map((t) => t.actual)).toEqual(['webgl2', 'webgpu']);
    for (const t of capture.results) {
      expect(t.snippet).toBe(
        t.actual === 'webgl2' ? glslD(PBR_FRAGMENT_SHADER) : wgslD(WGSL_PBR_SHADER),
      );
      const result = analyze(new Float32Array(Uint32Array.from(t.bits).buffer));
      expect(result).toMatchObject({
        matchesStandard: true,
        matchesLegacy: false,
        normalized: true,
        decreasingPeaks: true,
        nonFinite: 0,
        negative: 0,
      });
      expect(result.rows[0]?.peak).toBeGreaterThan(65504);
    }
  });
  it('rejects short, negative, nonfinite and biased readbacks', () => {
    const values = evaluate(reference);
    expect(() => analyze(values.subarray(1))).toThrow(/count/);
    values[0] = NaN;
    values[1] = -1;
    values[2] = Infinity;
    expect(analyze(values)).toMatchObject({
      nonFinite: 2,
      negative: 1,
      matchesStandard: false,
      matchesLegacy: false,
    });
    const biased = analyze(evaluate((r, x) => reference(r, x) * 1.1));
    expect(biased.normalized).toBe(false);
    expect(biased.matchesStandard).toBe(false);
  });
});
