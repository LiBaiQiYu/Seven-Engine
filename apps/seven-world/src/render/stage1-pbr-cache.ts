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

/**
 * Shared startup cache for procedural PBR material bundles so duplicate presets across
 * `Stage1BiomePropsLayer` and `Stage1FactionLandmarks` are baked and uploaded once.
 */
export class Stage1PbrTextureCache {
  private readonly uploaded = new Map<string, UploadedPbrTextureSet>();

  public constructor(private readonly renderer: ForwardRenderer) {}

  public getOrUpload(
    idPrefix: string,
    preset: ProceduralMaterialPreset,
    size = 256,
  ): UploadedPbrTextureSet {
    const key = `${preset}:${size}`;
    const existing = this.uploaded.get(key);
    if (existing) return existing;
    const set = createProceduralPbrTextures(idPrefix, preset, size);
    const entry: UploadedPbrTextureSet = {
      albedo: this.renderer.uploadTexture(set.albedo),
      normal: this.renderer.uploadTexture({ ...set.normal, colorSpace: 'linear' }),
      mr: this.renderer.uploadTexture({ ...set.metallicRoughness, colorSpace: 'linear' }),
    };
    this.uploaded.set(key, entry);
    return entry;
  }
}
