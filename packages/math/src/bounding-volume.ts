import { AABB } from './aabb';
import type { Frustum } from './frustum';
import { OBB } from './obb';
import { Sphere } from './sphere';
import type { Vec3Like } from './types';

export type BoundingVolumeKind = 'aabb' | 'sphere' | 'obb';

/** Discriminated bounding volume descriptor for uniform Scene/Culling/Physics queries. */
export type BoundingVolume =
  | { readonly kind: 'aabb'; readonly volume: AABB }
  | { readonly kind: 'sphere'; readonly volume: Sphere }
  | { readonly kind: 'obb'; readonly volume: OBB };

export function createAABBBoundingVolume(volume: AABB = new AABB()): BoundingVolume {
  return { kind: 'aabb', volume };
}

export function createSphereBoundingVolume(volume: Sphere = new Sphere()): BoundingVolume {
  return { kind: 'sphere', volume };
}

export function createOBBBoundingVolume(volume: OBB = new OBB()): BoundingVolume {
  return { kind: 'obb', volume };
}

/** Test whether a point lies inside a `BoundingVolume`. */
export function boundingVolumeContainsPoint(bv: BoundingVolume, point: Vec3Like): boolean {
  switch (bv.kind) {
    case 'aabb':
      return bv.volume.containsPoint(point);
    case 'sphere':
      return bv.volume.containsPoint(point);
    case 'obb':
      return bv.volume.containsPoint(point);
  }
}

/**
 * Conservative visibility test between a `Frustum` and a `BoundingVolume`.
 * For `obb`, pass an optional caller-owned `scratchAABB` to guarantee zero heap allocation.
 */
export function frustumIntersectsBoundingVolume(
  frustum: Frustum,
  bv: BoundingVolume,
  scratchAABB?: AABB,
): boolean {
  switch (bv.kind) {
    case 'aabb':
      return frustum.intersectsAABB(bv.volume);
    case 'sphere':
      return frustum.intersectsSphere(bv.volume);
    case 'obb': {
      const box = scratchAABB ?? new AABB();
      bv.volume.toAABB(box);
      return frustum.intersectsAABB(box);
    }
  }
}
