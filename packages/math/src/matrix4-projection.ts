import { EPSILON } from './scalar';
import type { ClipSpaceDepth, Vec3Like } from './types';

/**
 * Right-handed view and projection `Float32Array(16)` builders (ADR-0001).
 * Supports arbitrary viewport aspect ratios and both WebGL2 `[-1, 1]` and WebGPU `[0, 1]` NDC depth.
 */

/** Right-handed view matrix looking from `eye` toward `target` with reference `up`. */
export function lookAtMat4Elements(
  e: Float32Array,
  eye: Vec3Like,
  target: Vec3Like,
  up: Vec3Like,
): void {
  let zx = eye.x - target.x;
  let zy = eye.y - target.y;
  let zz = eye.z - target.z;
  const zLen = Math.hypot(zx, zy, zz);
  if (zLen <= EPSILON) {
    zx = 0;
    zy = 0;
    zz = 1;
  } else {
    const invZ = 1 / zLen;
    zx *= invZ;
    zy *= invZ;
    zz *= invZ;
  }

  let xx = up.y * zz - up.z * zy;
  let xy = up.z * zx - up.x * zz;
  let xz = up.x * zy - up.y * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen <= EPSILON) {
    const altUpX = Math.abs(zy) > 0.99 ? 1 : 0;
    const altUpY = Math.abs(zy) > 0.99 ? 0 : 1;
    xx = altUpY * zz;
    xy = -altUpX * zz;
    xz = altUpX * zy - altUpY * zx;
    xLen = Math.hypot(xx, xy, xz);
  }
  const invX = 1 / xLen;
  xx *= invX;
  xy *= invX;
  xz *= invX;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  e[0] = xx;
  e[1] = yx;
  e[2] = zx;
  e[3] = 0;

  e[4] = xy;
  e[5] = yy;
  e[6] = zy;
  e[7] = 0;

  e[8] = xz;
  e[9] = yz;
  e[10] = zz;
  e[11] = 0;

  e[12] = -(xx * eye.x + xy * eye.y + xz * eye.z);
  e[13] = -(yx * eye.x + yy * eye.y + yz * eye.z);
  e[14] = -(zx * eye.x + zy * eye.y + zz * eye.z);
  e[15] = 1;
}

/** Right-handed perspective projection supporting arbitrary aspect ratios and NDC depth ranges. */
export function perspectiveMat4Elements(
  e: Float32Array,
  fovYRadians: number,
  aspect: number,
  near: number,
  far: number,
  clipDepth: ClipSpaceDepth = 'minus-one-to-one',
): void {
  const f = 1 / Math.tan(fovYRadians * 0.5);
  const nf = 1 / (near - far);

  e[0] = f / aspect;
  e[1] = 0;
  e[2] = 0;
  e[3] = 0;

  e[4] = 0;
  e[5] = f;
  e[6] = 0;
  e[7] = 0;

  e[8] = 0;
  e[9] = 0;
  e[11] = -1;

  e[12] = 0;
  e[13] = 0;
  e[15] = 0;

  if (clipDepth === 'zero-to-one') {
    e[10] = far * nf;
    e[14] = far * near * nf;
  } else {
    e[10] = (far + near) * nf;
    e[14] = 2 * far * near * nf;
  }
}

/** Right-handed orthographic projection supporting arbitrary viewport bounds and NDC depth ranges. */
export function orthographicMat4Elements(
  e: Float32Array,
  left: number,
  right: number,
  bottom: number,
  top: number,
  near: number,
  far: number,
  clipDepth: ClipSpaceDepth = 'minus-one-to-one',
): void {
  const lr = 1 / (left - right);
  const bt = 1 / (bottom - top);
  const nf = 1 / (near - far);

  e[0] = -2 * lr;
  e[1] = 0;
  e[2] = 0;
  e[3] = 0;

  e[4] = 0;
  e[5] = -2 * bt;
  e[6] = 0;
  e[7] = 0;

  e[8] = 0;
  e[9] = 0;
  e[11] = 0;

  e[12] = (left + right) * lr;
  e[13] = (top + bottom) * bt;
  e[15] = 1;

  if (clipDepth === 'zero-to-one') {
    e[10] = nf;
    e[14] = near * nf;
  } else {
    e[10] = 2 * nf;
    e[14] = (far + near) * nf;
  }
}
