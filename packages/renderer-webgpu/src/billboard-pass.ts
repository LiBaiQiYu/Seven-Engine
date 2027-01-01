import {
  BILLBOARD_UNIFORM_FLOATS,
  RIBBON_UNIFORM_FLOATS,
  packBillboardUniforms,
  packRibbonUniforms,
} from './billboard-uniforms';
import { WGSL_RIBBON } from './wgsl-ribbon';
import {
  RIBBON_VERTEX_FLOATS,
  type BackendPrewarmBillboardEntry,
  type DrawRibbonsCommand,
  BILLBOARD_INSTANCE_FLOATS,
  type DrawInstancedBillboardsCommand,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  compilePipelineAsync,
  type GpuDeviceLike,
  type GpuBufferLike,
  type GpuRenderPassEncoderLike,
  type GpuTextureViewLike,
  type GpuTextureLike,
  type GpuShaderModuleLike,
} from './gpu-types';
import type { WebGpuResourceStore } from './webgpu-resources';
import { HalfResParticles } from './half-res-particles';
import type { MainFrame } from './main-frame';
import { MeshTexture } from './mesh-texture';
import { WGSL_BILLBOARD } from './wgsl-billboard';
type Pipeline = ReturnType<GpuDeviceLike['createRenderPipeline']>;
function isBillboardCmd(
  cmd: DrawInstancedBillboardsCommand | DrawRibbonsCommand,
): cmd is DrawInstancedBillboardsCommand {
  return !('vertices' in cmd.batch);
}
interface Slot {
  velocity: GpuBufferLike | undefined;
  instances: GpuBufferLike;
  uniform: GpuBufferLike;
  pipeline: Pipeline;
  texture: MeshTexture | null;
  depth: GpuTextureViewLike | null;
  group: object;
}

