import { composeMat4Elements, decomposeMat4Elements, invertMat4Elements } from './matrix4-ops';
import {
  lookAtMat4Elements,
  orthographicMat4Elements,
  perspectiveMat4Elements,
} from './matrix4-projection';
import { EPSILON } from './scalar';
import type { ClipSpaceDepth, Mat4Like, QuatLike, Vec3Like, Vec4Like } from './types';
import type { Quaternion } from './quaternion';
import type { Vector3 } from './vector3';
import type { Vector4 } from './vector4';

/**
 * Column-major 4x4 affine/projection matrix backed by `Float32Array(16)` (ADR-0001).
 * Directly compatible with WebGL2 `uniformMatrix4fv(..., false, elements)`.
 */
export class Matrix4 {
  public readonly elements: Float32Array;

  public constructor() {
    this.elements = new Float32Array(16);
    this.identity();
  }

  public identity(): this {
    this.elements.fill(0);
    this.elements[0] = 1;
    this.elements[5] = 1;
    this.elements[10] = 1;
    this.elements[15] = 1;
    return this;
  }

  /**
   * Set entries in human-readable row-major parameter order; stored column-major internally.
   */
  public set(
    n11: number,
    n12: number,
    n13: number,
    n14: number,
    n21: number,
    n22: number,
    n23: number,
    n24: number,
    n31: number,
    n32: number,
    n33: number,
    n34: number,
    n41: number,
    n42: number,
    n43: number,
    n44: number,
  ): this {
    const e = this.elements;
    e[0] = n11;
    e[1] = n21;
    e[2] = n31;
    e[3] = n41;
    e[4] = n12;
    e[5] = n22;
    e[6] = n32;
    e[7] = n42;
    e[8] = n13;
    e[9] = n23;
    e[10] = n33;
    e[11] = n43;
    e[12] = n14;
    e[13] = n24;
    e[14] = n34;
    e[15] = n44;
    return this;
  }

  public copy(m: Mat4Like): this {
    this.elements.set(m.elements);
    return this;
  }

  public clone(): Matrix4 {
    return new Matrix4().copy(this);
  }

  /** Set `this = this * m`. */
  public multiply(m: Mat4Like): this {
    return this.multiplyMatrices(this, m);
  }

  /** Set `this = m * this`. */
  public premultiply(m: Mat4Like): this {
    return this.multiplyMatrices(m, this);
  }

  /** Set `this = a * b` (column-major). Safe when `this` aliases `a` or `b`. */
  public multiplyMatrices(a: Mat4Like, b: Mat4Like): this {
    const ae = a.elements;
    const be = b.elements;
    const te = this.elements;

    const a00 = ae[0] ?? 0;
    const a10 = ae[1] ?? 0;
    const a20 = ae[2] ?? 0;
    const a30 = ae[3] ?? 0;
    const a01 = ae[4] ?? 0;
    const a11 = ae[5] ?? 0;
    const a21 = ae[6] ?? 0;
    const a31 = ae[7] ?? 0;
    const a02 = ae[8] ?? 0;
    const a12 = ae[9] ?? 0;
    const a22 = ae[10] ?? 0;
    const a32 = ae[11] ?? 0;
    const a03 = ae[12] ?? 0;
    const a13 = ae[13] ?? 0;
    const a23 = ae[14] ?? 0;
    const a33 = ae[15] ?? 0;

    let b0 = be[0] ?? 0;
    let b1 = be[1] ?? 0;
    let b2 = be[2] ?? 0;
    let b3 = be[3] ?? 0;
    te[0] = a00 * b0 + a01 * b1 + a02 * b2 + a03 * b3;
    te[1] = a10 * b0 + a11 * b1 + a12 * b2 + a13 * b3;
    te[2] = a20 * b0 + a21 * b1 + a22 * b2 + a23 * b3;
    te[3] = a30 * b0 + a31 * b1 + a32 * b2 + a33 * b3;

    b0 = be[4] ?? 0;
    b1 = be[5] ?? 0;
    b2 = be[6] ?? 0;
    b3 = be[7] ?? 0;
    te[4] = a00 * b0 + a01 * b1 + a02 * b2 + a03 * b3;
    te[5] = a10 * b0 + a11 * b1 + a12 * b2 + a13 * b3;
    te[6] = a20 * b0 + a21 * b1 + a22 * b2 + a23 * b3;
    te[7] = a30 * b0 + a31 * b1 + a32 * b2 + a33 * b3;

    b0 = be[8] ?? 0;
    b1 = be[9] ?? 0;
    b2 = be[10] ?? 0;
    b3 = be[11] ?? 0;
    te[8] = a00 * b0 + a01 * b1 + a02 * b2 + a03 * b3;
    te[9] = a10 * b0 + a11 * b1 + a12 * b2 + a13 * b3;
    te[10] = a20 * b0 + a21 * b1 + a22 * b2 + a23 * b3;
    te[11] = a30 * b0 + a31 * b1 + a32 * b2 + a33 * b3;

    b0 = be[12] ?? 0;
    b1 = be[13] ?? 0;
    b2 = be[14] ?? 0;
    b3 = be[15] ?? 0;
    te[12] = a00 * b0 + a01 * b1 + a02 * b2 + a03 * b3;
    te[13] = a10 * b0 + a11 * b1 + a12 * b2 + a13 * b3;
    te[14] = a20 * b0 + a21 * b1 + a22 * b2 + a23 * b3;
    te[15] = a30 * b0 + a31 * b1 + a32 * b2 + a33 * b3;

    return this;
  }

