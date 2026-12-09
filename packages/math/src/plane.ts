import { EPSILON } from './scalar';
import type { Vec3Like } from './types';
import { Vector3 } from './vector3';

/**
 * Infinite 3D plane defined by `dot(normal, p) + constant = 0`.
 */
export class Plane {
  public readonly normal: Vector3;
  public constant: number;

  public constructor(normal: Vec3Like = Vector3.UP, constant: number = 0) {
    this.normal = new Vector3().copy(normal);
    this.constant = constant;
  }

  public set(normal: Vec3Like, constant: number): this {
    this.normal.copy(normal);
    this.constant = constant;
    return this;
  }

  public setComponents(nx: number, ny: number, nz: number, constant: number): this {
    this.normal.set(nx, ny, nz);
    this.constant = constant;
    return this;
  }

  public copy(plane: Plane): this {
    this.normal.copy(plane.normal);
    this.constant = plane.constant;
    return this;
  }

  public clone(): Plane {
    return new Plane(this.normal, this.constant);
  }

  /** Normalize plane equation so `normal` has unit length. */
  public normalize(): this {
    const len = this.normal.length();
    if (len > EPSILON) {
      const inv = 1 / len;
      this.normal.scale(inv);
      this.constant *= inv;
    }
    return this;
  }

  public negate(): this {
    this.normal.negate();
    this.constant = -this.constant;
    return this;
  }

  /** Signed distance from normalized plane to point `p`. */
  public distanceToPoint(p: Vec3Like): number {
    return this.normal.dot(p) + this.constant;
  }

  /** Orthogonally project point `p` onto this normalized plane into `out`. */
  public projectPoint(p: Vec3Like, out: Vector3): Vector3 {
    const dist = this.distanceToPoint(p);
    out.x = p.x - this.normal.x * dist;
    out.y = p.y - this.normal.y * dist;
    out.z = p.z - this.normal.z * dist;
    return out;
  }

  public fromNormalAndCoplanarPoint(normal: Vec3Like, point: Vec3Like): this {
    this.normal.copy(normal).normalize();
    this.constant = -this.normal.dot(point);
    return this;
  }

  /** Construct counter-clockwise plane from three non-colinear points `(a, b, c)`. */
  public fromCoplanarPoints(a: Vec3Like, b: Vec3Like, c: Vec3Like): this {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const acx = c.x - a.x;
    const acy = c.y - a.y;
    const acz = c.z - a.z;
    this.normal
      .set(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx)
      .normalize();
    this.constant = -this.normal.dot(a);
    return this;
  }

  public equals(plane: Plane, epsilon: number = EPSILON): boolean {
    return (
      this.normal.equals(plane.normal, epsilon) &&
      Math.abs(this.constant - plane.constant) <= epsilon
    );
  }
}
