import { EngineError } from '@ure/core';
import { type AnimationEvent, sortAnimationEvents } from './events';
import { type AnimationPose, slerpQuatInPlace } from './pose';

/**
 * glTF 2.0-compliant keyframe tracks (`STEP`, `LINEAR`, `CUBICSPLINE`) and immutable `AnimationClip`.
 */

export type AnimationInterpolation = 'step' | 'linear' | 'cubicspline';
export type AnimationTargetProperty = 'translation' | 'rotation' | 'scale';

export interface KeyframeTrackInit {
  readonly boneIndex: number;
  readonly property: AnimationTargetProperty;
  readonly interpolation?: AnimationInterpolation | undefined;
  readonly times: Float32Array | readonly number[];
  readonly values: Float32Array | readonly number[];
}

export class KeyframeTrack {
  public readonly boneIndex: number;
  public readonly property: AnimationTargetProperty;
  public readonly interpolation: AnimationInterpolation;
  public readonly components: 3 | 4;
  public readonly times: Float32Array;
  public readonly values: Float32Array;
  public readonly duration: number;

  public constructor(init: KeyframeTrackInit) {
    this.boneIndex = init.boneIndex;
    this.property = init.property;
    this.interpolation = init.interpolation ?? 'linear';
    this.components = init.property === 'rotation' ? 4 : 3;
    this.times = init.times instanceof Float32Array ? init.times : new Float32Array(init.times);
    this.values = init.values instanceof Float32Array ? init.values : new Float32Array(init.values);

    const keyCount = this.times.length;
    const valuesPerKey =
      this.interpolation === 'cubicspline' ? this.components * 3 : this.components;
    if (keyCount > 0 && this.values.length < keyCount * valuesPerKey) {
      throw new EngineError(
        `KeyframeTrack values length (${this.values.length}) is smaller than required (${keyCount * valuesPerKey}).`,
        { code: 'CONFIGURATION_INVALID', moduleName: 'animation' },
      );
    }

    this.duration = keyCount > 0 ? (this.times[keyCount - 1] ?? 0) : 0;
  }

  /**
   * Sample keyframe value at `time` directly into `out[outOffset..]`.
   * Accepts an optional interval cursor hint for near-O(1) sequential playback and returns the new cursor.
   */
  public sampleInto(
    time: number,
    out: Float32Array,
    outOffset: number,
    hintIndex: number = 0,
  ): number {
    const n = this.times.length;
    if (n === 0) return 0;

    const stride = this.components;
    const isCubic = this.interpolation === 'cubicspline';
    const keyStride = isCubic ? stride * 3 : stride;
    const valSubOffset = isCubic ? stride : 0;

    const firstTime = this.times[0] ?? 0;
    if (n === 1 || time <= firstTime) {
      this.writeKeyValue(0, keyStride, valSubOffset, out, outOffset);
      return 0;
    }
    const lastTime = this.times[n - 1] ?? 0;
    if (time >= lastTime) {
      this.writeKeyValue(n - 1, keyStride, valSubOffset, out, outOffset);
      return n - 2;
    }

    // Fast path: check cached frame interval or immediate next interval
    let k = hintIndex;
    if (k < 0 || k >= n - 1 || time < (this.times[k] ?? 0) || time > (this.times[k + 1] ?? 0)) {
      if (k + 1 < n - 1 && time >= (this.times[k + 1] ?? 0) && time <= (this.times[k + 2] ?? 0)) {
        k = k + 1;
      } else {
        // Binary search interval [k, k+1] containing `time`
        let lo = 0;
        let hi = n - 2;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const tMid = this.times[mid] ?? 0;
          const tNext = this.times[mid + 1] ?? 0;
          if (time < tMid) {
            hi = mid - 1;
          } else if (time > tNext) {
            lo = mid + 1;
          } else {
            k = mid;
            break;
          }
        }
        if (lo > hi) {
          k = Math.max(0, Math.min(n - 2, hi));
        }
      }
    }

    if (this.interpolation === 'step') {
      this.writeKeyValue(k, keyStride, valSubOffset, out, outOffset);
      return k;
    }

    const t0 = this.times[k] ?? 0;
    const t1 = this.times[k + 1] ?? t0;
    const dt = t1 - t0;
    const u = dt > 1e-8 ? (time - t0) / dt : 0;

    if (this.interpolation === 'linear') {
      const i0 = k * keyStride;
      const i1 = (k + 1) * keyStride;
      if (this.property === 'rotation') {
        slerpQuatInPlace(
          this.values[i0] ?? 0,
          this.values[i0 + 1] ?? 0,
          this.values[i0 + 2] ?? 0,
          this.values[i0 + 3] ?? 1,
          this.values[i1] ?? 0,
          this.values[i1 + 1] ?? 0,
          this.values[i1 + 2] ?? 0,
          this.values[i1 + 3] ?? 1,
          u,
          out,
          outOffset,
        );
      } else {
        for (let c = 0; c < 3; c++) {
          const v0 = this.values[i0 + c] ?? 0;
          const v1 = this.values[i1 + c] ?? 0;
          out[outOffset + c] = v0 + (v1 - v0) * u;
        }
      }
      return k;
    }

