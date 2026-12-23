import { describe, expect, it } from 'vitest';
import {
  Mesh,
  MeshPrimitive,
  MeshSurfaceSampler,
  createInterleavedVertexBuffer,
  createSurfaceSample,
  samplePixelBuffer,
} from '../src/index';

describe('MeshSurfaceSampler & samplePixelBuffer (ADR-0133 / GAP-A02)', () => {
  it('samples triangles proportionally to area with deterministic seeding', () => {
    // Small triangle (area = 0.5) at x in [0, 1], large triangle (area = 50) at x in [10, 20].
    const mesh = new Mesh('unequal', 'unequal', [
      new MeshPrimitive({
        id: 'unequal-p0',
        vertices: createInterleavedVertexBuffer(
          new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 10, 0, 0, 20, 0, 0, 10, 0, 10]),
          new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
          new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        ),
        indices: new Uint16Array([0, 1, 2, 3, 4, 5]),
      }),
    ]);

    const sA = MeshSurfaceSampler.fromMesh(mesh, 0, { seed: 42 });
    const sB = MeshSurfaceSampler.fromMesh(mesh, 0, { seed: 42 });
    expect(sA).not.toBeNull();
    expect(sB).not.toBeNull();
    if (!sA || !sB) return;

    expect(sA.totalArea).toBeCloseTo(50.5, 4);
    expect(sA.hasNormals).toBe(true);
    expect(sA.hasUv).toBe(true);

    const outA = createSurfaceSample();
    const outB = createSurfaceSample();
    let largeCount = 0;
    for (let i = 0; i < 1000; i++) {
      sA.sample(outA);
      sB.sample(outB);
      expect(outA.position.x).toBe(outB.position.x);
      expect(outA.position.z).toBe(outB.position.z);
      expect(outA.uv.x).toBe(outB.uv.x);
      expect(outA.normal.y).toBeCloseTo(1, 5);
      if (outA.triangleIndex === 1) largeCount++;
    }
    expect(largeCount).toBeGreaterThan(960);
  });

  it('respects triangleWeight exclusion and falls back to face normals when missing', () => {
    const mesh = new Mesh('weighted', 'weighted', [
      new MeshPrimitive({
        id: 'weighted-p0',
        vertices: createInterleavedVertexBuffer(
          new Float32Array([-5, 0, 0, -4, 0, 0, -5, 0, 1, 5, 0, 0, 6, 0, 0, 5, 0, 1]),
        ),
      }),
    ]);
    const sampler = MeshSurfaceSampler.fromMesh(mesh, 0, {
      seed: 7,
      triangleWeight: (_tri, _area, centroid) => (centroid.x < 0 ? 0 : 1),
    });
    expect(sampler).not.toBeNull();
    if (!sampler) return;
    expect(sampler.hasNormals).toBe(false);
    sampler.sampleMany(50, (sample) => {
      expect(sample.triangleIndex).toBe(1);
      expect(sample.position.x).toBeGreaterThanOrEqual(5);
      expect(Math.abs(sample.normal.y)).toBeCloseTo(1, 5);
    });
  });

  it('samples RGBA8 pixel buffers with sRGB linearization, wrap, and bilinear filtering', () => {
    // 2x1: mid-gray sRGB (128, 128, 128, 255) and pure green (0, 255, 0, 128)
    const buffer = {
      width: 2,
      height: 1,
      data: new Uint8Array([128, 128, 128, 255, 0, 255, 0, 128]),
      srgb: true,
    };
    const out = { r: 0, g: 0, b: 0, a: 0 };
    samplePixelBuffer(buffer, 0.25, 0.5, out, { filter: 'nearest' });
    // sRGB 128/255 ≈ 0.50196 -> linear ≈ 0.21586
    expect(out.r).toBeCloseTo(0.21586, 3);
    expect(out.a).toBeCloseTo(1, 5);

    samplePixelBuffer(buffer, 0.5, 0.5, out, { filter: 'bilinear', wrap: 'clamp' });
    expect(out.r).toBeCloseTo(0.21586 * 0.5, 3);
    expect(out.g).toBeCloseTo((0.21586 + 1) * 0.5, 3);
    expect(out.a).toBeCloseTo(0.75, 2);

    samplePixelBuffer(buffer, 1.75, 0.5, out, { filter: 'nearest', wrap: 'repeat' });
    expect(out.g).toBeCloseTo(1, 5);
    expect(out.r).toBeCloseTo(0, 5);
  });
});
