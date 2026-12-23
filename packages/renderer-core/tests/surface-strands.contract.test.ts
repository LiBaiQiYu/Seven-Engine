import { describe, expect, it } from 'vitest';
import {
  SURFACE_STRAND_FLOATS,
  type SurfaceStrandBatch,
  computeSurfaceStrandLodCount,
  packSurfaceStrand,
} from '../src/index';

describe('SurfaceStrandBatch contract (ADR-0133)', () => {
  it('packs 12 floats per strand and applies smooth distance LOD thinning', () => {
    const count = 100;
    const data = new Float32Array(count * SURFACE_STRAND_FLOATS);
    for (let i = 0; i < count; i++) {
      packSurfaceStrand(data, i, i * 0.01, 0, 0, 0.02, 0, 1, 0, 0.001, 0.2, 0.4, 0.1, 1.5);
    }
    expect(data[3]).toBeCloseTo(0.02, 5);
    expect(data[7]).toBeCloseTo(0.001, 5);
    expect(data[11]).toBeCloseTo(1.5, 5);

    const batch: SurfaceStrandBatch = {
      id: 'test-strands',
      instanceData: data,
      instanceCount: count,
      lodCenter: { x: 0, y: 0, z: 0 },
      lodNear: 2,
      lodFar: 10,
      minDensity: 0.4,
    };
    expect(computeSurfaceStrandLodCount(batch, { x: 0, y: 0, z: 1 })).toBe(100);
    expect(computeSurfaceStrandLodCount(batch, { x: 0, y: 0, z: 6 })).toBe(70);
    expect(computeSurfaceStrandLodCount(batch, { x: 0, y: 0, z: 20 })).toBe(40);
  });
});
