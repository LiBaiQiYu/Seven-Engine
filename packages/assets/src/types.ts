import { EngineError } from '@ure/core';
import type { Mesh } from '@ure/geometry';

export type AssetKind = 'gltf' | 'texture' | 'ktx2' | 'json' | 'binary' | 'text';

export interface AssetLoadProgress {
  readonly id: string;
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly ratio: number;
}

export interface AssetFetcher {
  fetchArrayBuffer(url: string): Promise<ArrayBuffer>;
  fetchText(url: string): Promise<string>;
}

interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

type FetchFn = (input: string) => Promise<FetchResponseLike>;

/** Platform-neutral fetcher backed by standard runtime `globalThis.fetch`. */
export class DefaultAssetFetcher implements AssetFetcher {
  private getFetch(): FetchFn {
    const fn = (globalThis as { fetch?: unknown }).fetch;
    if (typeof fn !== 'function') {
      throw new EngineError('Global fetch API is unavailable; inject a custom AssetFetcher.', {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'assets',
      });
    }
    return fn as FetchFn;
  }

  public async fetchArrayBuffer(url: string): Promise<ArrayBuffer> {
    const res = await this.getFetch()(url);
    if (!res.ok) {
      throw new EngineError(`Failed to fetch binary asset "${url}" (HTTP ${res.status}).`, {
        code: 'MODULE_SERVICE_ERROR',
        moduleName: 'assets',
        recoverable: true,
      });
    }
    return res.arrayBuffer();
  }

  public async fetchText(url: string): Promise<string> {
    const res = await this.getFetch()(url);
    if (!res.ok) {
      throw new EngineError(`Failed to fetch text asset "${url}" (HTTP ${res.status}).`, {
        code: 'MODULE_SERVICE_ERROR',
        moduleName: 'assets',
        recoverable: true,
      });
    }
    return res.text();
  }
}

export interface TextureImageData {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly format: 'rgba8' | 'rgb8';
  readonly data: Uint8Array;
}

export interface GltfSamplerAsset {
  readonly minFilter: 'nearest' | 'linear' | 'linear-mipmap-linear';
  readonly magFilter: 'nearest' | 'linear';
  readonly wrapS: 'clamp-to-edge' | 'repeat' | 'mirrored-repeat';
  readonly wrapT: 'clamp-to-edge' | 'repeat' | 'mirrored-repeat';
}

export interface GltfImageAsset {
  readonly name: string;
  readonly mimeType: string;
  /** Raw encoded image bytes (e.g. PNG/JPEG/WebP) extracted from GLB bufferView or data URI. */
  readonly data: Uint8Array;
}

export interface GltfTextureAsset {
  readonly name: string;
  readonly imageIndex: number;
  readonly sampler: GltfSamplerAsset;
}

export interface GltfMaterialAsset {
  readonly name: string;
  readonly baseColor: readonly [number, number, number, number];
  readonly metallicFactor: number;
  readonly roughnessFactor: number;
  readonly emissive: readonly [number, number, number];
  readonly alphaMode: 'opaque' | 'mask' | 'blend';
  readonly alphaCutoff: number;
  readonly doubleSided: boolean;
  readonly unlit?: boolean | undefined;
  readonly emissiveStrength?: number | undefined;
  readonly normalScale?: number | undefined;
  readonly occlusionStrength?: number | undefined;
  readonly clearcoatFactor?: number | undefined;
  readonly clearcoatRoughnessFactor?: number | undefined;
  readonly ior?: number | undefined;
  readonly transmissionFactor?: number | undefined;
  readonly sheenColorFactor?: readonly [number, number, number] | undefined;
  readonly sheenRoughnessFactor?: number | undefined;
  readonly iridescenceFactor?: number | undefined;
  readonly iridescenceIor?: number | undefined;
  readonly anisotropyStrength?: number | undefined;
  readonly anisotropyRotation?: number | undefined;
  readonly uvOffset?: readonly [number, number] | undefined;
  readonly uvScale?: readonly [number, number] | undefined;
  readonly baseColorTextureIndex?: number | undefined;
  readonly normalTextureIndex?: number | undefined;
  readonly metallicRoughnessTextureIndex?: number | undefined;
  readonly occlusionTextureIndex?: number | undefined;
  readonly emissiveTextureIndex?: number | undefined;
}

export type GltfAnimationInterpolation = 'step' | 'linear' | 'cubicspline';
export type GltfAnimationPath = 'translation' | 'rotation' | 'scale';

export interface GltfSkinAsset {
  readonly name: string;
  /** glTF node indices corresponding to each joint slot `0..jointCount-1`. */
  readonly jointNodeIndices: readonly number[];
  /** Parent joint index inside `jointNodeIndices`, or `-1` for skin roots. */
  readonly parentJointIndices: readonly number[];
  readonly jointNames: readonly string[];
  readonly skeletonRootNodeIndex: number | undefined;
  /** Column-major `jointCount * 16` inverse bind matrices, or `undefined` when omitted. */
  readonly inverseBindMatrices: Float32Array | undefined;
}

export interface GltfAnimationChannelAsset {
  readonly targetNodeIndex: number;
  readonly path: GltfAnimationPath;
  readonly interpolation: GltfAnimationInterpolation;
  readonly times: Float32Array;
  readonly values: Float32Array;
}

export interface GltfAnimationClipAsset {
  readonly name: string;
  readonly duration: number;
  readonly channels: readonly GltfAnimationChannelAsset[];
}

export interface GltfNodeAsset {
  readonly name: string;
  readonly meshIndex: number | undefined;
  readonly skinIndex: number | undefined;
  readonly translation: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
  readonly scale: readonly [number, number, number];
  readonly children: readonly number[];
}

export interface GltfAsset {
  readonly id: string;
  readonly meshes: readonly Mesh[];
  /** For each mesh index, material index per primitive (`undefined` when unspecified). */
  readonly meshPrimitiveMaterials: readonly (readonly (number | undefined)[])[];
  readonly materials: readonly GltfMaterialAsset[];
  readonly images: readonly GltfImageAsset[];
  readonly textures: readonly GltfTextureAsset[];
  readonly nodes: readonly GltfNodeAsset[];
  readonly rootNodeIndices: readonly number[];
  readonly skins: readonly GltfSkinAsset[];
  readonly animations: readonly GltfAnimationClipAsset[];
}