export class BillboardPass {
  private readonly slots: Slot[] = [];
  private readonly pipelines = new Map<string, Map<number, Pipeline>>();
  private readonly inFlight = new Map<string, Promise<Pipeline>>();
  private readonly data = new Float32Array(BILLBOARD_UNIFORM_FLOATS);
  private readonly ribbonData = new Float32Array(RIBBON_UNIFORM_FLOATS);
  private ribbonShader?: GpuShaderModuleLike;
  private shader?: GpuShaderModuleLike;
  private white?: MeshTexture;
  private dummy?: GpuTextureLike;
  private dummyView?: GpuTextureViewLike;
  private halfRes?: HalfResParticles;
  private cursor = 0;
  private format = '';
  private depth = false;
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly store: WebGpuResourceStore,
    private readonly frame?: MainFrame,
  ) {}
  private mrt = false;
  private samples: 1 | 4 = 1;
  public begin(format: string, depth: boolean, mrt: boolean, reset: boolean, samples: 1 | 4 = 1) {
    this.mrt = mrt;
    this.samples = samples;
    if (reset) {
      this.cursor = 0;
      this.halfRes?.resetFrame();
    }
    this.format = format;
    this.depth = depth;
  }
  private prepare(
    mode: DrawInstancedBillboardsCommand['batch']['blendMode'],
    ribbon: boolean,
    stretched: boolean,
    aligned: boolean,
    lean: 0 | 1 | 2,
    format: string,
    depth: boolean,
    mrt: boolean,
    alphaTransmittance: boolean,
    samples: 1 | 4,
    depthWrite: boolean,
  ) {
    const key =
      (depthWrite ? 2048 : 0) +
      (samples > 1 ? 1024 : 0) +
      (alphaTransmittance ? 512 : 0) +
      lean * 128 +
      (aligned ? 64 : 0) +
      (stretched ? 32 : 0) +
      (ribbon ? 16 : 0) +
      (mrt ? 8 : 0) +
      (depth ? 4 : 0) +
      (mode === 'alpha' ? 1 : mode === 'premultiplied' ? 2 : 0);
    let cache = this.pipelines.get(format);
    if (!cache) {
      cache = new Map();
      this.pipelines.set(format, cache);
    }
    const build = () => {
      const module = ribbon
        ? (this.ribbonShader ??= this.device.createShaderModule({
            label: 'ure.wgsl.ribbon',
            code: WGSL_RIBBON,
          }))
        : (this.shader ??= this.device.createShaderModule({
            label: 'ure.wgsl.billboard',
            code: WGSL_BILLBOARD,
          }));
      const colorBlend = {
        srcFactor: mode === 'premultiplied' ? 'one' : 'src-alpha',
        dstFactor: mode === 'alpha' || mode === 'premultiplied' ? 'one-minus-src-alpha' : 'one',
      } as const;
      const alphaBlend = alphaTransmittance
        ? ({ srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' } as const)
        : colorBlend;
      const fragEntry = ribbon
        ? 'fs_ribbon'
        : lean === 2
          ? 'fs_billboard_standard_hdr'
          : lean === 1
            ? 'fs_billboard_standard'
            : 'fs_billboard';
      return {
        layout: 'auto' as const,
        vertex: {
          module,
          entryPoint: ribbon
            ? 'vs_ribbon'
            : aligned
              ? 'vs_aligned'
              : stretched
                ? 'vs_stretched'
                : 'vs_billboard',
          buffers: [
            {
              arrayStride: (ribbon ? RIBBON_VERTEX_FLOATS : BILLBOARD_INSTANCE_FLOATS) * 4,
              stepMode: (ribbon ? 'vertex' : 'instance') as 'vertex' | 'instance',
              attributes: [0, 1, 2].map((i) => ({
                format: 'float32x4',
                offset: i * 16,
                shaderLocation: i,
              })),
            },
            ...(stretched
              ? [
                  {
                    arrayStride: 12,
                    stepMode: 'instance' as const,
                    attributes: [{ format: 'float32x3', offset: 0, shaderLocation: 3 }],
                  },
                ]
              : []),
          ],
        },
        fragment: {
          module,
          entryPoint: fragEntry,
          targets: [
            { format, blend: { color: colorBlend, alpha: alphaBlend } },
            ...(mrt ? [{ format: 'rgba16float', writeMask: 0 }] : []),
          ],
        },
        primitive: { topology: 'triangle-list' as const },
        ...(depth
          ? {
              depthStencil: {
                format: 'depth24plus' as const,
                depthCompare: 'less' as const,
                depthWriteEnabled: depthWrite,
              },
            }
          : {}),
        ...(samples > 1 ? { multisample: { count: samples } } : {}),
      };
    };
    return { cache, key, fullKey: `${format}|${key}`, existing: cache.get(key), build };
  }
  private resolve(
    mode: DrawInstancedBillboardsCommand['batch']['blendMode'],
    ribbon: boolean,
    stretched: boolean,
    aligned: boolean,
    lean: 0 | 1 | 2,
    format: string,
    depth: boolean,
    mrt: boolean,
    alphaTransmittance: boolean,
    samples: 1 | 4,
    depthWrite: boolean,
  ) {
    const p = this.prepare(
      mode,
      ribbon,
      stretched,
      aligned,
      lean,
      format,
      depth,
      mrt,
      alphaTransmittance,
      samples,
      depthWrite,
    );
    if (p.existing) return p.existing;
    const pipeline = this.device.createRenderPipeline(p.build());
    p.cache.set(p.key, pipeline);
    return pipeline;
  }
  public async prewarmEntry(
    entry: BackendPrewarmBillboardEntry,
    format: string,
    depth: boolean,
    mrt: boolean,
    samples: 1 | 4,
    applyOutputEncoding: boolean,
    isStale: () => boolean,
    alphaTransmittance = false,
  ): Promise<'cached' | 'compiled'> {
    const isLean =
      !entry.ribbon &&
      entry.shadingMode === 'standard' &&
      entry.blendMode !== 'premultiplied' &&
      !entry.softParticles;
    const p = this.prepare(
      entry.blendMode,
      entry.ribbon,
      entry.stretched,
      entry.aligned,
      isLean ? (applyOutputEncoding ? 1 : 2) : 0,
      format,
      depth,
      mrt,
      alphaTransmittance,
      samples,
      Boolean(!entry.ribbon && entry.depthWrite),
    );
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
      if (!isStale() && !p.cache.has(p.key)) p.cache.set(p.key, pipeline);
      return 'compiled';
    } finally {
      if (this.inFlight.get(p.fullKey) === task) this.inFlight.delete(p.fullKey);
    }
  }
  public ensureHalfRes(): HalfResParticles | null {
    return this.frame ? (this.halfRes ??= new HalfResParticles(this.device)) : null;
  }
  public draw(
    pass: GpuRenderPassEncoderLike,
    cmd: DrawInstancedBillboardsCommand | DrawRibbonsCommand,
  ) {
    if (isBillboardCmd(cmd) && cmd.batch.halfRes && this.frame) {
      this.halfRes ??= new HalfResParticles(this.device);
      if (
        this.halfRes.draw(this.frame, this, cmd, this.format, this.depth, this.mrt, this.samples)
      ) {
        return true;
      }
    }
    return this.drawIntoPass(pass, cmd);
  }
  public drawIntoPass(
    pass: GpuRenderPassEncoderLike,
    cmd: DrawInstancedBillboardsCommand | DrawRibbonsCommand,
    targetOverride?: { format: string; depth: boolean; mrt: boolean; alphaTransmittance: boolean },
  ) {
    const { batch } = cmd;
    const ribbon = 'vertices' in batch;
    const n = ribbon ? batch.vertexCount : batch.instanceCount;
    const stream = ribbon ? batch.vertices : batch.instanceData;
    const count = n * (ribbon ? RIBBON_VERTEX_FLOATS : BILLBOARD_INSTANCE_FLOATS);
    if (!Number.isInteger(n) || n < (ribbon ? 3 : 1) || count > stream.length) return false;
    const velocity =
      !ribbon && batch.velocityData && batch.velocityData.length >= n * 3
        ? batch.velocityData
        : null;
    const aligned = !ribbon && Boolean(batch.surfaceAligned) && !!velocity;
    const copy =
      cmd.sceneDepthCopy && this.store.framebuffers.get(cmd.sceneDepthCopy.id)?.depthView;
    const useSoftDepth = Boolean(copy && (batch.softFadeDistance ?? 0) > 0.001);
    const isLeanStandard =
      !ribbon &&
      (batch.shadingMode ?? 'standard') === 'standard' &&
      batch.blendMode !== 'premultiplied' &&
      !useSoftDepth;
    const lean: 0 | 1 | 2 = isLeanStandard ? (cmd.applyOutputEncoding ? 1 : 2) : 0;
    const fmt = targetOverride ? targetOverride.format : this.format;
    const hasDepth = targetOverride ? targetOverride.depth : this.depth;
    const hasMrt = targetOverride ? targetOverride.mrt : this.mrt;
    const alphaTrans = targetOverride ? targetOverride.alphaTransmittance : false;
    const samples: 1 | 4 = targetOverride ? 1 : this.samples;
    const pipeline = this.resolve(
      batch.blendMode,
      ribbon,
      !!velocity,
      aligned,
      lean,
      fmt,
      hasDepth,
      hasMrt,
      alphaTrans,
      samples,
      Boolean(!ribbon && batch.depthWrite),
    );
    const texture = ribbon
      ? null
      : ((batch.texture && this.store.textures.get(batch.texture.id)) ??
        (this.white ??= new MeshTexture(this.device, {
          id: 'ure.white-sprite',
          width: 1,
          height: 1,
          data: new Uint8Array([255, 255, 255, 255]),
        })));
    let depth: GpuTextureViewLike | null = null;
    if (lean === 0) {
      if (!copy && !this.dummyView) {
        this.dummy = this.device.createTexture({
          size: { width: 1, height: 1 },
          format: 'depth24plus',
          usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING,
        });
        this.dummyView = this.dummy.createView();
      }
      depth = copy ?? this.dummyView ?? null;
      if (!depth) return false;
    }
    let slot = this.slots[this.cursor];
    let instances = slot?.instances;
    if (!instances || instances.size < count * 4) {
      instances?.destroy();
      instances = this.device.createBuffer({
        size: Math.max(count * 4, (instances?.size ?? 0) * 2),
        usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.VERTEX,
      });
    }
    if (!slot || slot.pipeline !== pipeline || slot.texture !== texture || slot.depth !== depth) {
      const uniform =
        slot?.uniform ??
        this.device.createBuffer({
          size: this.data.byteLength,
          usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.UNIFORM,
        });
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          ...(texture
            ? [
                { binding: 1, resource: texture.view },
                { binding: 2, resource: texture.sampler },
              ]
            : []),
          ...(depth ? [{ binding: 3, resource: depth }] : []),
        ],
      });
      slot = { velocity: slot?.velocity, uniform, instances, pipeline, texture, depth, group };
      this.slots[this.cursor] = slot;
    }
    slot.instances = instances;
    this.cursor++;
    const d = ribbon ? this.ribbonData : this.data;
    const upload = ribbon
      ? packRibbonUniforms(d, cmd as DrawRibbonsCommand, Boolean(copy))
      : packBillboardUniforms(d, cmd as DrawInstancedBillboardsCommand, Boolean(copy));
    this.device.queue.writeBuffer(slot.uniform, 0, d, 0, upload);
    this.device.queue.writeBuffer(instances, 0, stream, 0, count);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, slot.group);
    pass.setVertexBuffer(0, instances);
    if (velocity) {
      if (!slot.velocity || slot.velocity.size < n * 12) {
        const size = Math.max(n * 12, (slot.velocity?.size ?? 0) * 2);
        slot.velocity?.destroy();
        slot.velocity = this.device.createBuffer({
          size,
          usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.VERTEX,
        });
      }
      this.device.queue.writeBuffer(slot.velocity, 0, velocity, 0, n * 3);
      pass.setVertexBuffer(1, slot.velocity);
    }
    if (ribbon) pass.draw(n);
    else pass.draw(6, n);
    return true;
  }
  public dispose() {
    for (const s of this.slots) {
      s.velocity?.destroy();
      s.instances.destroy();
      s.uniform.destroy();
    }
    this.halfRes?.dispose();
    this.dummy?.destroy();
    this.white?.texture.destroy();
  }
}