  public determinant(): number {
    const e = this.elements;
    const n00 = e[0] ?? 0;
    const n10 = e[1] ?? 0;
    const n20 = e[2] ?? 0;
    const n30 = e[3] ?? 0;
    const n01 = e[4] ?? 0;
    const n11 = e[5] ?? 0;
    const n21 = e[6] ?? 0;
    const n31 = e[7] ?? 0;
    const n02 = e[8] ?? 0;
    const n12 = e[9] ?? 0;
    const n22 = e[10] ?? 0;
    const n32 = e[11] ?? 0;
    const n03 = e[12] ?? 0;
    const n13 = e[13] ?? 0;
    const n23 = e[14] ?? 0;
    const n33 = e[15] ?? 0;

    return (
      (n00 * n11 - n10 * n01) * (n22 * n33 - n32 * n23) -
      (n00 * n21 - n20 * n01) * (n12 * n33 - n32 * n13) +
      (n00 * n31 - n30 * n01) * (n12 * n23 - n22 * n13) +
      (n10 * n21 - n20 * n11) * (n02 * n33 - n32 * n03) -
      (n10 * n31 - n30 * n11) * (n02 * n23 - n22 * n03) +
      (n20 * n31 - n30 * n21) * (n02 * n13 - n12 * n03)
    );
  }

  /** Invert in-place. Returns `false` and leaves matrix unchanged when singular. */
  public invert(): boolean {
    return invertMat4Elements(this.elements);
  }

  public transpose(): this {
    const e = this.elements;
    let tmp = e[1] ?? 0;
    e[1] = e[4] ?? 0;
    e[4] = tmp;
    tmp = e[2] ?? 0;
    e[2] = e[8] ?? 0;
    e[8] = tmp;
    tmp = e[3] ?? 0;
    e[3] = e[12] ?? 0;
    e[12] = tmp;
    tmp = e[6] ?? 0;
    e[6] = e[9] ?? 0;
    e[9] = tmp;
    tmp = e[7] ?? 0;
    e[7] = e[13] ?? 0;
    e[13] = tmp;
    tmp = e[11] ?? 0;
    e[11] = e[14] ?? 0;
    e[14] = tmp;
    return this;
  }

  /** Compose TRS transform `T * R * S` directly into `this`. */
  public compose(position: Vec3Like, rotation: QuatLike, scale: Vec3Like): this {
    composeMat4Elements(this.elements, position, rotation, scale);
    return this;
  }

  /** Decompose affine TRS matrix into `(outPosition, outRotation, outScale)` without allocation. */
  public decompose(outPosition: Vector3, outRotation: Quaternion, outScale: Vector3): this {
    decomposeMat4Elements(this.elements, outPosition, outRotation, outScale);
    return this;
  }

  /** Set to a pure translation matrix. */
  public makeTranslation(x: number, y: number, z: number): this {
    this.identity();
    this.elements[12] = x;
    this.elements[13] = y;
    this.elements[14] = z;
    return this;
  }

