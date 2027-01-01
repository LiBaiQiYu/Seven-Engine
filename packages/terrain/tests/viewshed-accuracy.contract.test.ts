import { describe, expect, it } from 'vitest';
import { Heightmap, HeightmapViewshedSolver } from '@ure/terrain';
import { fastAtan2Positive } from '../src/viewshed-polar';

describe('Contract: @ure/terrain polar viewshed fast path accuracy & determinism (ADR-0148)', () => {
  it('matches Math.atan2 mapped to [0, 2pi) within 1e-4 rad across all quadrants and axes', () => {
    const TWO_PI = Math.PI * 2;
    let maxErr = 0;
    for (let i = 0; i < 720; i++) {
      const a = (i / 720) * TWO_PI;
      const x = Math.cos(a);
      const y = Math.sin(a);
      const ref = Math.atan2(y, x);
      const refPos = ref < 0 ? ref + TWO_PI : ref;
      const got = fastAtan2Positive(y, x);
      const rawDiff = Math.abs(got - refPos);
      const err = Math.min(rawDiff, TWO_PI - rawDiff);
      if (err > maxErr) maxErr = err;
    }
    expect(maxErr).toBeLessThan(1e-4);
    expect(fastAtan2Positive(0, 0)).toBe(0);
    expect(fastAtan2Positive(0, 1)).toBeCloseTo(0, 5);
    expect(fastAtan2Positive(1, 0)).toBeCloseTo(Math.PI * 0.5, 5);
    expect(fastAtan2Positive(0, -1)).toBeCloseTo(Math.PI, 5);
    expect(fastAtan2Positive(-1, 0)).toBeCloseTo(Math.PI * 1.5, 5);
  });

  it('produces identical deterministic [0, 1] visibility grids across repeated evaluations', () => {
    const n = 33;
    const heights = new Float32Array(n * n);
    for (let gz = 0; gz < n; gz++) {
      for (let gx = 0; gx < n; gx++) {
        heights[gz * n + gx] = gx > 16 ? 2.5 : 0;
      }
    }
    const hm = new Heightmap({
      widthSamples: n,
      depthSamples: n,
      worldWidth: 32,
      worldDepth: 32,
      heights,
    });
    const solver = new HeightmapViewshedSolver(hm, {
      gridWidth: 64,
      gridHeight: 64,
      polarRays: 360,
      occluders: [
        { x: -3, z: 2, radius: 0.8, height: 3.2 },
        { x: 4, z: -3, radius: 0.7, height: 3.0 },
      ],
    });
    const obs = [
      { x: -5, z: 0, radius: 10, eyeHeight: 0.9, maxElevationGain: 1.0 },
      { x: 5, z: 5, radius: 7, flying: true },
    ];
    const first = new Float32Array(solver.evaluate(obs));
    const second = solver.evaluate(obs);
    expect(second.length).toBe(first.length);
    for (let i = 0; i < first.length; i++) {
      const v = second[i] ?? -1;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(v).toBe(first[i]);
    }
  });
});
