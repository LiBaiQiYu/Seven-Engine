import {
  GPU_BUFFER_USAGE,
  type GpuBufferLike,
  type GpuDeviceLike,
  type GpuTextureViewLike,
} from './gpu-types';
import {
  type MeshCubemap,
  type MeshPassSlot,
  type MeshSlotKey,
  buildMeshBindGroupEntries,
  buildMeshBindGroupKey,
  meshSlotMatches,
} from './mesh-cubemap';
import type { BindGroupCache, MeshLayoutFamily, WebGpuPipelineLayouts } from './mesh-layouts';
import type { MeshTexture } from './mesh-texture';
import type { MeshTexture3D } from './texture3d';
import type { Material } from '@ure/renderer-core/material';
import { packClippingPlanes } from '@ure/renderer-core/material';
import { type getFeatherParams, packFeatherUniforms } from '@ure/renderer-core/experimental';
import { packShaderExtUniforms } from './shader-ext-wgsl';
import {
  CLIP_FULL_MESH_FLOATS,
  CLIP_OFFSET_FLOATS,
  EXT_FULL_MESH_FLOATS,
  EXT_OFFSET_FLOATS,
  FEATHER_OFFSET_FLOATS,
  FULL_MESH_FLOATS,
  WIND_OFFSET_FLOATS,
} from './mesh-uniforms';
import { DynamicUniformRing } from './uniform-ring';

export interface MeshBindContext {
  readonly device: GpuDeviceLike;
  readonly layouts: WebGpuPipelineLayouts | null;
  readonly uniformRing: DynamicUniformRing | null;
  readonly bgCache: BindGroupCache;
  readonly slots: MeshPassSlot[];
  readonly zeroClipMeta: Float32Array;
  readonly lightsBuffer: GpuBufferLike;
  readonly depthSampler: object;
  readonly sceneSampler: object;
  readonly ensureFallbackCube: () => MeshCubemap;
  readonly ensureFallbackTex3d: () => MeshTexture3D;
}

export interface MeshBindArgs {
  readonly key: MeshSlotKey;
  readonly cursor: number;
  readonly distortion: boolean;
  readonly lens: boolean;
  readonly terrain: boolean;
  readonly feather: boolean;
  readonly hasClip: boolean;
  readonly uploadData: Float32Array;
  readonly uploadLen: number;
  readonly fullByteLength: number;
  readonly scene: GpuTextureViewLike | null;
  readonly shadow: GpuTextureViewLike;
  readonly localShadow: GpuTextureViewLike;
  readonly base: MeshTexture;
  readonly mr: MeshTexture;
  readonly ao: MeshTexture;
  readonly emission: MeshTexture;
  readonly alpha: MeshTexture;
  readonly normal: MeshTexture | null;
  readonly overlay: MeshTexture | null;
  readonly height: MeshTexture | null;
  readonly probes: GpuTextureViewLike | null;
  readonly envCube: MeshCubemap | null;
  readonly brdf: MeshTexture | null;
  readonly voxelTex: MeshTexture3D | null;
}

export function createMeshUniformRing(
  device: GpuDeviceLike,
  layouts: WebGpuPipelineLayouts | null,
): DynamicUniformRing | null {
  return layouts?.supported
    ? new DynamicUniformRing(device, CLIP_FULL_MESH_FLOATS * 4, 512, 'ure.mesh-uniforms')
    : null;
}

