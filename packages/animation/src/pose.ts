import { clamp } from '@ure/math';
import type { Skeleton } from './bone';

export type AnimationBlendMode = 'override' | 'additive';

/**
 * Contiguous zero-allocation skeletal TRS pose buffer supporting masked partial-body blending
 * and additive animation layers (ADR-0007).
 */
export class AnimationPose {
  public readonly boneCount: number;
  public readonly translations: Float32Array;
  public readonly rotations: Float32Array;
  public readonly scales: Float32Array;
  public readonly translationMask: Uint8Array;
  public readonly rotationMask: Uint8Array;
  public readonly scaleMask: Uint8Array;

  public constructor(boneCount: number) {
    this.boneCount = Math.max(0, Math.floor(boneCount));
    this.translations = new Float32Array(this.boneCount * 3);
    this.rotations = new Float32Array(this.boneCount * 4);
    this.scales = new Float32Array(this.boneCount * 3);
    this.translationMask = new Uint8Array(this.boneCount);
    this.rotationMask = new Uint8Array(this.boneCount);
    this.scaleMask = new Uint8Array(this.boneCount);
    this.resetToIdentity();
  }

  public resetToIdentity(): this {
    this.translations.fill(0);
    this.rotations.fill(0);
    this.scales.fill(1);
    for (let i = 0; i < this.boneCount; i++) {
      this.rotations[i * 4 + 3] = 1;
    }
    this.clearMasks();
    return this;
  }

  public clearMasks(): this {
    this.translationMask.fill(0);
    this.rotationMask.fill(0);
    this.scaleMask.fill(0);
    return this;
  }

  public resetToBindPose(skeleton: Skeleton): this {
    const n = Math.min(this.boneCount, skeleton.boneCount);
    for (let i = 0; i < n; i++) {
      const b = skeleton.bones[i];
      if (!b) continue;
      const tOff = i * 3;
      const rOff = i * 4;
      this.translations[tOff] = b.restTranslation[0];
      this.translations[tOff + 1] = b.restTranslation[1];
      this.translations[tOff + 2] = b.restTranslation[2];
      this.rotations[rOff] = b.restRotation[0];
      this.rotations[rOff + 1] = b.restRotation[1];
      this.rotations[rOff + 2] = b.restRotation[2];
      this.rotations[rOff + 3] = b.restRotation[3];
      this.scales[tOff] = b.restScale[0];
      this.scales[tOff + 1] = b.restScale[1];
      this.scales[tOff + 2] = b.restScale[2];
    }
    this.clearMasks();
    return this;
  }

  public copyFrom(src: AnimationPose): this {
    const n = Math.min(this.boneCount, src.boneCount);
    this.translations.set(src.translations.subarray(0, n * 3));
    this.rotations.set(src.rotations.subarray(0, n * 4));
    this.scales.set(src.scales.subarray(0, n * 3));
    this.translationMask.set(src.translationMask.subarray(0, n));
    this.rotationMask.set(src.rotationMask.subarray(0, n));
    this.scaleMask.set(src.scaleMask.subarray(0, n));
    return this;
  }

  public setBoneTranslation(boneIndex: number, x: number, y: number, z: number): void {
    if (boneIndex < 0 || boneIndex >= this.boneCount) return;
    const o = boneIndex * 3;
    this.translations[o] = x;
    this.translations[o + 1] = y;
    this.translations[o + 2] = z;
    this.translationMask[boneIndex] = 1;
  }

  public setBoneRotation(boneIndex: number, x: number, y: number, z: number, w: number): void {
    if (boneIndex < 0 || boneIndex >= this.boneCount) return;
    const len = Math.hypot(x, y, z, w);
    const inv = len > 1e-8 ? 1 / len : 1;
    const o = boneIndex * 4;
    this.rotations[o] = len > 1e-8 ? x * inv : 0;
    this.rotations[o + 1] = len > 1e-8 ? y * inv : 0;
    this.rotations[o + 2] = len > 1e-8 ? z * inv : 0;
    this.rotations[o + 3] = len > 1e-8 ? w * inv : 1;
    this.rotationMask[boneIndex] = 1;
  }

  public setBoneScale(boneIndex: number, x: number, y: number, z: number): void {
    if (boneIndex < 0 || boneIndex >= this.boneCount) return;
    const o = boneIndex * 3;
    this.scales[o] = x;
    this.scales[o + 1] = y;
    this.scales[o + 2] = z;
    this.scaleMask[boneIndex] = 1;
  }
}

