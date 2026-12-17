import { Color, type ColorLike, clamp } from '@ure/math';
import type { TextureHandle } from './handles';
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
  readonly cullMode?: CullMode | undefined;
  readonly depthTest?: boolean | undefined;
  readonly depthWrite?: boolean | undefined;
  readonly depthCompare?: DepthCompare | undefined;
  readonly baseColor?: ColorLike | undefined;
  readonly emissive?: ColorLike | undefined;
  readonly metallic?: number | undefined;
  readonly roughness?: number | undefined;
  readonly normalScale?: number | undefined;
  readonly occlusionStrength?: number | undefined;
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
    this.cullMode = options.cullMode ?? 'back';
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

  public toPipelineState(): RenderPipelineState {
    return {
      cullMode: this.cullMode,
      depthTest: this.depthTest,
      depthWrite: this.depthWrite,
      depthCompare: this.depthCompare,
      blend: this.alphaMode === 'blend',
      blendMode: this.blendMode,
    };
  }
}
