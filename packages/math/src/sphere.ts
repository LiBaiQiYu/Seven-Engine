import type { AABB } from './aabb';
import { clamp, EPSILON } from './scalar';
import type { Mat4Like, Vec3Like } from './types';
import { Vector3 } from './vector3';

/**
 * 3D bounding sphere (`radius < 0` denotes an empty sphere).
 */
export class Sphere {
  public readonly center: Vector3;
  public radius: number;

  public constructor(center: Vec3Like = Vector3.ZERO, radius: number = -1) {
    this.center = new Vector3().copy(center);
    this.radius = radius;
  }

  public makeEmpty(): this {
    this.center.set(0, 0, 0);
    this.radius = -1;
    return this;
  }

  public isEmpty(): boolean {
    return this.radius < 0;
  }

  public set(center: Vec3Like, radius: number): this {
    this.center.copy(center);
    this.radius = radius;
    return this;
  }

  public copy(sphere: Sphere): this {
    this.center.copy(sphere.center);
    this.radius = sphere.radius;
    return this;
  }

  public clone(): Sphere {
    return new Sphere(this.center, this.radius);
  }

  public containsPoint(p: Vec3Like): boolean {
    if (this.isEmpty()) return false;
    return this.center.distanceToSq(p) <= this.radius * this.radius;
  }

  /** Signed distance to sphere surface (negative if inside). */
  public distanceToPoint(p: Vec3Like): number {
    return this.center.distanceTo(p) - this.radius;
  }

  public intersectsSphere(other: Sphere): boolean {
    if (this.isEmpty() || other.isEmpty()) return false;
    const sum = this.radius + other.radius;
    return this.center.distanceToSq(other.center) <= sum * sum;
  }

  public intersectsAABB(box: AABB): boolean {
    if (this.isEmpty() || box.isEmpty()) return false;
    const cx = clamp(this.center.x, box.min.x, box.max.x);
    const cy = clamp(this.center.y, box.min.y, box.max.y);
    const cz = clamp(this.center.z, box.min.z, box.max.z);
    const dx = this.center.x - cx;
    const dy = this.center.y - cy;
    const dz = this.center.z - cz;
    return dx * dx + dy * dy + dz * dz <= this.radius * this.radius;
  }

  public expandByPoint(p: Vec3Like): this {
    if (this.isEmpty()) {
      this.center.copy(p);
      this.radius = 0;
      return this;
    }
    const dx = p.x - this.center.x;
    const dy = p.y - this.center.y;
    const dz = p.z - this.center.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq > this.radius * this.radius) {
      const dist = Math.sqrt(distSq);
      const newRadius = (this.radius + dist) * 0.5;
      const k = (newRadius - this.radius) / dist;
      this.center.x += dx * k;
      this.center.y += dy * k;
      this.center.z += dz * k;
      this.radius = newRadius;
    }
    return this;
  }

  /** Transform center by `m` and scale radius by max column length of upper 3x3. */
  public transformByMatrix4(m: Mat4Like): this {
    if (this.isEmpty()) return this;
    const e = m.elements;
    const x = this.center.x;
    const y = this.center.y;
    const z = this.center.z;

    this.center.x = (e[0] ?? 0) * x + (e[4] ?? 0) * y + (e[8] ?? 0) * z + (e[12] ?? 0);
    this.center.y = (e[1] ?? 0) * x + (e[5] ?? 0) * y + (e[9] ?? 0) * z + (e[13] ?? 0);
    this.center.z = (e[2] ?? 0) * x + (e[6] ?? 0) * y + (e[10] ?? 0) * z + (e[14] ?? 0);

    const sxSq = (e[0] ?? 0) ** 2 + (e[1] ?? 0) ** 2 + (e[2] ?? 0) ** 2;
    const sySq = (e[4] ?? 0) ** 2 + (e[5] ?? 0) ** 2 + (e[6] ?? 0) ** 2;
    const szSq = (e[8] ?? 0) ** 2 + (e[9] ?? 0) ** 2 + (e[10] ?? 0) ** 2;
    this.radius *= Math.sqrt(Math.max(sxSq, sySq, szSq));
    return this;
  }

  public equals(other: Sphere, epsilon: number = EPSILON): boolean {
    return (
      this.center.equals(other.center, epsilon) && Math.abs(this.radius - other.radius) <= epsilon
    );
  }
}
