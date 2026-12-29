import type { DrawSkyCommand } from '@ure/renderer-core/contract';
import { toneMappingModeToInt } from '@ure/renderer-core/pipeline';
import {
  getSkySeascape,
  getSkySingularity,
  packDiskDensity,
  packKerrVolume,
} from '@ure/renderer-core/experimental';
import {
  GPU_BUFFER_USAGE,
  compilePipelineAsync,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
} from './gpu-types';
import { WGSL_SKY } from './wgsl-sky';

type Entry = { pipeline: ReturnType<GpuDeviceLike['createRenderPipeline']>; group: object };

export class SkyPass {
  private readonly data = new Float32Array(860);
  private readonly buffer;
  private shader?: GpuShaderModuleLike;
  private inverse?: DrawSkyCommand['camera']['viewProjectionMatrix'];
  private readonly withDepth = new Map<string, Entry>();
  private readonly withoutDepth = new Map<string, Entry>();
  private format = '';
  private depth = false;
  public constructor(private readonly device: GpuDeviceLike) {
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  private mrt = false;
  private samples: 1 | 4 = 1;
  private readonly withSurface = new Map<string, Entry>();
  private readonly surfaceOnly = new Map<string, Entry>();
  private readonly inFlight = new Map<
    string,
    Promise<ReturnType<GpuDeviceLike['createRenderPipeline']>>
  >();
  public begin(format: string, depth: boolean, mrt: boolean, samples: 1 | 4 = 1) {
    this.mrt = mrt;
    this.samples = samples;
    this.format = format;
    this.depth = depth;
  }
  private prepare(format: string, depth: boolean, mrt: boolean, samples: 1 | 4) {
    const cache = mrt
      ? depth
        ? this.withSurface
        : this.surfaceOnly
      : depth
        ? this.withDepth
        : this.withoutDepth;
    const key = samples > 1 ? `${format}|${samples}` : format;
    const fullKey = `${mrt ? 1 : 0}|${depth ? 1 : 0}|${key}`;
    const build = () => {
      const module = (this.shader ??= this.device.createShaderModule({
        label: 'ure.wgsl.sky',
        code: WGSL_SKY,
      }));
      return {
        layout: 'auto' as const,
        vertex: { module, entryPoint: 'vs_sky', buffers: [] },
        fragment: {
          module,
          entryPoint: 'fs_sky',
          targets: [{ format }, ...(mrt ? [{ format: 'rgba16float', writeMask: 0 }] : [])],
        },
        primitive: { topology: 'triangle-list' as const },
        ...(depth
          ? {
              depthStencil: {
                format: 'depth24plus' as const,
                depthWriteEnabled: false,
                depthCompare: 'less-equal' as const,
              },
            }
          : {}),
        ...(samples > 1 ? { multisample: { count: samples } } : {}),
      };
    };
    return { cache, key, fullKey, existing: cache.get(key), build };
  }
  private finishEntry(
    cache: Map<string, Entry>,
    key: string,
    pipeline: ReturnType<GpuDeviceLike['createRenderPipeline']>,
  ): Entry {
    const group = this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.buffer } }],
    });
    const entry = { pipeline, group };
    cache.set(key, entry);
    return entry;
  }
  private resolve() {
    const p = this.prepare(this.format, this.depth, this.mrt, this.samples);
    if (p.existing) return p.existing;
    return this.finishEntry(p.cache, p.key, this.device.createRenderPipeline(p.build()));
  }
  public async prewarm(
    format: string,
    depth: boolean,
    mrt: boolean,
    samples: 1 | 4,
    isStale: () => boolean,
  ): Promise<'cached' | 'compiled'> {
    const p = this.prepare(format, depth, mrt, samples);
    if (p.existing) return 'cached';
    const pending = this.inFlight.get(p.fullKey);
    if (pending) {
      await pending;
      return 'cached';
    }
    const task = compilePipelineAsync(this.device, p.build());
    this.inFlight.set(p.fullKey, task);
    try {
      const pipeline = await task;
      if (!isStale() && !p.cache.has(p.key)) this.finishEntry(p.cache, p.key, pipeline);
      return 'compiled';
    } finally {
      if (this.inFlight.get(p.fullKey) === task) this.inFlight.delete(p.fullKey);
    }
  }
  private color(offset: number, c: { r: number; g: number; b: number }, w: number) {
    this.data[offset] = c.r;
    this.data[offset + 1] = c.g;
    this.data[offset + 2] = c.b;
    this.data[offset + 3] = w;
  }
  public draw(pass: GpuRenderPassEncoderLike, command: DrawSkyCommand) {
    const vp = command.camera.viewProjectionMatrix;
    const inverse = (this.inverse ??= vp.clone());
    if (!inverse.copy(vp).invert()) return;
    const { sun, sky, postProcess: post } = command.environment;
    const d = this.data;
    d.set(inverse.elements);
    d[16] = sun.direction.x;
    d[17] = sun.direction.y;
    d[18] = sun.direction.z;
    d[19] = sky.sunDiscSize;
    this.color(20, sun.color, sky.sunHaloIntensity);
    this.color(24, sky.zenithColor, sky.intensity);
    this.color(28, sky.horizonColor, 0);
    this.color(32, sky.groundColor, 0);
    d[36] = sky.cloudCoverage ?? 0.48;
    d[37] = sky.cloudDensity ?? 0.95;
    d[38] = (sky.cloudTime ?? 0) * (sky.cloudSpeed ?? 0.45);
    d[39] = sky.cloudsEnabled ? 1 : 0;
    d[40] = !command.applyOutputEncoding ? -1 : toneMappingModeToInt(post.toneMapping);
    d[41] = post.exposure;
    d[42] = post.gamma;
    const sea = getSkySeascape(sky);
    d[44] = sea?.aspect ?? 0;
    d[45] = sea?.horizon ?? 0;
    d[46] = sea?.sunX ?? 0;
    d[47] = sea?.sunHeight ?? 0;
    d[48] = sea?.seconds ?? 0;
    d[49] = sea?.drift ?? 0;
    const lens = getSkySingularity(sky);
    d[52] = lens?.aspect ?? 0;
    d[53] = lens?.centerX ?? 0;
    d[54] = lens?.centerY ?? 0;
    d[55] = lens?.radius ?? 0;
    d[56] = lens?.angle ?? 0;
    d[57] = lens?.seconds ?? 0;
    d[58] = lens?.drift ?? 0;
    d[59] = lens?.strength ?? 0;
    d[51] = lens?.spin ?? 0;
    d[50] = packKerrVolume(d, 60, lens?.volume, lens?.intensity)
      ? 2
      : packDiskDensity(d, 60, lens?.density)
        ? 1
        : 0;
    const entry = this.resolve();
    this.device.queue.writeBuffer(this.buffer, 0, d);
    pass.setPipeline(entry.pipeline);
    pass.setBindGroup(0, entry.group);
    pass.draw(3, 1);
  }
  public dispose() {
    this.buffer.destroy();
  }
}
