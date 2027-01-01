import type { CubemapDesc } from '@ure/renderer-core';
import type { GpuBufferLike } from './gpu-types';
import type { Pipeline } from './mesh-pipeline';
import type { MeshTexture } from './mesh-texture';
import type { MeshTexture3D } from './texture3d';
import {
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

/** Native 6-face mipmapped WebGPU cubemap (`rgba16float` or `rgba8unorm`) for HDR IBL (ADR-0092). */
export class MeshCubemap {
  public readonly id: string;
  public readonly size: number;
  public readonly mipLevels: number;
  public readonly texture: GpuTextureLike;
  public readonly view: GpuTextureViewLike;
  public readonly sampler: object;

  public constructor(device: GpuDeviceLike, desc: CubemapDesc) {
    if (!Number.isInteger(desc.size) || desc.size <= 0 || desc.mips.length === 0) {
      throw new RangeError(`Invalid cubemap "${desc.id}" dimensions or mip chain.`);
    }
    this.id = desc.id;
    this.size = desc.size;
    this.mipLevels = desc.mips.length;
    const isHalf = desc.format === 'rgba16f';
    const bpp = isHalf ? 8 : 4;

    this.texture = device.createTexture({
      label: desc.id,
      mipLevelCount: this.mipLevels,
      size: { width: desc.size, height: desc.size, depthOrArrayLayers: 6 },
      format: isHalf ? 'rgba16float' : 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    });

    try {
      for (let mip = 0; mip < this.mipLevels; mip++) {
        const level = desc.mips[mip];
        if (!level) continue;
        for (let face = 0; face < 6; face++) {
          const faceData = level.faces[face];
          if (!faceData) continue;
          device.queue.writeTexture(
            { texture: this.texture, mipLevel: mip, origin: { x: 0, y: 0, z: face } },
            faceData,
            { bytesPerRow: level.size * bpp, rowsPerImage: level.size },
            { width: level.size, height: level.size, depthOrArrayLayers: 1 },
          );
        }
      }
      this.view = this.texture.createView({
        dimension: 'cube',
        baseMipLevel: 0,
        mipLevelCount: this.mipLevels,
        baseArrayLayer: 0,
        arrayLayerCount: 6,
      });
      this.sampler = device.createSampler({
        minFilter: 'linear',
        magFilter: 'linear',
        mipmapFilter: 'linear',
        lodMaxClamp: Math.max(0, this.mipLevels - 1),
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge',
      });
    } catch (error) {
      this.texture.destroy();
      throw error;
    }
  }
}

export function createFallbackCubemap(device: GpuDeviceLike): MeshCubemap {
  const px = new Uint8Array([0, 0, 0, 255]);
  return new MeshCubemap(device, {
    id: '__ure_fallback_cube__',
    size: 1,
    format: 'rgba8',
    mips: [{ size: 1, faces: [px, px, px, px, px, px] }],
  });
}

export function createMeshPassStaticResources(device: GpuDeviceLike): {
  depthSampler: object;
  sceneSampler: object;
  dummy: GpuTextureLike;
  dummyView: GpuTextureViewLike;
} {
  const depthSampler = device.createSampler({
    minFilter: 'nearest',
    magFilter: 'nearest',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  const sceneSampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  const dummy = device.createTexture({
    label: 'ure.empty-shadow',
    size: { width: 1, height: 1 },
    format: 'depth24plus',
    usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING,
  });
  return { depthSampler, sceneSampler, dummy, dummyView: dummy.createView() };
}

export interface MeshPassSlot {
  height: MeshTexture | null;
  probes: GpuTextureViewLike | null;
  scene: GpuTextureViewLike | null;
  shadow: GpuTextureViewLike;
  localShadow: GpuTextureViewLike;
  buffer: GpuBufferLike;
  pipeline: Pipeline;
  group: object;
  normal: MeshTexture | null;
  base: MeshTexture;
  mr: MeshTexture;
  ao: MeshTexture;
  emission: MeshTexture;
  alpha: MeshTexture;
  overlay: MeshTexture | null;
  envCube: MeshCubemap | null;
  brdf: MeshTexture | null;
  voxelTex: MeshTexture3D | null;
  hasClip: boolean;
}

export interface MeshSlotKey {
  pipeline: Pipeline;
  probes: GpuTextureViewLike | null;
  height: MeshTexture | null;
  scene: GpuTextureViewLike | null;
  shadow: GpuTextureViewLike;
  localShadow: GpuTextureViewLike;
  normal: MeshTexture | null;
  base: MeshTexture;
  mr: MeshTexture;
  ao: MeshTexture;
  overlay: MeshTexture | null;
  emission: MeshTexture;
  alpha: MeshTexture;
  envCube: MeshCubemap | null;
  brdf: MeshTexture | null;
  voxelTex: MeshTexture3D | null;
}

export function meshSlotMatches(slot: MeshPassSlot | undefined, k: MeshSlotKey): boolean {
  return Boolean(
    slot &&
    slot.pipeline === k.pipeline &&
    slot.probes === k.probes &&
    slot.height === k.height &&
    slot.scene === k.scene &&
    slot.shadow === k.shadow &&
    slot.localShadow === k.localShadow &&
    slot.normal === k.normal &&
    slot.base === k.base &&
    slot.mr === k.mr &&
    slot.ao === k.ao &&
    slot.overlay === k.overlay &&
    slot.emission === k.emission &&
    slot.alpha === k.alpha &&
    slot.envCube === k.envCube &&
    slot.brdf === k.brdf &&
    slot.voxelTex === k.voxelTex,
  );
}

export interface MeshBindGroupInputs {
  readonly buffer: object;
  readonly bufferBindingSize?: number | undefined;
  readonly distortion: boolean;
  readonly lens: boolean;
  readonly terrain: boolean;
  readonly feather?: boolean | undefined;
  readonly depthSampler: object;
  readonly sceneSampler: object;
  readonly scene: GpuTextureViewLike | null;
  readonly shadow: GpuTextureViewLike;
  readonly localShadow: GpuTextureViewLike;
  readonly base: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly mr: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly ao: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly emission: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly alpha?: { readonly view: GpuTextureViewLike; readonly sampler: object } | undefined;
  readonly normal: { readonly view: GpuTextureViewLike; readonly sampler: object } | null;
  readonly overlay: { readonly view: GpuTextureViewLike; readonly sampler: object } | null;
  readonly height: { readonly view: GpuTextureViewLike; readonly sampler: object } | null;
  readonly probes: GpuTextureViewLike | null;
  readonly lightsBuffer: object;
  readonly cube: MeshCubemap;
  readonly brdfView: GpuTextureViewLike;
  readonly voxelTex: MeshTexture3D;
}

export function buildMeshBindGroupEntries(
  input: MeshBindGroupInputs,
): { binding: number; resource: object }[] {
  const { buffer, base, shadow } = input;
  const bufRes =
    input.bufferBindingSize !== undefined
      ? { buffer, offset: 0, size: input.bufferBindingSize }
      : { buffer };
  if (input.distortion) {
    return [
      { binding: 0, resource: bufRes },
      { binding: 10, resource: shadow },
      { binding: 13, resource: input.depthSampler },
    ];
  }
  if (input.feather) {
    const ov = input.overlay ?? base;
    return [
      { binding: 0, resource: bufRes },
      { binding: 9, resource: { buffer: input.lightsBuffer } },
      { binding: 10, resource: shadow },
      { binding: 14, resource: ov.view },
      { binding: 15, resource: ov.sampler },
      { binding: 19, resource: input.cube.view },
      { binding: 20, resource: input.cube.sampler },
      { binding: 21, resource: input.brdfView },
      { binding: 24, resource: input.localShadow },
    ];
  }
  if (input.lens) {
    const n = input.normal ?? base;
    const ov = input.overlay ?? base;
    return [
      { binding: 0, resource: bufRes },
      { binding: 1, resource: base.view },
      { binding: 2, resource: base.sampler },
      { binding: 3, resource: input.scene ?? base.view },
      { binding: 4, resource: input.sceneSampler },
      { binding: 10, resource: shadow },
      { binding: 11, resource: n.view },
      { binding: 12, resource: n.sampler },
      { binding: 14, resource: ov.view },
      { binding: 15, resource: ov.sampler },
    ];
  }
  const ov = input.overlay ?? base;
  const h = input.height ?? base;
  const a = input.alpha ?? base;
  return [
    { binding: 0, resource: bufRes },
    { binding: 1, resource: base.view },
    { binding: 2, resource: base.sampler },
    { binding: 3, resource: input.mr.view },
    { binding: 4, resource: input.mr.sampler },
    { binding: 5, resource: input.ao.view },
    { binding: 6, resource: input.ao.sampler },
    { binding: 7, resource: input.emission.view },
    { binding: 8, resource: input.emission.sampler },
    { binding: 9, resource: { buffer: input.lightsBuffer } },
    { binding: 16, resource: input.probes ?? base.view },
    { binding: 14, resource: ov.view },
    { binding: 15, resource: ov.sampler },
    { binding: 10, resource: shadow },
    { binding: 19, resource: input.cube.view },
    { binding: 20, resource: input.cube.sampler },
    { binding: 21, resource: input.brdfView },
    { binding: 24, resource: input.localShadow },
    { binding: 25, resource: input.voxelTex.view },
    { binding: 26, resource: input.voxelTex.sampler },
    ...(input.terrain
      ? []
      : [
          { binding: 17, resource: h.view },
          { binding: 18, resource: h.sampler },
          { binding: 22, resource: a.view },
          { binding: 23, resource: a.sampler },
        ]),
    ...(input.normal
      ? [
          { binding: 11, resource: input.normal.view },
          { binding: 12, resource: input.normal.sampler },
        ]
      : []),
  ];
}

export function buildMeshBindGroupKey(
  idOf: (obj: object | null | undefined) => number,
  family: string,
  buffer: object,
  lightsBuffer: object,
  k: MeshSlotKey,
): string {
  const b =
    family === 'distortion'
      ? `${idOf(k.shadow)}`
      : family === 'lens'
        ? `${idOf(k.base)},${idOf(k.scene)},${idOf(k.shadow)},${idOf(k.normal)},${idOf(k.overlay)}`
        : family === 'feather'
          ? `${idOf(k.shadow)},${idOf(k.localShadow)},${idOf(k.overlay)},${idOf(k.envCube)},${idOf(k.brdf)}`
          : `${idOf(k.base)},${idOf(k.mr)},${idOf(k.ao)},${idOf(k.emission)},${idOf(k.shadow)},${idOf(k.localShadow)},${idOf(k.overlay)},${idOf(k.probes)},${idOf(k.envCube)},${idOf(k.brdf)},${idOf(k.voxelTex)},${idOf(k.height)},${idOf(k.alpha)},${idOf(k.normal)}`;
  return `${family}|${idOf(buffer)}|${idOf(lightsBuffer)}|${b}`;
}
