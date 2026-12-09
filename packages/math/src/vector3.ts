import { EPSILON } from './scalar';
import type { Vec3Like } from './types';

/**
 * 3D Euclidean vector (right-handed Y-up convention) with in-place hot-path APIs.
 */
export class Vector3 {
  public static readonly ZERO: Readonly<Vec3Like> = Object.freeze({ x: 0, y: 0, z: 0 });
  public static readonly ONE: Readonly<Vec3Like> = Object.freeze({ x: 1, y: 1, z: 1 });
  public static readonly UNIT_X: Readonly<Vec3Like> = Object.freeze({ x: 1, y: 0, z: 0 });
  public static readonly UNIT_Y: Readonly<Vec3Like> = Object.freeze({ x: 0, y: 1, z: 0 });
  public static readonly UNIT_Z: Readonly<Vec3Like> = Object.freeze({ x: 0, y: 0, z: 1 });
  public static readonly RIGHT: Readonly<Vec3Like> = Vector3.UNIT_X;
  public static readonly UP: Readonly<Vec3Like> = Vector3.UNIT_Y;
  /** Local forward direction in right-handed Y-up convention (`-Z`). */
  public static readonly FORWARD: Readonly<Vec3Like> = Object.freeze({ x: 0, y: 0, z: -1 });

  public x: number;
  public y: number;
  public z: number;

  public constructor(x: number = 0, y: number = 0, z: number = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  public set(x: number, y: number, z: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  public copy(v: Vec3Like): this {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }

  public clone(): Vector3 {
    return new Vector3(this.x, this.y, this.z);
  }

  public add(v: Vec3Like): this {
    this.x += v.x;
    this.y += v.y;
    this.z += v.z;
    return this;
  }

  public addVectors(a: Vec3Like, b: Vec3Like): this {
    this.x = a.x + b.x;
    this.y = a.y + b.y;
    this.z = a.z + b.z;
    return this;
  }

  public sub(v: Vec3Like): this {
    this.x -= v.x;
    this.y -= v.y;
    this.z -= v.z;
    return this;
  }

  public subVectors(a: Vec3Like, b: Vec3Like): this {
    this.x = a.x - b.x;
    this.y = a.y - b.y;
    this.z = a.z - b.z;
    return this;
  }

  public multiply(v: Vec3Like): this {
    this.x *= v.x;
    this.y *= v.y;
    this.z *= v.z;
    return this;
  }

  public scale(s: number): this {
    this.x *= s;
    this.y *= s;
    this.z *= s;
    return this;
  }

  public addScaledVector(v: Vec3Like, s: number): this {
    this.x += v.x * s;
    this.y += v.y * s;
    this.z += v.z * s;
    return this;
  }

  public negate(): this {
    this.x = -this.x;
    this.y = -this.y;
    this.z = -this.z;
    return this;
  }

  public dot(v: Vec3Like): number {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }

  public cross(v: Vec3Like): this {
    return this.crossVectors(this, v);
  }

  public crossVectors(a: Vec3Like, b: Vec3Like): this {
    const ax = a.x;
    const ay = a.y;
    const az = a.z;
    const bx = b.x;
    const by = b.y;
    const bz = b.z;
    this.x = ay * bz - az * by;
    this.y = az * bx - ax * bz;
    this.z = ax * by - ay * bx;
    return this;
  }

  public lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }

  public length(): number {
    return Math.hypot(this.x, this.y, this.z);
  }

  public distanceToSq(v: Vec3Like): number {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    const dz = this.z - v.z;
    return dx * dx + dy * dy + dz * dz;
  }

  public distanceTo(v: Vec3Like): number {
    return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z);
  }

  /** Normalize in-place; sets to `(0, 0, 0)` when length <= EPSILON. */
  public normalize(): this {
    const len = Math.hypot(this.x, this.y, this.z);
    if (len > EPSILON) {
      const inv = 1 / len;
      this.x *= inv;
      this.y *= inv;
      this.z *= inv;
    } else {
      this.x = 0;
      this.y = 0;
      this.z = 0;
    }
    return this;
  }

  public lerp(target: Vec3Like, t: number): this {
    this.x += (target.x - this.x) * t;
    this.y += (target.y - this.y) * t;
    this.z += (target.z - this.z) * t;
    return this;
  }

  public lerpVectors(a: Vec3Like, b: Vec3Like, t: number): this {
    this.x = a.x + (b.x - a.x) * t;
    this.y = a.y + (b.y - a.y) * t;
    this.z = a.z + (b.z - a.z) * t;
    return this;
  }

  public min(v: Vec3Like): this {
    if (v.x < this.x) this.x = v.x;
    if (v.y < this.y) this.y = v.y;
    if (v.z < this.z) this.z = v.z;
    return this;
  }

  public max(v: Vec3Like): this {
    if (v.x > this.x) this.x = v.x;
    if (v.y > this.y) this.y = v.y;
    if (v.z > this.z) this.z = v.z;
    return this;
  }

  /** Reflect incident vector off a surface with unit `normal`. */
  public reflect(normal: Vec3Like): this {
    const twoDot = 2 * this.dot(normal);
    this.x -= twoDot * normal.x;
    this.y -= twoDot * normal.y;
    this.z -= twoDot * normal.z;
    return this;
  }

  /** Project this vector onto non-zero vector `v`. */
  public projectOnVector(v: Vec3Like): this {
    const denom = v.x * v.x + v.y * v.y + v.z * v.z;
    if (denom <= EPSILON * EPSILON) {
      return this.set(0, 0, 0);
    }
    const s = this.dot(v) / denom;
    this.x = v.x * s;
    this.y = v.y * s;
    this.z = v.z * s;
    return this;
  }

  public equals(v: Vec3Like, epsilon: number = EPSILON): boolean {
    return (
      Math.abs(this.x - v.x) <= epsilon &&
      Math.abs(this.y - v.y) <= epsilon &&
      Math.abs(this.z - v.z) <= epsilon
    );
  }

  public fromArray(array: ArrayLike<number>, offset: number = 0): this {
    this.x = array[offset] ?? 0;
    this.y = array[offset + 1] ?? 0;
    this.z = array[offset + 2] ?? 0;
    return this;
  }

  public toArray<T extends Float32Array | number[]>(out: T, offset: number = 0): T {
    out[offset] = this.x;
    out[offset + 1] = this.y;
    out[offset + 2] = this.z;
    return out;
  }
}
