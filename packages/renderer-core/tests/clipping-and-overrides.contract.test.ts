import { describe, expect, it } from 'vitest';
import { Matrix4 } from '@ure/math';
import {
  CLIPPING_UNIFORM_FLOATS,
  MAX_CLIPPING_PLANES,
  Material,
  type RenderSubmissionItem,
  SubmissionOverrideBuilder,
  applyMaterialOverrides,
  cloneClippingPlanes,
  createClippingPlane,
  packClippingPlanes,
  setClippingPlaneFromNormalAndPoint,
} from '../src';

describe('Local clipping planes & submission overrides contract (ADR-0113)', () => {
  it('computes normalized Hessian planes, clones deeply, and packs 20 floats', () => {
    expect(MAX_CLIPPING_PLANES).toBe(4);
    expect(CLIPPING_UNIFORM_FLOATS).toBe(20);

    const plane = createClippingPlane();
    setClippingPlaneFromNormalAndPoint(plane, { x: 0, y: 2, z: 0 }, { x: 1, y: 3, z: -2 });
    expect(plane.normal.x).toBeCloseTo(0);
    expect(plane.normal.y).toBeCloseTo(1);
    expect(plane.normal.z).toBeCloseTo(0);
    expect(plane.constant).toBeCloseTo(-3);

    // Degenerate normal falls back safely to +Y
    const fallback = createClippingPlane();
    setClippingPlaneFromNormalAndPoint(fallback, { x: 0, y: 0, z: 0 }, { x: 0, y: 1.5, z: 0 });
    expect(fallback.normal).toEqual({ x: 0, y: 1, z: 0 });
    expect(fallback.constant).toBeCloseTo(-1.5);

    const cloned = cloneClippingPlanes([plane, fallback]);
    expect(cloned).toHaveLength(2);
    expect(cloned?.[0]).not.toBe(plane);
    if (cloned?.[0]) cloned[0].constant = 99;
    expect(plane.constant).toBeCloseTo(-3);

    const dst = new Float32Array(CLIPPING_UNIFORM_FLOATS);
    const count = packClippingPlanes(dst, 0, [plane, fallback]);
    expect(count).toBe(2);
    expect(dst[0]).toBe(2);
    expect(dst[4]).toBeCloseTo(0);
    expect(dst[5]).toBeCloseTo(1);
    expect(dst[6]).toBeCloseTo(0);
    expect(dst[7]).toBeCloseTo(-3);
    expect(dst[9]).toBeCloseTo(1);
    expect(dst[11]).toBeCloseTo(-1.5);
    expect(dst[12]).toBe(0);

    // Disabled packs count = 0
    expect(packClippingPlanes(dst, 0, [plane], false)).toBe(0);
    expect(dst[0]).toBe(0);
  });

  it('deep-clones clippingPlanes and preserves clipShadows on Material.clone', () => {
    const p = createClippingPlane(0, -1, 0, 0.5);
    const mat = new Material({
      id: 'bird.mat',
      shadingModel: 'pbr',
      clippingPlanes: [p],
      clipShadows: false,
    });
    expect(mat.clipShadows).toBe(false);
    expect(mat.clippingPlanes).toHaveLength(1);
    expect(mat.clippingPlanes?.[0]).not.toBe(p);

    const cloned = mat.clone();
    expect(cloned.clipShadows).toBe(false);
    expect(cloned.clippingPlanes?.[0]).not.toBe(mat.clippingPlanes?.[0]);
    if (cloned.clippingPlanes?.[0]) cloned.clippingPlanes[0].constant = 42;
    expect(mat.clippingPlanes?.[0]?.constant).toBeCloseTo(0.5);
  });

  it('filters and overrides submissions without mutating source items', () => {
    const matA = new Material({ id: 'a' });
    const matB = new Material({ id: 'b' });
    const wire = new Material({ id: 'wire', shadingModel: 'unlit' });
    const items: RenderSubmissionItem[] = [
      {
        mesh: { id: 'body', primitiveCount: 1, triangleCount: 10, vertexCount: 20 },
        material: matA,
        worldMatrix: new Matrix4(),
        layerMask: 1,
        castShadow: true,
      },
      {
        mesh: { id: 'head', primitiveCount: 1, triangleCount: 8, vertexCount: 16 },
        material: matB,
        worldMatrix: new Matrix4(),
        layerMask: 2,
        castShadow: true,
      },
    ];

    const out = applyMaterialOverrides(items, {
      filter: (it) => it.mesh.id !== 'head',
      overrideMaterial: wire,
      castShadow: false,
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.material).toBe(wire);
    expect(out[0]?.castShadow).toBe(false);
    expect(items[0]?.material).toBe(matA);
    expect(items[0]?.castShadow).toBe(true);

    const builder = new SubmissionOverrideBuilder();
    const res1 = builder.apply(items, {
      layerMask: 2,
      overrideMaterial: (it) => (it.mesh.id === 'head' ? wire : null),
    });
    expect(res1).toHaveLength(1);
    expect(res1[0]?.mesh.id).toBe('head');
    expect(res1[0]?.material).toBe(wire);
    const firstSlot = res1[0];

    const res2 = builder.apply(items, { overrideMaterial: wire });
    expect(res2).toHaveLength(2);
    expect(res2[0]).toBe(firstSlot); // pooled slot reused
    expect(items[1]?.material).toBe(matB);
  });
});
