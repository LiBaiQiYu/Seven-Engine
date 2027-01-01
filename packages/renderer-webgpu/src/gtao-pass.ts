import type { GtaoConfig, RenderCameraView } from '@ure/renderer-core';
import {
  GPU_TEXTURE_USAGE,
  GPU_BUFFER_USAGE,
  compilePipelineAsync,
  type GpuDeviceLike,
  type GpuCommandEncoderLike,
  type GpuShaderModuleLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';
import { put } from './uniform-helpers';
import { WGSL_GTAO } from './wgsl-gtao';

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
interface Stage {
  pipeline: Pipeline;
  group: object;
  descriptor: Parameters<GpuCommandEncoderLike['beginRenderPass']>[0];
}
interface Targets {
  color: GpuTextureLike;
  surface: GpuTextureLike;
  depth: GpuTextureViewLike;
  ping: GpuTextureLike;
  pong: GpuTextureLike;
  output: GpuTextureLike;
  stages: Stage[];
}
export class GtaoPass {
  private readonly data = new Float32Array(48);
  private readonly buffer;
  private readonly module: GpuShaderModuleLike;
  private readonly stages = new Map<string, Pipeline>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();
  private inverse?: RenderCameraView['projectionMatrix'];
  private targets: Targets | null = null;
  constructor(
    private readonly device: GpuDeviceLike,
    private readonly sampler: object,
  ) {
    this.module = device.createShaderModule({ label: 'ure.wgsl.gtao', code: WGSL_GTAO });
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  private stageDescriptor(entryPoint: string, format = 'rg16float') {
    return {
      layout: 'auto' as const,
      vertex: { module: this.module, entryPoint: 'vs_ao', buffers: [] },
      fragment: { module: this.module, entryPoint, targets: [{ format }] },
      primitive: { topology: 'triangle-list' as const },
    };
  }
  private resolveStage(entryPoint: string, format = 'rg16float'): Pipeline {
    let pipeline = this.stages.get(entryPoint);
    if (!pipeline) {
      pipeline = this.device.createRenderPipeline(this.stageDescriptor(entryPoint, format));
      this.stages.set(entryPoint, pipeline);
    }
    return pipeline;
  }
  public async prewarm(
    isStale: () => boolean,
  ): Promise<{ compiled: number; cached: number; failed: number }> {
    const specs: [string, string][] = [
      ['fs_gtao', 'rg16float'],
      ['fs_ao_x', 'rg16float'],
      ['fs_ao_y', 'rg16float'],
      ['fs_ao_composite', 'rgba16float'],
    ];
    let compiled = 0;
    let cached = 0;
    let failed = 0;
    await Promise.all(
      specs.map(async ([entry, format]) => {
        if (this.stages.has(entry)) {
          cached++;
          return;
        }
        const pending = this.inFlight.get(entry);
        if (pending) {
          await pending;
          if (!isStale()) cached++;
          return;
        }
        const task = compilePipelineAsync(this.device, this.stageDescriptor(entry, format));
        this.inFlight.set(entry, task);
        try {
          const pipeline = await task;
          if (!isStale()) {
            if (!this.stages.has(entry)) this.stages.set(entry, pipeline);
            compiled++;
          }
        } catch {
          if (!isStale()) failed++;
        } finally {
          if (this.inFlight.get(entry) === task) this.inFlight.delete(entry);
        }
      }),
    );
    return { compiled, cached, failed };
  }
  private create(
    color: GpuTextureLike,
    surface: GpuTextureLike,
    depth: GpuTextureViewLike,
  ): Targets {
    const make = (full: boolean) =>
      this.device.createTexture({
        size: {
          width: full ? color.width : Math.max(2, color.width >> 1),
          height: full ? color.height : Math.max(2, color.height >> 1),
        },
        format: full ? 'rgba16float' : 'rg16float',
        usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
      });
    const ping = make(false),
      pong = make(false),
      output = make(true);
    const a = ping.createView(),
      b = pong.createView();
    const horizon = this.resolveStage('fs_gtao');
    const x = this.resolveStage('fs_ao_x');
    const y = this.resolveStage('fs_ao_y');
    const composite = this.resolveStage('fs_ao_composite', 'rgba16float');
    const stage = (
      pipeline: Pipeline,
      view: GpuTextureViewLike,
      ao?: GpuTextureViewLike,
    ): Stage => {
      const entries: { binding: number; resource: object }[] = [
        { binding: 0, resource: { buffer: this.buffer } },
      ];
      if (pipeline === horizon || pipeline === composite)
        entries.push({ binding: 1, resource: depth });
      if (pipeline === horizon) entries.push({ binding: 2, resource: surface.createView() });
      if (ao) entries.push({ binding: 3, resource: ao }, { binding: 4, resource: this.sampler });
      if (pipeline === composite) entries.push({ binding: 5, resource: color.createView() });
      return {
        pipeline,
        group: this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }),
        descriptor: { colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] },
      };
    };
    return {
      color,
      surface,
      depth,
      ping,
      pong,
      output,
      stages: [
        stage(horizon, a),
        stage(x, b, a),
        stage(y, a, b),
        stage(composite, output.createView(), a),
      ],
    };
  }
  draw(
    enc: GpuCommandEncoderLike,
    color: GpuTextureLike,
    surface: GpuTextureLike,
    depth: GpuTextureViewLike,
    camera: RenderCameraView,
    c: GtaoConfig,
    phase: number,
  ) {
    let t = this.targets;
    if (!t || t.color !== color || t.surface !== surface || t.depth !== depth) {
      this.release();
      t = this.targets = this.create(color, surface, depth);
    }
    const d = this.data,
      p = camera.projectionMatrix;
    this.inverse ??= p.clone();
    if (!this.inverse.copy(p).invert()) this.inverse.identity();
    d.set(camera.viewMatrix.elements);
    d.set(this.inverse.elements, 16);
    put(d, 32, camera.near, camera.far, Number(Math.abs((p.elements[15] ?? 0) - 1) < 1e-4), phase);
    put(
      d,
      36,
      Math.abs(p.elements[0] ?? 1) * 0.5,
      Math.abs(p.elements[5] ?? 1) * 0.5,
      t.ping.height,
      0,
    );
    put(d, 40, c.radius, c.intensity, c.bias, c.steps);
    put(
      d,
      44,
      Math.max(1, camera.far) * c.bilateralSharpness,
      Number(c.multiBounce),
      Number(c.debugView === 'ao-only'),
      0,
    );
    this.device.queue.writeBuffer(this.buffer, 0, d);
    for (const s of t.stages) {
      const pass = enc.beginRenderPass(s.descriptor);
      pass.setPipeline(s.pipeline);
      pass.setBindGroup(0, s.group);
      pass.draw(3);
      pass.end();
    }
    return t.output;
  }
  release() {
    const t = this.targets;
    if (!t) return;
    t.ping.destroy();
    t.pong.destroy();
    t.output.destroy();
    this.targets = null;
  }
  dispose() {
    this.release();
    this.buffer.destroy();
  }
}
