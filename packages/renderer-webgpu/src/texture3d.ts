import type { Texture3DDesc, Texture3DFormat } from '@ure/renderer-core';
import {
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

/** Native WebGPU 3D texture (`r8unorm` or `rgba8unorm`) used for voxelized IBL occlusion (ADR-0125). */
export class MeshTexture3D {
  public readonly id: string;
  public readonly width: number;
  public readonly height: number;
  public readonly depth: number;
  public readonly format: Texture3DFormat;
  public readonly texture: GpuTextureLike;
  public readonly view: GpuTextureViewLike;
  public readonly sampler: object;

  public constructor(device: GpuDeviceLike, desc: Texture3DDesc) {
    this.id = desc.id;
    this.width = desc.width;
    this.height = desc.height;
    this.depth = desc.depth;
    this.format = desc.format ?? 'r8';
    this.texture = device.createTexture({
      label: desc.id,
      dimension: '3d',
      size: { width: desc.width, height: desc.height, depthOrArrayLayers: desc.depth },
      format: this.format === 'rgba8' ? 'rgba8unorm' : 'r8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    });
    if (desc.data) this.upload(device, desc.data);
    this.view = this.texture.createView({ dimension: '3d' });
    const filter = desc.minFilter === 'nearest' ? 'nearest' : 'linear';
    const mag = desc.magFilter === 'nearest' ? 'nearest' : 'linear';
    const addr = desc.wrap ?? 'clamp-to-edge';
    this.sampler = device.createSampler({
      minFilter: filter,
      magFilter: mag,
      addressModeU: addr,
      addressModeV: addr,
      addressModeW: addr,
    });
  }

  public upload(device: GpuDeviceLike, data: Uint8Array): void {
    const bpp = this.format === 'rgba8' ? 4 : 1;
    device.queue.writeTexture(
      { texture: this.texture, origin: { x: 0, y: 0, z: 0 } },
      data,
      { bytesPerRow: this.width * bpp, rowsPerImage: this.height },
      { width: this.width, height: this.height, depthOrArrayLayers: this.depth },
    );
  }
}

export function createFallbackTexture3D(device: GpuDeviceLike): MeshTexture3D {
  return new MeshTexture3D(device, {
    id: '__ure_fallback_tex3d__',
    width: 1,
    height: 1,
    depth: 1,
    format: 'r8',
    data: new Uint8Array([0]),
  });
}
