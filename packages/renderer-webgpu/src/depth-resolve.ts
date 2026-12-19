import type { GpuCommandEncoderLike, GpuDeviceLike, GpuTextureViewLike } from './gpu-types';
import type { Pipeline } from './mesh-pipeline';

const WGSL_DEPTH_RESOLVE = /* wgsl */ `
@group(0) @binding(0) var msaaDepth: texture_depth_multisampled_2d;
@vertex fn vs_resolve(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
}
@fragment fn fs_resolve(@builtin(position) pos: vec4f) -> @builtin(frag_depth) f32 {
  return textureLoad(msaaDepth, vec2i(pos.xy), 0);
}
`;

/**
 * Fullscreen depth-only resolve pass converting `texture_depth_multisampled_2d` (sample 0)
 * into a single-sampled `depth24plus` texture readable by DOF, SSR, GTAO, decals, water, and fog (ADR-0100).
 */
export class DepthResolvePass {
  private pipeline: Pipeline | null = null;
  private cachedView: GpuTextureViewLike | null = null;
  private cachedGroup: object | null = null;

  public constructor(private readonly device: GpuDeviceLike) {}

  public encode(
    enc: GpuCommandEncoderLike,
    msaaDepthView: GpuTextureViewLike,
    resolvedDepthView: GpuTextureViewLike,
    width: number,
    height: number,
  ): void {
    const module = this.device.createShaderModule({
      label: 'ure.wgsl.depth-resolve',
      code: WGSL_DEPTH_RESOLVE,
    });
    const pipeline = (this.pipeline ??= this.device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs_resolve', buffers: [] },
      fragment: { module, entryPoint: 'fs_resolve', targets: [] },
      primitive: { topology: 'triangle-list' },
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: true,
        depthCompare: 'always',
      },
    }));
    if (!this.cachedGroup || this.cachedView !== msaaDepthView) {
      this.cachedView = msaaDepthView;
      this.cachedGroup = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: msaaDepthView }],
      });
    }
    const pass = enc.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: resolvedDepthView,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setViewport?.(0, 0, width, height, 0, 1);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.cachedGroup);
    pass.draw(3);
    pass.end();
  }

  public dispose(): void {
    this.pipeline = null;
    this.cachedView = null;
    this.cachedGroup = null;
  }
}
