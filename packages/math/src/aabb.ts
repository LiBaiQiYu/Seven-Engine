import { clamp, EPSILON } from './scalar';
import type { Mat4Like, Vec3Like } from './types';
import { Vector3 } from './vector3';

/**
 * Axis-Aligned Bounding Box (AABB) defined by inclusive `[min, max]` corners.
 */
export class AABB {
  public readonly min: Vector3;
  public readonly max: Vector3;

  public constructor(
    min: Vec3Like = { x: Infinity, y: Infinity, z: Infinity },
    max: Vec3Like = { x: -Infinity, y: -Infinity, z: -Infinity },
  ) {
    this.min = new Vector3().copy(min);
    this.max = new Vector3().copy(max);
  }

  public makeEmpty(): this {
    this.min.set(Infinity, Infinity, Infinity);
    this.max.set(-Infinity, -Infinity, -Infinity);
    return this;
  }

  public isEmpty(): boolean {
    return this.max.x < this.min.x || this.max.y < this.min.y || this.max.z < this.min.z;
  }

  public set(min: Vec3Like, max: Vec3Like): this {
    this.min.copy(min);
    this.max.copy(max);
    return this;
  }

  public setFromCenterAndHalfExtents(center: Vec3Like, halfExtents: Vec3Like): this {
    this.min.set(center.x - halfExtents.x, center.y - halfExtents.y, center.z - halfExtents.z);
    this.max.set(center.x + halfExtents.x, center.y + halfExtents.y, center.z + halfExtents.z);
    return this;
  }

  public setFromPoints(points: readonly Vec3Like[]): this {
    this.makeEmpty();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p) this.expandByPoint(p);
    }
    return this;
  }

  public copy(box: AABB): this {
    this.min.copy(box.min);
    this.max.copy(box.max);
    return this;
  }

  public clone(): AABB {
    return new AABB(this.min, this.max);
  }

  public expandByPoint(p: Vec3Like): this {
    this.min.min(p);
    this.max.max(p);
    return this;
  }

  public expandByAABB(box: AABB): this {
    this.min.min(box.min);
    this.max.max(box.max);
    return this;
  }

  public expandByScalar(scalar: number): this {
    this.min.x -= scalar;
    this.min.y -= scalar;
    this.min.z -= scalar;
    this.max.x += scalar;
    this.max.y += scalar;
    this.max.z += scalar;
    return this;
  }

  public getCenter(out: Vector3): Vector3 {
    if (this.isEmpty()) {
      return out.set(0, 0, 0);
    }
    return out.set(
      (this.min.x + this.max.x) * 0.5,
      (this.min.y + this.max.y) * 0.5,
      (this.min.z + this.max.z) * 0.5,
    );
  }

  public getSize(out: Vector3): Vector3 {
    if (this.isEmpty()) {
      return out.set(0, 0, 0);
    }
    return out.set(this.max.x - this.min.x, this.max.y - this.min.y, this.max.z - this.min.z);
  }

  public getHalfExtents(out: Vector3): Vector3 {
    if (this.isEmpty()) {
      return out.set(0, 0, 0);
    }
    return out.set(
      (this.max.x - this.min.x) * 0.5,
      (this.max.y - this.min.y) * 0.5,
      (this.max.z - this.min.z) * 0.5,
    );
  }

  public containsPoint(p: Vec3Like): boolean {
    return (
      p.x >= this.min.x &&
      p.x <= this.max.x &&
      p.y >= this.min.y &&
      p.y <= this.max.y &&
      p.z >= this.min.z &&
      p.z <= this.max.z
    );
  }

  public containsAABB(box: AABB): boolean {
    return (
      this.min.x <= box.min.x &&
      box.max.x <= this.max.x &&
      this.min.y <= box.min.y &&
      box.max.y <= this.max.y &&
      this.min.z <= box.min.z &&
      box.max.z <= this.max.z
    );
  }

  public intersectsAABB(box: AABB): boolean {
    if (this.isEmpty() || box.isEmpty()) {
      return false;
    }
    return (
      box.max.x >= this.min.x &&
      box.min.x <= this.max.x &&
      box.max.y >= this.min.y &&
      box.min.y <= this.max.y &&
      box.max.z >= this.min.z &&
      box.min.z <= this.max.z
    );
  }

  public clampPoint(p: Vec3Like, out: Vector3): Vector3 {
    out.x = clamp(p.x, this.min.x, this.max.x);
    out.y = clamp(p.y, this.min.y, this.max.y);
    out.z = clamp(p.z, this.min.z, this.max.z);
    return out;
  }

  public distanceToPoint(p: Vec3Like): number {
    const cx = clamp(p.x, this.min.x, this.max.x);
    const cy = clamp(p.y, this.min.y, this.max.y);
    const cz = clamp(p.z, this.min.z, this.max.z);
    return Math.hypot(p.x - cx, p.y - cy, p.z - cz);
  }

  /**
   * Transform this AABB by an affine `Matrix4` using Arvo's zero-allocation method.
   */
  public transformByMatrix4(m: Mat4Like): this {
    if (this.isEmpty()) {
      return this;
    }
    const e = m.elements;
    const minX = this.min.x;
    const minY = this.min.y;
    const minZ = this.min.z;
    const maxX = this.max.x;
    const maxY = this.max.y;
    const maxZ = this.max.z;

    let outMinX = e[12] ?? 0;
    let outMaxX = outMinX;
    let outMinY = e[13] ?? 0;
    let outMaxY = outMinY;
    let outMinZ = e[14] ?? 0;
    let outMaxZ = outMinZ;

    // Column 0 (X)
    let a = (e[0] ?? 0) * minX;
    let b = (e[0] ?? 0) * maxX;
    outMinX += a < b ? a : b;
    outMaxX += a < b ? b : a;
    a = (e[1] ?? 0) * minX;
    b = (e[1] ?? 0) * maxX;
    outMinY += a < b ? a : b;
    outMaxY += a < b ? b : a;
    a = (e[2] ?? 0) * minX;
    b = (e[2] ?? 0) * maxX;
    outMinZ += a < b ? a : b;
    outMaxZ += a < b ? b : a;

    // Column 1 (Y)
    a = (e[4] ?? 0) * minY;
    b = (e[4] ?? 0) * maxY;
    outMinX += a < b ? a : b;
    outMaxX += a < b ? b : a;
    a = (e[5] ?? 0) * minY;
    b = (e[5] ?? 0) * maxY;
    outMinY += a < b ? a : b;
    outMaxY += a < b ? b : a;
    a = (e[6] ?? 0) * minY;
    b = (e[6] ?? 0) * maxY;
    outMinZ += a < b ? a : b;
    outMaxZ += a < b ? b : a;

    // Column 2 (Z)
    a = (e[8] ?? 0) * minZ;
    b = (e[8] ?? 0) * maxZ;
    outMinX += a < b ? a : b;
    outMaxX += a < b ? b : a;
    a = (e[9] ?? 0) * minZ;
    b = (e[9] ?? 0) * maxZ;
    outMinY += a < b ? a : b;
    outMaxY += a < b ? b : a;
    a = (e[10] ?? 0) * minZ;
    b = (e[10] ?? 0) * maxZ;
    outMinZ += a < b ? a : b;
    outMaxZ += a < b ? b : a;

    this.min.set(outMinX, outMinY, outMinZ);
    this.max.set(outMaxX, outMaxY, outMaxZ);
    return this;
  }

  public equals(box: AABB, epsilon: number = EPSILON): boolean {
    return this.min.equals(box.min, epsilon) && this.max.equals(box.max, epsilon);
  }
}
