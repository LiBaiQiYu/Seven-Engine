import type { PassTimer } from './pass-timer';
import type { VertexStreams } from './vertex-streams';
import { packFoliageWind, WIND_FLOATS } from './foliage-wind';
import { MeshTexture } from './mesh-texture';
import type {
  DrawInstancedShadowCommand,
  DrawShadowCasterCommand,
  ShadowMapHandle,
  ShadowViewportRect,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  type GpuDeviceLike,
  type GpuBufferLike,
  type GpuCommandEncoderLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
} from './gpu-types';
import type { Pipeline } from './mesh-pipeline';
import type { WebGpuResourceStore } from './webgpu-resources';

interface GroupEntry {
  group: object;
  view: object | null;
}

interface Slot {
  buffer: GpuBufferLike;
  maskBuffer: GpuBufferLike | null;
  groups: Map<Pipeline, GroupEntry>;
}

export class ShadowPass {
  private readonly variants: Map<string, Pipeline>[] = [];
  private readonly slots: Slot[] = [];
  private readonly withWind = new Float32Array(36 + WIND_FLOATS);
  private readonly scratch = this.withWind.subarray(0, -WIND_FLOATS);
  private readonly maskScratch = new Float32Array(8);
  private fallback: MeshTexture | null = null;
  private cursor = 0;
  private encoder: GpuCommandEncoderLike | null = null;
  private pass: GpuRenderPassEncoderLike | null = null;
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly shader: GpuShaderModuleLike,
    private readonly store: WebGpuResourceStore,
    private readonly streams: VertexStreams,
    private readonly timer: PassTimer | null = null,
  ) {}
  private fallbackWhite(): MeshTexture {
    return (this.fallback ??= new MeshTexture(this.device, {
      id: 'ure.shadow-white',
      width: 1,
      height: 1,
      data: new Uint8Array([255, 255, 255, 255]),
    }));
  }
  public begin(map: ShadowMapHandle, rect?: ShadowViewportRect) {
    const view = this.store.shadowMaps.get(map.id)?.view;
    if (!view) return;
    this.cursor = 0;
    const raw = this.device.createCommandEncoder({ label: 'ure.shadow-pass' });
    this.encoder = this.timer?.wrap('shadow-pass', raw) ?? raw;
    this.pass = this.encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view,
        depthClearValue: 1,
        depthLoadOp: rect?.clear === false ? 'load' : 'clear',
        depthStoreOp: 'store',
      },
    });
    if (rect) this.pass.setViewport?.(rect.x, rect.y, rect.width, rect.height, 0, 1);
  }
  public draw(command: DrawShadowCasterCommand | DrawInstancedShadowCommand): boolean {
    const pass = this.pass;
    if (!pass) return false;
    const batch = 'batch' in command ? command.batch : null;
    if (batch && batch.instanceCount <= 0) return false;
    const source = 'batch' in command ? command.batch : command;
    const mesh = source.mesh,
      primitiveIndex = source.primitiveIndex ?? 0;
    const pose = 'jointMatrices' in command ? command.jointMatrices : null;
    const primitive = this.store.meshes.get(mesh.id)?.primitives[primitiveIndex];
    if (!primitive?.layout) return false;
    const skin = pose && pose.length >= 16 ? primitive.skinBuffer : null;
    const layout = batch
      ? primitive.layout.instanced
      : skin
        ? primitive.layout.skinned
        : primitive.layout.static;
    const mat = source.material;
    const dissolve = mat?.dissolve;
    const cut = Boolean(dissolve && dissolve.progress > 0.001);
    const mask = Boolean(mat && mat.alphaMode === 'mask' && mat.alphaCutoff > 0);
    const foliage = packFoliageWind(this.withWind, command.environment?.wind, mat?.foliageWind);
    const doubleSided = mat?.cullMode === 'none';
    // Separate raster state and shader variants even when meshes share a vertex layout.
    const variant = (mask ? 8 : 0) | (foliage ? 4 : 0) | (cut ? 2 : 0) | (doubleSided ? 1 : 0);
    const cache = (this.variants[variant] ??= new Map<string, Pipeline>());
    let pipeline = cache.get(layout.key);
    if (!pipeline) {
      const fragEntry = mask ? 'fs_shadow_mask' : cut ? 'fs_shadow_dissolve' : null;
      pipeline = this.device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: this.shader,
          entryPoint: mask ? `${layout.shadow}_mask` : layout.shadow,
          buffers: layout.buffers,
          ...(foliage ? { constants: { foliageEnabled: 1 } } : {}),
        },
        ...(fragEntry
          ? { fragment: { module: this.shader, entryPoint: fragEntry, targets: [] } }
          : {}),
        primitive: { ...layout.raster, cullMode: doubleSided ? 'none' : 'back' },
        depthStencil: {
          format: 'depth24plus',
          depthWriteEnabled: true,
          depthCompare: 'less',
          ...(layout.raster.topology === 'triangle-list'
            ? { depthBias: 2, depthBiasSlopeScale: 1.5 }
            : {}),
        },
      });
      cache.set(layout.key, pipeline);
    }
    let slot = this.slots[this.cursor];
    if (!slot) {
      slot = {
        buffer: this.device.createBuffer({
          size: this.withWind.byteLength,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        }),
        maskBuffer: null,
        groups: new Map(),
      };
      this.slots.push(slot);
    }
    this.cursor++;
    if (mask && !slot.maskBuffer) {
      slot.maskBuffer = this.device.createBuffer({
        size: this.maskScratch.byteLength,
        usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
      });
    }
    const baseTex = mask
      ? ((mat?.baseColorTexture ? this.store.textures.get(mat.baseColorTexture.id) : null) ??
        this.fallbackWhite())
      : null;
    const boundView = baseTex?.view ?? null;
    let entry = slot.groups.get(pipeline);
    if (!entry || entry.view !== boundView) {
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries:
          baseTex && slot.maskBuffer
            ? [
                { binding: 0, resource: { buffer: slot.buffer } },
                { binding: 1, resource: baseTex.view },
                { binding: 2, resource: baseTex.sampler },
                { binding: 3, resource: { buffer: slot.maskBuffer } },
              ]
            : [{ binding: 0, resource: { buffer: slot.buffer } }],
      });
      entry = { group, view: boundView };
      slot.groups.set(pipeline, entry);
    }
    this.scratch.set(command.lightViewProjection.elements);
    if ('modelMatrix' in command) this.scratch.set(command.modelMatrix.elements, 16);
    if (cut && dissolve) {
      this.scratch[32] = dissolve.progress;
      this.scratch[33] = dissolve.noiseScale;
    } else if (mask) {
      this.scratch[32] = 0;
    }
    if (mask && mat && slot.maskBuffer) {
      this.maskScratch[0] = mat.uvScale[0];
      this.maskScratch[1] = mat.uvScale[1];
      this.maskScratch[2] = mat.uvOffset[0];
      this.maskScratch[3] = mat.uvOffset[1];
      this.maskScratch[4] = mat.alphaCutoff;
      this.maskScratch[5] = mat.baseColor.a;
      this.device.queue.writeBuffer(slot.maskBuffer, 0, this.maskScratch, 0, 8);
    }
    if (foliage)
      this.device.queue.writeBuffer(slot.buffer, 0, this.withWind, 0, this.withWind.length);
    else this.device.queue.writeBuffer(slot.buffer, 0, this.scratch, 0, cut || mask ? 36 : 32);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, entry.group);
    if (batch) this.streams.bindInstances(pass, batch);
    else if (skin && pose) this.streams.bindSkin(pass, pipeline, skin, pose);
    return this.store.drawPrimitive(
      pass,
      mesh.id,
      primitiveIndex,
      batch?.instanceCount ?? 1,
      batch || skin ? 2 : 1,
    );
  }
  public end() {
    if (!this.encoder || !this.pass) return;
    this.pass.end();
    this.device.queue.submit([this.encoder.finish()]);
    this.pass = null;
    this.encoder = null;
  }
  public dispose() {
    for (const slot of this.slots) {
      slot.buffer.destroy();
      slot.maskBuffer?.destroy();
    }
    this.slots.length = 0;
    this.variants.length = 0;
    this.fallback?.texture.destroy();
    this.fallback = null;
  }
}
