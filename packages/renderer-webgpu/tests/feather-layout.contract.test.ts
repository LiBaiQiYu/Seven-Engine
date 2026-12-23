import { describe, expect, it } from 'vitest';
import type { GpuPrimitiveDesc, GpuVertexAttribute } from '@ure/renderer-core';
import { meshLayout } from '../src/mesh-pipeline';

const FLOATS = 40;

function attr(
  location: number,
  components: 1 | 2 | 3 | 4,
  offsetFloats: number,
): GpuVertexAttribute {
  return {
    location,
    components,
    type: 'float32',
    normalized: false,
    strideBytes: FLOATS * 4,
    offsetBytes: offsetFloats * 4,
  };
}

function featherPrimitive(): GpuPrimitiveDesc {
  return {
    topology: 'triangles',
    vertexData: new Float32Array(FLOATS * 4),
    vertexCount: 4,
    triangleCount: 2,
    strideBytes: FLOATS * 4,
    attributes: [
      attr(0, 3, 0),
      attr(1, 3, 3),
      attr(2, 2, 6),
      attr(7, 4, 8),
      attr(8, 4, 12),
      attr(9, 4, 16),
      attr(10, 4, 20),
      attr(11, 4, 24),
      attr(13, 4, 28),
      attr(14, 4, 32),
      attr(15, 4, 36),
    ],
  };
}

describe('WebGPU feather vertex layouts (ADR-0107)', () => {
  it('builds standalone static/skinned feather variants with custom locations 7..15', () => {
    const layout = meshLayout(featherPrimitive());
    expect(layout).not.toBeNull();
    if (!layout) return;
    const featherAttrs = layout.feather.buffers[0]?.attributes.map((a) => a.shaderLocation) ?? [];
    expect(featherAttrs).toEqual([0, 1, 2, 7, 8, 9, 10, 11, 13, 14, 15]);
    expect(layout.feather.feather).toBe(true);
    expect(layout.feather.entry).toBe('vs_feather');
    expect(layout.feather.shadow).toBe('vs_feather_shadow');
    expect(layout.featherSkinned.entry).toBe('vs_feather_skinned');
    expect(layout.featherSkinned.shadow).toBe('vs_feather_shadow_skinned');
    expect(layout.featherSkinned.feather).toBe(true);
    // Skinned variant keeps the skin stream as vertex buffer 1 and defaults afterward.
    expect(layout.featherSkinned.buffers[1]?.attributes.map((a) => a.shaderLocation)).toEqual([
      5, 6,
    ]);
    // Custom locations must not collide with instance slots in the same variant.
    const instanceSlots =
      layout.instanced.buffers[1]?.attributes.map((a) => a.shaderLocation) ?? [];
    expect(instanceSlots).toEqual([7, 8, 9, 10, 11]);
    expect(layout.instanced.entry).toBe('vs_instanced');
  });

  it('supplies zero-stride defaults for absent custom attributes and keeps base layouts stable', () => {
    const partial = featherPrimitive();
    const layout = meshLayout({
      ...partial,
      attributes: partial.attributes.filter(
        (a) => a.location === 0 || a.location === 1 || a.location === 2 || a.location === 7,
      ),
    });
    expect(layout).not.toBeNull();
    if (!layout) return;
    expect(layout.feather.buffers[0]?.attributes.map((a) => a.shaderLocation)).toEqual([
      0, 1, 2, 7,
    ]);
    const fallback = layout.feather.buffers[1]?.attributes.map((a) => a.shaderLocation) ?? [];
    expect(fallback).toEqual([8, 9, 10, 11, 13, 14, 15]);
    expect(layout.needsDefaults).toBe(true);
    // A plain primitive without any custom stream keeps legacy static/skinned paths and no default buffer.
    const plain = meshLayout({
      ...partial,
      attributes: partial.attributes.filter((a) => a.location < 3),
    });
    expect(plain?.static.entry).toBe('vs_main');
    expect(plain?.skinned.entry).toBe('vs_skinned');
    expect(plain?.needsDefaults).toBe(false);
    expect(plain?.feather.buffers.map((b) => b.attributes.map((a) => a.shaderLocation))).toEqual([
      [0, 1, 2],
    ]);
  });
});
