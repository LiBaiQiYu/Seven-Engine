import type { AABB } from './aabb';
import { Matrix3 } from './matrix3';
import { clamp, EPSILON } from './scalar';
import type { Sphere } from './sphere';
import type { Mat3Like, Vec3Like } from './types';
import { Vector3 } from './vector3';

/**
 * Oriented Bounding Box (OBB) defined by `center`, positive `halfExtents`,
 * and orthonormal column-major `orientation` (`Matrix3`, columns = local X/Y/Z axes).
 */
export class OBB {
  public readonly center: Vector3;
  public readonly halfExtents: Vector3;
  public readonly orientation: Matrix3;

  public constructor(
    center: Vec3Like = Vector3.ZERO,
    halfExtents: Vec3Like = { x: 0.5, y: 0.5, z: 0.5 },
    orientation?: Mat3Like,
  ) {
    this.center = new Vector3().copy(center);
    this.halfExtents = new Vector3().copy(halfExtents);
    this.orientation = new Matrix3();
    if (orientation) {
      this.orientation.copy(orientation);
    }
  }

  public set(center: Vec3Like, halfExtents: Vec3Like, orientation: Mat3Like): this {
    this.center.copy(center);
    this.halfExtents.copy(halfExtents);
    this.orientation.copy(orientation);
    return this;
  }

  public fromAABB(box: AABB): this {
    box.getCenter(this.center);
    box.getHalfExtents(this.halfExtents);
    this.orientation.identity();
    return this;
  }

  public copy(obb: OBB): this {
    this.center.copy(obb.center);
    this.halfExtents.copy(obb.halfExtents);
    this.orientation.copy(obb.orientation);
    return this;
  }

  public clone(): OBB {
    return new OBB(this.center, this.halfExtents, this.orientation);
  }

  public containsPoint(p: Vec3Like): boolean {
    const e = this.orientation.elements;
    const dx = p.x - this.center.x;
    const dy = p.y - this.center.y;
    const dz = p.z - this.center.z;

    const lx = dx * (e[0] ?? 0) + dy * (e[1] ?? 0) + dz * (e[2] ?? 0);
    const ly = dx * (e[3] ?? 0) + dy * (e[4] ?? 0) + dz * (e[5] ?? 0);
    const lz = dx * (e[6] ?? 0) + dy * (e[7] ?? 0) + dz * (e[8] ?? 0);

    return (
      Math.abs(lx) <= this.halfExtents.x + EPSILON &&
      Math.abs(ly) <= this.halfExtents.y + EPSILON &&
      Math.abs(lz) <= this.halfExtents.z + EPSILON
    );
  }

  /** Closest point on or inside this OBB to `p`, written into `out`. */
  public closestPoint(p: Vec3Like, out: Vector3): Vector3 {
    const e = this.orientation.elements;
    const dx = p.x - this.center.x;
    const dy = p.y - this.center.y;
    const dz = p.z - this.center.z;

    const lx = clamp(
      dx * (e[0] ?? 0) + dy * (e[1] ?? 0) + dz * (e[2] ?? 0),
      -this.halfExtents.x,
      this.halfExtents.x,
    );
    const ly = clamp(
      dx * (e[3] ?? 0) + dy * (e[4] ?? 0) + dz * (e[5] ?? 0),
      -this.halfExtents.y,
      this.halfExtents.y,
    );
    const lz = clamp(
      dx * (e[6] ?? 0) + dy * (e[7] ?? 0) + dz * (e[8] ?? 0),
      -this.halfExtents.z,
      this.halfExtents.z,
    );

    out.x = this.center.x + (e[0] ?? 0) * lx + (e[3] ?? 0) * ly + (e[6] ?? 0) * lz;
    out.y = this.center.y + (e[1] ?? 0) * lx + (e[4] ?? 0) * ly + (e[7] ?? 0) * lz;
    out.z = this.center.z + (e[2] ?? 0) * lx + (e[5] ?? 0) * ly + (e[8] ?? 0) * lz;
    return out;
  }