  /** Set to a pure scale matrix. */
  public makeScale(x: number, y: number, z: number): this {
    this.identity();
    this.elements[0] = x;
    this.elements[5] = y;
    this.elements[10] = z;
    return this;
  }

  /** Build right-handed view matrix looking from `eye` toward `target` with `up`. */
  public lookAt(eye: Vec3Like, target: Vec3Like, up: Vec3Like): this {
    lookAtMat4Elements(this.elements, eye, target, up);
    return this;
  }

  /** Build right-handed perspective projection matrix (`fovYRadians` in radians). */
  public perspective(
    fovYRadians: number,
    aspect: number,
    near: number,
    far: number,
    clipDepth: ClipSpaceDepth = 'minus-one-to-one',
  ): this {
    perspectiveMat4Elements(this.elements, fovYRadians, aspect, near, far, clipDepth);
    return this;
  }

  /** Build right-handed orthographic projection matrix. */
  public orthographic(
    left: number,
    right: number,
    bottom: number,
    top: number,
    near: number,
    far: number,
    clipDepth: ClipSpaceDepth = 'minus-one-to-one',
  ): this {
    orthographicMat4Elements(this.elements, left, right, bottom, top, near, far, clipDepth);
    return this;
  }

  /** Transform 3D point `(x, y, z, 1)` with perspective divide (`w`) into `out`. */
  public transformPoint(p: Vec3Like, out: Vector3): Vector3 {
    const e = this.elements;
    const x = p.x;
    const y = p.y;
    const z = p.z;
    const w = (e[3] ?? 0) * x + (e[7] ?? 0) * y + (e[11] ?? 0) * z + (e[15] ?? 1);
    const invW = Math.abs(w) > 1e-12 ? 1 / w : 1;
    out.x = ((e[0] ?? 0) * x + (e[4] ?? 0) * y + (e[8] ?? 0) * z + (e[12] ?? 0)) * invW;
    out.y = ((e[1] ?? 0) * x + (e[5] ?? 0) * y + (e[9] ?? 0) * z + (e[13] ?? 0)) * invW;
    out.z = ((e[2] ?? 0) * x + (e[6] ?? 0) * y + (e[10] ?? 0) * z + (e[14] ?? 0)) * invW;
    return out;
  }

  /** Transform 3D direction `(x, y, z, 0)` (ignores translation) into `out`. */
  public transformDirection(d: Vec3Like, out: Vector3): Vector3 {
    const e = this.elements;
    const x = d.x;
    const y = d.y;
    const z = d.z;
    out.x = (e[0] ?? 0) * x + (e[4] ?? 0) * y + (e[8] ?? 0) * z;
    out.y = (e[1] ?? 0) * x + (e[5] ?? 0) * y + (e[9] ?? 0) * z;
    out.z = (e[2] ?? 0) * x + (e[6] ?? 0) * y + (e[10] ?? 0) * z;
    return out;
  }

  /** Transform homogeneous 4D vector `v` into `out`. */
  public transformVector4(v: Vec4Like, out: Vector4): Vector4 {
    const e = this.elements;
    const x = v.x;
    const y = v.y;
    const z = v.z;
    const w = v.w;
    out.x = (e[0] ?? 0) * x + (e[4] ?? 0) * y + (e[8] ?? 0) * z + (e[12] ?? 0) * w;
    out.y = (e[1] ?? 0) * x + (e[5] ?? 0) * y + (e[9] ?? 0) * z + (e[13] ?? 0) * w;
    out.z = (e[2] ?? 0) * x + (e[6] ?? 0) * y + (e[10] ?? 0) * z + (e[14] ?? 0) * w;
    out.w = (e[3] ?? 0) * x + (e[7] ?? 0) * y + (e[11] ?? 0) * z + (e[15] ?? 0) * w;
    return out;
  }

  public equals(m: Mat4Like, epsilon: number = EPSILON): boolean {
    const a = this.elements;
    const b = m.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > epsilon) {
        return false;
      }
    }
    return true;
  }

  public fromArray(array: ArrayLike<number>, offset: number = 0): this {
    for (let i = 0; i < 16; i++) {
      this.elements[i] = array[offset + i] ?? 0;
    }
    return this;
  }

  public toArray<T extends Float32Array | number[]>(out: T, offset: number = 0): T {
    for (let i = 0; i < 16; i++) {
      out[offset + i] = this.elements[i] ?? 0;
    }
    return out;
  }
}
