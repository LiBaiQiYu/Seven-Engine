import type { PostProcessSsrInput } from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuCommandEncoderLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';
import { InverseVP, put } from './uniform-helpers';
import { WGSL_SSR } from './wgsl-ssr';

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
interface Stage {
  pipeline: Pipeline;
  group: object;
  descriptor: Parameters<GpuCommandEncoderLike['beginRenderPass']>[0];
}
interface Target {
  texture: GpuTextureLike;
  view: GpuTextureViewLike;
}
interface Frame {
  color: GpuTextureLike;
  surface: GpuTextureLike;
  depth: GpuTextureViewLike;
  pyramid: GpuTextureLike | null;
  output: GpuTextureViewLike;
  raw: Target;
  blur: Target;
  a: Target;
  b: Target;
  trace: Stage;
  x: Stage;
  y: Stage;
  writeA: Stage;
  writeB: Stage;
  resolveA: Stage;
  resolveB: Stage;
}

/** ADR-0043. Cache both history directions and all descriptors per scene target. */
export class SsrPass {
  private readonly data = new Float32Array(84);
  private readonly inverse = new InverseVP();
  private readonly buffer;
  private readonly trace;
  private readonly x;
  private readonly y;
  private readonly temporal;
  private readonly resolve;
  private frame: Frame | null = null;
  private index = 0;
  constructor(
    private readonly device: GpuDeviceLike,
    private readonly sampler: object,
  ) {
    const module = device.createShaderModule({ label: 'ure.wgsl.ssr', code: WGSL_SSR });
    const create = (entryPoint: string) =>
      device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs_ssr', buffers: [] },
        fragment: { module, entryPoint, targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list' },
      });
    this.trace = create('fs_trace');
    this.x = create('fs_blur_x');
    this.y = create('fs_blur_y');
    this.temporal = create('fs_temporal');
    this.resolve = create('fs_resolve');
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  private create(
    color: GpuTextureLike,
    surface: GpuTextureLike,
    depth: GpuTextureViewLike,
    pyramid: GpuTextureLike | null,
    output: GpuTextureViewLike,
    width: number,
    height: number,
  ): Frame {
    const target = (): Target => {
      const texture = this.device.createTexture({
        size: { width, height },
        format: 'rgba16float',
        usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      });
      return { texture, view: texture.createView() };
    };
    const raw = target(),
      blur = target(),
      a = target(),
      b = target();
    const scene = color.createView(),
      attrs = surface.createView();
    const stage = (
      pipeline: Pipeline,
      src: GpuTextureViewLike,
      view: GpuTextureViewLike,
      history?: GpuTextureViewLike,
    ): Stage => {
      const entries: { binding: number; resource: object }[] = [
        { binding: 0, resource: { buffer: this.buffer } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: src },
        { binding: 4, resource: depth },
      ];
      if (pipeline !== this.temporal) entries.push({ binding: 3, resource: attrs });
      if (pipeline === this.trace)
        entries.push({ binding: 5, resource: pyramid?.createView() ?? scene });
      if (history) entries.push({ binding: 6, resource: history });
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
      pyramid,
      output,
      raw,
      blur,
      a,
      b,
      trace: stage(this.trace, scene, raw.view),
      x: stage(this.x, raw.view, blur.view),
      y: stage(this.y, blur.view, raw.view),
      writeA: stage(this.temporal, raw.view, a.view, b.view),
      writeB: stage(this.temporal, raw.view, b.view, a.view),
      resolveA: stage(this.resolve, scene, output, a.view),
      resolveB: stage(this.resolve, scene, output, b.view),
    };
  }
  private run(enc: GpuCommandEncoderLike, s: Stage) {
    const pass = enc.beginRenderPass(s.descriptor);
    pass.setPipeline(s.pipeline);
    pass.setBindGroup(0, s.group);
    pass.draw(3);
    pass.end();
  }
  draw(
    enc: GpuCommandEncoderLike,
    color: GpuTextureLike,
    surface: GpuTextureLike,
    depth: GpuTextureViewLike,
    pyramid: GpuTextureLike | null,
    output: GpuTextureViewLike,
    { config: c, camera }: PostProcessSsrInput,
    j: number,
  ) {
    const w = c.halfResolution ? Math.max(2, color.width >> 1) : color.width;
    const h = c.halfResolution ? Math.max(2, color.height >> 1) : color.height;
    let frame = this.frame;
    if (
      !frame ||
      frame.color !== color ||
      frame.surface !== surface ||
      frame.depth !== depth ||
      frame.pyramid !== pyramid ||
      frame.output !== output ||
      frame.raw.texture.width !== w ||
      frame.raw.texture.height !== h
    ) {
      this.release();
      frame = this.frame = this.create(color, surface, depth, pyramid, output, w, h);
    }
    const d = this.data,
      eye = camera.worldPosition;
    d.set(camera.viewMatrix.elements);
    d.set(camera.projectionMatrix.elements, 16);
    this.inverse.write(d, 32, camera);
    put(d, 64, eye.x, eye.y, eye.z, w);
    put(d, 68, camera.near, camera.far, Number(Math.abs((d[31] ?? 0) - 1) < 1e-4), c.maxSteps);
    put(d, 72, c.maxDistance, c.thickness, c.maxRoughness, c.edgeFade);

    put(d, 76, ((j * 5.588238) % 16) * 2, ((j * 9.173124) % 16) * 2, h, Number(!!pyramid));
    put(
      d,
      80,
      c.blurRadius,
      this.index ? c.temporalBlend : 0,
      c.intensity,
      Number(c.debugView === 'ssr-only'),
    );
    this.device.queue.writeBuffer(this.buffer, 0, d);
    d.set(camera.viewProjectionMatrix.elements, 48);
    this.run(enc, frame.trace);
    this.run(enc, frame.x);
    this.run(enc, frame.y);
    this.run(enc, this.index % 2 ? frame.writeB : frame.writeA);
    this.run(enc, this.index % 2 ? frame.resolveB : frame.resolveA);
    this.index++;
  }
  release() {
    const f = this.frame;
    if (!f) return;
    f.raw.texture.destroy();
    f.blur.texture.destroy();
    f.a.texture.destroy();
    f.b.texture.destroy();
    this.frame = null;
    this.index = 0;
  }
  dispose() {
    this.release();
    this.buffer.destroy();
  }
}
