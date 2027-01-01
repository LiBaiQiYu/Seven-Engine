import {
  GPU_BUFFER_USAGE as Usage,
  type GpuDeviceLike,
  type GpuCommandEncoderLike,
  type GpuQuerySetLike,
} from './gpu-types';

const capacity = 256;
type Descriptor = Parameters<GpuCommandEncoderLike['beginRenderPass']>[0];

/** Sample only when the previous readback has completed. Never wait in the frame loop. */
export class PassTimer {
  static create(device: GpuDeviceLike) {
    if (!device.features?.has('timestamp-query') || !device.createQuerySet) return null;
    return new PassTimer(device, device.createQuerySet({ type: 'timestamp', count: capacity }));
  }
  private readonly encoders = new Map<string, TimedEncoder>();
  readonly timings = new Map<string, number>();
  frameMs: number | null = null;
  name = 'clear';
  private readonly resolve;
  private readonly read;
  private readonly writes;
  private readonly names: string[] = [];
  private count = 0;
  private busy = false;
  private disposed = false;
  constructor(
    private readonly device: GpuDeviceLike,
    private readonly queries: GpuQuerySetLike,
  ) {
    this.resolve = device.createBuffer({
      size: capacity * 8,
      usage: Usage.QUERY_RESOLVE | Usage.COPY_SRC,
    });
    this.read = device.createBuffer({ size: capacity * 8, usage: Usage.COPY_DST | Usage.MAP_READ });
    this.writes = Array.from({ length: capacity / 2 }, (_, i) => ({
      querySet: queries,
      beginningOfPassWriteIndex: 2 * i,
      endOfPassWriteIndex: 2 * i + 1,
    }));
  }
  get sampling() {
    return !this.busy && !this.disposed;
  }
  wrap(stage: string, raw: GpuCommandEncoderLike): GpuCommandEncoderLike {
    if (!this.sampling) return raw;
    let encoder = this.encoders.get(stage);
    if (!encoder) {
      encoder = new TimedEncoder(raw, this);
      this.encoders.set(stage, encoder);
    } else encoder.raw = raw;
    return encoder;
  }
  stamp(descriptor: Descriptor) {
    const i = this.count++;
    if (i < this.writes.length) this.names[i] = this.name;
    descriptor.timestampWrites = this.writes[i];
  }
  public encodeResolve(encoder: GpuCommandEncoderLike): number {
    if (!this.sampling || !this.count) return 0;
    const count = this.count;
    this.count = 0;
    if (count > capacity / 2) {
      this.timings.clear();
      this.frameMs = null;
      return 0;
    }
    const read = this.read;
    if (
      !encoder.resolveQuerySet ||
      !encoder.copyBufferToBuffer ||
      !read.mapAsync ||
      !read.getMappedRange ||
      !read.unmap
    ) {
      return 0;
    }
    encoder.resolveQuerySet(this.queries, 0, count * 2, this.resolve, 0);
    encoder.copyBufferToBuffer(this.resolve, 0, read, 0, count * 16);
    return count;
  }
  public beginReadback(count: number) {
    if (count <= 0 || this.busy || this.disposed) return;
    const read = this.read;
    if (!read.mapAsync || !read.getMappedRange || !read.unmap) return;
    this.busy = true;
    void read
      .mapAsync(Usage.MAP_READ)
      .then(
        () => {
          if (this.disposed) return;
          try {
            const range = read.getMappedRange?.();
            if (!range) return;
            const values = new BigUint64Array(range, 0, count * 2);
            for (let i = 1; i < values.length; i += 2)
              if ((values[i] ?? 0n) < (values[i - 1] ?? 0n)) return;
            this.timings.clear();
            let total = 0;
            for (let i = 0; i < count; i++) {
              const name = this.names[i] ?? 'clear';
              const ms = Number((values[2 * i + 1] ?? 0n) - (values[2 * i] ?? 0n)) / 1e6;
              this.timings.set(name, (this.timings.get(name) ?? 0) + ms);
              total += ms;
            }
            this.frameMs = total;
          } finally {
            read.unmap?.();
          }
        },
        () => {
          this.frameMs = null;
          this.timings.clear();
        },
      )
      .finally(() => {
        this.busy = false;
      });
  }
  finish() {
    if (!this.sampling || !this.count) return;
    const encoder = this.device.createCommandEncoder({ label: 'ure.timestamps' });
    const count = this.encodeResolve(encoder);
    if (count <= 0) return;
    this.device.queue.submit([encoder.finish()]);
    this.beginReadback(count);
  }
  dispose() {
    this.disposed = true;
    this.encoders.clear();
    this.queries.destroy();
    this.resolve.destroy();
    this.read.destroy();
  }
}

// Stage descriptors may be cached and reused on a later frame or a replacement device.
class TimedEncoder implements GpuCommandEncoderLike {
  constructor(
    public raw: GpuCommandEncoderLike,
    private readonly timer: PassTimer,
  ) {}
  beginRenderPass(desc: Descriptor) {
    this.timer.stamp(desc);
    try {
      return this.raw.beginRenderPass(desc);
    } finally {
      desc.timestampWrites = undefined;
    }
  }
  copyTextureToTexture(...args: Parameters<GpuCommandEncoderLike['copyTextureToTexture']>) {
    this.raw.copyTextureToTexture(...args);
  }
  finish() {
    return this.raw.finish();
  }
}
