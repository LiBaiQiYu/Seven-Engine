import type { Mipmaps } from './mipmaps';
import type { TextureDesc } from '@ure/renderer-core';
import {
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

export class MeshTexture {
  public readonly texture: GpuTextureLike;
  public readonly view: GpuTextureViewLike;
  public readonly sampler: object;
  private readonly rgba: Uint8Array | null;
  private readonly depth: boolean;

  private readonly regenerate: (() => void) | undefined;
  public constructor(device: GpuDeviceLike, desc: TextureDesc, generator: Mipmaps | null = null) {
    const { width, height } = desc;
    this.depth = desc.format === 'depth24';
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
      throw new RangeError('Invalid texture dimensions');
    if (
      desc.data &&
      (this.depth || desc.data.byteLength !== width * height * (desc.format === 'rgb8' ? 3 : 4))
    )
      throw new RangeError('Invalid texture data');
    const limit = device.limits.maxTextureDimension2D ?? 8192;
    if (width > limit || height > limit)
      throw new RangeError(
        `Texture "${desc.id}" (${width}x${height}) exceeds device limit ${limit}`,
      );
    this.rgba = desc.format === 'rgb8' ? new Uint8Array(width * height * 4) : null;
    const mipLevelCount = generator ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1;
    const trilinear = generator && (!desc.minFilter || desc.minFilter === 'linear-mipmap-linear');
    this.texture = device.createTexture({
      mipLevelCount,
      label: desc.id,
      size: { width, height },
      format: this.depth ? 'depth24plus' : 'rgba8unorm',
      usage:
        GPU_TEXTURE_USAGE.TEXTURE_BINDING |
        (generator ? GPU_TEXTURE_USAGE.RENDER_ATTACHMENT : 0) |
        (this.depth ? GPU_TEXTURE_USAGE.RENDER_ATTACHMENT : GPU_TEXTURE_USAGE.COPY_DST),
    });
    // The store owns this texture only after the constructor succeeds.
    try {
      this.view = this.texture.createView();
      this.regenerate = generator?.bind(this.texture, mipLevelCount);
      this.sampler = device.createSampler({
        mipmapFilter: trilinear ? 'linear' : 'nearest',
        lodMaxClamp: trilinear ? mipLevelCount - 1 : 0,
        minFilter: desc.minFilter === 'nearest' ? 'nearest' : 'linear',
        magFilter: desc.magFilter ?? 'linear',
        addressModeU: desc.wrapS === 'mirrored-repeat' ? 'mirror-repeat' : (desc.wrapS ?? 'repeat'),
        addressModeV: desc.wrapT === 'mirrored-repeat' ? 'mirror-repeat' : (desc.wrapT ?? 'repeat'),
      });
      if (desc.data) this.upload(device, desc.data);
    } catch (error) {
      this.texture.destroy();
      throw error;
    }
  }

  public upload(device: GpuDeviceLike, data: Uint8Array): void {
    if (this.depth) throw new Error('depth24plus cannot be uploaded from a pixel buffer');
    const { width, height } = this.texture;
    const rgba = this.rgba;
    if (data.byteLength !== width * height * (rgba ? 3 : 4))
      throw new RangeError('Texture data size mismatch');
    if (rgba) {
      for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
        rgba[j] = data[i] ?? 0;
        rgba[j + 1] = data[i + 1] ?? 0;
        rgba[j + 2] = data[i + 2] ?? 0;
        rgba[j + 3] = 255;
      }
    }
    device.queue.writeTexture(
      { texture: this.texture },
      rgba ?? data,
      { bytesPerRow: width * 4, rowsPerImage: height },
      { width, height },
    );
    this.regenerate?.();
  }
}
