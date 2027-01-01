import {
  MAX_GRASS_INTERACTORS,
  type DrawInstancedGrassCommand,
  type MeshHandle,
  type RenderPipelineState,
} from '@ure/renderer-core';
import type { ForwardLights } from './forward-lights';
import {
  GPU_BUFFER_USAGE,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuTextureViewLike,
} from './gpu-types';
import type { MeshPipelines, Pipeline } from './mesh-pipeline';
import type { MeshTexture } from './mesh-texture';
import {
  CLIP_FULL_MESH_FLOATS,
  OVERLAY_FLOATS,
  packSceneUniforms,
  TERRAIN_FLOATS,
} from './mesh-uniforms';
import { color, put } from './uniform-helpers';
import type { VertexStreams } from './vertex-streams';
import type { WebGpuResourceStore } from './webgpu-resources';
import { packOverlay } from './world-overlay';

interface Slot {
  buffer: GpuBufferLike;
  motion: GpuBufferLike;
  pipeline: Pipeline;
  shadow: GpuTextureViewLike;
  overlay: MeshTexture;
  probes: GpuTextureViewLike;
  group: object;
}
const state: RenderPipelineState = {
  depthTest: true,
  depthWrite: true,
  depthCompare: 'less',
  blend: false,
  cullMode: 'none',
};

function packMotion(d: Float32Array, { batch, environment }: DrawInstancedGrassCommand) {
  const { wind } = environment;
  const { direction: v } = wind;
  put(d, 0, v.x, v.y, v.z, batch.windStrength ?? 1);
  put(d, 4, wind.enabled ? wind.speed : 0, wind.gustStrength, wind.gustFrequency, wind.time);
  d.fill(0, 8);
  if (wind.enabled)
    for (let i = 0; i < 2; i++) {
      const p = wind.impulses[i];
      if (!p) continue;
      put(d, 8 + i * 4, p.x, p.y, p.z, p.radius);
      d[16 + i * 2] = p.strength;
      d[17 + i * 2] = p.progress;
    }
  const count = Math.min(batch.interactors?.length ?? 0, MAX_GRASS_INTERACTORS);
  d[20] = count;
  for (let i = 0; i < count; i++) {
    const p = batch.interactors?.[i];
    if (p) put(d, 24 + i * 4, p.x, p.y, p.z, p.radius);
  }
}

export class GrassPass {
  private readonly slots: Slot[] = [];
  private cursor = 0;
  private readonly data = new Float32Array(OVERLAY_FLOATS);
  private readonly motion = new Float32Array(24 + MAX_GRASS_INTERACTORS * 4);
  public constructor(
    private readonly device: GpuDeviceLike,
    private readonly store: WebGpuResourceStore,
    private readonly streams: VertexStreams,
    private readonly pipelines: MeshPipelines,
    private readonly lights: ForwardLights,
    private readonly white: MeshTexture,
    private readonly emptyDepth: GpuTextureViewLike,
  ) {}
  public begin() {
    this.cursor = 0;
  }
  public prewarm(
    mesh: MeshHandle,
    format: string,
    depth: boolean,
    mrt: boolean,
    samples: 1 | 4,
    isStale: () => boolean,
  ): Promise<'cached' | 'compiled'> {
    const layout = this.store.meshes.get(mesh.id)?.primitives[0]?.layout;
    if (!layout) return Promise.resolve('cached');
    return this.pipelines.resolveAsync(
      layout.grass,
      format,
      depth,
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
  private uniform(size: number) {
    return this.device.createBuffer({
      size,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }
  public draw(
    pass: GpuRenderPassEncoderLike,
    cmd: DrawInstancedGrassCommand,
    format: string,
    depth: boolean,
    mrt: boolean,
    samples: 1 | 4 = 1,
  ) {
    const { batch, environment: env } = cmd;
    const layout = this.store.meshes.get(batch.bladeMesh.id)?.primitives[0]?.layout;
    if (!layout || batch.instanceCount <= 0) return false;
    const pipeline = this.pipelines.resolve(
      layout.grass,
      format,
      depth,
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
    const map =
      env.shadows.enabled && cmd.shadowMap && cmd.lightViewProjection
        ? this.store.shadowMaps.get(cmd.shadowMap.id)
        : undefined;
    const shadow = map?.view ?? this.emptyDepth;
    const ov = env.worldOverlay;
    const mask = ov.enabled && ov.texture ? this.store.textures.get(ov.texture.id) : undefined;
    const overlay = mask ?? this.white;
    const probes = this.lights.probeView ?? this.white.view;
    let slot = this.slots[this.cursor];
    if (
      !slot ||
      slot.pipeline !== pipeline ||
      slot.overlay !== overlay ||
      slot.probes !== probes ||
      slot.shadow !== shadow
    ) {
      const buffer = slot?.buffer ?? this.uniform(CLIP_FULL_MESH_FLOATS * 4);
      const motion = slot?.motion ?? this.uniform(this.motion.byteLength);
      const group = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 9, resource: { buffer: this.lights.buffer } },
          { binding: 10, resource: shadow },
          { binding: 14, resource: overlay.view },
          { binding: 15, resource: overlay.sampler },
          { binding: 16, resource: probes },
          { binding: 27, resource: { buffer: motion } },
        ],
      });
      slot = { buffer, motion, group, shadow, overlay, probes, pipeline };
      this.slots[this.cursor] = slot;
    }
    this.cursor++;
    const d = this.data;
    packSceneUniforms(d, cmd, !!map);
    color(d, 64, batch.baseColor, batch.roughness ?? 0.48);
    color(d, 68, batch.tipColor, batch.subsurfaceStrength ?? 1.25);
    if (batch.subsurfaceColor) color(d, 72, batch.subsurfaceColor, 0);
    else put(d, 72, 0.72, 0.96, 0.24, 0);
    d[55] = Number(!!mask);
    if (mask) packOverlay(d, TERRAIN_FLOATS, ov, true);
    packMotion(this.motion, cmd);
    this.device.queue.writeBuffer(slot.buffer, 0, d);
    this.device.queue.writeBuffer(slot.motion, 0, this.motion);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, slot.group);
    this.streams.bindInstances(pass, batch);
    return this.store.drawPrimitive(pass, batch.bladeMesh.id, 0, batch.instanceCount, 2);
  }
  public dispose() {
    for (const slot of this.slots) {
      slot.buffer.destroy();
      slot.motion.destroy();
    }
    this.slots.length = 0;
  }
}
