import {
  type BuildGltfResourcesOptions,
  type DecodedGltfImage,
  DefaultAssetFetcher,
  type GltfAsset,
  type GltfBuiltResources,
  type GltfImageAsset,
  type GltfImageDecoder,
  buildGltfResources,
  parseGlb,
  toGltfMaterialOptions,
} from '@ure/assets';
import type { MeshHandle, TextureHandle } from '@ure/renderer-core/contract';
import { Material } from '@ure/renderer-core/material';
import type { ForwardRenderer } from '@ure/renderer-core/pipeline';

export interface BuildGlbResourcesOptions extends BuildGltfResourcesOptions {
  /** Optional asset ID override when fetching from a URL. */
  readonly assetId?: string | undefined;
}

/** Browser / Worker image decoder using `createImageBitmap` + `OffscreenCanvas` (or `<canvas>`). */
export function createBrowserGltfImageDecoder(): GltfImageDecoder {
  return async (image: GltfImageAsset): Promise<DecodedGltfImage | null> => {
    if (image.data.byteLength === 0 || typeof createImageBitmap !== 'function') return null;
    const copy = new Uint8Array(image.data.byteLength);
    copy.set(image.data);
    const blob = new Blob([copy], { type: image.mimeType || 'image/png' });
    const bitmap = await createImageBitmap(blob);
    let canvas: OffscreenCanvas | HTMLCanvasElement | null = null;
    if (typeof OffscreenCanvas === 'function') {
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    } else if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
    }
    if (!canvas) {
      bitmap.close();
      return null;
    }
    const ctx = canvas.getContext('2d') as
      OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) {
      bitmap.close();
      return null;
    }
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    return {
      width: img.width,
      height: img.height,
      data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength),
    };
  };
}

/**
 * One-call helper building GPU meshes, deduplicated textures, PBR/unlit materials, and flattened
 * scene entries from a parsed `GltfAsset` on a `ForwardRenderer` (ADR-0115 / GAP-A01).
 */
export function buildGlbResources(
  asset: GltfAsset,
  renderer: ForwardRenderer,
  options: BuildGltfResourcesOptions = {},
): Promise<GltfBuiltResources<MeshHandle, TextureHandle, Material>> {
  return buildGltfResources(
    asset,
    {
      uploadMesh: (mesh) => renderer.uploadMesh(mesh),
      uploadTexture: (desc) => renderer.uploadTexture(desc),
      createMaterial: (input) => new Material(toGltfMaterialOptions(input)),
      releaseMesh: (handle) => renderer.destroyMesh(handle.id),
      releaseTexture: (handle) => renderer.destroyTexture(handle.id),
    },
    { decoder: createBrowserGltfImageDecoder(), ...options },
  );
}

/** Fetch, parse, and upload a binary `.glb` asset into `ForwardRenderer` GPU resources. */
export async function loadGlbResources(
  url: string,
  renderer: ForwardRenderer,
  options: BuildGlbResourcesOptions = {},
): Promise<GltfBuiltResources<MeshHandle, TextureHandle, Material>> {
  const fetcher = new DefaultAssetFetcher();
  const buffer = await fetcher.fetchArrayBuffer(url);
  const asset = parseGlb(buffer, options.assetId ?? url);
  return buildGlbResources(asset, renderer, options);
}
