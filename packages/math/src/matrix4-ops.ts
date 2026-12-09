import { EPSILON } from './scalar';
import type { QuatLike, Vec3Like } from './types';

/**
 * Pure low-level column-major `Float32Array(16)` operations shared by `Matrix4`.
 * Kept in a dedicated module to maintain small, AI-readable files with zero circular imports.
 */

export function invertMat4Elements(e: Float32Array): boolean {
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

  const b00 = n00 * n11 - n10 * n01;
  const b01 = n00 * n21 - n20 * n01;
  const b02 = n00 * n31 - n30 * n01;
  const b03 = n10 * n21 - n20 * n11;
  const b04 = n10 * n31 - n30 * n11;
  const b05 = n20 * n31 - n30 * n21;
  const b06 = n02 * n13 - n12 * n03;
  const b07 = n02 * n23 - n22 * n03;
  const b08 = n02 * n33 - n32 * n03;
  const b09 = n12 * n23 - n22 * n13;
  const b10 = n12 * n33 - n32 * n13;
  const b11 = n22 * n33 - n32 * n23;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) <= 1e-12) {
    return false;
  }

  const invDet = 1 / det;
  e[0] = (n11 * b11 - n21 * b10 + n31 * b09) * invDet;
  e[1] = (n20 * b10 - n10 * b11 - n30 * b09) * invDet;
  e[2] = (n13 * b05 - n23 * b04 + n33 * b03) * invDet;
  e[3] = (n22 * b04 - n12 * b05 - n32 * b03) * invDet;

  e[4] = (n21 * b08 - n01 * b11 - n31 * b07) * invDet;
  e[5] = (n00 * b11 - n20 * b08 + n30 * b07) * invDet;
  e[6] = (n23 * b02 - n03 * b05 - n33 * b01) * invDet;
  e[7] = (n02 * b05 - n22 * b02 + n32 * b01) * invDet;

  e[8] = (n01 * b10 - n11 * b08 + n31 * b06) * invDet;
  e[9] = (n10 * b08 - n00 * b10 - n30 * b06) * invDet;
  e[10] = (n03 * b04 - n13 * b02 + n33 * b00) * invDet;
  e[11] = (n12 * b02 - n02 * b04 - n32 * b00) * invDet;

  e[12] = (n11 * b07 - n01 * b09 - n21 * b06) * invDet;
  e[13] = (n00 * b09 - n10 * b07 + n20 * b06) * invDet;
  e[14] = (n13 * b01 - n03 * b03 - n23 * b00) * invDet;
  e[15] = (n02 * b03 - n12 * b01 + n22 * b00) * invDet;
  return true;
}

export function composeMat4Elements(
  e: Float32Array,
  position: Vec3Like,
  rotation: QuatLike,
  scale: Vec3Like,
): void {
  const x = rotation.x;
  const y = rotation.y;
  const z = rotation.z;
  const w = rotation.w;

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

  const sx = scale.x;
  const sy = scale.y;
  const sz = scale.z;

  e[0] = (1 - (yy + zz)) * sx;
  e[1] = (xy + wz) * sx;
  e[2] = (xz - wy) * sx;
  e[3] = 0;

  e[4] = (xy - wz) * sy;
  e[5] = (1 - (xx + zz)) * sy;
  e[6] = (yz + wx) * sy;
  e[7] = 0;

  e[8] = (xz + wy) * sz;
  e[9] = (yz - wx) * sz;
  e[10] = (1 - (xx + yy)) * sz;
  e[11] = 0;

  e[12] = position.x;
  e[13] = position.y;
  e[14] = position.z;
  e[15] = 1;
}

export function decomposeMat4Elements(
  e: Float32Array,
  outPos: { x: number; y: number; z: number },
  outRot: { x: number; y: number; z: number; w: number },
  outScale: { x: number; y: number; z: number },
): void {
  const c0x = e[0] ?? 0;
  const c0y = e[1] ?? 0;
  const c0z = e[2] ?? 0;
  const c1x = e[4] ?? 0;
  const c1y = e[5] ?? 0;
  const c1z = e[6] ?? 0;
  const c2x = e[8] ?? 0;
  const c2y = e[9] ?? 0;
  const c2z = e[10] ?? 0;

  outPos.x = e[12] ?? 0;
  outPos.y = e[13] ?? 0;
  outPos.z = e[14] ?? 0;

  let sx = Math.hypot(c0x, c0y, c0z);
  const sy = Math.hypot(c1x, c1y, c1z);
  const sz = Math.hypot(c2x, c2y, c2z);

  const det3 =
    c0x * (c1y * c2z - c1z * c2y) - c1x * (c0y * c2z - c0z * c2y) + c2x * (c0y * c1z - c0z * c1y);
  if (det3 < 0) {
    sx = -sx;
  }

  outScale.x = sx;
  outScale.y = sy;
  outScale.z = sz;

  const invSx = Math.abs(sx) > EPSILON ? 1 / sx : 0;
  const invSy = Math.abs(sy) > EPSILON ? 1 / sy : 0;
  const invSz = Math.abs(sz) > EPSILON ? 1 / sz : 0;

  const m00 = c0x * invSx;
  const m10 = c0y * invSx;
  const m20 = c0z * invSx;
  const m01 = c1x * invSy;
  const m11 = c1y * invSy;
  const m21 = c1z * invSy;
  const m02 = c2x * invSz;
  const m12 = c2y * invSz;
  const m22 = c2z * invSz;

  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    outRot.w = 0.25 / s;
    outRot.x = (m21 - m12) * s;
    outRot.y = (m02 - m20) * s;
    outRot.z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    outRot.w = (m21 - m12) / s;
    outRot.x = 0.25 * s;
    outRot.y = (m01 + m10) / s;
    outRot.z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    outRot.w = (m02 - m20) / s;
    outRot.x = (m01 + m10) / s;
    outRot.y = 0.25 * s;
    outRot.z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    outRot.w = (m10 - m01) / s;
    outRot.x = (m02 + m20) / s;
    outRot.y = (m12 + m21) / s;
    outRot.z = 0.25 * s;
  }

  const qLen = Math.hypot(outRot.x, outRot.y, outRot.z, outRot.w);
  if (qLen > EPSILON) {
    const invQ = 1 / qLen;
    outRot.x *= invQ;
    outRot.y *= invQ;
    outRot.z *= invQ;
    outRot.w *= invQ;
  } else {
    outRot.x = 0;
    outRot.y = 0;
    outRot.z = 0;
    outRot.w = 1;
  }
}
