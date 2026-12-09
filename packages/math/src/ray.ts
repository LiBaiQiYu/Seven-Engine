import type { AABB } from './aabb';
import type { Plane } from './plane';
import { EPSILON } from './scalar';
import type { Sphere } from './sphere';
import type { Mat4Like, Vec3Like } from './types';
import { Vector3 } from './vector3';

/**
 * 3D semi-infinite ray defined by `P(t) = origin + direction * t` (`t >= 0`).
 * `direction` should be normalized for distance-based intersection results.
 */
export class Ray {
  public readonly origin: Vector3;
  public readonly direction: Vector3;

  public constructor(origin: Vec3Like = Vector3.ZERO, direction: Vec3Like = Vector3.FORWARD) {
    this.origin = new Vector3().copy(origin);
    this.direction = new Vector3().copy(direction);
  }

  public set(origin: Vec3Like, direction: Vec3Like): this {
    this.origin.copy(origin);
    this.direction.copy(direction);
    return this;
  }

  public copy(ray: Ray): this {
    this.origin.copy(ray.origin);
    this.direction.copy(ray.direction);
    return this;
  }

  public clone(): Ray {
    return new Ray(this.origin, this.direction);
  }

  /** Evaluate point at parameter `t` into `out`. */
  public at(t: number, out: Vector3): Vector3 {
    out.x = this.origin.x + this.direction.x * t;
    out.y = this.origin.y + this.direction.y * t;
    out.z = this.origin.z + this.direction.z * t;
    return out;
  }

  /** Shortest distance from point `p` to this ray (`t >= 0`). */
  public distanceToPoint(p: Vec3Like): number {
    const px = p.x - this.origin.x;
    const py = p.y - this.origin.y;
    const pz = p.z - this.origin.z;
    const t = Math.max(0, px * this.direction.x + py * this.direction.y + pz * this.direction.z);
    const cx = this.origin.x + this.direction.x * t;
    const cy = this.origin.y + this.direction.y * t;
    const cz = this.origin.z + this.direction.z * t;
    return Math.hypot(p.x - cx, p.y - cy, p.z - cz);
  }

  /**
   * Intersect with a `Plane`. Returns distance `t >= 0` or `null` if parallel/behind.
   * Optionally writes the hit point into `outPoint`.
   */
  public intersectPlane(plane: Plane, outPoint?: Vector3): number | null {
    const denom = plane.normal.dot(this.direction);
    if (Math.abs(denom) <= EPSILON) {
      if (Math.abs(plane.distanceToPoint(this.origin)) <= EPSILON) {
        if (outPoint) outPoint.copy(this.origin);
        return 0;
      }
      return null;
    }
    const t = -(this.origin.dot(plane.normal) + plane.constant) / denom;
    if (t < 0) {
      return null;
    }
    if (outPoint) {
      this.at(t, outPoint);
    }
    return t;
  }

  /**
   * Intersect with a `Sphere`. Returns nearest non-negative `t` or `null`.
   * Assumes `this.direction` is unit-length.
   */
  public intersectSphere(sphere: Sphere, outPoint?: Vector3): number | null {
    if (sphere.isEmpty()) return null;
    const ocx = sphere.center.x - this.origin.x;
    const ocy = sphere.center.y - this.origin.y;
    const ocz = sphere.center.z - this.origin.z;

    const tca = ocx * this.direction.x + ocy * this.direction.y + ocz * this.direction.z;
    const dSq = ocx * ocx + ocy * ocy + ocz * ocz - tca * tca;
    const rSq = sphere.radius * sphere.radius;
    if (dSq > rSq) {
      return null;
    }

    const thc = Math.sqrt(rSq - dSq);
    let t = tca - thc;
    if (t < 0) {
      t = tca + thc;
      if (t < 0) {
        return null;
      }
    }
    if (outPoint) {
      this.at(t, outPoint);
    }
    return t;
  }

  /**
   * Intersect with an `AABB` using the branch-safe slab method.
   * Returns entry distance `t >= 0` (0 if origin starts inside box) or `null`.
   */
  public intersectAABB(box: AABB, outPoint?: Vector3): number | null {
    if (box.isEmpty()) return null;

    let tMin = -Infinity;
    let tMax = Infinity;

    const invX = 1 / this.direction.x;
    if (Number.isFinite(invX)) {
      const tx1 = (box.min.x - this.origin.x) * invX;
      const tx2 = (box.max.x - this.origin.x) * invX;
      tMin = Math.max(tMin, Math.min(tx1, tx2));
      tMax = Math.min(tMax, Math.max(tx1, tx2));
    } else if (this.origin.x < box.min.x || this.origin.x > box.max.x) {
      return null;
    }

    const invY = 1 / this.direction.y;
    if (Number.isFinite(invY)) {
      const ty1 = (box.min.y - this.origin.y) * invY;
      const ty2 = (box.max.y - this.origin.y) * invY;
      tMin = Math.max(tMin, Math.min(ty1, ty2));
      tMax = Math.min(tMax, Math.max(ty1, ty2));
    } else if (this.origin.y < box.min.y || this.origin.y > box.max.y) {
      return null;
    }

    const invZ = 1 / this.direction.z;
    if (Number.isFinite(invZ)) {
      const tz1 = (box.min.z - this.origin.z) * invZ;
      const tz2 = (box.max.z - this.origin.z) * invZ;
      tMin = Math.max(tMin, Math.min(tz1, tz2));
      tMax = Math.min(tMax, Math.max(tz1, tz2));
    } else if (this.origin.z < box.min.z || this.origin.z > box.max.z) {
      return null;
    }

    if (tMax < 0 || tMin > tMax) {
      return null;
    }

    const t = tMin >= 0 ? tMin : 0;
    if (outPoint) {
      this.at(t, outPoint);
    }
    return t;
  }

  /** Transform origin and direction by affine matrix `m`, re-normalizing `direction`. */
  public transformByMatrix4(m: Mat4Like): this {
    const e = m.elements;
    const ox = this.origin.x;
    const oy = this.origin.y;
    const oz = this.origin.z;
    this.origin.x = (e[0] ?? 0) * ox + (e[4] ?? 0) * oy + (e[8] ?? 0) * oz + (e[12] ?? 0);
    this.origin.y = (e[1] ?? 0) * ox + (e[5] ?? 0) * oy + (e[9] ?? 0) * oz + (e[13] ?? 0);
    this.origin.z = (e[2] ?? 0) * ox + (e[6] ?? 0) * oy + (e[10] ?? 0) * oz + (e[14] ?? 0);

    const dx = this.direction.x;
    const dy = this.direction.y;
    const dz = this.direction.z;
    this.direction.x = (e[0] ?? 0) * dx + (e[4] ?? 0) * dy + (e[8] ?? 0) * dz;
    this.direction.y = (e[1] ?? 0) * dx + (e[5] ?? 0) * dy + (e[9] ?? 0) * dz;
    this.direction.z = (e[2] ?? 0) * dx + (e[6] ?? 0) * dy + (e[10] ?? 0) * dz;
    this.direction.normalize();
    return this;
  }
}
