import {
  GRASS_INSTANCE_FLOATS,
  type GrassBatch,
  MAX_GPU_SKIN_JOINTS,
  MESH_INSTANCE_FLOATS,
  type InstancedMeshBatch,
} from '@ure/renderer-core';
import {
  GPU_BUFFER_USAGE,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuTextureViewLike,
} from './gpu-types';
import type { WebGpuPipelineLayouts } from './mesh-layouts';
import type { Pipeline } from './mesh-pipeline';

interface InstanceSlot {
  grass: boolean;
  buffer: GpuBufferLike;
  data: Float32Array;
  version: number | undefined;
  count: number;
  id: string;
  frame: number;
  emissiveBuffer: GpuBufferLike | null;
  emissiveData: Float32Array | null;
  emissiveVersion: number | undefined;
  emissiveCount: number;
  animBuffer: GpuBufferLike | null;
  animData: Float32Array | null;
  animVersion: number | undefined;
  animCount: number;
}
interface PaletteSlot {
  buffer: GpuBufferLike;
  sharedGroup: object | null;
  groups: Map<Pipeline, object>;
  frame: number;
  source: Float32Array | null;
  count: number;
}

/** A frame starts with its first shadow or color draw and ends after main submission. */
export class VertexStreams {
  private frame = 0;
  private paletteCount = 0;
  private readonly zeroTail = new Float32Array(MAX_GPU_SKIN_JOINTS * 16);
  private readonly palettes: PaletteSlot[] = [];
  private readonly byPose = new WeakMap<Float32Array, PaletteSlot>();
  private readonly vatSharedGroups = new WeakMap<GpuTextureViewLike, object>();
  private readonly vatGroups = new WeakMap<GpuTextureViewLike, Map<Pipeline, object>>();
  private readonly grass = new Map<string, InstanceSlot>();
  private readonly instances = new Map<string, InstanceSlot>();
  private readonly batches: InstanceSlot[] = [];
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly layouts: WebGpuPipelineLayouts | null = null,
  ) {}

  public bindInstances(
    pass: GpuRenderPassEncoderLike,
    batch: InstancedMeshBatch | GrassBatch,
    bindEmissive = false,
  ) {
    const { id, instanceCount: count, instanceData: data } = batch;
    const grass = 'bladeMesh' in batch;
    const version = grass ? (batch.instanceVersion ?? 0) : batch.version;
    const cache = grass ? this.grass : this.instances;
    const floats = count * (grass ? GRASS_INSTANCE_FLOATS : MESH_INSTANCE_FLOATS);
    if (!Number.isSafeInteger(count) || count <= 0 || floats > data.length)
      throw new RangeError('Invalid instance count or transform buffer');
    let slot = cache.get(id);
    if (slot && slot.frame === this.frame) {
      if (slot.data !== data || slot.version !== version || slot.count !== count)
        throw new Error('Instance batch changed during frame: ' + id);
    } else {
      if (!slot) {
        slot = {
          grass,
          id,
          buffer: this.createInstances(floats * 4),
          data,
          version,
          count: 0,
          frame: -1,
          emissiveBuffer: null,
          emissiveData: null,
          emissiveVersion: undefined,
          emissiveCount: 0,
          animBuffer: null,
          animData: null,
          animVersion: undefined,
          animCount: 0,
        };
        this.batches.push(slot);
        cache.set(id, slot);
      }
      if (slot.buffer.size < floats * 4) {
        slot.buffer.destroy();
        slot.buffer = this.createInstances(floats * 4);
        slot.count = 0;
      }
      if (
        version === undefined ||
        slot.version !== version ||
        slot.data !== data ||
        count > slot.count
      ) {
        this.device.queue.writeBuffer(slot.buffer, 0, data, 0, floats);
      }
      slot.version = version;
      slot.data = data;
      slot.count = count;
      slot.frame = this.frame;
    }
    pass.setVertexBuffer(1, slot.buffer);
    if (bindEmissive && !grass && batch.emissiveData) {
      const emFloats = count * 4;
      if (batch.emissiveData.length >= emFloats) {
        if (!slot.emissiveBuffer || slot.emissiveBuffer.size < emFloats * 4) {
          slot.emissiveBuffer?.destroy();
          slot.emissiveBuffer = this.device.createBuffer({
            label: 'ure.instances.emissive',
            size: emFloats * 4,
            usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.VERTEX,
          });
          slot.emissiveCount = 0;
        }
        if (
          version === undefined ||
          slot.emissiveVersion !== version ||
          slot.emissiveData !== batch.emissiveData ||
          count > slot.emissiveCount
        ) {
          this.device.queue.writeBuffer(slot.emissiveBuffer, 0, batch.emissiveData, 0, emFloats);
          slot.emissiveVersion = version;
          slot.emissiveData = batch.emissiveData;
          slot.emissiveCount = count;
        }
        pass.setVertexBuffer(2, slot.emissiveBuffer);
      }
    }
  }

  public bindVatInstances(
    pass: GpuRenderPassEncoderLike,
    pipeline: Pipeline,
    batch: InstancedMeshBatch,
    skinBuffer: GpuBufferLike,
    vatView: GpuTextureViewLike,
  ): void {
    this.bindInstances(pass, batch, false);
    const slot = this.instances.get(batch.id);
    const animData = batch.animData;
    const animFloats = batch.instanceCount * 4;
    if (slot && animData && animData.length >= animFloats) {
      if (!slot.animBuffer || slot.animBuffer.size < animFloats * 4) {
        slot.animBuffer?.destroy();
        slot.animBuffer = this.device.createBuffer({
          label: 'ure.instances.anim',
          size: animFloats * 4,
          usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.VERTEX,
        });
        slot.animCount = 0;
      }
      if (
        batch.version === undefined ||
        slot.animVersion !== batch.version ||
        slot.animData !== animData ||
        batch.instanceCount > slot.animCount
      ) {
        this.device.queue.writeBuffer(slot.animBuffer, 0, animData, 0, animFloats);
        slot.animVersion = batch.version;
        slot.animData = animData;
        slot.animCount = batch.instanceCount;
      }
      pass.setVertexBuffer(2, skinBuffer);
      pass.setVertexBuffer(3, slot.animBuffer);
    }
    let group: object | undefined;
    if (this.layouts?.supported && this.layouts.vatBgl) {
      group = this.vatSharedGroups.get(vatView);
      if (!group) {
        group = this.device.createBindGroup({
          layout: this.layouts.vatBgl,
          entries: [{ binding: 1, resource: vatView }],
        });
        this.vatSharedGroups.set(vatView, group);
      }
    } else {
      let byPipe = this.vatGroups.get(vatView);
      if (!byPipe) {
        byPipe = new Map();
        this.vatGroups.set(vatView, byPipe);
      }
      group = byPipe.get(pipeline);
      if (!group) {
        group = this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(1),
          entries: [{ binding: 1, resource: vatView }],
        });
        byPipe.set(pipeline, group);
      }
    }
    pass.setBindGroup(1, group);
  }

  private createInstances(size: number) {
    return this.device.createBuffer({
      label: 'ure.instances',
      size,
      usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.VERTEX,
    });
  }

  public bindSkin(
    pass: GpuRenderPassEncoderLike,
    pipeline: Pipeline,
    vertices: GpuBufferLike,
    pose: Float32Array,
  ) {
    let slot = this.byPose.get(pose);
    if (!slot || slot.frame !== this.frame || slot.source !== pose) {
      slot = this.palettes[this.paletteCount++];
      if (!slot) {
        const buffer = this.device.createBuffer({
          label: 'ure.joints',
          size: MAX_GPU_SKIN_JOINTS * 64,
          usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.UNIFORM,
        });
        slot = {
          buffer,
          sharedGroup: null,
          groups: new Map(),
          frame: this.frame,
          source: pose,
          count: 0,
        };
        this.palettes.push(slot);
      }
      slot.frame = this.frame;
      slot.source = pose;
      this.byPose.set(pose, slot);
      const count = Math.min(MAX_GPU_SKIN_JOINTS, Math.floor(pose.length / 16));
      this.device.queue.writeBuffer(slot.buffer, 0, pose, 0, count * 16);
      // A smaller rig can reuse a slot previously occupied by a larger skeleton.
      if (slot.count > count)
        this.device.queue.writeBuffer(
          slot.buffer,
          count * 64,
          this.zeroTail,
          0,
          (slot.count - count) * 16,
        );
      slot.count = count;
    }
    let group: object | undefined;
    if (this.layouts?.supported && this.layouts.skinBgl) {
      group = slot.sharedGroup ?? undefined;
      if (!group) {
        group = this.device.createBindGroup({
          layout: this.layouts.skinBgl,
          entries: [{ binding: 0, resource: { buffer: slot.buffer } }],
        });
        slot.sharedGroup = group;
      }
    } else {
      group = slot.groups.get(pipeline);
      if (!group) {
        group = this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(1),
          entries: [{ binding: 0, resource: { buffer: slot.buffer } }],
        });
        slot.groups.set(pipeline, group);
      }
    }
    pass.setVertexBuffer(1, vertices);
    pass.setBindGroup(1, group);
  }

  public endFrame() {
    for (let i = this.batches.length - 1; i >= 0; i--) {
      const slot = this.batches[i];
      if (!slot || slot.frame === this.frame) continue;
      (slot.grass ? this.grass : this.instances).delete(slot.id);
      slot.buffer.destroy();
      slot.emissiveBuffer?.destroy();
      slot.animBuffer?.destroy();
      const last = this.batches.pop();
      if (last && last !== slot) this.batches[i] = last;
    }
    for (let i = 0; i < this.paletteCount; i++) {
      const slot = this.palettes[i];
      if (slot) slot.source = null;
    }
    this.paletteCount = 0;
    this.frame++;
  }

  public dispose() {
    for (const slot of this.batches) {
      slot.buffer.destroy();
      slot.emissiveBuffer?.destroy();
      slot.animBuffer?.destroy();
    }
    for (const slot of this.palettes) slot.buffer.destroy();
    this.instances.clear();
    this.grass.clear();
    this.batches.length = this.palettes.length = 0;
  }
}
