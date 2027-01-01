import type {
  DrawPrimitiveCommand,
  WaterMaterialParams,
  RenderPipelineState,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuBufferLike,
  type GpuTextureViewLike,
} from './gpu-types';
import type { ForwardLights } from './forward-lights';
import { MeshPipelines, type Pipeline, type meshLayout } from './mesh-pipeline';
import type { MeshTexture } from './mesh-texture';
import type { WebGpuResourceStore } from './webgpu-resources';
import { WGSL_WATER } from './wgsl-water';
import { packOverlay } from './world-overlay';
import { WaterUniforms } from './water-uniforms';

interface Slot {
  buffer: GpuBufferLike;
  pipeline: Pipeline;
  group: object;
  color: GpuTextureViewLike;
  depth: GpuTextureViewLike;
  shadow: GpuTextureViewLike;
  normal: MeshTexture;
  field: MeshTexture;
  flow: MeshTexture;
  overlay: MeshTexture;
}
export class WaterPass {
  private readonly slots: Slot[] = [];
  private readonly uniforms = new WaterUniforms();
  private readonly pipelines: MeshPipelines;
  private cursor = 0;
  constructor(
    private readonly device: GpuDeviceLike,
    private readonly store: WebGpuResourceStore,
    private readonly white: MeshTexture,
    private readonly emptyDepth: GpuTextureViewLike,
    private readonly sampler: object,
    private readonly lights: ForwardLights,
  ) {
    this.pipelines = new MeshPipelines(
      device,
      device.createShaderModule({ label: 'ure.wgsl.water', code: WGSL_WATER }),
    );
  }
  public begin() {
    this.cursor = 0;
  }
  public prewarm(
    layout: NonNullable<ReturnType<typeof meshLayout>>['static'],
    format: string,
    hasDepth: boolean,
    state: RenderPipelineState,
    mrt: boolean,
    samples: 1 | 4,
    isStale: () => boolean,
  ): Promise<'cached' | 'compiled'> {
    return this.pipelines.resolveAsync(
      layout,
      format,
      hasDepth,
      state,
      false,
      false,
      false,
      false,
      false,
      mrt,
      false,
      samples,
      isStale,
    );
  }
  public draw(
    pass: GpuRenderPassEncoderLike,
    cmd: DrawPrimitiveCommand,
    w: WaterMaterialParams,
    layout: NonNullable<ReturnType<typeof meshLayout>>['static'],
    format: string,
    hasDepth: boolean,
    state: RenderPipelineState,
    mrt: boolean,
    samples: 1 | 4 = 1,
  ) {
    const pipeline = this.pipelines.resolve(
      layout,
      format,
      hasDepth,
      state,
      false,
      false,
      false,
      false,
      false,
      mrt,
      false,
      samples,
    );
    const copy = cmd.sceneColorCopy && this.store.framebuffers.get(cmd.sceneColorCopy.id);
    const color = copy?.colorView ?? this.white.view;
    const depth = (cmd.hasSceneDepthCopy ? copy?.depthView : null) ?? this.emptyDepth;
    const map = cmd.material.normalTexture;
    const normal = (map && this.store.textures.get(map.id)) ?? this.white;
    const field =
      (w.interactionTexture && this.store.textures.get(w.interactionTexture.id)) ?? this.white;
    const flow = (w.flowTexture && this.store.textures.get(w.flowTexture.id)) ?? this.white;
    const shadowRec =
      cmd.shadowMap &&
      (cmd.lightViewProjection || cmd.csm) &&
      cmd.material.receiveShadow &&
      cmd.environment.shadows.enabled
        ? this.store.shadowMaps.get(cmd.shadowMap.id)
        : undefined;
    const shadow = shadowRec?.view ?? this.emptyDepth;
    const data = this.uniforms.pack(
      cmd,
      w,
      !!copy,
      depth !== this.emptyDepth,
      normal !== this.white,
      field !== this.white,
      Boolean(shadowRec),
      flow !== this.white,
    );
    const ov = cmd.environment.worldOverlay;
    const overlay =
      (ov.enabled && ov.texture && this.store.textures.get(ov.texture.id)) || this.white;
    packOverlay(data, 176, ov, overlay !== this.white);
    let slot = this.slots[this.cursor];
    if (
      !slot ||
      slot.pipeline !== pipeline ||
      slot.color !== color ||
      slot.depth !== depth ||
      slot.shadow !== shadow ||
      slot.normal !== normal ||
      slot.overlay !== overlay ||
      slot.field !== field ||
      slot.flow !== flow
    ) {
      const buffer =
        slot?.buffer ??
        this.device.createBuffer({
          size: data.byteLength,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        });
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: color },
          { binding: 2, resource: this.sampler },
          { binding: 3, resource: depth },
          { binding: 4, resource: normal.view },
          { binding: 5, resource: normal.sampler },
          { binding: 6, resource: field.view },
          { binding: 7, resource: field.sampler },
          { binding: 9, resource: { buffer: this.lights.buffer } },
          { binding: 10, resource: shadow },
          { binding: 11, resource: flow.view },
          { binding: 12, resource: flow.sampler },
          { binding: 14, resource: overlay.view },
          { binding: 15, resource: overlay.sampler },
        ],
      });
      slot = { buffer, group, pipeline, color, depth, shadow, normal, field, flow, overlay };
      this.slots[this.cursor] = slot;
    }
    this.cursor++;
    this.device.queue.writeBuffer(slot.buffer, 0, data);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, slot.group);
    return this.store.drawPrimitive(pass, cmd.mesh.id, cmd.primitiveIndex ?? 0);
  }
  public dispose() {
    for (const slot of this.slots) slot.buffer.destroy();
    this.slots.length = 0;
  }
}
