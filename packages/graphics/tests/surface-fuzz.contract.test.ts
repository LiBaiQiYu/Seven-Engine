import { describe, expect, it } from 'vitest';
import { createPlaneGeometry } from '@ure/geometry';
import { MeshSurfaceSampler, SURFACE_STRAND_FLOATS, createSurfaceFuzz } from '../src/advanced';

describe('@ure/graphics/advanced surface fuzz facade (ADR-0133)', () => {
  it('re-exports MeshSurfaceSampler and builds compact UV-tinted SurfaceStrandBatch', () => {
    expect(typeof MeshSurfaceSampler.fromMesh).toBe('function');
    const plane = createPlaneGeometry({ width: 2, depth: 2, widthSegments: 2, depthSegments: 2 });
    const colorMap = {
      width: 2,
      height: 2,
      data: new Uint8Array([0, 200, 0, 255, 0, 220, 0, 255, 0, 180, 0, 255, 0, 210, 0, 255]),
      srgb: true,
    };

    const batch = createSurfaceFuzz({
      id: 'plane-moss',
      mesh: plane,
      count: 64,
      seed: 9,
      colorMap,
      lodNear: 2,
      lodFar: 10,
      minDensity: 0.5,
    });
    expect(batch).not.toBeNull();
    if (!batch) return;
    expect(batch.instanceCount).toBe(64);
    expect(batch.instanceData.length).toBe(64 * SURFACE_STRAND_FLOATS);
    // Green channel dominates red/blue from the sampled green colorMap.
    expect(batch.instanceData[9]).toBeGreaterThan(batch.instanceData[8] ?? 0);
    expect(batch.instanceData[9]).toBeGreaterThan(batch.instanceData[10] ?? 0);
    expect(batch.minDensity).toBe(0.5);
  });
});
