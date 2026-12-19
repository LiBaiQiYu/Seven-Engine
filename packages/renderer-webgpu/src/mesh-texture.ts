import {
  type CompressedTextureFormat,
  type TextureDesc,
  compressedTextureByteLength,
  isCompressedTextureFormat,
} from '@ure/renderer-core';
import type { Mipmaps } from './mipmaps';
import {
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuTextureLike,
  type GpuTextureViewLike,
} from './gpu-types';

const GPU_COMPRESSED_FORMAT: Readonly<Record<CompressedTextureFormat, string>> = {
  bc7: 'bc7-rgba-unorm',
  'astc-4x4': 'astc-4x4-unorm',
  'etc2-rgba8': 'etc2-rgba8unorm',
};

export class MeshTexture {
  public readonly texture: GpuTextureLike;
  public readonly view: GpuTextureViewLike;
  public readonly sampler: object;
  public readonly isSrgb: boolean;
  private readonly rgba: Uint8Array | null;
  private readonly depth: boolean;
  private readonly halfFloat: boolean;
  private readonly compressed: CompressedTextureFormat | null;

  private readonly regenerate: (() => void) | undefined;
  public constructor(device: GpuDeviceLike, desc: TextureDesc, generator: Mipmaps | null = null) {
    const { width, height } = desc;
    this.depth = desc.format === 'depth24';
    this.halfFloat = desc.format === 'rgba16f';
    this.compressed = isCompressedTextureFormat(desc.format) ? desc.format : null;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
      throw new RangeError('Invalid texture dimensions');
    if (this.compressed) {
      if (width % 4 !== 0 || height % 4 !== 0) {
        throw new RangeError(`Compressed texture "${desc.id}" dimensions must be multiples of 4.`);
      }
      const expected = compressedTextureByteLength(this.compressed, width, height);
      if (!desc.data || desc.data.byteLength !== expected) {
        throw new RangeError(`Compressed texture "${desc.id}" expects ${expected} bytes.`);
      }
    } else {
      const expectedBpp = this.halfFloat ? 8 : desc.format === 'rgb8' ? 3 : 4;
      if (desc.data && (this.depth || desc.data.byteLength !== width * height * expectedBpp))
        throw new RangeError('Invalid texture data');
    }
    const limit = device.limits.maxTextureDimension2D ?? 8192;
    if (width > limit || height > limit)
      throw new RangeError(
        `Texture "${desc.id}" (${width}x${height}) exceeds device limit ${limit}`,
      );
    this.rgba = desc.format === 'rgb8' ? new Uint8Array(width * height * 4) : null;
    const effectiveGen = this.halfFloat || this.compressed ? null : generator;
    this.isSrgb = desc.colorSpace === 'srgb' && !this.halfFloat && !this.compressed && !this.depth;
    const mipLevelCount = effectiveGen ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1;
    const trilinear =
      effectiveGen && (!desc.minFilter || desc.minFilter === 'linear-mipmap-linear');
    const gpuFormat = this.compressed
      ? GPU_COMPRESSED_FORMAT[this.compressed]
      : this.depth
        ? 'depth24plus'
        : this.halfFloat
          ? 'rgba16float'
          : this.isSrgb
            ? 'rgba8unorm-srgb'
            : 'rgba8unorm';
    this.texture = device.createTexture({
      mipLevelCount,
      label: desc.id,
      size: { width, height },
      format: gpuFormat,
      usage:
        GPU_TEXTURE_USAGE.TEXTURE_BINDING |
        (effectiveGen ? GPU_TEXTURE_USAGE.RENDER_ATTACHMENT : 0) |
        (this.depth ? GPU_TEXTURE_USAGE.RENDER_ATTACHMENT : GPU_TEXTURE_USAGE.COPY_DST),
    });
    // The store owns this texture only after the constructor succeeds.
    try {
      this.view = this.texture.createView();
      this.regenerate = effectiveGen?.bind(this.texture, mipLevelCount);
      const anisotropy =
        trilinear &&
        desc.maxAnisotropy !== undefined &&
        desc.maxAnisotropy > 1 &&
        desc.magFilter !== 'nearest'
          ? Math.max(1, Math.min(16, Math.round(desc.maxAnisotropy)))
          : 1;
      this.sampler = device.createSampler({
        mipmapFilter: trilinear ? 'linear' : 'nearest',
        lodMaxClamp: trilinear ? mipLevelCount - 1 : 0,
        minFilter: desc.minFilter === 'nearest' ? 'nearest' : 'linear',
        magFilter: desc.magFilter ?? 'linear',
        addressModeU: desc.wrapS === 'mirrored-repeat' ? 'mirror-repeat' : (desc.wrapS ?? 'repeat'),
        addressModeV: desc.wrapT === 'mirrored-repeat' ? 'mirror-repeat' : (desc.wrapT ?? 'repeat'),
        ...(anisotropy > 1 ? { maxAnisotropy: anisotropy } : {}),
      });
      if (desc.data) this.upload(device, desc.data);
    } catch (error) {
      this.texture.destroy();
      throw error;
    }
  }

  public upload(device: GpuDeviceLike, data: Uint8Array | Uint16Array): void {
    if (this.depth) throw new Error('depth24plus cannot be uploaded from a pixel buffer');
    const { width, height } = this.texture;
    if (this.compressed) {
      const expected = compressedTextureByteLength(this.compressed, width, height);
      if (data.byteLength !== expected)
        throw new RangeError('Compressed texture data size mismatch');
      const blocksX = Math.ceil(width / 4);
      const blocksY = Math.ceil(height / 4);
      device.queue.writeTexture(
        { texture: this.texture },
        data,
        { bytesPerRow: blocksX * 16, rowsPerImage: blocksY },
        { width, height },
      );
      return;
    }
    if (this.halfFloat) {
      if (data.byteLength !== width * height * 8)
        throw new RangeError('Texture data size mismatch');
      device.queue.writeTexture(
        { texture: this.texture },
        data,
        { bytesPerRow: width * 8, rowsPerImage: height },
        { width, height },
      );
      return;
    }
    const rgba = this.rgba;
    if (data.byteLength !== width * height * (rgba ? 3 : 4))
      throw new RangeError('Texture data size mismatch');
    if (rgba) {
      const bytes =
        data instanceof Uint8Array
          ? data
          : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      for (let i = 0, j = 0; i < bytes.length; i += 3, j += 4) {
        rgba[j] = bytes[i] ?? 0;
        rgba[j + 1] = bytes[i + 1] ?? 0;
        rgba[j + 2] = bytes[i + 2] ?? 0;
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
