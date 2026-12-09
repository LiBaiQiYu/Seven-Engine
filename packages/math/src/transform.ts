import { Matrix4 } from './matrix4';
import { Quaternion } from './quaternion';
import type { QuatLike, Vec3Like } from './types';
import { Vector3 } from './vector3';

/**
 * Local 3D TRS transform with lazy dirty-flagged `Matrix4` caching.
 * Direct mutations to `position`/`rotation`/`scale` should call `markDirty()`
 * or use the setter helpers (`setPosition`, `setRotation`, `setScale`, `setTRS`).
 */
export class Transform {
  public readonly position: Vector3;
  public readonly rotation: Quaternion;
  public readonly scale: Vector3;

  private readonly localMatrix: Matrix4;
  private dirty: boolean;

  public constructor(
    position: Vec3Like = Vector3.ZERO,
    rotation: QuatLike = Quaternion.IDENTITY,
    scale: Vec3Like = Vector3.ONE,
  ) {
    this.position = new Vector3().copy(position);
    this.rotation = new Quaternion().copy(rotation);
    this.scale = new Vector3().copy(scale);
    this.localMatrix = new Matrix4();
    this.dirty = true;
  }

  public get isDirty(): boolean {
    return this.dirty;
  }

  public markDirty(): this {
    this.dirty = true;
    return this;
  }

  public setPosition(x: number, y: number, z: number): this {
    this.position.set(x, y, z);
    this.dirty = true;
    return this;
  }

  public setRotation(q: QuatLike): this {
    this.rotation.copy(q);
    this.dirty = true;
    return this;
  }

  public setScale(x: number, y: number, z: number): this {
    this.scale.set(x, y, z);
    this.dirty = true;
    return this;
  }

  public setUniformScale(s: number): this {
    this.scale.set(s, s, s);
    this.dirty = true;
    return this;
  }

  public setTRS(position: Vec3Like, rotation: QuatLike, scale: Vec3Like): this {
    this.position.copy(position);
    this.rotation.copy(rotation);
    this.scale.copy(scale);
    this.dirty = true;
    return this;
  }

  public translate(dx: number, dy: number, dz: number): this {
    this.position.x += dx;
    this.position.y += dy;
    this.position.z += dz;
    this.dirty = true;
    return this;
  }

  public rotateBy(q: QuatLike): this {
    this.rotation.multiply(q).normalize();
    this.dirty = true;
    return this;
  }

  public reset(): this {
    this.position.set(0, 0, 0);
    this.rotation.identity();
    this.scale.set(1, 1, 1);
    this.dirty = true;
    return this;
  }

  /** Recompute local TRS matrix if dirty and return shared internal matrix reference. */
  public getLocalMatrix(): Matrix4 {
    if (this.dirty) {
      this.localMatrix.compose(this.position, this.rotation, this.scale);
      this.dirty = false;
    }
    return this.localMatrix;
  }

  /** Write local TRS matrix into caller-provided `out`. */
  public copyLocalMatrixTo(out: Matrix4): Matrix4 {
    return out.copy(this.getLocalMatrix());
  }

  public copy(other: Transform): this {
    this.position.copy(other.position);
    this.rotation.copy(other.rotation);
    this.scale.copy(other.scale);
    this.dirty = true;
    return this;
  }

  public clone(): Transform {
    return new Transform(this.position, this.rotation, this.scale);
  }
}
