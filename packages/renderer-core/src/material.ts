import { Color, type ColorLike, clamp } from '@ure/math';
import type { TextureHandle } from './handles';
import type { AlphaMode, CullMode, DepthCompare, RenderPipelineState } from './pipeline-state';

/**
 * Backend-agnostic material contract supporting `unlit`, `lit-basic`, and Metallic-Roughness `pbr`
 * (URE-TD-001 §9.5, ADR-0006).
 */

export type MaterialShadingModel = 'unlit' | 'lit-basic' | 'pbr';

export interface MaterialOptions {
  readonly id: string;
  readonly name?: string | undefined;
  readonly shadingModel?: MaterialShadingModel | undefined;
  readonly alphaMode?: AlphaMode | undefined;
  readonly alphaCutoff?: number | undefined;
  readonly cullMode?: CullMode | undefined;
  readonly depthTest?: boolean | undefined;
  readonly depthWrite?: boolean | undefined;
  readonly depthCompare?: DepthCompare | undefined;
  readonly baseColor?: ColorLike | undefined;
  readonly baseColorTexture?: TextureHandle | null | undefined;
  readonly metallic?: number | undefined;
  readonly roughness?: number | undefined;
  /** glTF 2.0 packed texture (`G = roughness`, `B = metallic`). */
  readonly metallicRoughnessTexture?: TextureHandle | null | undefined;
  readonly normalTexture?: TextureHandle | null | undefined;
  readonly normalScale?: number | undefined;
  /** Ambient occlusion texture (`R` channel). */
  readonly occlusionTexture?: TextureHandle | null | undefined;
  readonly occlusionStrength?: number | undefined;
  readonly emissiveColor?: ColorLike | undefined;
  readonly emissiveTexture?: TextureHandle | null | undefined;
  readonly specularStrength?: number | undefined;
  readonly shininess?: number | undefined;
  readonly castShadow?: boolean | undefined;
  readonly receiveShadow?: boolean | undefined;
  readonly uvScale?: readonly [number, number] | undefined;
  readonly uvOffset?: readonly [number, number] | undefined;
}

export class Material {
  public readonly id: string;
  public name: string;
  public shadingModel: MaterialShadingModel;
  public alphaMode: AlphaMode;
  public alphaCutoff: number;
  public cullMode: CullMode;
  public depthTest: boolean;
  public depthWrite: boolean;
  public depthCompare: DepthCompare;

  public readonly baseColor: Color;
  public baseColorTexture: TextureHandle | null;
  public metallic: number;
  public roughness: number;
  public metallicRoughnessTexture: TextureHandle | null;
  public normalTexture: TextureHandle | null;
  public normalScale: number;
  public occlusionTexture: TextureHandle | null;
  public occlusionStrength: number;
  public readonly emissiveColor: Color;
  public emissiveTexture: TextureHandle | null;
  public specularStrength: number;
  public shininess: number;
  public castShadow: boolean;
  public receiveShadow: boolean;
  public uvScale: [number, number];
  public uvOffset: [number, number];

  public constructor(options: MaterialOptions) {
    this.id = options.id;
    this.name = options.name ?? options.id;
    this.shadingModel = options.shadingModel ?? 'pbr';
    this.alphaMode = options.alphaMode ?? 'opaque';
    this.alphaCutoff = options.alphaCutoff ?? 0.5;
    this.cullMode = options.cullMode ?? 'back';
    this.depthTest = options.depthTest ?? true;
    this.depthWrite = options.depthWrite ?? this.alphaMode !== 'blend';
    this.depthCompare = options.depthCompare ?? 'less';

    this.baseColor = new Color().copy(options.baseColor ?? Color.WHITE);
    this.baseColorTexture = options.baseColorTexture ?? null;
    this.metallic = clamp(options.metallic ?? 0.0, 0, 1);
    this.roughness = clamp(options.roughness ?? 0.5, 0.04, 1);
    this.metallicRoughnessTexture = options.metallicRoughnessTexture ?? null;
    this.normalTexture = options.normalTexture ?? null;
    this.normalScale = options.normalScale ?? 1.0;
    this.occlusionTexture = options.occlusionTexture ?? null;
    this.occlusionStrength = clamp(options.occlusionStrength ?? 1.0, 0, 1);
    this.emissiveColor = new Color().copy(options.emissiveColor ?? Color.BLACK);
    this.emissiveTexture = options.emissiveTexture ?? null;
    this.specularStrength = options.specularStrength ?? 0.25;
    this.shininess = options.shininess ?? 32;
    this.castShadow = options.castShadow ?? this.alphaMode !== 'blend';
    this.receiveShadow = options.receiveShadow ?? true;
    this.uvScale = options.uvScale ? [options.uvScale[0], options.uvScale[1]] : [1, 1];
    this.uvOffset = options.uvOffset ? [options.uvOffset[0], options.uvOffset[1]] : [0, 0];
  }

  public get isTransparent(): boolean {
    return this.alphaMode === 'blend';
  }

  public getPipelineState(): RenderPipelineState {
    return {
      depthTest: this.depthTest,
      depthWrite: this.depthWrite,
      depthCompare: this.depthCompare,
      cullMode: this.cullMode,
      blend: this.alphaMode === 'blend',
    };
  }
}
