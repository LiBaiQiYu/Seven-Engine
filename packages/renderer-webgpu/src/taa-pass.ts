import type { PostProcessTaaInput } from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuCommandEncoderLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';
import { InverseVP } from './uniform-helpers';
import { WGSL_TAA } from './wgsl-taa';

export class TaaPass {
  private readonly data = new Float32Array(36);
  private readonly inverse = new InverseVP();
  private readonly pipeline;
  private readonly buffer;
  private pair: ReturnType<TaaPass['allocate']> | null = null;
  private second = false;
  private valid = false;
  constructor(
    private readonly device: GpuDeviceLike,
    private readonly sampler: object,
  ) {
    const module = device.createShaderModule({ label: 'ure.wgsl.taa', code: WGSL_TAA });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs_taa', buffers: [] },
      fragment: { module, entryPoint: 'fs_taa', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list' },
    });
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  private allocate(src: GpuTextureLike, depth: GpuTextureViewLike) {
    const { width, height } = src;
    const create = () =>
      this.device.createTexture({
        size: { width, height },
        format: 'rgba16float',
        usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
      });
    const a = create(),
      b = create();
    const view = src.createView();
    const stage = (output: GpuTextureLike, read: GpuTextureLike) => ({
      output,
      descriptor: {
        colorAttachments: [
          { view: output.createView(), loadOp: 'clear' as const, storeOp: 'store' as const },
        ],
      },
      group: this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.buffer } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: view },
          { binding: 3, resource: read.createView() },
          { binding: 4, resource: depth },
        ],
      }),
    });
    return { src, depth, a: stage(a, b), b: stage(b, a) };
  }
  public isSecond(src: GpuTextureLike) {
    return this.pair?.b.output === src;
  }
  public draw(
    enc: GpuCommandEncoderLike,
    src: GpuTextureLike,
    depth: GpuTextureViewLike,
    input: PostProcessTaaInput,
  ) {
    const { config, unjitteredCamera: cam } = input;
    const d = this.data;
    if (this.pair?.src !== src || this.pair.depth !== depth) {
      this.release();
      this.pair = this.allocate(src, depth);
      d.set(cam.viewProjectionMatrix.elements, 16);
    }
    const stage = this.second ? this.pair.b : this.pair.a;
    this.inverse.write(d, 0, cam);
    d[32] = config.historyWeight;
    d[33] = config.varianceGamma;
    d[34] = Number(this.valid);
    d[35] = Number(config.debugView === 'motion-vectors');
    this.device.queue.writeBuffer(this.buffer, 0, d);
    d.set(cam.viewProjectionMatrix.elements, 16);
    const pass = enc.beginRenderPass(stage.descriptor);
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, stage.group);
    pass.draw(3);
    pass.end();
    this.valid = config.debugView !== 'motion-vectors';
    this.second = !this.second;
    return stage.output;
  }
  public release() {
    this.pair?.a.output.destroy();
    this.pair?.b.output.destroy();
    this.pair = null;
    this.second = this.valid = false;
  }
  public dispose() {
    this.release();
    this.buffer.destroy();
  }
}
