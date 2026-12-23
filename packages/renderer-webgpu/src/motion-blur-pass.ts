import {
  MAX_MOTION_BLUR_UV_VELOCITY,
  type PostProcessConfig,
  type RenderCameraView,
  invertMat4ToArray,
  resolveMotionBlurSamples,
  resolveMotionBlurStrength,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  compilePipelineAsync,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuShaderModuleLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;

interface MatrixElements {
  readonly elements: Float32Array;
}

const MOTION_DATA_FLOATS = 36;
const HDR = 'rgba16float' as const;

/**
 * Depth-reprojected camera motion blur pass for WebGPU (ADR-0129). Renders into a full-res
 * linear HDR target using `fs_motion_blur` and a dedicated 144-byte previous-VP uniform block.
 */
export class WebGpuMotionBlurPass {
  private readonly data = new Float32Array(MOTION_DATA_FLOATS);
  private readonly invScratch = new Float32Array(16);
  private readonly buffer;
  private pipeline: Pipeline | null = null;
  private inFlight: Promise<Pipeline> | null = null;
  private target: GpuTextureLike | null = null;
  private targetView: GpuTextureViewLike | null = null;
  private group: object | null = null;
  private groupSource: GpuTextureLike | null = null;
  private groupDepth: GpuTextureViewLike | null = null;
  private groupTarget: GpuTextureViewLike | null = null;

  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly sampler: object,
    private readonly shader: GpuShaderModuleLike,
  ) {
    this.buffer = device.createBuffer({
      size: this.data.byteLength,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }

  public stageDescriptor() {
    return {
      layout: 'auto' as const,
      vertex: { module: this.shader, entryPoint: 'vs_post', buffers: [] },
      fragment: {
        module: this.shader,
        entryPoint: 'fs_motion_blur',
        targets: [{ format: HDR }],
      },
      primitive: { topology: 'triangle-list' as const },
    };
  }

  public async prewarm(
    isStale: () => boolean,
  ): Promise<{ compiled: number; cached: number; failed: number }> {
    if (this.pipeline) return { compiled: 0, cached: 1, failed: 0 };
    if (this.inFlight) {
      const pending = this.inFlight;
      try {
        await pending;
        return isStale()
          ? { compiled: 0, cached: 0, failed: 0 }
          : { compiled: 0, cached: 1, failed: 0 };
      } catch {
        return { compiled: 0, cached: 0, failed: isStale() ? 0 : 1 };
      }
    }
    const task = compilePipelineAsync(this.device, this.stageDescriptor());
    this.inFlight = task;
    try {
      const pipeline = await task;
      if (isStale()) return { compiled: 0, cached: 0, failed: 0 };
      if (this.pipeline) return { compiled: 0, cached: 1, failed: 0 };
      this.pipeline = pipeline;
      return { compiled: 1, cached: 0, failed: 0 };
    } catch {
      return { compiled: 0, cached: 0, failed: isStale() ? 0 : 1 };
    } finally {
      if (this.inFlight === task) this.inFlight = null;
    }
  }

  public draw(
    enc: GpuCommandEncoderLike,
    source: GpuTextureLike,
    depth: GpuTextureViewLike,
    width: number,
    height: number,
    camera: RenderCameraView,
    previousViewProjection: MatrixElements,
    config: PostProcessConfig,
  ): GpuTextureLike | null {
    const shutter = resolveMotionBlurStrength(config);
    if (shutter <= 0.0001) return null;
    if (!invertMat4ToArray(camera.viewProjectionMatrix.elements, this.invScratch)) return null;
    this.ensureTarget(width, height);
    if (!this.target || !this.targetView) return null;
    this.data.set(this.invScratch, 0);
    this.data.set(previousViewProjection.elements, 16);
    this.data[32] = shutter;
    this.data[33] = resolveMotionBlurSamples(config.motionBlurSamples);
    this.data[34] = MAX_MOTION_BLUR_UV_VELOCITY;
    this.data[35] = 0;
    this.device.queue.writeBuffer(this.buffer, 0, this.data);

    let pipeline = this.pipeline;
    if (!pipeline) {
      pipeline = this.device.createRenderPipeline(this.stageDescriptor());
      this.pipeline = pipeline;
    }
    if (
      !this.group ||
      this.groupSource !== source ||
      this.groupDepth !== depth ||
      this.groupTarget !== this.targetView
    ) {
      this.group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: source.createView() },
          { binding: 1, resource: this.sampler },
          { binding: 6, resource: depth },
          { binding: 8, resource: { buffer: this.buffer } },
        ],
      });
      this.groupSource = source;
      this.groupDepth = depth;
      this.groupTarget = this.targetView;
    }
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: this.targetView, loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.group);
    pass.draw(3);
    pass.end();
    return this.target;
  }

  public release(): void {
    this.target?.destroy();
    this.target = null;
    this.targetView = null;
    this.group = null;
    this.groupSource = null;
    this.groupDepth = null;
    this.groupTarget = null;
  }

  public dispose(): void {
    this.release();
    this.buffer.destroy();
  }

  private ensureTarget(width: number, height: number): void {
    if (this.target?.width === width && this.target.height === height) return;
    this.release();
    const texture = this.device.createTexture({
      label: 'ure.motion-blur',
      size: { width, height },
      format: HDR,
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
    });
    this.target = texture;
    this.targetView = texture.createView();
  }
}