/** Shortest-path unit quaternion spherical linear interpolation written directly into `out`. */
export function slerpQuatInPlace(
  ax: number,
  ay: number,
  az: number,
  aw: number,
  bx: number,
  by: number,
  bz: number,
  bw: number,
  t: number,
  out: Float32Array,
  outOffset: number,
): void {
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  let rx = bx;
  let ry = by;
  let rz = bz;
  let rw = bw;
  if (dot < 0) {
    dot = -dot;
    rx = -rx;
    ry = -ry;
    rz = -rz;
    rw = -rw;
  }

  let s0: number;
  let s1: number;
  if (dot > 0.9995) {
    s0 = 1 - t;
    s1 = t;
  } else {
    const omega = Math.acos(clamp(dot, -1, 1));
    const sinOmega = Math.sin(omega);
    s0 = Math.sin((1 - t) * omega) / sinOmega;
    s1 = Math.sin(t * omega) / sinOmega;
  }

  const x = s0 * ax + s1 * rx;
  const y = s0 * ay + s1 * ry;
  const z = s0 * az + s1 * rz;
  const w = s0 * aw + s1 * rw;
  const invLen = 1 / Math.max(Math.hypot(x, y, z, w), 1e-8);
  out[outOffset] = x * invLen;
  out[outOffset + 1] = y * invLen;
  out[outOffset + 2] = z * invLen;
  out[outOffset + 3] = w * invLen;
}

/**
 * Blend `source` pose into `target` pose in-place with zero allocations.
 * Respects per-channel masks so partial-body animations blend cleanly onto base poses.
 */
export function blendPosesInPlace(
  target: AnimationPose,
  source: AnimationPose,
  weight: number,
  mode: AnimationBlendMode = 'override',
): void {
  const w = clamp(weight, 0, 1);
  if (w <= 1e-6) return;
  const n = Math.min(target.boneCount, source.boneCount);

  for (let i = 0; i < n; i++) {
    const tOff = i * 3;
    const rOff = i * 4;

    if (source.translationMask[i] === 1) {
      const tx = target.translations[tOff] ?? 0;
      const ty = target.translations[tOff + 1] ?? 0;
      const tz = target.translations[tOff + 2] ?? 0;
      const sx = source.translations[tOff] ?? 0;
      const sy = source.translations[tOff + 1] ?? 0;
      const sz = source.translations[tOff + 2] ?? 0;
      if (mode === 'additive') {
        target.translations[tOff] = tx + sx * w;
        target.translations[tOff + 1] = ty + sy * w;
        target.translations[tOff + 2] = tz + sz * w;
      } else {
        target.translations[tOff] = tx + (sx - tx) * w;
        target.translations[tOff + 1] = ty + (sy - ty) * w;
        target.translations[tOff + 2] = tz + (sz - tz) * w;
      }
      target.translationMask[i] = 1;
    }

    if (source.rotationMask[i] === 1) {
      const ax = target.rotations[rOff] ?? 0;
      const ay = target.rotations[rOff + 1] ?? 0;
      const az = target.rotations[rOff + 2] ?? 0;
      const aw = target.rotations[rOff + 3] ?? 1;
      const bx = source.rotations[rOff] ?? 0;
      const by = source.rotations[rOff + 1] ?? 0;
      const bz = source.rotations[rOff + 2] ?? 0;
      const bw = source.rotations[rOff + 3] ?? 1;

      if (mode === 'additive') {
        // Compose slerp(identity, delta, w) * base
        slerpQuatInPlace(0, 0, 0, 1, bx, by, bz, bw, w, target.rotations, rOff);
        const dx = target.rotations[rOff] ?? 0;
        const dy = target.rotations[rOff + 1] ?? 0;
        const dz = target.rotations[rOff + 2] ?? 0;
        const dw = target.rotations[rOff + 3] ?? 1;
        const nx = dx * aw + dw * ax + dy * az - dz * ay;
        const ny = dy * aw + dw * ay + dz * ax - dx * az;
        const nz = dz * aw + dw * az + dx * ay - dy * ax;
        const nw = dw * aw - dx * ax - dy * ay - dz * az;
        const inv = 1 / Math.max(Math.hypot(nx, ny, nz, nw), 1e-8);
        target.rotations[rOff] = nx * inv;
        target.rotations[rOff + 1] = ny * inv;
        target.rotations[rOff + 2] = nz * inv;
        target.rotations[rOff + 3] = nw * inv;
      } else {
        slerpQuatInPlace(ax, ay, az, aw, bx, by, bz, bw, w, target.rotations, rOff);
      }
      target.rotationMask[i] = 1;
    }

    if (source.scaleMask[i] === 1) {
      const tx = target.scales[tOff] ?? 1;
      const ty = target.scales[tOff + 1] ?? 1;
      const tz = target.scales[tOff + 2] ?? 1;
      const sx = source.scales[tOff] ?? 1;
      const sy = source.scales[tOff + 1] ?? 1;
      const sz = source.scales[tOff + 2] ?? 1;
      if (mode === 'additive') {
        target.scales[tOff] = tx + (sx - 1) * w;
        target.scales[tOff + 1] = ty + (sy - 1) * w;
        target.scales[tOff + 2] = tz + (sz - 1) * w;
      } else {
        target.scales[tOff] = tx + (sx - tx) * w;
        target.scales[tOff + 1] = ty + (sy - ty) * w;
        target.scales[tOff + 2] = tz + (sz - tz) * w;
      }
      target.scaleMask[i] = 1;
    }
  }
}
