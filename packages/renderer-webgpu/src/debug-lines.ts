import { DEBUG_LINE_FLOATS, type DrawDebugLinesCommand } from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  compilePipelineAsync,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuShaderModuleLike,
  type GpuRenderPassEncoderLike,
} from './gpu-types';

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
interface Slot {
  camera: GpuBufferLike;
  vertices: GpuBufferLike;
  groups: Map<Pipeline, object>;
}

// Queue writes precede submission. Draws in one encoder must never alias a buffer.
export class DebugLines {
  private readonly slots: Slot[] = [];
  private readonly pipelines = new Map<string, Pipeline[]>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();
  private cursor = 0;
  private format = '';
  private depth = false;
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly shader: GpuShaderModuleLike,
  ) {}
  private mrt = false;
  private samples: 1 | 4 = 1;
  public begin(format: string, depth: boolean, mrt: boolean, reset: boolean, samples: 1 | 4 = 1) {
    this.mrt = mrt;
    this.samples = samples;
    this.format = format;
    this.depth = depth;
    if (reset) this.cursor = 0;
  }
  public draw(pass: GpuRenderPassEncoderLike, command: DrawDebugLinesCommand): boolean {
    const { vertices, vertexCount, depthTest } = command.batch;
    const count = vertexCount * DEBUG_LINE_FLOATS;
    if (vertexCount < 2 || count > vertices.length) return false;
    const bytes = count * 4;
    const device = this.device;
    let slot = this.slots[this.cursor];
    if (!slot) {
      slot = {
        camera: device.createBuffer({
          size: 64,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        }),
        vertices: this.createVertices(bytes),
        groups: new Map(),
      };
      this.slots.push(slot);
    } else if (slot.vertices.size < bytes) {
      const size = Math.max(bytes, slot.vertices.size * 2);
      slot.vertices.destroy();
      slot.vertices = this.createVertices(size);
    }
    this.cursor++;
    let variants = this.pipelines.get(this.format);
    if (!variants) {
      variants = [];
      this.pipelines.set(this.format, variants);
    }
    const variant = !this.depth ? 0 : depthTest === false ? 1 : 2;
    const key = variant + (this.mrt ? 3 : 0) + (this.samples > 1 ? 6 : 0);
    const pipeline = (variants[key] ??= this.createPipeline(variant));
    let group = slot.groups.get(pipeline);
    if (!group) {
      group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: slot.camera } }],
      });
      slot.groups.set(pipeline, group);
    }
    device.queue.writeBuffer(slot.camera, 0, command.camera.viewProjectionMatrix.elements);
    device.queue.writeBuffer(slot.vertices, 0, vertices, 0, count);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.setVertexBuffer(0, slot.vertices);
    pass.draw(vertexCount, 1);
    return true;
  }
  private createVertices(size: number): GpuBufferLike {
    return this.device.createBuffer({
      label: 'ure.debug-lines',
      size,
      usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  private pipelineDescriptor(variant: number, format: string, mrt: boolean, samples: 1 | 4) {
    const blend = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' } as const;
    return {
      layout: 'auto' as const,
      vertex: {
        module: this.shader,
        entryPoint: 'vs_line',
        buffers: [
          {
            arrayStride: DEBUG_LINE_FLOATS * 4,
            attributes: [
              { format: 'float32x3' as const, offset: 0, shaderLocation: 0 },
              { format: 'float32x4' as const, offset: 12, shaderLocation: 1 },
            ],
          },
        ],
      },
      fragment: {
        module: this.shader,
        entryPoint: 'fs_line',
        targets: [
          { format, blend: { color: blend, alpha: blend } },
          ...(mrt ? [{ format: 'rgba16float', writeMask: 0 }] : []),
        ],
      },
      primitive: { topology: 'line-list' as const },
      ...(variant === 0
        ? {}
        : {
            depthStencil: {
              format: 'depth24plus' as const,
              depthWriteEnabled: false,
              depthCompare: variant === 1 ? ('always' as const) : ('less-equal' as const),
            },
          }),
      ...(samples > 1 ? { multisample: { count: samples } } : {}),
    };
  }
  private createPipeline(variant: number): Pipeline {
    return this.device.createRenderPipeline(
      this.pipelineDescriptor(variant, this.format, this.mrt, this.samples),
    );
  }
  public async prewarm(
    format: string,
    hasDepth: boolean,
    mrt: boolean,
    samples: 1 | 4,
    isStale: () => boolean,
  ): Promise<{ compiled: number; cached: number; failed: number }> {
    let variants = this.pipelines.get(format);
    if (!variants) {
      variants = [];
      this.pipelines.set(format, variants);
    }
    const list = hasDepth ? [1, 2] : [0];
    let compiled = 0;
    let cached = 0;
    let failed = 0;
    await Promise.all(
      list.map(async (variant) => {
        const key = variant + (mrt ? 3 : 0) + (samples > 1 ? 6 : 0);
        if (variants[key]) {
          cached++;
          return;
        }
        const fullKey = `${format}|${key}`;
        const pending = this.inFlight.get(fullKey);
        if (pending) {
          await pending;
          if (!isStale()) cached++;
          return;
        }
        const task = compilePipelineAsync(
          this.device,
          this.pipelineDescriptor(variant, format, mrt, samples),
        );
        this.inFlight.set(fullKey, task);
        try {
          const pipeline = await task;
          if (!isStale()) {
            if (!variants[key]) variants[key] = pipeline;
            compiled++;
          }
        } catch {
          if (!isStale()) failed++;
        } finally {
          if (this.inFlight.get(fullKey) === task) this.inFlight.delete(fullKey);
        }
      }),
    );
    return { compiled, cached, failed };
  }
  public dispose(): void {
    for (const slot of this.slots) {
      slot.camera.destroy();
      slot.vertices.destroy();
    }
    this.slots.length = 0;
    this.pipelines.clear();
  }
}
