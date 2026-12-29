import { Color, type ColorLike, clamp } from '@ure/math';
import type { TextureHandle } from './handles';
import type { MaterialOptions } from './material-types';
import type {
  AlphaMode,
  BlendMode,
  CullMode,
  DepthCompare,
  RenderPipelineState,
} from './pipeline-state';

export type CoreShadingModel = 'pbr' | 'unlit';

export interface CoreMaterialOptions {
  readonly id: string;
  readonly shadingModel?: CoreShadingModel | undefined;
  readonly alphaMode?: AlphaMode | undefined;
  readonly blendMode?: BlendMode | undefined;
  readonly alphaCutoff?: number | undefined;
  readonly alphaToCoverage?: boolean | undefined;
  readonly cullMode?: CullMode | undefined;
  readonly doubleSided?: boolean | undefined;
  readonly depthTest?: boolean | undefined;
  readonly depthWrite?: boolean | undefined;
  readonly depthCompare?: DepthCompare | undefined;
  readonly baseColor?: ColorLike | undefined;
  readonly emissive?: ColorLike | undefined;
  readonly metallic?: number | undefined;
  readonly roughness?: number | undefined;
  readonly normalScale?: number | undefined;
  readonly occlusionStrength?: number | undefined;
  readonly uvScale?: readonly [number, number] | undefined;
  readonly uvOffset?: readonly [number, number] | undefined;
  readonly polygonOffsetFactor?: number | undefined;
  readonly polygonOffsetUnits?: number | undefined;
  readonly baseColorTexture?: TextureHandle | null | undefined;
  readonly normalTexture?: TextureHandle | null | undefined;
  readonly metallicRoughnessTexture?: TextureHandle | null | undefined;
  readonly occlusionTexture?: TextureHandle | null | undefined;
  readonly emissiveTexture?: TextureHandle | null | undefined;
  readonly castShadow?: boolean | undefined;
  readonly receiveShadow?: boolean | undefined;
}

/** Minimal PBR/Unlit material for the lightweight Seven Graphics Core path (ADR-0091). */
export class CoreMaterial {
  public readonly id: string;
  public shadingModel: CoreShadingModel;
  public alphaMode: AlphaMode;
  public blendMode: BlendMode;
  public alphaCutoff: number;
  public alphaToCoverage: boolean;
  public cullMode: CullMode;
  public depthTest: boolean;
  public depthWrite: boolean;
  public depthCompare: DepthCompare;
  public readonly baseColor: Color;
  public readonly emissive: Color;
  public metallic: number;
  public roughness: number;
  public normalScale: number;
  public occlusionStrength: number;
  public uvScale: [number, number];
  public uvOffset: [number, number];
  public polygonOffsetFactor: number;
  public polygonOffsetUnits: number;
  public baseColorTexture: TextureHandle | null;
  public normalTexture: TextureHandle | null;
  public metallicRoughnessTexture: TextureHandle | null;
  public occlusionTexture: TextureHandle | null;
  public emissiveTexture: TextureHandle | null;
  public castShadow: boolean;
  public receiveShadow: boolean;

  public constructor(options: CoreMaterialOptions) {
    this.id = options.id;
    this.shadingModel = options.shadingModel ?? 'pbr';
    this.alphaMode = options.alphaMode ?? 'opaque';
    this.blendMode = options.blendMode ?? 'alpha';
    this.alphaCutoff = options.alphaCutoff ?? 0.5;
    this.alphaToCoverage = options.alphaToCoverage ?? false;
    this.cullMode = options.doubleSided ? 'none' : (options.cullMode ?? 'back');
    this.depthTest = options.depthTest ?? true;
    this.depthWrite = options.depthWrite ?? this.alphaMode !== 'blend';
    this.depthCompare = options.depthCompare ?? 'less';
    this.baseColor = new Color(
      options.baseColor?.r ?? 1,
      options.baseColor?.g ?? 1,
      options.baseColor?.b ?? 1,
      options.baseColor?.a ?? 1,
    );
    this.emissive = new Color(
      options.emissive?.r ?? 0,
      options.emissive?.g ?? 0,
      options.emissive?.b ?? 0,
      1,
    );
    this.metallic = clamp(options.metallic ?? 0, 0, 1);
    this.roughness = clamp(options.roughness ?? 0.5, 0.04, 1);
    this.normalScale = options.normalScale ?? 1;
    this.occlusionStrength = clamp(options.occlusionStrength ?? 1, 0, 1);
    this.uvScale = options.uvScale ? [options.uvScale[0], options.uvScale[1]] : [1, 1];
    this.uvOffset = options.uvOffset ? [options.uvOffset[0], options.uvOffset[1]] : [0, 0];
    this.polygonOffsetFactor = options.polygonOffsetFactor ?? 0;
    this.polygonOffsetUnits = options.polygonOffsetUnits ?? 0;
    this.baseColorTexture = options.baseColorTexture ?? null;
    this.normalTexture = options.normalTexture ?? null;
    this.metallicRoughnessTexture = options.metallicRoughnessTexture ?? null;
    this.occlusionTexture = options.occlusionTexture ?? null;
    this.emissiveTexture = options.emissiveTexture ?? null;
    this.castShadow = options.castShadow ?? this.alphaMode !== 'blend';
    this.receiveShadow = options.receiveShadow ?? true;
  }

  public get isTransparent(): boolean {
    return this.alphaMode === 'blend';
  }

