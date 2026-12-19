import { describe, expect, it } from 'vitest';
import {
  buildMeshBVH,
  createSphereGeometry,
  intersectMeshBVH,
  intersectMeshRay,
  resamplePolylineUniform,
  sampleCatmullRom3,
  sampleFilletPolyline,
  sampleQuadraticBezier3,
} from '../src/index';
import { Ray, Vector3 } from '@ure/math';

describe('curves & BVH (ADR-0099)', () => {
  it('samples fillets, quadratic bezier, catmull-rom, and uniform arc lengths', () => {
    const corner = sampleFilletPolyline(
      [
        [0, 0, 0],
        [10, 0, 0],
        [10, 10, 0],
      ],
      2,
      4,
    );
    expect(corner.length).toBeGreaterThan(3);
    expect(corner[0]).toEqual([0, 0, 0]);
    expect(corner[corner.length - 1]).toEqual([10, 10, 0]);

    const bez = sampleQuadraticBezier3([0, 0, 0], [5, 5, 0], [10, 0, 0], 8);
    expect(bez.length).toBe(9);
    expect(bez[4]?.[1]).toBeCloseTo(2.5, 5);

    const cat = sampleCatmullRom3(
      [
        [0, 0, 0],
        [5, 2, 0],
        [10, 0, 0],
      ],
      4,
    );
    expect(cat.length).toBe(9);
    expect(cat[0]).toEqual([0, 0, 0]);
    expect(cat[8]).toEqual([10, 0, 0]);

    const uniform = resamplePolylineUniform(
      [
        [0, 0, 0],
        [2, 0, 0],
        [10, 0, 0],
      ],
      5,
    );
    expect(uniform.length).toBeCloseTo(10, 5);
    expect(uniform.points.length).toBe(6);
    expect(uniform.points[1]?.[0]).toBeCloseTo(2, 5);
    expect(uniform.points[3]?.[0]).toBeCloseTo(6, 5);
  });

  it('matches brute-force intersectMeshRay across hits and misses using MeshBVH', () => {
    const prim = createSphereGeometry({ radius: 2, widthSegments: 16, heightSegments: 12 })
      .primitives[0];
    expect(prim).toBeDefined();
    if (!prim) return;
    const bvh = buildMeshBVH(prim, 6);
    expect(bvh).not.toBeNull();
    if (!bvh) return;

    const dirs = [
      new Vector3(0, 0, -1),
      new Vector3(0.3, 0.2, -1).normalize(),
      new Vector3(-0.7, 0.4, -0.5).normalize(),
      new Vector3(1, 0, 0),
    ];
    for (const d of dirs) {
      const origin = new Vector3(d.x * -8 + 0.1, d.y * -8 + 0.05, d.z * -8);
      const ray = new Ray(origin, d);
      const brute = intersectMeshRay(prim, ray, true);
      const accel = intersectMeshBVH(bvh, ray, true);
      expect(accel?.distance ?? null).toBeCloseTo(brute?.distance ?? 0, 5);
      expect(accel === null).toBe(brute === null);
    }

    const miss = new Ray(new Vector3(10, 10, 10), new Vector3(0, 0, -1));
    expect(intersectMeshBVH(bvh, miss, true)).toBeNull();
  });
});
