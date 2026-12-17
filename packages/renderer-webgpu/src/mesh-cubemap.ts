import type { CubemapDesc } from '@ure/renderer-core';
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

export interface MeshBindGroupInputs {
  readonly buffer: object;
  readonly distortion: boolean;
  readonly lens: boolean;
  readonly terrain: boolean;
  readonly depthSampler: object;
  readonly sceneSampler: object;
  readonly scene: GpuTextureViewLike | null;
  readonly shadow: GpuTextureViewLike;
  readonly base: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly mr: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly ao: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly emission: { readonly view: GpuTextureViewLike; readonly sampler: object };
  readonly normal: { readonly view: GpuTextureViewLike; readonly sampler: object } | null;
  readonly overlay: { readonly view: GpuTextureViewLike; readonly sampler: object } | null;
  readonly height: { readonly view: GpuTextureViewLike; readonly sampler: object } | null;
  readonly probes: GpuTextureViewLike | null;
  readonly lightsBuffer: object;
  readonly cube: MeshCubemap;
  readonly brdfView: GpuTextureViewLike;
}

export function buildMeshBindGroupEntries(
  input: MeshBindGroupInputs,
): { binding: number; resource: object }[] {
  const { buffer, base, shadow } = input;
  if (input.distortion) {
    return [
      { binding: 0, resource: { buffer } },
      { binding: 10, resource: shadow },
      { binding: 13, resource: input.depthSampler },
    ];
  }
  if (input.lens) {
    const n = input.normal ?? base;
    const ov = input.overlay ?? base;
    return [
      { binding: 0, resource: { buffer } },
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
  return [
    { binding: 0, resource: { buffer } },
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
    ...(input.terrain
      ? []
      : [
          { binding: 17, resource: h.view },
          { binding: 18, resource: h.sampler },
        ]),
    ...(input.normal
      ? [
          { binding: 11, resource: input.normal.view },
          { binding: 12, resource: input.normal.sampler },
        ]
      : []),
  ];
}
