import { EPSILON } from './scalar';
import type { Vec2Like } from './types';

/**
 * 2D Euclidean vector with in-place hot-path operations.
 */
export class Vector2 {
  public static readonly ZERO: Readonly<Vec2Like> = Object.freeze({ x: 0, y: 0 });
  public static readonly ONE: Readonly<Vec2Like> = Object.freeze({ x: 1, y: 1 });
  public static readonly UNIT_X: Readonly<Vec2Like> = Object.freeze({ x: 1, y: 0 });
  public static readonly UNIT_Y: Readonly<Vec2Like> = Object.freeze({ x: 0, y: 1 });

  public x: number;
  public y: number;

  public constructor(x: number = 0, y: number = 0) {
    this.x = x;
    this.y = y;
  }

  public set(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }

  public copy(v: Vec2Like): this {
    this.x = v.x;
    this.y = v.y;
    return this;
  }

  public clone(): Vector2 {
    return new Vector2(this.x, this.y);
  }

  public add(v: Vec2Like): this {
    this.x += v.x;
    this.y += v.y;
    return this;
  }

  public addVectors(a: Vec2Like, b: Vec2Like): this {
    this.x = a.x + b.x;
    this.y = a.y + b.y;
    return this;
  }

  public sub(v: Vec2Like): this {
    this.x -= v.x;
    this.y -= v.y;
    return this;
  }

  public subVectors(a: Vec2Like, b: Vec2Like): this {
    this.x = a.x - b.x;
    this.y = a.y - b.y;
    return this;
  }

  public multiply(v: Vec2Like): this {
    this.x *= v.x;
    this.y *= v.y;
    return this;
  }

  public scale(s: number): this {
    this.x *= s;
    this.y *= s;
    return this;
  }

  public addScaledVector(v: Vec2Like, s: number): this {
    this.x += v.x * s;
    this.y += v.y * s;
    return this;
  }

  public negate(): this {
    this.x = -this.x;
    this.y = -this.y;
    return this;
  }

  public dot(v: Vec2Like): number {
    return this.x * v.x + this.y * v.y;
  }

  /** 2D scalar cross product (z-component of 3D cross product). */
  public cross(v: Vec2Like): number {
    return this.x * v.y - this.y * v.x;
  }

  public lengthSq(): number {
    return this.x * this.x + this.y * this.y;
  }

  public length(): number {
    return Math.hypot(this.x, this.y);
  }

  public distanceToSq(v: Vec2Like): number {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    return dx * dx + dy * dy;
  }

  public distanceTo(v: Vec2Like): number {
    return Math.hypot(this.x - v.x, this.y - v.y);
  }

  /** Normalize in-place; leaves vector as `(0, 0)` when length <= EPSILON. */
  public normalize(): this {
    const len = Math.hypot(this.x, this.y);
    if (len > EPSILON) {
      const inv = 1 / len;
      this.x *= inv;
      this.y *= inv;
    } else {
      this.x = 0;
      this.y = 0;
    }
    return this;
  }

  public lerp(target: Vec2Like, t: number): this {
    this.x += (target.x - this.x) * t;
    this.y += (target.y - this.y) * t;
    return this;
  }

  public min(v: Vec2Like): this {
    if (v.x < this.x) this.x = v.x;
    if (v.y < this.y) this.y = v.y;
    return this;
  }

  public max(v: Vec2Like): this {
    if (v.x > this.x) this.x = v.x;
    if (v.y > this.y) this.y = v.y;
    return this;
  }

  public equals(v: Vec2Like, epsilon: number = EPSILON): boolean {
    return Math.abs(this.x - v.x) <= epsilon && Math.abs(this.y - v.y) <= epsilon;
  }

  public fromArray(array: ArrayLike<number>, offset: number = 0): this {
    this.x = array[offset] ?? 0;
    this.y = array[offset + 1] ?? 0;
    return this;
  }

  public toArray<T extends Float32Array | number[]>(out: T, offset: number = 0): T {
    out[offset] = this.x;
    out[offset + 1] = this.y;
    return out;
  }
}
