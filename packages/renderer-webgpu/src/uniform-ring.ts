import { GPU_BUFFER_USAGE, type GpuBufferLike, type GpuDeviceLike } from './gpu-types';

export interface DynamicUniformAllocation {
  readonly buffer: GpuBufferLike;
  readonly offset: number;
  readonly slotIndex: number;
  readonly grew: boolean;
}

/**
 * Per-frame aligned dynamic uniform ring buffer (ADR-0146).
 * Keeps every draw's uniform slice at a `minUniformBufferOffsetAlignment`-aligned offset inside
 * one shared `GPUBuffer`, retiring grown buffers until after `queue.submit()` completes.
 */
export class DynamicUniformRing {
  public readonly bindingSizeBytes: number;
  public readonly strideBytes: number;
  private buffer: GpuBufferLike;
  private capacity: number;
  private cursor = 0;
  private clipDirty: Uint8Array;
  private readonly retired: GpuBufferLike[] = [];

  public constructor(
    private readonly device: GpuDeviceLike,
    slotByteSize: number,
    initialSlots: number,
    private readonly label: string,
  ) {
    const align = Math.max(256, device.limits.minUniformBufferOffsetAlignment ?? 256);
    this.bindingSizeBytes = slotByteSize;
    this.strideBytes = Math.ceil(slotByteSize / align) * align;
    this.capacity = Math.max(16, initialSlots);
    this.buffer = this.createBuffer(this.capacity);
    this.clipDirty = new Uint8Array(this.capacity);
  }

  public get currentBuffer(): GpuBufferLike {
    return this.buffer;
  }

  public get slotCapacity(): number {
    return this.capacity;
  }

  public allocate(): DynamicUniformAllocation {
    let grew = false;
    if (this.cursor >= this.capacity) {
      this.retired.push(this.buffer);
      this.capacity *= 2;
      this.buffer = this.createBuffer(this.capacity);
      this.clipDirty = new Uint8Array(this.capacity);
      this.cursor = 0;
      grew = true;
    }
    const slotIndex = this.cursor++;
    return {
      buffer: this.buffer,
      offset: slotIndex * this.strideBytes,
      slotIndex,
      grew,
    };
  }

  public hasClip(slotIndex: number): boolean {
    return this.clipDirty[slotIndex] === 1;
  }

  public setClip(slotIndex: number, dirty: boolean): void {
    this.clipDirty[slotIndex] = dirty ? 1 : 0;
  }

  /** Reset cursor for the next frame and safely destroy any buffers retired during growth. */
  public endFrame(): void {
    this.cursor = 0;
    if (this.retired.length > 0) {
      for (let i = 0; i < this.retired.length; i++) {
        this.retired[i]?.destroy();
      }
      this.retired.length = 0;
    }
  }

  public dispose(): void {
    this.endFrame();
    this.buffer.destroy();
  }

  private createBuffer(slots: number): GpuBufferLike {
    return this.device.createBuffer({
      label: this.label,
      size: slots * this.strideBytes,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
}
