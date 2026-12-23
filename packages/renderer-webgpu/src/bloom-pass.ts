import {
  DEFAULT_BLOOM_LEVEL_DECAY,
  bloomLevelSize,
  resolveBloomLevelCount,
  type PostProcessConfig,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  compilePipelineAsync,
  type GpuBufferLike,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuShaderModuleLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
type TextureFormat = 'rgba16float';

interface Target {
  readonly texture: GpuTextureLike;
  readonly view: GpuTextureViewLike;
  readonly width: number;
  readonly height: number;
}

interface Level {
  readonly ping: Target;
  readonly pong: Target;
}

interface CachedGroup {
  readonly pipeline: Pipeline;
  readonly group: object;
}

const UNIFORM_FLOATS = 116;
const HDR = 'rgba16float' as const;

export interface BloomDrawResult {
  readonly view: GpuTextureViewLike;
  readonly passes: number;
}

/**
 * Multi-scale HDR bloom pyramid for WebGPU (ADR-0128).
 * Level 0 extracts bright HDR pixels at half resolution; deeper levels progressively downsample
 * the previous blurred level with a 4-tap tent filter and merge back upward into level 0 using
 * dedicated uniform buffers so `queue.writeBuffer` never races across passes in a single submit.
 */
export class WebGpuBloomPass {
  private readonly stages = new Map<string, Pipeline>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();
  private readonly targets: Level[] = [];
  private readonly data = new Float32Array(UNIFORM_FLOATS);
  private readonly extractBuffer: GpuBufferLike;
  private readonly mergeBuffer: GpuBufferLike;
  private readonly groups = new Map<string, CachedGroup>();
  private readonly sourceViews = new WeakMap<GpuTextureLike, GpuTextureViewLike>();
  private readonly viewIds = new WeakMap<GpuTextureViewLike, number>();
  private nextViewId = 1;

  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly sampler: object,
    private readonly shader: GpuShaderModuleLike,
  ) {
    this.extractBuffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.mergeBuffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    const mergeData = new Float32Array(UNIFORM_FLOATS);
    mergeData[8] = DEFAULT_BLOOM_LEVEL_DECAY;
    device.queue.writeBuffer(this.mergeBuffer, 0, mergeData);
  }

  public async prewarm(
    isStale: () => boolean,
  ): Promise<{ compiled: number; cached: number; failed: number }> {
    const specs: [string, string][] = [
      ['extract', 'fs_extract'],
      ['downsample', 'fs_bloom_downsample'],
      ['horizontal', 'fs_horizontal'],
      ['vertical', 'fs_vertical'],
      ['merge', 'fs_bloom_merge'],
    ];
    let compiled = 0;
    let cached = 0;
    let failed = 0;
    await Promise.all(
      specs.map(async ([key, entry]) => {
        if (this.stages.has(key)) {
          cached++;
          return;
        }
        const pending = this.inFlight.get(key);
        if (pending) {
          await pending;
          cached++;
          return;
        }
        const task = compilePipelineAsync(this.device, this.stageDescriptor(entry));
        this.inFlight.set(key, task);
        try {
          const pipeline = await task;
          if (!isStale() && !this.stages.has(key)) this.stages.set(key, pipeline);
          compiled++;
        } catch {
          failed++;
        } finally {
          if (this.inFlight.get(key) === task) this.inFlight.delete(key);
        }
      }),
    );
    return { compiled, cached, failed };
  }

  public draw(
    enc: GpuCommandEncoderLike,
    source: GpuTextureLike,
    width: number,
    height: number,
    config: PostProcessConfig,
  ): BloomDrawResult | null {
    const levels = resolveBloomLevelCount(config.bloomLevels, width, height);
    const changed = this.ensureTargets(levels, width, height);
    if (changed) this.groups.clear();
    const base = this.targets[0];
    if (!base) return null;
    const sourceView = this.sourceViewFor(source);

    // Written once into `extractBuffer` and never overwritten by merge passes.
    this.data[8] = config.bloomThreshold;
    this.data[9] = config.bloomIntensity;
    this.data[10] = Math.max(0.5, config.bloomRadius);
    this.data[11] = 0;
    this.device.queue.writeBuffer(this.extractBuffer, 0, this.data);

    let passes = 0;
    for (let i = 0; i < levels; i++) {
      const level = this.targets[i];
      if (!level) continue;
      if (i === 0) {
        this.runPass(
          enc,
          `extract:${i}`,
          'fs_extract',
          sourceView,
          undefined,
          level.ping.view,
          this.extractBuffer,
        );
      } else {
        const prev = this.targets[i - 1];
        if (!prev) continue;
        this.runPass(
          enc,
          `downsample:${i}`,
          'fs_bloom_downsample',
          prev.ping.view,
          undefined,
          level.ping.view,
          this.extractBuffer,
        );
      }
      this.runPass(
        enc,
        `horizontal:${i}`,
        'fs_horizontal',
        level.ping.view,
        undefined,
        level.pong.view,
        this.extractBuffer,
      );
      this.runPass(
        enc,
        `vertical:${i}`,
        'fs_vertical',
        level.pong.view,
        undefined,
        level.ping.view,
        this.extractBuffer,
      );
      passes += 3;
    }

    // Progressive tent upsample from coarsest level down to level 0.
    const coarsest = this.targets[levels - 1];
    let coarserView = coarsest ? coarsest.ping.view : base.ping.view;
    for (let i = levels - 1; i >= 1; i--) {
      const dst = this.targets[i - 1];
      if (!dst) continue;
      this.runPass(
        enc,
        `merge:${i}`,
        'fs_bloom_merge',
        dst.ping.view,
        { binding: 3, view: coarserView },
        dst.pong.view,
        this.mergeBuffer,
      );
      coarserView = dst.pong.view;
      passes++;
    }
    return { view: levels > 1 ? coarserView : base.ping.view, passes };
  }

  public release(): void {
    for (const level of this.targets) {
      level.ping.texture.destroy();
      level.pong.texture.destroy();
    }
    this.targets.length = 0;
    this.groups.clear();
  }

  public dispose(): void {
    this.release();
    this.extractBuffer.destroy();
    this.mergeBuffer.destroy();
    this.stages.clear();
    this.inFlight.clear();
  }

  private stageDescriptor(entry: string) {
    return {
      layout: 'auto' as const,
      vertex: { module: this.shader, entryPoint: 'vs_post', buffers: [] },
      fragment: {
        module: this.shader,
        entryPoint: entry,
        targets: [{ format: HDR as TextureFormat }],
      },
      primitive: { topology: 'triangle-list' as const },
    };
  }

  private pipelineFor(key: string, entry: string): Pipeline {
    const existing = this.stages.get(key);
    if (existing) return existing;
    const pipeline = this.device.createRenderPipeline(this.stageDescriptor(entry));
    this.stages.set(key, pipeline);
    return pipeline;
  }

  private runPass(
    enc: GpuCommandEncoderLike,
    key: string,
    entry: string,
    sourceView: GpuTextureViewLike,
    extra: { readonly binding: number; readonly view: GpuTextureViewLike } | undefined,
    output: GpuTextureViewLike,
    buffer: GpuBufferLike,
  ): void {
    const pipeline = this.pipelineFor(key.split(':')[0] ?? entry, entry);
    const sourceId = this.viewId(sourceView);
    const extraId = extra ? this.viewId(extra.view) : 0;
    const cacheKey = `${key}|${sourceId}|${extraId}`;
    let cached = this.groups.get(cacheKey);
    if (!cached) {
      const entries: { binding: number; resource: object }[] = [
        { binding: 0, resource: sourceView },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer } },
      ];
      if (extra) entries.push({ binding: extra.binding, resource: extra.view });
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries,
      });
      cached = { pipeline, group };
      this.groups.set(cacheKey, cached);
    }
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: output, loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(cached.pipeline);
    pass.setBindGroup(0, cached.group);
    pass.draw(3);
    pass.end();
  }

  private sourceViewFor(source: GpuTextureLike): GpuTextureViewLike {
    let view = this.sourceViews.get(source);
    if (!view) {
      view = source.createView();
      this.sourceViews.set(source, view);
    }
    return view;
  }

  private viewId(view: GpuTextureViewLike): number {
    let id = this.viewIds.get(view);
    if (id === undefined) {
      id = this.nextViewId++;
      this.viewIds.set(view, id);
    }
    return id;
  }

  private createTarget(width: number, height: number, label: string): Target {
    const texture = this.device.createTexture({
      label,
      size: { width, height },
      format: HDR,
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
    });
    return { texture, view: texture.createView(), width, height };
  }

  private ensureTargets(count: number, width: number, height: number): boolean {
    let changed = false;
    while (this.targets.length > count) {
      const removed = this.targets.pop();
      if (removed) {
        removed.ping.texture.destroy();
        removed.pong.texture.destroy();
        changed = true;
      }
    }
    for (let i = 0; i < count; i++) {
      const [w, h] = bloomLevelSize(i, width, height);
      const existing = this.targets[i];
      if (existing && existing.ping.width === w && existing.ping.height === h) continue;
      if (existing) {
        existing.ping.texture.destroy();
        existing.pong.texture.destroy();
      }
      this.targets[i] = {
        ping: this.createTarget(w, h, `ure.bloom.${i}.ping`),
        pong: this.createTarget(w, h, `ure.bloom.${i}.pong`),
      };
      changed = true;
    }
    return changed;
  }
}
