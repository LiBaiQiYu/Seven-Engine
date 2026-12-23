import type { Skeleton } from './bone';
import type { AnimationClip } from './keyframe';
import type { AnimationWrapMode } from './player';
import { AnimationPose } from './pose';
import { SkeletonInstance } from './skeleton-instance';

/**
 * Bone-Palette Vertex/Animation Texture (VAT) baker for GPU instanced skinning (ADR-0130).
 *
 * Layout (`rgba16float`, `nearest`, `clamp-to-edge`):
 * - Width  = `boneCount * 3` texels (3 affine rows per bone skinning matrix; implicit 4th row `[0, 0, 0, 1]`)
 * - Height = total baked frames across all clips
 * - Texel `(b * 3 + 0, row)` = `(m[0], m[4], m[8], m[12])`
 * - Texel `(b * 3 + 1, row)` = `(m[1], m[5], m[9], m[13])`
 * - Texel `(b * 3 + 2, row)` = `(m[2], m[6], m[10], m[14])`
 */

const F32_SCRATCH = new Float32Array(1);
const U32_SCRATCH = new Uint32Array(F32_SCRATCH.buffer);

/** Convert an IEEE-754 float32 number to an IEEE-754 binary16 uint16 bit pattern. */
export function encodeFloat16(value: number): number {
  F32_SCRATCH[0] = value;
  const f = U32_SCRATCH[0] ?? 0;
  const sign = (f >>> 16) & 0x8000;
  const exp = (f >>> 23) & 0xff;
  const frac = f & 0x7fffff;

  if (exp === 0xff) {
    return sign | (frac !== 0 ? 0x7e00 : 0x7c00);
  }
  const newExp = exp - 127 + 15;
  if (newExp >= 31) {
    return sign | 0x7c00;
  }
  if (newExp <= 0) {
    if (newExp < -10) return sign;
    const mant = (frac | 0x800000) >>> (1 - newExp);
    return sign | ((mant + 0x1000) >>> 13);
  }
  return sign | (newExp << 10) | ((frac + 0x1000) >>> 13);
}

/** Decode an IEEE-754 binary16 uint16 bit pattern back to a JavaScript number. */
export function decodeFloat16(half: number): number {
  const h = half & 0xffff;
  const sign = (h & 0x8000) << 16;
  const exp = (h >>> 10) & 0x1f;
  const frac = h & 0x03ff;

  if (exp === 0) {
    if (frac === 0) return (h & 0x8000) !== 0 ? -0 : 0;
    let m = frac;
    let e = -1;
    while ((m & 0x0400) === 0) {
      m <<= 1;
      e--;
    }
    const fExp = (127 - 15 + 1 + e) << 23;
    const fFrac = (m & 0x03ff) << 13;
    U32_SCRATCH[0] = sign | fExp | fFrac;
    return F32_SCRATCH[0] ?? 0;
  }
  if (exp === 0x1f) {
    U32_SCRATCH[0] = sign | 0x7f800000 | (frac << 13);
    return F32_SCRATCH[0] ?? 0;
  }
  U32_SCRATCH[0] = sign | ((exp + (127 - 15)) << 23) | (frac << 13);
  return F32_SCRATCH[0] ?? 0;
}

export interface VatClipRange {
  readonly id: string;
  readonly startRow: number;
  readonly frameCount: number;
  readonly duration: number;
  readonly fps: number;
}

export interface BakedBoneVatData {
  readonly boneCount: number;
  readonly frameCount: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly data: Uint16Array;
  readonly clips: ReadonlyMap<string, VatClipRange>;
}

export interface BakeBoneVatOptions {
  /** Sampling frame rate in Hz (default `30`). */
  readonly fps?: number | undefined;
  /** Optional upper clamp on baked bone count (defaults to `skeleton.boneCount`). */
  readonly maxBones?: number | undefined;
}

export interface VatRowSample {
  readonly row0: number;
  readonly row1: number;
  readonly blend: number;
}

/**
 * Bake one or more skeletal `AnimationClip`s into a single compact `rgba16f` bone-palette texture.
 * Headless, deterministic, and independent of any GPU backend or DOM API.
 */
