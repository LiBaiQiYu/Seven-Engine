import {
  createProceduralPbrTextures,
  type ForwardRenderer,
  type ProceduralMaterialPreset,
  type TextureHandle,
} from '@ure/renderer-core';

export interface UploadedPbrTextureSet {
  readonly albedo: TextureHandle;
  readonly normal: TextureHandle;
  readonly mr: TextureHandle;
}

export interface RawPbrBuffers {
  readonly size: number;
  readonly albedoData: Uint8Array;
  readonly normalData: Uint8Array;
  readonly mrData: Uint8Array;
}

/**
 * Shared startup cache for procedural PBR material bundles so duplicate presets across
 * `Stage1BiomePropsLayer`, `Stage1FactionLandmarks`, `Stage2StructuresLayer`, and cliff details
 * are baked and uploaded once (scaled cleanly to the active quality tier's `defaultSize`).
 */
export class Stage1PbrTextureCache {
  private readonly uploaded = new Map<string, UploadedPbrTextureSet>();

  public constructor(
    private readonly renderer: ForwardRenderer,
    private readonly defaultSize = 256,
  ) {}

  public seedFromBuffers(
    idPrefix: string,
    preset: ProceduralMaterialPreset,
    size: number,
    buf: RawPbrBuffers,
  ): UploadedPbrTextureSet {
    const key = `${preset}:${size}`;
    const existing = this.uploaded.get(key);
    if (existing) return existing;
    const entry: UploadedPbrTextureSet = {
      albedo: this.renderer.uploadTexture({
        id: `${idPrefix}.albedo`,
        width: buf.size,
        height: buf.size,
        format: 'rgba8',
        colorSpace: 'srgb',
        wrapS: 'repeat',
        wrapT: 'repeat',
        minFilter: 'linear-mipmap-linear',
        magFilter: 'linear',
        generateMipmaps: true,
        maxAnisotropy: size <= 128 ? 2 : 4,
        data: buf.albedoData,
      }),
      normal: this.renderer.uploadTexture({
        id: `${idPrefix}.normal`,
        width: buf.size,
        height: buf.size,
        format: 'rgba8',
        colorSpace: 'linear',
        wrapS: 'repeat',
        wrapT: 'repeat',
        minFilter: 'linear-mipmap-linear',
        magFilter: 'linear',
        generateMipmaps: true,
        maxAnisotropy: size <= 128 ? 2 : 4,
        data: buf.normalData,
      }),
      mr: this.renderer.uploadTexture({
        id: `${idPrefix}.mr`,
        width: buf.size,
        height: buf.size,
        format: 'rgba8',
        colorSpace: 'linear',
        wrapS: 'repeat',
        wrapT: 'repeat',
        minFilter: 'linear-mipmap-linear',
        magFilter: 'linear',
        generateMipmaps: true,
        maxAnisotropy: size <= 128 ? 2 : 4,
        data: buf.mrData,
      }),
    };
    this.uploaded.set(key, entry);
    return entry;
  }

  public getOrUpload(
    idPrefix: string,
    preset: ProceduralMaterialPreset,
    size = this.defaultSize,
  ): UploadedPbrTextureSet {
    const resolvedSize = Math.min(size, this.defaultSize);
    const key = `${preset}:${resolvedSize}`;
    const existing = this.uploaded.get(key);
    if (existing) return existing;
    const set = createProceduralPbrTextures(idPrefix, preset, resolvedSize);
    const entry: UploadedPbrTextureSet = {
      albedo: this.renderer.uploadTexture(set.albedo),
      normal: this.renderer.uploadTexture({ ...set.normal, colorSpace: 'linear' }),
      mr: this.renderer.uploadTexture({ ...set.metallicRoughness, colorSpace: 'linear' }),
    };
    this.uploaded.set(key, entry);
    return entry;
  }
}
