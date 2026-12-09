import { EPSILON } from './scalar';
import type { Mat3Like, Mat4Like, QuatLike, Vec3Like } from './types';
import type { Vector3 } from './vector3';

/**
 * Column-major 3x3 matrix backed by `Float32Array(9)` (ADR-0001).
 * Directly compatible with WebGL2 `uniformMatrix3fv(..., false, elements)`.
 */
export class Matrix3 {
  public readonly elements: Float32Array;

  public constructor() {
    this.elements = new Float32Array(9);
    this.identity();
  }

  public identity(): this {
    const e = this.elements;
    e[0] = 1;
    e[1] = 0;
    e[2] = 0;
    e[3] = 0;
    e[4] = 1;
    e[5] = 0;
    e[6] = 0;
    e[7] = 0;
    e[8] = 1;
    return this;
  }

  /**
   * Set entries in human-readable row-major parameter order; stored column-major internally.
   */
  public set(
    n11: number,
    n12: number,
    n13: number,
    n21: number,
    n22: number,
    n23: number,
    n31: number,
    n32: number,
    n33: number,
  ): this {
    const e = this.elements;
    e[0] = n11;
    e[1] = n21;
    e[2] = n31;
    e[3] = n12;
    e[4] = n22;
    e[5] = n32;
    e[6] = n13;
    e[7] = n23;
    e[8] = n33;
    return this;
  }

  public copy(m: Mat3Like): this {
    this.elements.set(m.elements);
    return this;
  }

  public clone(): Matrix3 {
    return new Matrix3().copy(this);
  }

  /** Set `this = this * m`. */
  public multiply(m: Mat3Like): this {
    return this.multiplyMatrices(this, m);
  }

  /** Set `this = m * this`. */
  public premultiply(m: Mat3Like): this {
    return this.multiplyMatrices(m, this);
  }

  /** Set `this = a * b` (column-major). */
  public multiplyMatrices(a: Mat3Like, b: Mat3Like): this {
    const ae = a.elements;
    const be = b.elements;
    const te = this.elements;

    const a00 = ae[0] ?? 0;
    const a10 = ae[1] ?? 0;
    const a20 = ae[2] ?? 0;
    const a01 = ae[3] ?? 0;
    const a11 = ae[4] ?? 0;
    const a21 = ae[5] ?? 0;
    const a02 = ae[6] ?? 0;
    const a12 = ae[7] ?? 0;
    const a22 = ae[8] ?? 0;

    const b00 = be[0] ?? 0;
    const b10 = be[1] ?? 0;
    const b20 = be[2] ?? 0;
    const b01 = be[3] ?? 0;
    const b11 = be[4] ?? 0;
    const b21 = be[5] ?? 0;
    const b02 = be[6] ?? 0;
    const b12 = be[7] ?? 0;
    const b22 = be[8] ?? 0;

    te[0] = a00 * b00 + a01 * b10 + a02 * b20;
    te[1] = a10 * b00 + a11 * b10 + a12 * b20;
    te[2] = a20 * b00 + a21 * b10 + a22 * b20;

    te[3] = a00 * b01 + a01 * b11 + a02 * b21;
    te[4] = a10 * b01 + a11 * b11 + a12 * b21;
    te[5] = a20 * b01 + a21 * b11 + a22 * b21;

    te[6] = a00 * b02 + a01 * b12 + a02 * b22;
    te[7] = a10 * b02 + a11 * b12 + a12 * b22;
    te[8] = a20 * b02 + a21 * b12 + a22 * b22;
    return this;
  }

  public determinant(): number {
    const e = this.elements;
    const a00 = e[0] ?? 0;
    const a10 = e[1] ?? 0;
    const a20 = e[2] ?? 0;
    const a01 = e[3] ?? 0;
    const a11 = e[4] ?? 0;
    const a21 = e[5] ?? 0;
    const a02 = e[6] ?? 0;
    const a12 = e[7] ?? 0;
    const a22 = e[8] ?? 0;

    return (
      a00 * (a11 * a22 - a21 * a12) - a01 * (a10 * a22 - a20 * a12) + a02 * (a10 * a21 - a20 * a11)
    );
  }