    // glTF 2.0 CUBICSPLINE Hermite interpolation
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = (u3 - 2 * u2 + u) * dt;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = (u3 - u2) * dt;

    const base0 = k * keyStride;
    const base1 = (k + 1) * keyStride;
    const v0Off = base0 + stride;
    const outTan0Off = base0 + stride * 2;
    const inTan1Off = base1;
    const v1Off = base1 + stride;

    for (let c = 0; c < stride; c++) {
      out[outOffset + c] =
        h00 * (this.values[v0Off + c] ?? 0) +
        h10 * (this.values[outTan0Off + c] ?? 0) +
        h01 * (this.values[v1Off + c] ?? 0) +
        h11 * (this.values[inTan1Off + c] ?? 0);
    }

    if (this.property === 'rotation') {
      const rx = out[outOffset] ?? 0;
      const ry = out[outOffset + 1] ?? 0;
      const rz = out[outOffset + 2] ?? 0;
      const rw = out[outOffset + 3] ?? 1;
      const len = Math.hypot(rx, ry, rz, rw);
      const inv = len > 1e-8 ? 1 / len : 1;
      out[outOffset] = len > 1e-8 ? rx * inv : 0;
      out[outOffset + 1] = len > 1e-8 ? ry * inv : 0;
      out[outOffset + 2] = len > 1e-8 ? rz * inv : 0;
      out[outOffset + 3] = len > 1e-8 ? rw * inv : 1;
    }

    return k;
  }

  private writeKeyValue(
    keyIdx: number,
    keyStride: number,
    valSubOffset: number,
    out: Float32Array,
    outOffset: number,
  ): void {
    const src = keyIdx * keyStride + valSubOffset;
    if (this.property === 'rotation') {
      const rx = this.values[src] ?? 0;
      const ry = this.values[src + 1] ?? 0;
      const rz = this.values[src + 2] ?? 0;
      const rw = this.values[src + 3] ?? 1;
      const len = Math.hypot(rx, ry, rz, rw);
      const inv = len > 1e-8 ? 1 / len : 1;
      out[outOffset] = len > 1e-8 ? rx * inv : 0;
      out[outOffset + 1] = len > 1e-8 ? ry * inv : 0;
      out[outOffset + 2] = len > 1e-8 ? rz * inv : 0;
      out[outOffset + 3] = len > 1e-8 ? rw * inv : 1;
    } else {
      out[outOffset] = this.values[src] ?? 0;
      out[outOffset + 1] = this.values[src + 1] ?? 0;
      out[outOffset + 2] = this.values[src + 2] ?? 0;
    }
  }
}

export class AnimationClip {
  public readonly id: string;
  public readonly name: string;
  public readonly tracks: readonly KeyframeTrack[];
  public readonly duration: number;
  public readonly events: readonly AnimationEvent[];

  public constructor(
    id: string,
    name: string,
    tracks: readonly KeyframeTrack[],
    duration?: number,
    events?: readonly AnimationEvent[],
  ) {
    this.id = id;
    this.name = name;
    this.tracks = Object.freeze([...tracks]);
    if (duration !== undefined) {
      this.duration = Math.max(0, duration);
    } else {
      let maxT = 0;
      for (const tr of tracks) {
        if (tr.duration > maxT) maxT = tr.duration;
      }
      this.duration = maxT;
    }
    this.events = sortAnimationEvents(events);
  }

  /** Sample all tracks at `time` into `outPose` (sets corresponding channel masks). */
  public samplePose(time: number, outPose: AnimationPose, cursors?: Int32Array): void {
    outPose.clearMasks();
    for (let i = 0; i < this.tracks.length; i++) {
      const tr = this.tracks[i];
      if (!tr || tr.boneIndex < 0 || tr.boneIndex >= outPose.boneCount) continue;
      const hint = cursors ? (cursors[i] ?? 0) : 0;
      let nextHint: number;
      if (tr.property === 'translation') {
        nextHint = tr.sampleInto(time, outPose.translations, tr.boneIndex * 3, hint);
        outPose.translationMask[tr.boneIndex] = 1;
      } else if (tr.property === 'rotation') {
        nextHint = tr.sampleInto(time, outPose.rotations, tr.boneIndex * 4, hint);
        outPose.rotationMask[tr.boneIndex] = 1;
      } else {
        nextHint = tr.sampleInto(time, outPose.scales, tr.boneIndex * 3, hint);
        outPose.scaleMask[tr.boneIndex] = 1;
      }
      if (cursors && i < cursors.length) {
        cursors[i] = nextHint;
      }
    }
  }
}
