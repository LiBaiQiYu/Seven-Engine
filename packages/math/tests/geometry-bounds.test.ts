import { describe, expect, it } from 'vitest';
import {
  AABB,
  Frustum,
  Matrix3,
  Matrix4,
  OBB,
  Plane,
  Quaternion,
  Ray,
  Sphere,
  Vector3,
  boundingVolumeContainsPoint,
  createAABBBoundingVolume,
  createOBBBoundingVolume,
  createSphereBoundingVolume,
  degToRad,
  frustumIntersectsBoundingVolume,
} from '@ure/math';

describe('Plane and Ray', () => {
  it('computes signed plane distance, projection, and ray-plane intersection', () => {
    const ground = new Plane().fromNormalAndCoplanarPoint(Vector3.UP, { x: 0, y: 2, z: 0 });
    expect(ground.distanceToPoint({ x: 5, y: 7, z: -3 })).toBeCloseTo(5, 6);

    const projected = ground.projectPoint({ x: 5, y: 7, z: -3 }, new Vector3());
    expect(projected.equals({ x: 5, y: 2, z: -3 }, 1e-5)).toBe(true);

    const ray = new Ray({ x: 1, y: 10, z: 2 }, { x: 0, y: -1, z: 0 });
    const hitPoint = new Vector3();
    const t = ray.intersectPlane(ground, hitPoint);
    expect(t).toBeCloseTo(8, 6);
    expect(hitPoint.equals({ x: 1, y: 2, z: 2 }, 1e-5)).toBe(true);

    // Parallel ray above plane misses
    const parallel = new Ray({ x: 0, y: 5, z: 0 }, Vector3.UNIT_X);
    expect(parallel.intersectPlane(ground)).toBeNull();
  });

  it('intersects Ray with Sphere and AABB accurately', () => {
    const ray = new Ray({ x: 0, y: 0, z: 5 }, Vector3.FORWARD);
    const sphere = new Sphere({ x: 0, y: 0, z: 0 }, 1);
    const hit = new Vector3();

    expect(ray.intersectSphere(sphere, hit)).toBeCloseTo(4, 5);
    expect(hit.equals({ x: 0, y: 0, z: 1 }, 1e-5)).toBe(true);

    const box = new AABB({ x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 });
    expect(ray.intersectAABB(box, hit)).toBeCloseTo(4, 5);
    expect(hit.equals({ x: 0, y: 0, z: 1 }, 1e-5)).toBe(true);

    // Origin inside box returns t = 0
    const insideRay = new Ray({ x: 0, y: 0, z: 0 }, Vector3.UNIT_X);
    expect(insideRay.intersectAABB(box)).toBe(0);

    // Ray pointing away misses
    const awayRay = new Ray({ x: 0, y: 0, z: 5 }, Vector3.UNIT_Z);
    expect(awayRay.intersectAABB(box)).toBeNull();
    expect(awayRay.intersectSphere(sphere)).toBeNull();
  });
});

describe('AABB, Sphere, and OBB', () => {
  it('transforms AABB and Sphere by affine Matrix4', () => {
    const box = new AABB({ x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 });
    const rot45Y = new Quaternion().fromAxisAngle(Vector3.UP, degToRad(45));
    const mat = new Matrix4().compose({ x: 10, y: 0, z: 0 }, rot45Y, { x: 1, y: 2, z: 1 });

    box.transformByMatrix4(mat);
    expect(box.min.x).toBeCloseTo(10 - Math.SQRT2, 5);
    expect(box.max.x).toBeCloseTo(10 + Math.SQRT2, 5);
    expect(box.min.y).toBeCloseTo(-2, 5);
    expect(box.max.y).toBeCloseTo(2, 5);

    const sphere = new Sphere({ x: 0, y: 0, z: 0 }, 1).transformByMatrix4(mat);
    expect(sphere.center.equals({ x: 10, y: 0, z: 0 }, 1e-5)).toBe(true);
    expect(sphere.radius).toBeCloseTo(2, 5);
  });

  it('performs rotated OBB containment and 15-axis SAT overlap tests', () => {
    const rot = new Matrix3().fromQuaternion(
      new Quaternion().fromAxisAngle(Vector3.UP, degToRad(45)),
    );
    const obbA = new OBB({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, rot);

    // Corner at (sqrt(2), 0, 0) in world space is inside rotated unit cube
    expect(obbA.containsPoint({ x: 1.35, y: 0, z: 0 })).toBe(true);
    // Point at (0.9, 0, 0.9) is inside unrotated cube, but outside 45-deg rotated cube!
    expect(obbA.containsPoint({ x: 0.9, y: 0, z: 0.9 })).toBe(false);

    // Overlapping second OBB
    const obbB = new OBB({ x: 1.8, y: 0, z: 0 }, { x: 0.6, y: 0.6, z: 0.6 });
    expect(obbA.intersectsOBB(obbB)).toBe(true);

    // Separated along rotated diagonal
    const obbFar = new OBB({ x: 2.5, y: 0, z: 0 }, { x: 0.5, y: 0.5, z: 0.5 });
    expect(obbA.intersectsOBB(obbFar)).toBe(false);
  });
});

describe('Frustum and BoundingVolume', () => {
  it('culls points, spheres, AABBs, and OBBs accurately across both clip depth conventions', () => {
    const view = new Matrix4().lookAt({ x: 0, y: 0, z: 10 }, Vector3.ZERO, Vector3.UP);

    for (const clipDepth of ['minus-one-to-one', 'zero-to-one'] as const) {
      const proj = new Matrix4().perspective(degToRad(60), 16 / 9, 1, 50, clipDepth);
      const vp = new Matrix4().multiplyMatrices(proj, view);
      const frustum = new Frustum().setFromViewProjection(vp, clipDepth);

      expect(frustum.containsPoint({ x: 0, y: 0, z: 0 })).toBe(true);
      expect(frustum.containsPoint({ x: 0, y: 0, z: 9.5 })).toBe(false); // Closer than near=1 (z=9)
      expect(frustum.containsPoint({ x: 0, y: 0, z: -45 })).toBe(false); // Beyond far=50 (z=-40)

      const visibleBox = createAABBBoundingVolume(
        new AABB({ x: -1, y: -1, z: -1 }, { x: 1, y: 1, z: 1 }),
      );
      const hiddenSphere = createSphereBoundingVolume(new Sphere({ x: 100, y: 0, z: 0 }, 1));
      const visibleOBB = createOBBBoundingVolume(
        new OBB({ x: 0, y: 0, z: -5 }, { x: 1, y: 1, z: 1 }),
      );

      expect(boundingVolumeContainsPoint(visibleBox, Vector3.ZERO)).toBe(true);
      expect(frustumIntersectsBoundingVolume(frustum, visibleBox)).toBe(true);
      expect(frustumIntersectsBoundingVolume(frustum, hiddenSphere)).toBe(false);
      expect(frustumIntersectsBoundingVolume(frustum, visibleOBB, new AABB())).toBe(true);
    }
  });
});
