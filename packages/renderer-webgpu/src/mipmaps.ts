import type { GpuCommandEncoderLike, GpuDeviceLike, GpuTextureLike } from './gpu-types';

const shader = /* wgsl */ `
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var linearSampler:sampler;
struct Out{ @builtin(position) clip:vec4f, @location(0) uv:vec2f }
@vertex fn vs_mip(@builtin(vertex_index) i:u32)->Out{
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Out(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
@fragment fn fs_mip(input:Out)->@location(0) vec4f{
  return textureSampleLevel(src,linearSampler,input.uv,0);
}
`;

/** One pipeline per resource store. Only adjacent, disjoint levels are bound together. */
export class Mipmaps {
  private readonly pipeline;
  private readonly sampler;
  public constructor(
    private readonly device: GpuDeviceLike,
    format = 'rgba8unorm',
  ) {
    const module = device.createShaderModule({ label: 'ure.wgsl.mipmaps', code: shader });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs_mip', buffers: [] },
      fragment: { module, entryPoint: 'fs_mip', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    this.sampler = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
  }
  public bind(texture: GpuTextureLike, count: number, input?: GpuTextureLike) {
    const levels: {
      descriptor: Parameters<GpuCommandEncoderLike['beginRenderPass']>[0];
      group: object;
    }[] = [];
    let source = (input ?? texture).createView({ baseMipLevel: 0, mipLevelCount: 1 });
    for (let i = input ? 0 : 1; i < count; i++) {
      const view = texture.createView({ baseMipLevel: i, mipLevelCount: 1 });
      const group = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: source },
          { binding: 1, resource: this.sampler },
        ],
      });
      levels.push({
        descriptor: { colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] },
        group,
      });
      source = view;
    }
    return (current?: GpuCommandEncoderLike) => {
      const encoder = current ?? this.device.createCommandEncoder();
      for (const level of levels) {
        const pass = encoder.beginRenderPass(level.descriptor);
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, level.group);
        pass.draw(3);
        pass.end();
      }
      if (!current) this.device.queue.submit([encoder.finish()]);
    };
  }
}
