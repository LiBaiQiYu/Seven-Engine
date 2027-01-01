import type { GpuCommandEncoderLike, GpuDeviceLike } from './gpu-types';
import type { PassTimer } from './pass-timer';

/**
 * Owns the single frame-scoped `GPUCommandEncoder` so shadow cascades, snapshots,
 * main render passes, and post-processing share one `queue.submit()` per frame (ADR-0146).
 */
export class FrameEncoder {
  private raw: GpuCommandEncoderLike | null = null;
  private wrapped: GpuCommandEncoderLike | null = null;

  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly timer: PassTimer | null = null,
  ) {}

  public get active(): boolean {
    return this.raw !== null;
  }

  public get encoder(): GpuCommandEncoderLike | null {
    return this.wrapped;
  }

  public get rawEncoder(): GpuCommandEncoderLike | null {
    return this.raw;
  }

  /** Lazily begin the frame's shared command encoder, wrapping with `PassTimer` when sampling. */
  public ensure(): GpuCommandEncoderLike {
    if (!this.raw) {
      this.raw = this.device.createCommandEncoder({ label: 'ure.frame' });
      this.wrapped = this.timer?.wrap('frame', this.raw) ?? this.raw;
    }
    return this.wrapped ?? this.raw;
  }

  /** Finish and submit the shared command encoder once. Invokes `onBeforeFinish` on the raw encoder. */
  public submit(onBeforeFinish?: (raw: GpuCommandEncoderLike) => void): boolean {
    const raw = this.raw;
    if (!raw) return false;
    this.raw = null;
    this.wrapped = null;
    onBeforeFinish?.(raw);
    this.device.queue.submit([raw.finish()]);
    return true;
  }

  /** Drop any unsubmitted encoder state on device loss or disposal without calling `submit()`. */
  public discard(): void {
    this.raw = null;
    this.wrapped = null;
  }
}
