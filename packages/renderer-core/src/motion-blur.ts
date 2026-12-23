import type { PostProcessConfig } from './handles';

/** Maximum screen-space UV velocity allowed for camera motion blur (ADR-0129). */
export const MAX_MOTION_BLUR_UV_VELOCITY = 0.12;

/** Clamp configured motion blur shutter strength to `[0, 1]` (default `0` = disabled). */
export function resolveMotionBlurStrength(config: PostProcessConfig): number {
  const value = config.motionBlur;
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Resolve motion blur sample count (`2..16`, default `8`). */
export function resolveMotionBlurSamples(samples: number | undefined): number {
  if (typeof samples !== 'number' || !Number.isFinite(samples)) return 8;
  return Math.max(2, Math.min(16, Math.floor(samples)));
}

/**
 * Invert a column-major 4×4 matrix into `out` (16 floats) without allocations.
 * Returns `false` (and leaves `out` untouched) for singular matrices.
 */
export function invertMat4ToArray(src: ArrayLike<number>, out: Float32Array): boolean {
  const n11 = src[0] ?? 0;
  const n21 = src[1] ?? 0;
  const n31 = src[2] ?? 0;
  const n41 = src[3] ?? 0;
  const n12 = src[4] ?? 0;
  const n22 = src[5] ?? 0;
  const n32 = src[6] ?? 0;
  const n42 = src[7] ?? 0;
  const n13 = src[8] ?? 0;
  const n23 = src[9] ?? 0;
  const n33 = src[10] ?? 0;
  const n43 = src[11] ?? 0;
  const n14 = src[12] ?? 0;
  const n24 = src[13] ?? 0;
  const n34 = src[14] ?? 0;
  const n44 = src[15] ?? 0;

  const t11 =
    n23 * n34 * n42 -
    n24 * n33 * n42 +
    n24 * n32 * n43 -
    n22 * n34 * n43 -
    n23 * n32 * n44 +
    n22 * n33 * n44;
  const t12 =
    n14 * n33 * n42 -
    n13 * n34 * n42 -
    n14 * n32 * n43 +
    n12 * n34 * n43 +
    n13 * n32 * n44 -
    n12 * n33 * n44;
  const t13 =
    n13 * n24 * n42 -
    n14 * n23 * n42 +
    n14 * n22 * n43 -
    n12 * n24 * n43 -
    n13 * n22 * n44 +
    n12 * n23 * n44;
  const t14 =
    n14 * n23 * n32 -
    n13 * n24 * n32 -
    n14 * n22 * n33 +
    n12 * n24 * n33 +
    n13 * n22 * n34 -
    n12 * n23 * n34;
  const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-20) return false;
  const inv = 1 / det;
  out[0] = t11 * inv;
  out[1] =
    (n24 * n33 * n41 -
      n23 * n34 * n41 -
      n24 * n31 * n43 +
      n21 * n34 * n43 +
      n23 * n31 * n44 -
      n21 * n33 * n44) *
    inv;
  out[2] =
    (n22 * n34 * n41 -
      n24 * n32 * n41 +
      n24 * n31 * n42 -
      n21 * n34 * n42 -
      n22 * n31 * n44 +
      n21 * n32 * n44) *
    inv;
  out[3] =
    (n23 * n32 * n41 -
      n22 * n33 * n41 -
      n23 * n31 * n42 +
      n21 * n33 * n42 +
      n22 * n31 * n43 -
      n21 * n32 * n43) *
    inv;
  out[4] = t12 * inv;
  out[5] =
    (n13 * n34 * n41 -
      n14 * n33 * n41 +
      n14 * n31 * n43 -
      n11 * n34 * n43 -
      n13 * n31 * n44 +
      n11 * n33 * n44) *
    inv;
  out[6] =
    (n14 * n32 * n41 -
      n12 * n34 * n41 -
      n14 * n31 * n42 +
      n11 * n34 * n42 +
      n12 * n31 * n44 -
      n11 * n32 * n44) *
    inv;
  out[7] =
    (n12 * n33 * n41 -
      n13 * n32 * n41 +
      n13 * n31 * n42 -
      n11 * n33 * n42 -
      n12 * n31 * n43 +
      n11 * n32 * n43) *
    inv;
  out[8] = t13 * inv;
  out[9] =
    (n14 * n23 * n41 -
      n13 * n24 * n41 -
      n14 * n21 * n43 +
      n11 * n24 * n43 +
      n13 * n21 * n44 -
      n11 * n23 * n44) *
    inv;
  out[10] =
    (n12 * n24 * n41 -
      n14 * n22 * n41 +
      n14 * n21 * n42 -
      n11 * n24 * n42 -
      n12 * n21 * n44 +
      n11 * n22 * n44) *
    inv;
  out[11] =
    (n13 * n22 * n41 -
      n12 * n23 * n41 -
      n13 * n21 * n42 +
      n11 * n23 * n42 +
      n12 * n21 * n43 -
      n11 * n22 * n43) *
    inv;
  out[12] = t14 * inv;
  out[13] =
    (n13 * n24 * n31 -
      n14 * n23 * n31 +
      n14 * n21 * n33 -
      n11 * n24 * n33 -
      n13 * n21 * n34 +
      n11 * n23 * n34) *
    inv;
  out[14] =
    (n14 * n22 * n31 -
      n12 * n24 * n31 -
      n14 * n21 * n32 +
      n11 * n24 * n32 +
      n12 * n21 * n34 -
      n11 * n22 * n34) *
    inv;
  out[15] =
    (n12 * n23 * n31 -
      n13 * n22 * n31 +
      n13 * n21 * n32 -
      n11 * n23 * n32 -
      n12 * n21 * n33 +
      n11 * n22 * n33) *
    inv;
  return true;
}