export function bakeBoneAnimationVat(
  skeleton: Skeleton,
  clips: readonly AnimationClip[],
  options: BakeBoneVatOptions = {},
): BakedBoneVatData {
  const fps = Math.max(1, options.fps ?? 30);
  const boneCount = Math.max(
    1,
    Math.min(skeleton.boneCount, options.maxBones ?? skeleton.boneCount),
  );
  const clipRanges = new Map<string, VatClipRange>();
  const plan: { clip: AnimationClip; startRow: number; frameCount: number }[] = [];

  let totalFrames = 0;
  for (const clip of clips) {
    const frameCount = clip.duration <= 1e-6 ? 1 : Math.max(2, Math.ceil(clip.duration * fps) + 1);
    plan.push({ clip, startRow: totalFrames, frameCount });
    clipRanges.set(clip.id, {
      id: clip.id,
      startRow: totalFrames,
      frameCount,
      duration: clip.duration,
      fps,
    });
    totalFrames += frameCount;
  }

  if (totalFrames === 0) {
    totalFrames = 1;
  }

  const width = boneCount * 3;
  const height = totalFrames;
  const data = new Uint16Array(width * height * 4);
  const instance = new SkeletonInstance(skeleton);
  const pose = new AnimationPose(skeleton.boneCount);

  if (plan.length === 0) {
    pose.resetToBindPose(skeleton);
    instance.pose.copyFrom(pose);
    instance.updateMatrices();
    writeBoneRow(data, width, 0, boneCount, instance.skinMatrices);
  } else {
    for (const item of plan) {
      const { clip, startRow, frameCount } = item;
      const denom = Math.max(1, frameCount - 1);
      const cursors = new Int32Array(clip.tracks.length);
      for (let f = 0; f < frameCount; f++) {
        const time = frameCount === 1 ? 0 : (f / denom) * clip.duration;
        pose.resetToBindPose(skeleton);
        clip.samplePose(time, pose, cursors);
        instance.pose.copyFrom(pose);
        instance.updateMatrices();
        writeBoneRow(data, width, startRow + f, boneCount, instance.skinMatrices);
      }
    }
  }

  return {
    boneCount,
    frameCount: height,
    width,
    height,
    fps,
    data,
    clips: clipRanges,
  };
}

function writeBoneRow(
  dst: Uint16Array,
  width: number,
  row: number,
  boneCount: number,
  jointMatrices: Float32Array,
): void {
  const rowBase = row * width * 4;
  for (let b = 0; b < boneCount; b++) {
    const m = b * 16;
    const t0 = rowBase + b * 12;
    // Row 0 of column-major 4x4 matrix
    dst[t0 + 0] = encodeFloat16(jointMatrices[m + 0] ?? 1);
    dst[t0 + 1] = encodeFloat16(jointMatrices[m + 4] ?? 0);
    dst[t0 + 2] = encodeFloat16(jointMatrices[m + 8] ?? 0);
    dst[t0 + 3] = encodeFloat16(jointMatrices[m + 12] ?? 0);
    // Row 1
    dst[t0 + 4] = encodeFloat16(jointMatrices[m + 1] ?? 0);
    dst[t0 + 5] = encodeFloat16(jointMatrices[m + 5] ?? 1);
    dst[t0 + 6] = encodeFloat16(jointMatrices[m + 9] ?? 0);
    dst[t0 + 7] = encodeFloat16(jointMatrices[m + 13] ?? 0);
    // Row 2
    dst[t0 + 8] = encodeFloat16(jointMatrices[m + 2] ?? 0);
    dst[t0 + 9] = encodeFloat16(jointMatrices[m + 6] ?? 0);
    dst[t0 + 10] = encodeFloat16(jointMatrices[m + 10] ?? 1);
    dst[t0 + 11] = encodeFloat16(jointMatrices[m + 14] ?? 0);
  }
}

/** Resolve two adjacent VAT rows and interpolation fraction for a clip timestamp. */
export function sampleVatClipRow(
  range: VatClipRange,
  time: number,
  wrapMode: AnimationWrapMode = 'loop',
): VatRowSample {
  if (range.frameCount <= 1 || range.duration <= 1e-6) {
    return { row0: range.startRow, row1: range.startRow, blend: 0 };
  }
  let local = time;
  if (wrapMode === 'once') {
    local = Math.max(0, Math.min(range.duration, time));
  } else if (wrapMode === 'ping-pong') {
    const cycle = range.duration * 2;
    let m = time % cycle;
    if (m < 0) m += cycle;
    local = m <= range.duration ? m : cycle - m;
  } else {
    let m = time % range.duration;
    if (m < 0) m += range.duration;
    local = m;
  }
  const f = (local / range.duration) * (range.frameCount - 1);
  const f0 = Math.max(0, Math.min(range.frameCount - 1, Math.floor(f)));
  const f1 = Math.min(range.frameCount - 1, f0 + 1);
  return {
    row0: range.startRow + f0,
    row1: range.startRow + f1,
    blend: f - f0,
  };
}