  /** Deep-clone material fields (keeping opaque GPU texture handles) with optional overrides (ADR-0102). */
  public clone(idOrOverrides?: string | Partial<CoreMaterialOptions>): CoreMaterial {
    const ov = typeof idOrOverrides === 'string' ? { id: idOrOverrides } : (idOrOverrides ?? {});
    return new CoreMaterial({
      id: ov.id ?? `${this.id}_clone`,
      shadingModel: ov.shadingModel ?? this.shadingModel,
      alphaMode: ov.alphaMode ?? this.alphaMode,
      blendMode: ov.blendMode ?? this.blendMode,
      alphaCutoff: ov.alphaCutoff ?? this.alphaCutoff,
      alphaToCoverage: ov.alphaToCoverage ?? this.alphaToCoverage,
      cullMode: ov.doubleSided ? 'none' : (ov.cullMode ?? this.cullMode),
      depthTest: ov.depthTest ?? this.depthTest,
      depthWrite: ov.depthWrite ?? this.depthWrite,
      depthCompare: ov.depthCompare ?? this.depthCompare,
      baseColor: ov.baseColor ?? {
        r: this.baseColor.r,
        g: this.baseColor.g,
        b: this.baseColor.b,
        a: this.baseColor.a,
      },
      emissive: ov.emissive ?? {
        r: this.emissive.r,
        g: this.emissive.g,
        b: this.emissive.b,
        a: 1,
      },
      metallic: ov.metallic ?? this.metallic,
      roughness: ov.roughness ?? this.roughness,
      normalScale: ov.normalScale ?? this.normalScale,
      occlusionStrength: ov.occlusionStrength ?? this.occlusionStrength,
      uvScale: ov.uvScale ?? [this.uvScale[0], this.uvScale[1]],
      uvOffset: ov.uvOffset ?? [this.uvOffset[0], this.uvOffset[1]],
      polygonOffsetFactor: ov.polygonOffsetFactor ?? this.polygonOffsetFactor,
      polygonOffsetUnits: ov.polygonOffsetUnits ?? this.polygonOffsetUnits,
      baseColorTexture:
        ov.baseColorTexture !== undefined ? ov.baseColorTexture : this.baseColorTexture,
      normalTexture: ov.normalTexture !== undefined ? ov.normalTexture : this.normalTexture,
      metallicRoughnessTexture:
        ov.metallicRoughnessTexture !== undefined
          ? ov.metallicRoughnessTexture
          : this.metallicRoughnessTexture,
      occlusionTexture:
        ov.occlusionTexture !== undefined ? ov.occlusionTexture : this.occlusionTexture,
      emissiveTexture: ov.emissiveTexture !== undefined ? ov.emissiveTexture : this.emissiveTexture,
      castShadow: ov.castShadow ?? this.castShadow,
      receiveShadow: ov.receiveShadow ?? this.receiveShadow,
    });
  }

  public toPipelineState(): RenderPipelineState {
    return {
      cullMode: this.cullMode,
      depthTest: this.depthTest,
      depthWrite: this.depthWrite,
      depthCompare: this.depthCompare,
      blend: this.alphaMode === 'blend',
      blendMode: this.blendMode,
      ...(this.polygonOffsetFactor !== 0 || this.polygonOffsetUnits !== 0
        ? {
            polygonOffsetFactor: this.polygonOffsetFactor,
            polygonOffsetUnits: this.polygonOffsetUnits,
          }
        : {}),
      ...(this.alphaToCoverage ? { alphaToCoverage: true } : {}),
    };
  }
}

/**
 * Losslessly project a `CoreMaterial` into Full `MaterialOptions` without importing `Material`
 * or any Full-pipeline module into the lightweight Core bundle (ADR-0143).
 */
export function coreMaterialToMaterialOptions(mat: CoreMaterial): MaterialOptions {
  return {
    id: mat.id,
    shadingModel: mat.shadingModel,
    alphaMode: mat.alphaMode,
    blendMode: mat.blendMode,
    alphaCutoff: mat.alphaCutoff,
    alphaToCoverage: mat.alphaToCoverage,
    cullMode: mat.cullMode,
    depthTest: mat.depthTest,
    depthWrite: mat.depthWrite,
    depthCompare: mat.depthCompare,
    baseColor: {
      r: mat.baseColor.r,
      g: mat.baseColor.g,
      b: mat.baseColor.b,
      a: mat.baseColor.a,
    },
    emissiveColor: {
      r: mat.emissive.r,
      g: mat.emissive.g,
      b: mat.emissive.b,
      a: 1,
    },
    metallic: mat.metallic,
    roughness: mat.roughness,
    normalScale: mat.normalScale,
    occlusionStrength: mat.occlusionStrength,
    uvScale: [mat.uvScale[0], mat.uvScale[1]],
    uvOffset: [mat.uvOffset[0], mat.uvOffset[1]],
    polygonOffsetFactor: mat.polygonOffsetFactor,
    polygonOffsetUnits: mat.polygonOffsetUnits,
    baseColorTexture: mat.baseColorTexture,
    normalTexture: mat.normalTexture,
    metallicRoughnessTexture: mat.metallicRoughnessTexture,
    occlusionTexture: mat.occlusionTexture,
    emissiveTexture: mat.emissiveTexture,
    castShadow: mat.castShadow,
    receiveShadow: mat.receiveShadow,
  };
}