  public intersectsSphere(sphere: Sphere): boolean {
    if (sphere.isEmpty()) return false;
    const e = this.orientation.elements;
    const dx = sphere.center.x - this.center.x;
    const dy = sphere.center.y - this.center.y;
    const dz = sphere.center.z - this.center.z;

    const lx = clamp(
      dx * (e[0] ?? 0) + dy * (e[1] ?? 0) + dz * (e[2] ?? 0),
      -this.halfExtents.x,
      this.halfExtents.x,
    );
    const ly = clamp(
      dx * (e[3] ?? 0) + dy * (e[4] ?? 0) + dz * (e[5] ?? 0),
      -this.halfExtents.y,
      this.halfExtents.y,
    );
    const lz = clamp(
      dx * (e[6] ?? 0) + dy * (e[7] ?? 0) + dz * (e[8] ?? 0),
      -this.halfExtents.z,
      this.halfExtents.z,
    );

    const cx = this.center.x + (e[0] ?? 0) * lx + (e[3] ?? 0) * ly + (e[6] ?? 0) * lz;
    const cy = this.center.y + (e[1] ?? 0) * lx + (e[4] ?? 0) * ly + (e[7] ?? 0) * lz;
    const cz = this.center.z + (e[2] ?? 0) * lx + (e[5] ?? 0) * ly + (e[8] ?? 0) * lz;

    const rx = sphere.center.x - cx;
    const ry = sphere.center.y - cy;
    const rz = sphere.center.z - cz;
    return rx * rx + ry * ry + rz * rz <= sphere.radius * sphere.radius;
  }

