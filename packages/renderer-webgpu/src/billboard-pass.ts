import { color, put } from './uniform-helpers';
import { WGSL_RIBBON } from './wgsl-ribbon';
import {
  RIBBON_VERTEX_FLOATS,
  type DrawRibbonsCommand,
  BILLBOARD_INSTANCE_FLOATS,
  type DrawInstancedBillboardsCommand,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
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
const modes = { standard: 0, fire: 1, smoke: 2, spark: 3, frost: 4, electric: 5 } as const;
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
  private readonly data = new Float32Array(56);
  private readonly ribbonData = new Float32Array(32);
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
  ) {
    const key =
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
    const found = cache.get(key);
    if (found) return found;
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
    const pipeline = this.device.createRenderPipeline({
      layout: 'auto',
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
            stepMode: ribbon ? 'vertex' : 'instance',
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
      primitive: { topology: 'triangle-list' },
      ...(depth
        ? {
            depthStencil: {
              format: 'depth24plus',
              depthCompare: 'less' as const,
              depthWriteEnabled: false,
            },
          }
        : {}),
      ...(samples > 1 ? { multisample: { count: samples } } : {}),
    });
    cache.set(key, pipeline);
    return pipeline;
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
    const { batch, camera, environment } = cmd;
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
    let upload = ribbon ? 32 : 36;
    const d = ribbon ? this.ribbonData : this.data,
      v = camera.viewMatrix.elements,
      post = environment.postProcess;
    d.set(camera.viewProjectionMatrix.elements);
    if (ribbon) {
      d[16] = camera.worldPosition.x;
      d[17] = camera.worldPosition.y;
      d[18] = camera.worldPosition.z;
      d[19] = batch.coreSharpness ?? 5.5;
      d[20] = batch.coreIntensity ?? 3.2;
      d[21] = batch.time ?? 0;
      d[22] = Number(batch.blendMode === 'premultiplied');
      d[23] = 0;
    } else {
      for (let i = 0; i < 3; i++) {
        d[16 + i] = v[i * 4] ?? 0;
        d[20 + i] = v[i * 4 + 1] ?? 0;
      }
      d[19] = Math.max(batch.tilesX ?? 1, 1);
      d[23] = Math.max(batch.tilesY ?? 1, 1);
      const mode = modes[batch.shadingMode ?? 'standard'];
      put(
        d,
        32,
        mode,
        batch.time ?? 0,
        Number(batch.blendMode === 'premultiplied'),
        batch.stretchFactor ?? 0.18,
      );
      if (mode === 1 || mode === 2 || mode === 4) {
        const { sun, ambient } = environment;
        const scale = sun.intensity * 0.55;
        put(d, 36, v[2] ?? 0, v[6] ?? 0, v[10] ?? 0, 0);
        put(d, 40, sun.direction.x, sun.direction.y, sun.direction.z, 0);
        put(d, 44, sun.color.r * scale, sun.color.g * scale, sun.color.b * scale, 0);
        color(d, 48, ambient.skyColor, 0);
        color(d, 52, ambient.groundColor, 0);
        upload = 56;
      }
    }
    d[24] = camera.near;
    d[25] = camera.far;
    d[26] = Math.abs((camera.projectionMatrix.elements[15] ?? 0) - 1) < 1e-4 ? 1 : 0;
    d[27] = copy ? (batch.softFadeDistance ?? 0) : 0;
    d[28] = !cmd.applyOutputEncoding
      ? -1
      : post.toneMapping === 'aces'
        ? 2
        : post.toneMapping === 'reinhard'
          ? 1
          : 0;
    d[29] = post.exposure;
    d[30] = post.gamma;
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
    for (const slot of this.slots) {
      slot.velocity?.destroy();
      slot.instances.destroy();
      slot.uniform.destroy();
    }
    this.halfRes?.dispose();
    this.dummy?.destroy();
    this.white?.texture.destroy();
  }
}
