import { type GltfBufferViewJson, decodeBase64 } from './gltf-accessor';
import type { GltfImageAsset, GltfSamplerAsset, GltfTextureAsset } from './types';

export interface GltfSamplerJson {
  readonly magFilter?: number | undefined;
  readonly minFilter?: number | undefined;
  readonly wrapS?: number | undefined;
  readonly wrapT?: number | undefined;
}

export interface GltfImageJson {
  readonly name?: string | undefined;
  readonly uri?: string | undefined;
  readonly mimeType?: string | undefined;
  readonly bufferView?: number | undefined;
}

export interface GltfTextureJson {
  readonly name?: string | undefined;
  readonly sampler?: number | undefined;
  readonly source?: number | undefined;
  /** EXT_texture_webp replaces `source` with a WebP image index (webp source takes precedence when both are present). */
  readonly extensions?:
    | {
        readonly EXT_texture_webp?: { readonly source?: number | undefined } | undefined;
      }
    | undefined;
}

const DEFAULT_SAMPLER: GltfSamplerAsset = Object.freeze({
  minFilter: 'linear-mipmap-linear',
  magFilter: 'linear',
  wrapS: 'repeat',
  wrapT: 'repeat',
});

function toMinFilter(code: number | undefined): GltfSamplerAsset['minFilter'] {
  if (code === 9728 || code === 9984 || code === 9986) return 'nearest';
  if (code === 9729) return 'linear';
  return 'linear-mipmap-linear';
}

function toMagFilter(code: number | undefined): GltfSamplerAsset['magFilter'] {
  return code === 9728 ? 'nearest' : 'linear';
}

function toWrap(code: number | undefined): GltfSamplerAsset['wrapS'] {
  if (code === 33071) return 'clamp-to-edge';
  if (code === 33648) return 'mirrored-repeat';
  return 'repeat';
}

function parseSampler(json: GltfSamplerJson | undefined): GltfSamplerAsset {
  if (!json) return DEFAULT_SAMPLER;
  return {
    minFilter: toMinFilter(json.minFilter),
    magFilter: toMagFilter(json.magFilter),
    wrapS: toWrap(json.wrapS),
    wrapT: toWrap(json.wrapT),
  };
}

/**
 * Parse glTF 2.0 `images`, `samplers`, and `textures` into backend- and DOM-agnostic CPU descriptors.
 */
export function parseGltfImagesAndTextures(
  imagesJson: readonly GltfImageJson[] | undefined,
  texturesJson: readonly GltfTextureJson[] | undefined,
  samplersJson: readonly GltfSamplerJson[] | undefined,
  bufferViews: readonly GltfBufferViewJson[],
  buffers: readonly Uint8Array[],
): { readonly images: GltfImageAsset[]; readonly textures: GltfTextureAsset[] } {
  const images: GltfImageAsset[] = [];
  for (let i = 0; i < (imagesJson?.length ?? 0); i++) {
    const img = imagesJson?.[i];
    if (!img) continue;

    let data: Uint8Array = new Uint8Array(0);
    let mimeType = img.mimeType ?? 'image/png';

    if (img.bufferView !== undefined) {
      const bv = bufferViews[img.bufferView];
      const buf = bv ? buffers[bv.buffer] : undefined;
      if (bv && buf) {
        const start = bv.byteOffset ?? 0;
        data = buf.slice(start, start + bv.byteLength);
      }
    } else if (img.uri && img.uri.startsWith('data:')) {
      const semi = img.uri.indexOf(';');
      const comma = img.uri.indexOf(',');
      if (semi > 5) mimeType = img.uri.slice(5, semi);
      if (comma !== -1) data = decodeBase64(img.uri.slice(comma + 1));
    }

    images.push({
      name: img.name ?? `image-${i}`,
      mimeType,
      data,
    });
  }

  const textures: GltfTextureAsset[] = [];
  for (let i = 0; i < (texturesJson?.length ?? 0); i++) {
    const tex = texturesJson?.[i];
    const source = tex?.extensions?.EXT_texture_webp?.source ?? tex?.source;
    if (!tex || source === undefined) continue;
    const samplerJson = tex.sampler !== undefined ? samplersJson?.[tex.sampler] : undefined;
    textures.push({
      name: tex.name ?? `texture-${i}`,
      imageIndex: source,
      sampler: parseSampler(samplerJson),
    });
  }

  return { images, textures };
}
