import type { GltfMaterialAsset } from './types';

export interface GltfMaterialBuildInput<TTexture> {
  readonly id: string;
  readonly index: number;
  readonly source: GltfMaterialAsset | undefined;
  readonly baseColorTexture: TTexture | null;
  readonly metallicRoughnessTexture: TTexture | null;
  readonly normalTexture: TTexture | null;
  readonly occlusionTexture: TTexture | null;
  readonly emissiveTexture: TTexture | null;
}

/** Structural match for `@ure/renderer-core` `MaterialOptions`. */
export interface GltfMaterialOptionsLike<TTexture> {
  readonly id: string;
  readonly name?: string | undefined;
  readonly shadingModel: 'unlit' | 'pbr';
  readonly alphaMode: 'opaque' | 'mask' | 'blend';
  readonly alphaCutoff: number;
  readonly doubleSided: boolean;
  readonly baseColor: {
    readonly r: number;
    readonly g: number;
    readonly b: number;
    readonly a: number;
  };
  readonly metallic: number;
  readonly roughness: number;
  readonly baseColorTexture: TTexture | null;
  readonly metallicRoughnessTexture: TTexture | null;
  readonly normalTexture: TTexture | null;
  readonly normalScale: number;
  readonly occlusionTexture: TTexture | null;
  readonly occlusionStrength: number;
  readonly emissiveColor: {
    readonly r: number;
    readonly g: number;
    readonly b: number;
    readonly a: number;
  };
  readonly emissiveTexture: TTexture | null;
  readonly uvOffset?: readonly [number, number] | undefined;
  readonly uvScale?: readonly [number, number] | undefined;
  readonly ior?: number | undefined;
  readonly transmission?: number | undefined;
  readonly sheenColor?:
    { readonly r: number; readonly g: number; readonly b: number; readonly a: number } | undefined;
  readonly sheenRoughness?: number | undefined;
  readonly iridescence?: number | undefined;
  readonly iridescenceIor?: number | undefined;
  readonly anisotropy?: number | undefined;
  readonly anisotropyRotation?: number | undefined;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}

/** Convert a parsed glTF material slot + resolved textures into renderer `MaterialOptions`. */
export function toGltfMaterialOptions<TTexture>(
  input: GltfMaterialBuildInput<TTexture>,
): GltfMaterialOptionsLike<TTexture> {
  const src = input.source;
  if (!src) {
    return {
      id: input.id,
      shadingModel: 'pbr',
      alphaMode: 'opaque',
      alphaCutoff: 0.5,
      doubleSided: true,
      baseColor: { r: 1, g: 1, b: 1, a: 1 },
      metallic: 0,
      roughness: 0.8,
      baseColorTexture: null,
      metallicRoughnessTexture: null,
      normalTexture: null,
      normalScale: 1,
      occlusionTexture: null,
      occlusionStrength: 1,
      emissiveColor: { r: 0, g: 0, b: 0, a: 1 },
      emissiveTexture: null,
      castShadow: true,
      receiveShadow: true,
    };
  }
  const [r = 1, g = 1, b = 1, a = 1] = src.baseColor;
  const emScale = src.emissiveStrength ?? 1;
  const sheen = src.sheenColorFactor;
  return {
    id: input.id,
    name: src.name,
    shadingModel: src.unlit ? 'unlit' : 'pbr',
    alphaMode: src.alphaMode,
    alphaCutoff: src.alphaCutoff,
    doubleSided: src.doubleSided,
    baseColor: { r, g, b, a },
    metallic: src.metallicFactor,
    roughness: Math.max(0.04, src.roughnessFactor),
    baseColorTexture: input.baseColorTexture,
    metallicRoughnessTexture: input.metallicRoughnessTexture,
    normalTexture: input.normalTexture,
    normalScale: src.normalScale ?? 1,
    occlusionTexture: input.occlusionTexture,
    occlusionStrength: src.occlusionStrength ?? 1,
    emissiveColor: {
      r: src.emissive[0] * emScale,
      g: src.emissive[1] * emScale,
      b: src.emissive[2] * emScale,
      a: 1,
    },
    emissiveTexture: input.emissiveTexture,
    ...(src.uvOffset ? { uvOffset: src.uvOffset } : {}),
    ...(src.uvScale ? { uvScale: src.uvScale } : {}),
    ...(src.ior !== undefined ? { ior: src.ior } : {}),
    ...(src.transmissionFactor !== undefined ? { transmission: src.transmissionFactor } : {}),
    ...(sheen
      ? {
          sheenColor: { r: sheen[0], g: sheen[1], b: sheen[2], a: 1 },
          sheenRoughness: src.sheenRoughnessFactor ?? 0.5,
        }
      : {}),
    ...(src.iridescenceFactor !== undefined ? { iridescence: src.iridescenceFactor } : {}),
    ...(src.iridescenceIor !== undefined ? { iridescenceIor: src.iridescenceIor } : {}),
    ...(src.anisotropyStrength !== undefined ? { anisotropy: src.anisotropyStrength } : {}),
    ...(src.anisotropyRotation !== undefined ? { anisotropyRotation: src.anisotropyRotation } : {}),
    castShadow: true,
    receiveShadow: true,
  };
}
