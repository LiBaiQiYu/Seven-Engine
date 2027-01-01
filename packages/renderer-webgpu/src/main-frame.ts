import type { PassTimer } from './pass-timer';
import type { ClearOptions, FramebufferCopyOptions, FramebufferHandle } from '@ure/renderer-core';
import type {
  GpuCanvasContextLike,
  GpuCommandEncoderLike,
  GpuDeviceLike,
  GpuRenderPassEncoderLike,
  GpuTextureLike,
  GpuTextureViewLike,
} from './gpu-types';
import { DepthResolvePass } from './depth-resolve';
import type { FrameEncoder } from './frame-encoder';
import { Mipmaps } from './mipmaps';
import type { WebGpuFramebufferRecord, WebGpuResourceStore } from './webgpu-resources';

interface Blit {
  source: GpuTextureLike;
  destination: GpuTextureLike;
  encode: (encoder: GpuCommandEncoderLike) => void;
}

/** Keep pass breaks and snapshots inside the main submission. Draw-slot cursors survive a break. */
export class MainFrame {
  private current: GpuRenderPassEncoderLike | null = null;
  public get pass() {
    if (this.encoder && !this.current) this.open();
    return this.current;
  }
  public get currentEncoder() {
    return this.encoder;
  }
  public get currentDepthTexture() {
    return this.depthTex;
  }
  public get targetWidth() {
    return this.width;
  }
  public get targetHeight() {
    return this.height;
  }
  public onPassReset: (() => void) | null = null;
  public split() {
    this.current?.end();
    this.current = null;
    this.onPassReset?.();
  }
  public bind(target: FramebufferHandle | null) {
    if (!this.encoder) return;
    const record = target ? this.store.framebuffers.get(target.id) : null;
    const color = record?.colorTexture ?? (!target ? this.context?.getCurrentTexture() : null);
    if (!color) throw new Error('WebGPU framebuffer unavailable');
    this.current?.end();
    this.current = null;
    this.onPassReset?.();
    this.color =
      record?.msaaColorView ??
      (record?.levels === 1
        ? record.colorView
        : color.createView({ baseMipLevel: 0, mipLevelCount: 1 }));
    this.colorResolve = record?.msaaColorView ? record.colorView : null;
    this.surface = record?.msaaSurfaceView ?? record?.surfaceView ?? null;
    this.surfaceResolve = record?.msaaSurfaceView ? record.surfaceView : null;
    this.emissionTarget = target?.id === '__ure_distortion_target__';
    this.depthTex = record ? record.depthTexture : this.store.getBackbufferDepth();
    this.depth = record
      ? (record.msaaDepthView ?? record.depthView)
      : (this.store.getBackbufferDepth()?.createView() ?? null);
    this.msaaDepth = record?.msaaDepthView ?? null;
    this.resolvedDepth = record?.msaaDepthView ? record.depthView : null;
    this.depthDirty = Boolean(this.msaaDepth);
    this.width = color.width;
    this.height = color.height;
  }
  public clear(options: ClearOptions) {
    if (!this.encoder) return;
    this.current?.end();
    this.open(options);
  }
  private encoder: GpuCommandEncoderLike | null = null;
  private emissionTarget = false;
  private surface: GpuTextureViewLike | null = null;
  private surfaceResolve: GpuTextureViewLike | null = null;
  private color: GpuTextureViewLike | null = null;
  private colorResolve: GpuTextureViewLike | null = null;
  private depth: GpuTextureViewLike | null = null;
  private msaaDepth: GpuTextureViewLike | null = null;
  private resolvedDepth: GpuTextureViewLike | null = null;
  private depthDirty = false;
  private depthResolver?: DepthResolvePass;
  private depthTex: GpuTextureLike | null = null;
  private blitter?: Mipmaps;
  private readonly blits = new Map<number, Blit>();
  private width = 0;
  private height = 0;
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly context: GpuCanvasContextLike | null,
    private readonly store: WebGpuResourceStore,
    private readonly timer: PassTimer | null = null,
    private readonly frameEncoder: FrameEncoder | null = null,
  ) {}
  public begin(
    color: GpuTextureLike,
    depth: GpuTextureLike | null,
    width: number,
    height: number,
    clear: ClearOptions,
    target: WebGpuFramebufferRecord | null | undefined,
  ) {
    this.surface = target?.msaaSurfaceView ?? target?.surfaceView ?? null;
    this.surfaceResolve = target?.msaaSurfaceView ? target.surfaceView : null;
    this.emissionTarget = false;
    this.color = target?.msaaColorView ?? color.createView({ baseMipLevel: 0, mipLevelCount: 1 });
    this.colorResolve = target?.msaaColorView ? target.colorView : null;
    this.depthTex = depth;
    this.depth = target?.msaaDepthView ?? depth?.createView() ?? null;
    this.msaaDepth = target?.msaaDepthView ?? null;
    this.resolvedDepth = target?.msaaDepthView ? target.depthView : null;
    this.depthDirty = Boolean(this.msaaDepth);
    this.width = width;
    this.height = height;
    if (this.frameEncoder) {
      this.encoder = this.frameEncoder.ensure();
    } else {
      const raw = this.device.createCommandEncoder({ label: 'ure.main-frame' });
      this.encoder = this.timer?.wrap('main-frame', raw) ?? raw;
    }
    this.open(clear);
  }
  public prewarmDepthResolve(isStale: () => boolean): Promise<'cached' | 'compiled'> {
    return (this.depthResolver ??= new DepthResolvePass(this.device)).prewarm(isStale);
  }
  public resolveCurrentDepth(): void {
    if (!this.encoder || !this.depthDirty || !this.msaaDepth || !this.resolvedDepth) return;
    this.current?.end();
    this.current = null;
    (this.depthResolver ??= new DepthResolvePass(this.device)).encode(
      this.encoder,
      this.msaaDepth,
      this.resolvedDepth,
      this.width,
      this.height,
    );
    this.depthDirty = false;
  }
  public resolveDepth(source: WebGpuFramebufferRecord): void {
    if (!source.msaaDepthView || !source.depthView) return;
    if (this.encoder && this.msaaDepth === source.msaaDepthView && !this.depthDirty) return;
    const ownEncoder = !this.encoder;
    if (!ownEncoder) {
      this.current?.end();
      this.current = null;
    }
    const enc = this.encoder ?? this.device.createCommandEncoder({ label: 'ure.depth-resolve' });
    (this.depthResolver ??= new DepthResolvePass(this.device)).encode(
      enc,
      source.msaaDepthView,
      source.depthView,
      source.width,
      source.height,
    );
    if (this.msaaDepth === source.msaaDepthView) this.depthDirty = false;
    if (ownEncoder) this.device.queue.submit([enc.finish()]);
  }
  private open(clear?: ClearOptions) {
    if (!this.encoder || !this.color) return;
    if (this.msaaDepth) this.depthDirty = true;
    this.onPassReset?.();
    const c = clear?.color;
    this.current = this.encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.color,
          ...(this.colorResolve ? { resolveTarget: this.colorResolve } : {}),
          clearValue: { r: c?.r ?? 0, g: c?.g ?? 0, b: c?.b ?? 0, a: c?.a ?? 1 },
          loadOp: clear?.clearColor ? 'clear' : 'load',
          storeOp: 'store',
        },
        ...(this.surface
          ? [
              {
                view: this.surface,
                ...(this.surfaceResolve ? { resolveTarget: this.surfaceResolve } : {}),
                clearValue: this.emissionTarget
                  ? { r: 0, g: 0, b: 0, a: 0 }
                  : { r: 0.5, g: 0.5, b: 1, a: 0 },
                loadOp: clear?.clearColor ? ('clear' as const) : ('load' as const),
                storeOp: 'store' as const,
              },
            ]
          : []),
      ],
      depthStencilAttachment: this.depth
        ? {
            view: this.depth,
            depthClearValue: clear?.depth ?? 1,
            depthLoadOp: clear?.clearDepth ? 'clear' : 'load',
            depthStoreOp: 'store',
          }
        : undefined,
    });
    this.current.setViewport?.(0, 0, this.width, this.height, 0, 1);
  }
  public copy(
    src: FramebufferHandle | null,
    dst: FramebufferHandle,
    options?: FramebufferCopyOptions,
  ) {
    const target = this.store.framebuffers.get(dst.id);
    const source = src ? this.store.framebuffers.get(src.id) : null;
    if (!target || (src && !source) || source === target) return false;
    const color =
      options?.color !== false ? (source?.colorTexture ?? this.context?.getCurrentTexture()) : null;
    const depth = source ? source.depthTexture : this.store.getBackbufferDepth();
    const copyDepth =
      options?.depth &&
      depth &&
      target.depthTexture &&
      depth.width === target.width &&
      depth.height === target.height;
    const levels = options?.generateMipmaps ? target.levels : 1;
    if (!color && !copyDepth && levels === 1) return false;
    this.current?.end();
    const enc = this.encoder ?? this.device.createCommandEncoder();
    if (color || levels > 1) {
      const key = levels * 2 + Number(!!color);
      let job = this.blits.get(key);
      if (
        !job ||
        job.source !== (color ?? target.colorTexture) ||
        job.destination !== target.colorTexture
      ) {
        this.blitter ??= new Mipmaps(this.device, 'rgba16float');
        job = {
          source: color ?? target.colorTexture,
          destination: target.colorTexture,
          encode: this.blitter.bind(target.colorTexture, levels, color ?? undefined),
        };
        this.blits.set(key, job);
      }
      job.encode(enc);
    }
    if (copyDepth && source?.msaaDepthView && source.depthView) {
      (this.depthResolver ??= new DepthResolvePass(this.device)).encode(
        enc,
        source.msaaDepthView,
        source.depthView,
        source.width,
        source.height,
      );
      if (this.msaaDepth === source.msaaDepthView) this.depthDirty = false;
    }
    if (copyDepth && depth && target.depthTexture)
      enc.copyTextureToTexture(
        { texture: depth },
        { texture: target.depthTexture },
        { width: target.width, height: target.height },
      );
    if (this.encoder) this.open();
    else this.device.queue.submit([enc.finish()]);
    return true;
  }
  public endActivePass(): void {
    if (!this.current) return;
    this.current.end();
    this.current = null;
    this.onPassReset?.();
  }
  public finish(submitOwn = true) {
    if (!this.encoder) return false;
    this.current?.end();
    if (submitOwn && !this.frameEncoder) {
      this.device.queue.submit([this.encoder.finish()]);
    }
    this.encoder = null;
    this.current = null;
    this.color = null;
    this.colorResolve = null;
    this.surface = null;
    this.surfaceResolve = null;
    this.depth = null;
    this.msaaDepth = null;
    this.resolvedDepth = null;
    this.depthDirty = false;
    this.depthTex = null;
    this.onPassReset?.();
    return true;
  }
  public dispose() {
    this.depthResolver?.dispose();
  }
}
