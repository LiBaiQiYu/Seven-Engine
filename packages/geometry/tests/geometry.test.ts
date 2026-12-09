import { describe, expect, it } from 'vitest';
import {
  type Mesh,
  createBoxGeometry,
  createCapsuleGeometry,
  createConeGeometry,
  createCylinderGeometry,
  createPlaneGeometry,
  createSphereGeometry,
  createSpriteQuadGeometry,
} from '@ure/geometry';
import { Vector3 } from '@ure/math';

/** Verify every vertex normal is unit-length and every triangle follows outward right-handed CCW winding. */
function assertValidRightHandedMesh(mesh: Mesh): void {
  expect(mesh.primitives.length).toBeGreaterThan(0);
  expect(mesh.totalTriangleCount).toBeGreaterThan(0);
  expect(mesh.bounds.isEmpty()).toBe(false);
  expect(mesh.boundingSphere.radius).toBeGreaterThan(0);

  const p0 = new Vector3();
  const p1 = new Vector3();
  const p2 = new Vector3();
  const e1 = new Vector3();
  const e2 = new Vector3();
  const faceNormal = new Vector3();
  const avgNormal = new Vector3();

  for (const prim of mesh.primitives) {
    const stride = prim.vertices.strideBytes / 4;
    const data = prim.vertices.data;

    for (let i = 0; i < prim.vertexCount; i++) {
      const base = i * stride;
      const nx = data[base + 3] ?? 0;
      const ny = data[base + 4] ?? 0;
      const nz = data[base + 5] ?? 0;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
      expect(
        mesh.bounds.containsPoint({
          x: data[base] ?? 0,
          y: data[base + 1] ?? 0,
          z: data[base + 2] ?? 0,
        }),
      ).toBe(true);
    }

    const idx = prim.indices;
    expect(idx).toBeDefined();
    if (!idx) continue;

    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t] ?? 0;
      const i1 = idx[t + 1] ?? 0;
      const i2 = idx[t + 2] ?? 0;
      expect(i0).toBeLessThan(prim.vertexCount);
      expect(i1).toBeLessThan(prim.vertexCount);
      expect(i2).toBeLessThan(prim.vertexCount);

      p0.fromArray(data, i0 * stride);
      p1.fromArray(data, i1 * stride);
      p2.fromArray(data, i2 * stride);

      e1.subVectors(p1, p0);
      e2.subVectors(p2, p0);
      faceNormal.crossVectors(e1, e2);
      if (faceNormal.lengthSq() <= 1e-10) continue; // skip degenerate pole sliver if any

      avgNormal.set(
        (data[i0 * stride + 3] ?? 0) + (data[i1 * stride + 3] ?? 0) + (data[i2 * stride + 3] ?? 0),
        (data[i0 * stride + 4] ?? 0) + (data[i1 * stride + 4] ?? 0) + (data[i2 * stride + 4] ?? 0),
        (data[i0 * stride + 5] ?? 0) + (data[i1 * stride + 5] ?? 0) + (data[i2 * stride + 5] ?? 0),
      );
      expect(faceNormal.dot(avgNormal)).toBeGreaterThan(0);
    }
  }
}

describe('@ure/geometry procedural primitives', () => {
  it('generates Plane (up & front) and SpriteQuad with exact bounds and CCW winding', () => {
    const ground = createPlaneGeometry({ width: 10, depth: 6, widthSegments: 2, depthSegments: 3 });
    assertValidRightHandedMesh(ground);
    expect(ground.totalTriangleCount).toBe(12);
    expect(ground.bounds.min.equals({ x: -5, y: 0, z: -3 }, 1e-5)).toBe(true);
    expect(ground.bounds.max.equals({ x: 5, y: 0, z: 3 }, 1e-5)).toBe(true);

    const wall = createPlaneGeometry({ width: 4, depth: 2, facing: 'front' });
    assertValidRightHandedMesh(wall);

    const sprite = createSpriteQuadGeometry({ width: 2, height: 4, pivotX: 0.5, pivotY: 0 });
    assertValidRightHandedMesh(sprite);
    expect(sprite.bounds.min.equals({ x: -1, y: 0, z: 0 }, 1e-5)).toBe(true);
    expect(sprite.bounds.max.equals({ x: 1, y: 4, z: 0 }, 1e-5)).toBe(true);
  });

  it('generates Box with 24 vertices, 12 triangles, and outward CCW faces', () => {
    const box = createBoxGeometry({ width: 2, height: 4, depth: 6 });
    assertValidRightHandedMesh(box);
    expect(box.totalVertexCount).toBe(24);
    expect(box.totalTriangleCount).toBe(12);
    expect(box.bounds.min.equals({ x: -1, y: -2, z: -3 }, 1e-5)).toBe(true);
    expect(box.bounds.max.equals({ x: 1, y: 2, z: 3 }, 1e-5)).toBe(true);
  });

  it('generates Sphere, Cylinder, Cone, and Capsule with valid outward normals and CCW winding', () => {
    const sphere = createSphereGeometry({ radius: 2, widthSegments: 16, heightSegments: 12 });
    assertValidRightHandedMesh(sphere);
    expect(sphere.boundingSphere.radius).toBeCloseTo(2, 3);

    const cylinder = createCylinderGeometry({
      radiusTop: 1,
      radiusBottom: 1.5,
      height: 3,
      radialSegments: 16,
    });
    assertValidRightHandedMesh(cylinder);
    expect(cylinder.bounds.min.y).toBeCloseTo(-1.5, 5);
    expect(cylinder.bounds.max.y).toBeCloseTo(1.5, 5);

    const cone = createConeGeometry({ radius: 1, height: 2, radialSegments: 16 });
    assertValidRightHandedMesh(cone);

    const capsule = createCapsuleGeometry({
      radius: 0.5,
      length: 2,
      radialSegments: 16,
      capSegments: 6,
    });
    assertValidRightHandedMesh(capsule);
    expect(capsule.bounds.min.y).toBeCloseTo(-1.5, 4);
    expect(capsule.bounds.max.y).toBeCloseTo(1.5, 4);
  });
});
