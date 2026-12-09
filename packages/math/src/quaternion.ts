import { EPSILON } from './scalar';
import type { EulerOrder, Mat3Like, Mat4Like, QuatLike, Vec3Like } from './types';
import type { Vector3 } from './vector3';

/**
 * Unit quaternion `(x, y, z, w)` representing 3D orientation (glTF 2.0 & ADR-0001).
 */
export class Quaternion {
  public static readonly IDENTITY: Readonly<QuatLike> = Object.freeze({ x: 0, y: 0, z: 0, w: 1 });

  public x: number;
  public y: number;
  public z: number;
  public w: number;

  public constructor(x: number = 0, y: number = 0, z: number = 0, w: number = 1) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }

  public identity(): this {
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.w = 1;
    return this;
  }

  public set(x: number, y: number, z: number, w: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
    return this;
  }

  public copy(q: QuatLike): this {
    this.x = q.x;
    this.y = q.y;
    this.z = q.z;
    this.w = q.w;
    return this;
  }

  public clone(): Quaternion {
    return new Quaternion(this.x, this.y, this.z, this.w);
  }

  public lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z + this.w * this.w;
  }

  public length(): number {
    return Math.hypot(this.x, this.y, this.z, this.w);
  }

  public normalize(): this {
    const len = Math.hypot(this.x, this.y, this.z, this.w);
    if (len > EPSILON) {
      const inv = 1 / len;
      this.x *= inv;
      this.y *= inv;
      this.z *= inv;
      this.w *= inv;
    } else {
      this.identity();
    }
    return this;
  }

  public conjugate(): this {
    this.x = -this.x;
    this.y = -this.y;
    this.z = -this.z;
    return this;
  }

  public invert(): this {
    const lenSq = this.lengthSq();
    if (lenSq <= EPSILON * EPSILON) {
      return this.identity();
    }
    const inv = 1 / lenSq;
    this.x = -this.x * inv;
    this.y = -this.y * inv;
    this.z = -this.z * inv;
    this.w = this.w * inv;
    return this;
  }

  public dot(q: QuatLike): number {
    return this.x * q.x + this.y * q.y + this.z * q.z + this.w * q.w;
  }

  /** Set `this = this * q`. */
  public multiply(q: QuatLike): this {
    return this.multiplyQuaternions(this, q);
  }

  /** Set `this = q * this`. */
  public premultiply(q: QuatLike): this {
    return this.multiplyQuaternions(q, this);
  }

  public multiplyQuaternions(a: QuatLike, b: QuatLike): this {
    const ax = a.x;
    const ay = a.y;
    const az = a.z;
    const aw = a.w;
    const bx = b.x;
    const by = b.y;
    const bz = b.z;
    const bw = b.w;

    this.x = ax * bw + aw * bx + ay * bz - az * by;
    this.y = ay * bw + aw * by + az * bx - ax * bz;
    this.z = az * bw + aw * bz + ax * by - ay * bx;
    this.w = aw * bw - ax * bx - ay * by - az * bz;
    return this;
  }

  /** Set from normalized rotation `axis` and `angle` in radians. */
  public fromAxisAngle(axis: Vec3Like, angle: number): this {
    const half = angle * 0.5;
    const s = Math.sin(half);
    this.x = axis.x * s;
    this.y = axis.y * s;
    this.z = axis.z * s;
    this.w = Math.cos(half);
    return this;
  }

  /** Set from Euler angles `(x, y, z)` in radians with the given rotation `order` (default `YXZ`). */
  public fromEuler(x: number, y: number, z: number, order: EulerOrder = 'YXZ'): this {
    const c1 = Math.cos(x * 0.5);
    const c2 = Math.cos(y * 0.5);
    const c3 = Math.cos(z * 0.5);
    const s1 = Math.sin(x * 0.5);
    const s2 = Math.sin(y * 0.5);
    const s3 = Math.sin(z * 0.5);

    switch (order) {
      case 'XYZ':
        this.x = s1 * c2 * c3 + c1 * s2 * s3;
        this.y = c1 * s2 * c3 - s1 * c2 * s3;
        this.z = c1 * c2 * s3 + s1 * s2 * c3;
        this.w = c1 * c2 * c3 - s1 * s2 * s3;
        break;
      case 'YXZ':
        this.x = s1 * c2 * c3 + c1 * s2 * s3;
        this.y = c1 * s2 * c3 - s1 * c2 * s3;
        this.z = c1 * c2 * s3 - s1 * s2 * c3;
        this.w = c1 * c2 * c3 + s1 * s2 * s3;
        break;
      case 'ZXY':
        this.x = s1 * c2 * c3 - c1 * s2 * s3;
        this.y = c1 * s2 * c3 + s1 * c2 * s3;
        this.z = c1 * c2 * s3 + s1 * s2 * c3;
        this.w = c1 * c2 * c3 - s1 * s2 * s3;
        break;
      case 'ZYX':
        this.x = s1 * c2 * c3 - c1 * s2 * s3;
        this.y = c1 * s2 * c3 + s1 * c2 * s3;
        this.z = c1 * c2 * s3 - s1 * s2 * c3;
        this.w = c1 * c2 * c3 + s1 * s2 * s3;
        break;
      case 'YZX':
        this.x = s1 * c2 * c3 + c1 * s2 * s3;
        this.y = c1 * s2 * c3 + s1 * c2 * s3;
        this.z = c1 * c2 * s3 - s1 * s2 * c3;
        this.w = c1 * c2 * c3 - s1 * s2 * s3;
        break;
      case 'XZY':
        this.x = s1 * c2 * c3 - c1 * s2 * s3;
        this.y = c1 * s2 * c3 - s1 * c2 * s3;
        this.z = c1 * c2 * s3 + s1 * s2 * c3;
        this.w = c1 * c2 * c3 + s1 * s2 * s3;
        break;
    }
    return this;
  }

  /**
   * Extract rotation quaternion from a pure rotation matrix (column-major `Matrix3` or `Matrix4`).
   * Assumes upper-left 3x3 is orthonormal without scale.
   */
  public fromRotationMatrix(m: Mat3Like | Mat4Like): this {
    const e = m.elements;
    const stride = e.length === 16 ? 4 : 3;
    const m00 = e[0] ?? 1;
    const m10 = e[1] ?? 0;
    const m20 = e[2] ?? 0;
    const m01 = e[stride] ?? 0;
    const m11 = e[stride + 1] ?? 1;
    const m21 = e[stride + 2] ?? 0;
    const m02 = e[stride * 2] ?? 0;
    const m12 = e[stride * 2 + 1] ?? 0;
    const m22 = e[stride * 2 + 2] ?? 1;

    const trace = m00 + m11 + m22;
    if (trace > 0) {
      const s = 0.5 / Math.sqrt(trace + 1);
      this.w = 0.25 / s;
      this.x = (m21 - m12) * s;
      this.y = (m02 - m20) * s;
      this.z = (m10 - m01) * s;
    } else if (m00 > m11 && m00 > m22) {
      const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
      this.w = (m21 - m12) / s;
      this.x = 0.25 * s;
      this.y = (m01 + m10) / s;
      this.z = (m02 + m20) / s;
    } else if (m11 > m22) {
      const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
      this.w = (m02 - m20) / s;
      this.x = (m01 + m10) / s;
      this.y = 0.25 * s;
      this.z = (m12 + m21) / s;
    } else {
      const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
      this.w = (m10 - m01) / s;
      this.x = (m02 + m20) / s;
      this.y = (m12 + m21) / s;
      this.z = 0.25 * s;
    }
    return this.normalize();
  }

  /** Shortest-arc rotation taking unit vector `from` to unit vector `to`. */
  public fromUnitVectors(from: Vec3Like, to: Vec3Like): this {
    const r = from.x * to.x + from.y * to.y + from.z * to.z + 1;
    if (r < EPSILON) {
      if (Math.abs(from.x) > Math.abs(from.z)) {
        this.x = -from.y;
        this.y = from.x;
        this.z = 0;
        this.w = 0;
      } else {
        this.x = 0;
        this.y = -from.z;
        this.z = from.y;
        this.w = 0;
      }
    } else {
      this.x = from.y * to.z - from.z * to.y;
      this.y = from.z * to.x - from.x * to.z;
      this.z = from.x * to.y - from.y * to.x;
      this.w = r;
    }
    return this.normalize();
  }

  /** Spherical linear interpolation from `this` toward `target` (shortest path). */
  public slerp(target: QuatLike, t: number): this {
    return this.slerpQuaternions(this, target, t);
  }

  public slerpQuaternions(a: QuatLike, b: QuatLike, t: number): this {
    if (t <= 0) return this.copy(a);
    if (t >= 1) return this.copy(b);

    let bx = b.x;
    let by = b.y;
    let bz = b.z;
    let bw = b.w;
    let cosHalf = a.x * bx + a.y * by + a.z * bz + a.w * bw;

    if (cosHalf < 0) {
      cosHalf = -cosHalf;
      bx = -bx;
      by = -by;
      bz = -bz;
      bw = -bw;
    }

    if (cosHalf >= 1 - EPSILON) {
      this.x = a.x + (bx - a.x) * t;
      this.y = a.y + (by - a.y) * t;
      this.z = a.z + (bz - a.z) * t;
      this.w = a.w + (bw - a.w) * t;
      return this.normalize();
    }

    const halfTheta = Math.acos(cosHalf);
    const sinHalf = Math.sqrt(1 - cosHalf * cosHalf);
    const ratioA = Math.sin((1 - t) * halfTheta) / sinHalf;
    const ratioB = Math.sin(t * halfTheta) / sinHalf;

    this.x = a.x * ratioA + bx * ratioB;
    this.y = a.y * ratioA + by * ratioB;
    this.z = a.z * ratioA + bz * ratioB;
    this.w = a.w * ratioA + bw * ratioB;
    return this;
  }

  /** Fast normalized linear interpolation (shortest path). */
  public nlerp(target: QuatLike, t: number): this {
    const sign = this.dot(target) < 0 ? -1 : 1;
    this.x += (target.x * sign - this.x) * t;
    this.y += (target.y * sign - this.y) * t;
    this.z += (target.z * sign - this.z) * t;
    this.w += (target.w * sign - this.w) * t;
    return this.normalize();
  }

  /** Rotate vector `v` by this unit quaternion and write result into `out`. */
  public rotateVector3(v: Vec3Like, out: Vector3): Vector3 {
    const qx = this.x;
    const qy = this.y;
    const qz = this.z;
    const qw = this.w;

    const tx = 2 * (qy * v.z - qz * v.y);
    const ty = 2 * (qz * v.x - qx * v.z);
    const tz = 2 * (qx * v.y - qy * v.x);

    out.x = v.x + qw * tx + (qy * tz - qz * ty);
    out.y = v.y + qw * ty + (qz * tx - qx * tz);
    out.z = v.z + qw * tz + (qx * ty - qy * tx);
    return out;
  }

  public equals(q: QuatLike, epsilon: number = EPSILON): boolean {
    return (
      Math.abs(this.x - q.x) <= epsilon &&
      Math.abs(this.y - q.y) <= epsilon &&
      Math.abs(this.z - q.z) <= epsilon &&
      Math.abs(this.w - q.w) <= epsilon
    );
  }

  public fromArray(array: ArrayLike<number>, offset: number = 0): this {
    this.x = array[offset] ?? 0;
    this.y = array[offset + 1] ?? 0;
    this.z = array[offset + 2] ?? 0;
    this.w = array[offset + 3] ?? 1;
    return this;
  }

  public toArray<T extends Float32Array | number[]>(out: T, offset: number = 0): T {
    out[offset] = this.x;
    out[offset + 1] = this.y;
    out[offset + 2] = this.z;
    out[offset + 3] = this.w;
    return out;
  }
}