export function bindMeshGroupAndUpload(
  ctx: MeshBindContext,
  args: MeshBindArgs,
  dynOffsets: number[],
): { readonly group: object; readonly useDynOffset: boolean; readonly nextCursor: number } {
  const { device, layouts, uniformRing, bgCache, slots, zeroClipMeta } = ctx;
  const { key, hasClip, uploadData, uploadLen } = args;

  const makeEntries = (buffer: object, bufferBindingSize?: number) => {
    const boundVoxel = args.voxelTex ?? ctx.ensureFallbackTex3d();
    const boundCube = args.envCube ?? ctx.ensureFallbackCube();
    return buildMeshBindGroupEntries({
      buffer,
      bufferBindingSize,
      distortion: args.distortion,
      lens: args.lens,
      terrain: args.terrain,
      feather: args.feather,
      depthSampler: ctx.depthSampler,
      sceneSampler: ctx.sceneSampler,
      scene: args.scene,
      shadow: args.shadow,
      localShadow: args.localShadow,
      base: args.base,
      mr: args.mr,
      ao: args.ao,
      emission: args.emission,
      alpha: args.alpha,
      normal: args.normal,
      overlay: args.overlay,
      height: args.height,
      probes: args.probes,
      lightsBuffer: ctx.lightsBuffer,
      cube: boundCube,
      brdfView: (args.brdf ?? args.base).view,
      voxelTex: boundVoxel,
    });
  };

  if (uniformRing && layouts?.supported) {
    const alloc = uniformRing.allocate();
    if (alloc.grew) bgCache.clear();
    const family: MeshLayoutFamily = args.feather
      ? 'feather'
      : args.distortion
        ? 'distortion'
        : args.lens
          ? 'lens'
          : args.terrain
            ? 'terrain'
            : args.normal
              ? 'pbr-normal'
              : 'pbr';
    const bgl = layouts.getMeshGroup0Layout(family);
    const cacheKey = buildMeshBindGroupKey(
      (o) => bgCache.idOf(o),
      family,
      alloc.buffer,
      ctx.lightsBuffer,
      key,
    );
    const group = bgCache.getOrCreate(cacheKey, () =>
      device.createBindGroup({
        layout: bgl ?? key.pipeline.getBindGroupLayout(0),
        entries: makeEntries(alloc.buffer, uniformRing.bindingSizeBytes),
      }),
    );
    if (!hasClip && uniformRing.hasClip(alloc.slotIndex)) {
      device.queue.writeBuffer(
        alloc.buffer,
        alloc.offset + CLIP_OFFSET_FLOATS * 4,
        zeroClipMeta,
        0,
        4,
      );
    }
    uniformRing.setClip(alloc.slotIndex, hasClip);
    device.queue.writeBuffer(alloc.buffer, alloc.offset, uploadData, 0, uploadLen);
    dynOffsets[0] = alloc.offset;
    return { group, useDynOffset: true, nextCursor: args.cursor };
  }

  let slot = slots[args.cursor];
  if (!slot || !meshSlotMatches(slot, key)) {
    const buffer =
      slot?.buffer ??
      device.createBuffer({
        size: args.fullByteLength,
        usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
      });
    const group = device.createBindGroup({
      layout: key.pipeline.getBindGroupLayout(0),
      entries: makeEntries(buffer),
    });
    slot = { ...key, buffer, group, hasClip: false };
    slots[args.cursor] = slot;
  }
  if (!hasClip && slot.hasClip) {
    device.queue.writeBuffer(slot.buffer, CLIP_OFFSET_FLOATS * 4, zeroClipMeta, 0, 4);
  }
  slot.hasClip = hasClip;
  device.queue.writeBuffer(slot.buffer, 0, uploadData, 0, uploadLen);
  return { group: slot.group, useDynOffset: false, nextCursor: args.cursor + 1 };
}

/** Pack optional feather, shader-extension, and clipping-plane tails and select the upload buffer slice. */
export function resolveMeshUniformUpload(
  material: Material,
  featherParams: ReturnType<typeof getFeatherParams>,
  foliage: boolean,
  count: number,
  scratch: Float32Array,
  legacyWithWind: Float32Array,
  withWind: Float32Array,
): { readonly hasClip: boolean; readonly uploadLen: number; readonly uploadData: Float32Array } {
  const hasClip = Boolean(material.clippingPlanes && material.clippingPlanes.length > 0);
  if (hasClip || material.shaderExtension || featherParams) {
    if (!foliage) {
      for (let i = WIND_OFFSET_FLOATS; i < FEATHER_OFFSET_FLOATS; i++) withWind[i] = 0;
    }
    if (featherParams) packFeatherUniforms(withWind, FEATHER_OFFSET_FLOATS, featherParams);
    if (hasClip || material.shaderExtension) {
      packShaderExtUniforms(withWind, EXT_OFFSET_FLOATS, material.shaderExtension);
    }
    if (hasClip) packClippingPlanes(withWind, CLIP_OFFSET_FLOATS, material.clippingPlanes);
  }
  const uploadLen = hasClip
    ? CLIP_FULL_MESH_FLOATS
    : material.shaderExtension
      ? EXT_FULL_MESH_FLOATS
      : featherParams
        ? FULL_MESH_FLOATS
        : foliage
          ? FEATHER_OFFSET_FLOATS
          : count;
  const uploadData =
    hasClip || material.shaderExtension || featherParams
      ? withWind
      : foliage
        ? legacyWithWind
        : scratch;
  return { hasClip, uploadLen, uploadData };
}