  /**
   * Invert in-place. Returns `false` and leaves matrix unchanged when singular.
   */
  public invert(): boolean {
    const e = this.elements;
    const n00 = e[0] ?? 0;
    const n10 = e[1] ?? 0;
    const n20 = e[2] ?? 0;
    const n01 = e[3] ?? 0;
    const n11 = e[4] ?? 0;
    const n21 = e[5] ?? 0;
    const n02 = e[6] ?? 0;
    const n12 = e[7] ?? 0;
    const n22 = e[8] ?? 0;

    const t00 = n22 * n11 - n12 * n21;
    const t01 = n12 * n20 - n22 * n10;
    const t02 = n21 * n10 - n11 * n20;

    const det = n00 * t00 + n01 * t01 + n02 * t02;
    if (Math.abs(det) <= 1e-12) {
      return false;
    }

    const invDet = 1 / det;
    e[0] = t00 * invDet;
    e[1] = t01 * invDet;
    e[2] = t02 * invDet;
    e[3] = (n02 * n21 - n22 * n01) * invDet;
    e[4] = (n22 * n00 - n02 * n20) * invDet;
    e[5] = (n01 * n20 - n21 * n00) * invDet;
    e[6] = (n12 * n01 - n02 * n11) * invDet;
    e[7] = (n02 * n10 - n12 * n00) * invDet;
    e[8] = (n11 * n00 - n01 * n10) * invDet;
    return true;
  }

  public transpose(): this {
    const e = this.elements;
    let tmp = e[1] ?? 0;
    e[1] = e[3] ?? 0;
    e[3] = tmp;
    tmp = e[2] ?? 0;
    e[2] = e[6] ?? 0;
    e[6] = tmp;
    tmp = e[5] ?? 0;
    e[5] = e[7] ?? 0;
    e[7] = tmp;
    return this;
  }

  /** Populate upper-left 3x3 from a column-major `Matrix4`. */
  public fromMatrix4(m: Mat4Like): this {
    const me = m.elements;
    const e = this.elements;
    e[0] = me[0] ?? 0;
    e[1] = me[1] ?? 0;
    e[2] = me[2] ?? 0;
    e[3] = me[4] ?? 0;
    e[4] = me[5] ?? 0;
    e[5] = me[6] ?? 0;
    e[6] = me[8] ?? 0;
    e[7] = me[9] ?? 0;
    e[8] = me[10] ?? 0;
    return this;
  }

  /**
   * Compute normal matrix `transpose(inverse(upper3x3(m)))` for transforming surface normals
   * safely under non-uniform scaling. Returns `false` if upper 3x3 is singular.
   */
  public normalFromMatrix4(m: Mat4Like): boolean {
    this.fromMatrix4(m);
    if (!this.invert()) {
      return false;
    }
    this.transpose();
    return true;
  }

  /** Build rotation matrix from unit quaternion `(x, y, z, w)`. */
  public fromQuaternion(q: QuatLike): this {
    const x = q.x;
    const y = q.y;
    const z = q.z;
    const w = q.w;
    const x2 = x + x;
    const y2 = y + y;
    const z2 = z + z;
    const xx = x * x2;
    const xy = x * y2;
    const xz = x * z2;
    const yy = y * y2;
    const yz = y * z2;
    const zz = z * z2;
    const wx = w * x2;
    const wy = w * y2;
    const wz = w * z2;

    const e = this.elements;
    e[0] = 1 - (yy + zz);
    e[1] = xy + wz;
    e[2] = xz - wy;
    e[3] = xy - wz;
    e[4] = 1 - (xx + zz);
    e[5] = yz + wx;
    e[6] = xz + wy;
    e[7] = yz - wx;
    e[8] = 1 - (xx + yy);
    return this;
  }

  /** Transform 3D vector `v` by `this` and write into `out`. */
  public transformVector3(v: Vec3Like, out: Vector3): Vector3 {
    const e = this.elements;
    const x = v.x;
    const y = v.y;
    const z = v.z;
    out.x = (e[0] ?? 0) * x + (e[3] ?? 0) * y + (e[6] ?? 0) * z;
    out.y = (e[1] ?? 0) * x + (e[4] ?? 0) * y + (e[7] ?? 0) * z;
    out.z = (e[2] ?? 0) * x + (e[5] ?? 0) * y + (e[8] ?? 0) * z;
    return out;
  }

  public equals(m: Mat3Like, epsilon: number = EPSILON): boolean {
    const a = this.elements;
    const b = m.elements;
    for (let i = 0; i < 9; i++) {
      if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > epsilon) {
        return false;
      }
    }
    return true;
  }

  public fromArray(array: ArrayLike<number>, offset: number = 0): this {
    for (let i = 0; i < 9; i++) {
      this.elements[i] = array[offset + i] ?? 0;
    }
    return this;
  }

  public toArray<T extends Float32Array | number[]>(out: T, offset: number = 0): T {
    for (let i = 0; i < 9; i++) {
      out[offset + i] = this.elements[i] ?? 0;
    }
    return out;
  }
}
