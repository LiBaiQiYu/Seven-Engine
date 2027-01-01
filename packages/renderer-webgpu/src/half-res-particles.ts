import type { DrawInstancedBillboardsCommand } from '@ure/renderer-core';
import {
  GPU_TEXTURE_USAGE,
  compilePipelineAsync,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';
import type { MainFrame } from './main-frame';

type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;

const WGSL_HALF_RES = /* wgsl */ `
struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f }
@vertex fn vs_quad(@builtin(vertex_index) i: u32) -> Out {
  let pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[i];
  return Out(vec4f(pos, 0.0, 1.0), vec2f(pos.x * 0.5 + 0.5, 0.5 - pos.y * 0.5));
}
@group(0) @binding(0) var fullDepth: texture_depth_2d;
@fragment fn fs_depth_down(input: Out) -> @builtin(frag_depth) f32 {
  let dim = vec2i(textureDimensions(fullDepth, 0));
  let base = vec2i(input.clip.xy) * 2;
  let c0 = clamp(base, vec2i(0), dim - vec2i(1));
  let c1 = clamp(base + vec2i(1, 0), vec2i(0), dim - vec2i(1));
  let c2 = clamp(base + vec2i(0, 1), vec2i(0), dim - vec2i(1));
  let c3 = clamp(base + vec2i(1, 1), vec2i(0), dim - vec2i(1));
  let d0 = textureLoad(fullDepth, c0, 0);
  let d1 = textureLoad(fullDepth, c1, 0);
  let d2 = textureLoad(fullDepth, c2, 0);
  let d3 = textureLoad(fullDepth, c3, 0);
  return min(min(d0, d1), min(d2, d3));
}
@group(0) @binding(0) var halfColor: texture_2d<f32>;
@group(0) @binding(1) var halfSampler: sampler;
@fragment fn fs_halfres_composite(input: Out) -> @location(0) vec4f {
  return textureSample(halfColor, halfSampler, input.uv);
}
`;

export interface HalfResDrawDelegate {
  drawIntoPass(
    pass: GpuRenderPassEncoderLike,
    cmd: DrawInstancedBillboardsCommand,
    targetOverride: { format: string; depth: boolean; mrt: boolean; alphaTransmittance: boolean },
  ): boolean;
}

/**
 * WebGPU 1/2-resolution offscreen particle pipeline (ADR-0097):
 * Downsamples full-res scene depth once per frame (conservative min 2x2), renders `halfRes: true`
 * batches at 1/4 pixel area into an `rgba16float` target, and bilinearly composites back onto
 * the active main pass using exact additive or transmittance-preserving Porter-Duff blending.
 */
export class HalfResParticles {
  private shader: GpuShaderModuleLike | null = null;
  private sampler: object | null = null;
  private depthDownPipeline: Pipeline | null = null;
  private readonly compositePipelines = new Map<string, Pipeline>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();

  private colorTex: GpuTextureLike | null = null;
  private colorView: GpuTextureViewLike | null = null;
  private depthTex: GpuTextureLike | null = null;
  private depthView: GpuTextureViewLike | null = null;
  private compositeGroup: object | null = null;
  private depthGroup: object | null = null;
  private depthGroupSource: GpuTextureLike | null = null;
  private width = 0;
  private height = 0;
  private depthSynced = false;

  public constructor(private readonly device: GpuDeviceLike) {}

  public resetFrame(): void {
    this.depthSynced = false;
  }

  public draw(
    frame: MainFrame,
    delegate: HalfResDrawDelegate,
    cmd: DrawInstancedBillboardsCommand,
    mainFormat: string,
    mainDepth: boolean,
    mainMrt: boolean,
    mainSamples: 1 | 4 = 1,
  ): boolean {
    const enc = frame.currentEncoder;
    const fullW = frame.targetWidth;
    const fullH = frame.targetHeight;
    if (!enc || fullW < 4 || fullH < 4) return false;

    const halfW = Math.max(2, fullW >> 1);
    const halfH = Math.max(2, fullH >> 1);
    const hasDepth = mainDepth && frame.currentDepthTexture !== null;
    this.ensureTargets(halfW, halfH, hasDepth);
    if (!this.colorView) return false;

    const isAdditive = cmd.batch.blendMode !== 'alpha' && cmd.batch.blendMode !== 'premultiplied';
    const module = (this.shader ??= this.device.createShaderModule({
      label: 'ure.wgsl.halfres-particles',
      code: WGSL_HALF_RES,
    }));

    // End the active full-res pass (stays inside the same GPUCommandEncoder)
    frame.resolveCurrentDepth();
    frame.split();

    // 1. Downsample scene depth once per frame using conservative 2x2 min depth
    if (hasDepth && this.depthView && frame.currentDepthTexture && !this.depthSynced) {
      const dp = this.resolveDepthDownPipeline(module);
      if (!this.depthGroup || this.depthGroupSource !== frame.currentDepthTexture) {
        this.depthGroup = this.device.createBindGroup({
          layout: dp.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: frame.currentDepthTexture.createView() }],
        });
        this.depthGroupSource = frame.currentDepthTexture;
      }
      const dPass = enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.depthView,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      dPass.setViewport?.(0, 0, halfW, halfH, 0, 1);
      dPass.setPipeline(dp);
      dPass.setBindGroup(0, this.depthGroup);
      dPass.draw(3);
      dPass.end();
      this.depthSynced = true;
    }

    // 2. Render particle batch into 1/2-res HDR color buffer with half-res depth testing
    const halfPass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.colorView,
          clearValue: isAdditive ? { r: 0, g: 0, b: 0, a: 0 } : { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment:
        hasDepth && this.depthView
          ? {
              view: this.depthView,
              depthClearValue: 1,
              depthLoadOp: 'load',
              depthStoreOp: 'store',
            }
          : undefined,
    });
    halfPass.setViewport?.(0, 0, halfW, halfH, 0, 1);
    const drew = delegate.drawIntoPass(halfPass, cmd, {
      format: 'rgba16float',
      depth: hasDepth && this.depthView !== null,
      mrt: false,
      alphaTransmittance: !isAdditive,
    });
    halfPass.end();

    // 3. Re-open full-res pass (loadOp: 'load') and linearly composite half-res result
    const fullPass = frame.pass;
    if (drew && fullPass) {
      const compPipe = this.resolveCompositePipeline(
        module,
        mainFormat,
        mainDepth,
        mainMrt,
        isAdditive,
        mainSamples,
      );
      if (!this.compositeGroup) {
        this.sampler ??= this.device.createSampler({
          minFilter: 'linear',
          magFilter: 'linear',
          addressModeU: 'clamp-to-edge',
          addressModeV: 'clamp-to-edge',
        });
        this.compositeGroup = this.device.createBindGroup({
          layout: compPipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.colorView },
            { binding: 1, resource: this.sampler },
          ],
        });
      }
      fullPass.setPipeline(compPipe);
      fullPass.setBindGroup(0, this.compositeGroup);
      fullPass.draw(3);
    }
    return drew;
  }

  private ensureTargets(w: number, h: number, needDepth: boolean): void {
    const needDepthAlloc = needDepth && !this.depthTex;
    if (this.colorTex && this.width === w && this.height === h && !needDepthAlloc) return;
    if (!this.colorTex || this.width !== w || this.height !== h) {
      this.colorTex?.destroy();
      this.depthTex?.destroy();
      this.colorTex = this.device.createTexture({
        label: 'ure.halfres-particles:color',
        size: { width: w, height: h },
        format: 'rgba16float',
        usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      });
      this.colorView = this.colorTex.createView();
      this.depthTex = null;
      this.depthView = null;
      this.compositeGroup = null;
      this.width = w;
      this.height = h;
      this.depthSynced = false;
    }
    if (needDepth && !this.depthTex) {
      this.depthTex = this.device.createTexture({
        label: 'ure.halfres-particles:depth',
        size: { width: w, height: h },
        format: 'depth24plus',
        usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT,
      });
      this.depthView = this.depthTex.createView();
      this.depthSynced = false;
    }
  }

  private depthDownDescriptor(module: GpuShaderModuleLike) {
    return {
      layout: 'auto' as const,
      vertex: { module, entryPoint: 'vs_quad', buffers: [] },
      fragment: { module, entryPoint: 'fs_depth_down', targets: [] },
      primitive: { topology: 'triangle-list' as const },
      depthStencil: {
        format: 'depth24plus' as const,
        depthCompare: 'always' as const,
        depthWriteEnabled: true,
      },
    };
  }

  private compositeDescriptor(
    module: GpuShaderModuleLike,
    format: string,
    hasDepth: boolean,
    mrt: boolean,
    isAdditive: boolean,
    samples: 1 | 4,
  ) {
    const colorBlend = isAdditive
      ? ({ srcFactor: 'one', dstFactor: 'one' } as const)
      : ({ srcFactor: 'one', dstFactor: 'src-alpha' } as const);
    const alphaBlend = isAdditive
      ? ({ srcFactor: 'one', dstFactor: 'one' } as const)
      : ({ srcFactor: 'zero', dstFactor: 'one' } as const);
    return {
      layout: 'auto' as const,
      vertex: { module, entryPoint: 'vs_quad', buffers: [] },
      fragment: {
        module,
        entryPoint: 'fs_halfres_composite',
        targets: [
          { format, blend: { color: colorBlend, alpha: alphaBlend } },
          ...(mrt ? [{ format: 'rgba16float', writeMask: 0 }] : []),
        ],
      },
      primitive: { topology: 'triangle-list' as const },
      ...(hasDepth
        ? {
            depthStencil: {
              format: 'depth24plus' as const,
              depthCompare: 'always' as const,
              depthWriteEnabled: false,
            },
          }
        : {}),
      ...(samples > 1 ? { multisample: { count: samples } } : {}),
    };
  }

  public async prewarm(
    format: string,
    hasDepth: boolean,
    mrt: boolean,
    isAdditive: boolean,
    samples: 1 | 4,
    isStale: () => boolean,
  ): Promise<{ compiled: number; cached: number; failed: number }> {
    const module = (this.shader ??= this.device.createShaderModule({
      label: 'ure.wgsl.halfres-particles',
      code: WGSL_HALF_RES,
    }));
    let compiled = 0;
    let cached = 0;
    let failed = 0;
    const runTask = async (
      key: string,
      isCached: () => boolean,
      desc: Parameters<GpuDeviceLike['createRenderPipeline']>[0],
      store: (pipe: Pipeline) => void,
    ) => {
      if (isCached()) {
        cached++;
        return;
      }
      const pending = this.inFlight.get(key);
      if (pending) {
        await pending;
        if (!isStale()) cached++;
        return;
      }
      const task = compilePipelineAsync(this.device, desc);
      this.inFlight.set(key, task);
      try {
        const pipe = await task;
        if (!isStale()) {
          if (!isCached()) store(pipe);
          compiled++;
        }
      } catch {
        if (!isStale()) failed++;
      } finally {
        if (this.inFlight.get(key) === task) this.inFlight.delete(key);
      }
    };
    const compKey = `${format}|${hasDepth ? 1 : 0}|${mrt ? 1 : 0}|${isAdditive ? 1 : 0}|${samples}`;
    await Promise.all([
      runTask(
        'depthDown',
        () => this.depthDownPipeline !== null,
        this.depthDownDescriptor(module),
        (p) => {
          this.depthDownPipeline = p;
        },
      ),
      runTask(
        `comp|${compKey}`,
        () => this.compositePipelines.has(compKey),
        this.compositeDescriptor(module, format, hasDepth, mrt, isAdditive, samples),
        (p) => {
          this.compositePipelines.set(compKey, p);
        },
      ),
    ]);
    return { compiled, cached, failed };
  }

  private resolveDepthDownPipeline(module: GpuShaderModuleLike): Pipeline {
    return (this.depthDownPipeline ??= this.device.createRenderPipeline(
      this.depthDownDescriptor(module),
    ));
  }

  private resolveCompositePipeline(
    module: GpuShaderModuleLike,
    format: string,
    hasDepth: boolean,
    mrt: boolean,
    isAdditive: boolean,
    samples: 1 | 4,
  ): Pipeline {
    const key = `${format}|${hasDepth ? 1 : 0}|${mrt ? 1 : 0}|${isAdditive ? 1 : 0}|${samples}`;
    const existing = this.compositePipelines.get(key);
    if (existing) return existing;
    const pipe = this.device.createRenderPipeline(
      this.compositeDescriptor(module, format, hasDepth, mrt, isAdditive, samples),
    );
    this.compositePipelines.set(key, pipe);
    return pipe;
  }

  public dispose(): void {
    this.colorTex?.destroy();
    this.depthTex?.destroy();
    this.colorTex = null;
    this.colorView = null;
    this.depthTex = null;
    this.depthView = null;
    this.compositeGroup = null;
    this.depthGroup = null;
    this.depthGroupSource = null;
    this.depthDownPipeline = null;
    this.compositePipelines.clear();
    this.shader = null;
    this.sampler = null;
    this.width = 0;
    this.height = 0;
    this.depthSynced = false;
  }
}
