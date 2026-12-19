import type { ColorLike } from '@ure/math';
import type { TextureHandle } from './handles';
import type { AlphaMode, BlendMode, CullMode, DepthCompare } from './pipeline-state';
import type { StylizedMaterialParamsOptions, TerrainSplatParamsOptions } from './material-stylized';
import type {
  DissolveParams,
  HologramParams,
  ParallaxParams,
  SubsurfaceParams,
} from './surface-fx';
import type { WaterMaterialParams } from './water-params';
import type { FoliageWindParams } from './wind-grass';

/**
 * Backend-agnostic material contract supporting `unlit`, `lit-basic`, Metallic-Roughness `pbr`,
 * screen-space `distortion`, Gerstner fluid `water`, and `shadow-only` catcher (ADR-0006, ADR-0099).
 */
export type MaterialShadingModel =
  'unlit' | 'lit-basic' | 'pbr' | 'distortion' | 'water' | 'shadow-only';

/** Optical refraction surface mode (ADR-0014 / ADR-0016 / ADR-0022). */
export type RefractionStyle = 'lens' | 'water' | 'shield' | 'portal';

/** Screen-space distortion field shape (ADR-0015 / ADR-0016). */
export type DistortionMode = 'vortex' | 'shockwave' | 'heatwave';

export interface MaterialOptions {
  readonly id: string;
  readonly name?: string | undefined;
  readonly shadingModel?: MaterialShadingModel | undefined;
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
  readonly baseColorTexture?: TextureHandle | null | undefined;
  readonly metallic?: number | undefined;
  readonly roughness?: number | undefined;
  readonly metallicRoughnessTexture?: TextureHandle | null | undefined;
  readonly normalTexture?: TextureHandle | null | undefined;
  readonly normalScale?: number | undefined;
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
  readonly polygonOffsetFactor?: number | undefined;
  readonly polygonOffsetUnits?: number | undefined;
  readonly transmission?: number | undefined;
  readonly ior?: number | undefined;
  readonly refractionThickness?: number | undefined;
  readonly chromaticDispersion?: number | undefined;
  readonly fresnelRimColor?: ColorLike | undefined;
  readonly fresnelRimIntensity?: number | undefined;
  readonly fresnelPower?: number | undefined;
  readonly refractionTint?: ColorLike | undefined;
  readonly refractionDepthPrePass?: boolean | undefined;
  readonly refractionStyle?: RefractionStyle | undefined;
  readonly refractionPhase?: number | undefined;
  readonly refractionWaveScale?: number | undefined;
  readonly refractionWaveStrength?: number | undefined;
  readonly depthAbsorption?: number | undefined;
  readonly intersectionEdgeWidth?: number | undefined;
  readonly intersectionEdgeColor?: ColorLike | undefined;
  readonly intersectionEdgeIntensity?: number | undefined;
  readonly distortionMode?: DistortionMode | undefined;
  readonly distortionNoiseScale?: number | undefined;
  readonly distortionStrength?: number | undefined;
  readonly distortionSwirl?: number | undefined;
  readonly distortionHorizonRadius?: number | undefined;
  readonly distortionRingColor?: ColorLike | undefined;
  readonly distortionRingIntensity?: number | undefined;
  readonly distortionChromatic?: number | undefined;
  readonly distortionPhase?: number | undefined;
  readonly water?: Partial<WaterMaterialParams> | undefined;
  readonly wetness?: number | undefined;
  readonly wetPuddleScale?: number | undefined;
  readonly ssrIntensity?: number | undefined;
  readonly subsurface?: Partial<SubsurfaceParams> | undefined;
  readonly dissolve?: Partial<DissolveParams> | undefined;
  readonly hologram?: Partial<HologramParams> | undefined;
  readonly foliageWind?: Partial<FoliageWindParams> | undefined;
  readonly parallax?: Partial<ParallaxParams> | undefined;
  readonly stylized?: StylizedMaterialParamsOptions | undefined;
  readonly terrainSplat?: TerrainSplatParamsOptions | undefined;
  /** Optional Charlie fabric sheen tint (linear RGB, ADR-0103). */
  readonly sheenColor?: ColorLike | undefined;
  /** Optional Charlie fabric sheen roughness `[0.04, 1]` (default `0.5`, ADR-0103). */
  readonly sheenRoughness?: number | undefined;
  /** Optional thin-film iridescence blend factor `[0, 1]` (default `0`, ADR-0103). */
  readonly iridescence?: number | undefined;
  /** Optional thin-film iridescence IOR `[1.0, 2.5]` (default `1.3`, ADR-0103). */
  readonly iridescenceIor?: number | undefined;
  /** Optional anisotropic GGX stretch `[0, 1]` (default `0`, ADR-0103). */
  readonly anisotropy?: number | undefined;
  /** Optional tangent-plane anisotropy rotation in radians (default `0`, ADR-0103). */
  readonly anisotropyRotation?: number | undefined;
}