  /**
   * 15-axis Separating Axis Theorem (SAT) overlap test between two OBBs (zero heap allocation).
   */
  public intersectsOBB(other: OBB): boolean {
    const a = this.orientation.elements;
    const b = other.orientation.elements;

    const a0x = a[0] ?? 0;
    const a0y = a[1] ?? 0;
    const a0z = a[2] ?? 0;
    const a1x = a[3] ?? 0;
    const a1y = a[4] ?? 0;
    const a1z = a[5] ?? 0;
    const a2x = a[6] ?? 0;
    const a2y = a[7] ?? 0;
    const a2z = a[8] ?? 0;

    const b0x = b[0] ?? 0;
    const b0y = b[1] ?? 0;
    const b0z = b[2] ?? 0;
    const b1x = b[3] ?? 0;
    const b1y = b[4] ?? 0;
    const b1z = b[5] ?? 0;
    const b2x = b[6] ?? 0;
    const b2y = b[7] ?? 0;
    const b2z = b[8] ?? 0;

    const r00 = a0x * b0x + a0y * b0y + a0z * b0z;
    const r01 = a0x * b1x + a0y * b1y + a0z * b1z;
    const r02 = a0x * b2x + a0y * b2y + a0z * b2z;
    const r10 = a1x * b0x + a1y * b0y + a1z * b0z;
    const r11 = a1x * b1x + a1y * b1y + a1z * b1z;
    const r12 = a1x * b2x + a1y * b2y + a1z * b2z;
    const r20 = a2x * b0x + a2y * b0y + a2z * b0z;
    const r21 = a2x * b1x + a2y * b1y + a2z * b1z;
    const r22 = a2x * b2x + a2y * b2y + a2z * b2z;

    const ar00 = Math.abs(r00) + EPSILON;
    const ar01 = Math.abs(r01) + EPSILON;
    const ar02 = Math.abs(r02) + EPSILON;
    const ar10 = Math.abs(r10) + EPSILON;
    const ar11 = Math.abs(r11) + EPSILON;
    const ar12 = Math.abs(r12) + EPSILON;
    const ar20 = Math.abs(r20) + EPSILON;
    const ar21 = Math.abs(r21) + EPSILON;
    const ar22 = Math.abs(r22) + EPSILON;

    const dx = other.center.x - this.center.x;
    const dy = other.center.y - this.center.y;
    const dz = other.center.z - this.center.z;

    const t0 = dx * a0x + dy * a0y + dz * a0z;
    const t1 = dx * a1x + dy * a1y + dz * a1z;
    const t2 = dx * a2x + dy * a2y + dz * a2z;

    const ax = this.halfExtents.x;
    const ay = this.halfExtents.y;
    const az = this.halfExtents.z;
    const bx = other.halfExtents.x;
    const by = other.halfExtents.y;
    const bz = other.halfExtents.z;

    // Axes A0, A1, A2
    if (Math.abs(t0) > ax + bx * ar00 + by * ar01 + bz * ar02) return false;
    if (Math.abs(t1) > ay + bx * ar10 + by * ar11 + bz * ar12) return false;
    if (Math.abs(t2) > az + bx * ar20 + by * ar21 + bz * ar22) return false;

    // Axes B0, B1, B2
    if (Math.abs(t0 * r00 + t1 * r10 + t2 * r20) > ax * ar00 + ay * ar10 + az * ar20 + bx)
      return false;
    if (Math.abs(t0 * r01 + t1 * r11 + t2 * r21) > ax * ar01 + ay * ar11 + az * ar21 + by)
      return false;
    if (Math.abs(t0 * r02 + t1 * r12 + t2 * r22) > ax * ar02 + ay * ar12 + az * ar22 + bz)
      return false;

    // Cross axes Ai x Bj
    if (Math.abs(t2 * r10 - t1 * r20) > ay * ar20 + az * ar10 + by * ar02 + bz * ar01) return false;
    if (Math.abs(t2 * r11 - t1 * r21) > ay * ar21 + az * ar11 + bx * ar02 + bz * ar00) return false;
    if (Math.abs(t2 * r12 - t1 * r22) > ay * ar22 + az * ar12 + bx * ar01 + by * ar00) return false;

    if (Math.abs(t0 * r20 - t2 * r00) > ax * ar20 + az * ar00 + by * ar12 + bz * ar11) return false;
    if (Math.abs(t0 * r21 - t2 * r01) > ax * ar21 + az * ar01 + bx * ar12 + bz * ar10) return false;
    if (Math.abs(t0 * r22 - t2 * r02) > ax * ar22 + az * ar02 + bx * ar11 + by * ar10) return false;

    if (Math.abs(t1 * r00 - t0 * r10) > ax * ar10 + ay * ar00 + by * ar22 + bz * ar21) return false;
    if (Math.abs(t1 * r01 - t0 * r11) > ax * ar11 + ay * ar01 + bx * ar22 + bz * ar20) return false;
    if (Math.abs(t1 * r02 - t0 * r12) > ax * ar12 + ay * ar02 + bx * ar21 + by * ar20) return false;

    return true;
  }

  /** Compute tight world-space enclosing `AABB` into `out`. */
  public toAABB(out: AABB): AABB {
    const e = this.orientation.elements;
    const hx =
      Math.abs(e[0] ?? 0) * this.halfExtents.x +
      Math.abs(e[3] ?? 0) * this.halfExtents.y +
      Math.abs(e[6] ?? 0) * this.halfExtents.z;
    const hy =
      Math.abs(e[1] ?? 0) * this.halfExtents.x +
      Math.abs(e[4] ?? 0) * this.halfExtents.y +
      Math.abs(e[7] ?? 0) * this.halfExtents.z;
    const hz =
      Math.abs(e[2] ?? 0) * this.halfExtents.x +
      Math.abs(e[5] ?? 0) * this.halfExtents.y +
      Math.abs(e[8] ?? 0) * this.halfExtents.z;

    out.min.set(this.center.x - hx, this.center.y - hy, this.center.z - hz);
    out.max.set(this.center.x + hx, this.center.y + hy, this.center.z + hz);
    return out;
  }

  public equals(other: OBB, epsilon: number = EPSILON): boolean {
    return (
      this.center.equals(other.center, epsilon) &&
      this.halfExtents.equals(other.halfExtents, epsilon) &&
      this.orientation.equals(other.orientation, epsilon)
    );
  }
}
