import { Color, type ColorLike, clamp } from '@ure/math';
import type { TextureHandle } from './handles';
import type {
  AlphaMode,
  BlendMode,
  CullMode,
  DepthCompare,
  RenderPipelineState,
} from './pipeline-state';
import {
  type StylizedMaterialParams,
  type StylizedMaterialParamsOptions,
  type TerrainSplatParams,
  type TerrainSplatParamsOptions,
  createStylizedMaterialParams,
  createTerrainSplatParams,
} from './material-stylized';
import {
  type DissolveParams,
  type HologramParams,
  type ParallaxParams,
  type SubsurfaceParams,
  createDissolveParams,
  createHologramParams,
  createParallaxParams,
  createSubsurfaceParams,
} from './surface-fx';
import { type WaterMaterialParams, createDefaultWaterMaterialParams } from './water-params';
import { type FoliageWindParams, createFoliageWindParams } from './wind-grass';

/**
 * Backend-agnostic material contract supporting `unlit`, `lit-basic`, Metallic-Roughness `pbr`,
 * screen-space `distortion`, and Gerstner fluid `water` (URE-TD-001 §9.5, ADR-0006, ADR-0017).
 */

export type MaterialShadingModel = 'unlit' | 'lit-basic' | 'pbr' | 'distortion' | 'water';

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
  readonly cullMode?: CullMode | undefined;
  /** Convenience flag forcing `cullMode: 'none'` for foliage, glass, shields, and double-sided decals. */
  readonly doubleSided?: boolean | undefined;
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
  /** Optical transmission `[0, 1]`; values `> 0.001` route material into `RefractionRenderPass` (ADR-0014). */
  readonly transmission?: number | undefined;
  /** Index of refraction `[1.0, 2.4]` controlling Snell screen-space light bending (default `1.22`). */
  readonly ior?: number | undefined;
  /** Screen-space refraction bend scale `[0, 2]` (default `0.45`). */
  readonly refractionThickness?: number | undefined;
  /** Prismatic RGB channel dispersion `[0, 1]` along refracted ray (default `0.32`). */
  readonly chromaticDispersion?: number | undefined;
  /** Grazing-angle optical Fresnel rim tint. */
  readonly fresnelRimColor?: ColorLike | undefined;
  /** Fresnel rim intensity `[0, 3]` (default `0.75`). */
  readonly fresnelRimIntensity?: number | undefined;
  /** Fresnel exponent `[1, 8]` (default `3.0`). */
  readonly fresnelPower?: number | undefined;
  /** Optical glass absorption tint multiplied onto refracted background. */
  readonly refractionTint?: ColorLike | undefined;
  /** Enable hardware depth pre-pass before refraction shading to prevent skeletal self-overdraw (default `true`). */
  readonly refractionDepthPrePass?: boolean | undefined;
  /** Optical surface shading preset: `'lens'` (cloak/glass), `'water'` (planar ripples/foam), `'shield'` (hex bubble/intersection). */
  readonly refractionStyle?: RefractionStyle | undefined;
  /** Animation phase in seconds driving planar water ripples and shield energy scanlines (ADR-0016). */
  readonly refractionPhase?: number | undefined;
  /** Spatial frequency multiplier for procedural water ripples or hexagonal shield grid (`[0.05, 32]`). */
  readonly refractionWaveScale?: number | undefined;
  /** Procedural surface normal perturbation amplitude `[0, 1]` for water ripples or shield shimmer. */
  readonly refractionWaveStrength?: number | undefined;
  /** Beer-Lambert linear depth absorption rate `[0, 8]` for shallow-to-deep water tinting. */
  readonly depthAbsorption?: number | undefined;
  /** World-space scene-depth intersection band width `[0, 4]` for water shoreline foam or shield contact glow. */
  readonly intersectionEdgeWidth?: number | undefined;
  /** HDR color tint for shoreline foam or shield-terrain intersection seam. */
  readonly intersectionEdgeColor?: ColorLike | undefined;
  /** Intensity multiplier `[0, 6]` for depth-intersection glow/foam (values `> 1` feed HDR Bloom). */
  readonly intersectionEdgeIntensity?: number | undefined;
  /** Distortion geometry shader mode (`'vortex'` black hole, `'shockwave'` blast ring, `'heatwave'` thermal plume). */
  readonly distortionMode?: DistortionMode | undefined;
  /** Spatial frequency multiplier `[0.1, 16]` for thermal heatwave turbulence. */
  readonly distortionNoiseScale?: number | undefined;
  /** Screen-space gravitational/optical lensing strength `[0, 3]` for `shadingModel: 'distortion'` (ADR-0015). */
  readonly distortionStrength?: number | undefined;
  /** Tangential vortex swirl intensity `[-10, 10]` for `shadingModel: 'distortion'`. */
  readonly distortionSwirl?: number | undefined;
  /** Normalized dark event-horizon core radius `[0, 0.65]` (`0` = pure shockwave with no black core). */
  readonly distortionHorizonRadius?: number | undefined;
  /** HDR Einstein photon-ring / shockwave glow tint. */
  readonly distortionRingColor?: ColorLike | undefined;
  /** HDR intensity multiplier for the photon ring (feeds into Bloom). */
  readonly distortionRingIntensity?: number | undefined;
  /** Chromatic dispersion split `[0, 1]` applied during distortion resolve. */
  readonly distortionChromatic?: number | undefined;
  /** Animated phase in radians driving vortex/ripple rotation. */
  readonly distortionPhase?: number | undefined;
  /** Fluid & ocean parameters used when `shadingModel === 'water'` (ADR-0017). */
  readonly water?: Partial<WaterMaterialParams> | undefined;
  /** Surface wetness `[0, 1]` darkening porous albedo, lowering roughness & boosting SSR (ADR-0018). */
  readonly wetness?: number | undefined;
  /** Procedural world-XZ rain puddle noise scale (`0` = uniform wetness, `> 0` = patchy puddles). */
  readonly wetPuddleScale?: number | undefined;
  /** Per-material screen-space reflection multiplier `[0, 2]` (default `1.0`). */
  readonly ssrIntensity?: number | undefined;
  /** Optional Subsurface Scattering (SSS) translucency config (ADR-0022). */
  readonly subsurface?: Partial<SubsurfaceParams> | undefined;
  /** Optional procedural 3D edge-glowing Dissolve config (ADR-0022). */
  readonly dissolve?: Partial<DissolveParams> | undefined;
  /** Optional sci-fi / arcane Hologram projection config (ADR-0022). */
  readonly hologram?: Partial<HologramParams> | undefined;
  /** Optional 3-tier hierarchical GPU vertex wind for dynamic trees & foliage (ADR-0023). */
  readonly foliageWind?: Partial<FoliageWindParams> | undefined;
  /** Optional Steep Parallax Occlusion Mapping (POM) relief detail config (URE-TD-001 §11.2). */
  readonly parallax?: Partial<ParallaxParams> | undefined;
  /** Optional Dota 2 / stylized unit & prop PBR extensions (gradient, rim, highlight, triplanar, clearcoat, ADR-0025). */
  readonly stylized?: StylizedMaterialParamsOptions | undefined;
  /** Optional 4-layer height-blended terrain splat & triplanar cliff config (ADR-0025). */
  readonly terrainSplat?: TerrainSplatParamsOptions | undefined;
}

export class Material {
  public readonly id: string;
  public name: string;
  public shadingModel: MaterialShadingModel;
  public alphaMode: AlphaMode;
  public blendMode: BlendMode;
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
  public transmission: number;
  public ior: number;
  public refractionThickness: number;
  public chromaticDispersion: number;
  public readonly fresnelRimColor: Color;
  public fresnelRimIntensity: number;
  public fresnelPower: number;
  public readonly refractionTint: Color;
  public refractionDepthPrePass: boolean;
  public refractionStyle: RefractionStyle;
  public refractionPhase: number;
  public refractionWaveScale: number;
  public refractionWaveStrength: number;
  public depthAbsorption: number;
  public intersectionEdgeWidth: number;
  public readonly intersectionEdgeColor: Color;
  public intersectionEdgeIntensity: number;
  public distortionMode: DistortionMode;
  public distortionNoiseScale: number;
  public distortionStrength: number;
  public distortionSwirl: number;
  public distortionHorizonRadius: number;
  public readonly distortionRingColor: Color;
  public distortionRingIntensity: number;
  public distortionChromatic: number;
  public distortionPhase: number;
  public water: WaterMaterialParams | null;
  public wetness: number;
  public wetPuddleScale: number;
  public ssrIntensity: number;
  public subsurface: SubsurfaceParams | null;
  public dissolve: DissolveParams | null;
  public hologram: HologramParams | null;
  public foliageWind: FoliageWindParams | null;
  public parallax: ParallaxParams | null;
  public stylized: StylizedMaterialParams | null;
  public terrainSplat: TerrainSplatParams | null;

  public constructor(options: MaterialOptions) {
    this.id = options.id;
    this.name = options.name ?? options.id;
    this.shadingModel = options.shadingModel ?? 'pbr';
    this.alphaMode = options.alphaMode ?? 'opaque';
    this.blendMode = options.blendMode ?? 'alpha';
    this.alphaCutoff = options.alphaCutoff ?? 0.5;
    this.cullMode = options.doubleSided ? 'none' : (options.cullMode ?? 'back');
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
    this.transmission = clamp(options.transmission ?? 0, 0, 1);
    this.ior = clamp(options.ior ?? 1.22, 1.0, 2.4);
    this.refractionThickness = clamp(options.refractionThickness ?? 0.45, 0, 2);
    this.chromaticDispersion = clamp(options.chromaticDispersion ?? 0.32, 0, 1);
    this.fresnelRimColor = new Color().copy(
      options.fresnelRimColor ?? { r: 0.52, g: 0.88, b: 1.0, a: 1 },
    );
    this.fresnelRimIntensity = clamp(options.fresnelRimIntensity ?? 0.75, 0, 3);
    this.fresnelPower = clamp(options.fresnelPower ?? 3.0, 1, 8);
    this.refractionTint = new Color().copy(
      options.refractionTint ?? { r: 0.92, g: 0.97, b: 1.0, a: 1 },
    );
    this.refractionDepthPrePass = options.refractionDepthPrePass ?? true;
    this.refractionStyle = options.refractionStyle ?? 'lens';
    this.refractionPhase = options.refractionPhase ?? 0;
    this.refractionWaveScale = clamp(options.refractionWaveScale ?? 1.0, 0.05, 32);
    this.refractionWaveStrength = clamp(options.refractionWaveStrength ?? 0.35, 0, 1);
    this.depthAbsorption = clamp(options.depthAbsorption ?? 0, 0, 8);
    this.intersectionEdgeWidth = clamp(options.intersectionEdgeWidth ?? 0, 0, 4);
    this.intersectionEdgeColor = new Color().copy(
      options.intersectionEdgeColor ?? { r: 0.72, g: 0.94, b: 1.0, a: 1 },
    );
    this.intersectionEdgeIntensity = clamp(options.intersectionEdgeIntensity ?? 0, 0, 6);
    this.distortionMode = options.distortionMode ?? 'vortex';
    this.distortionNoiseScale = clamp(options.distortionNoiseScale ?? 1.0, 0.1, 16);
    this.distortionStrength = clamp(options.distortionStrength ?? 0.9, 0, 3);
    this.distortionSwirl = clamp(options.distortionSwirl ?? 2.2, -10, 10);
    this.distortionHorizonRadius = clamp(options.distortionHorizonRadius ?? 0.24, 0, 0.65);
    this.distortionRingColor = new Color().copy(
      options.distortionRingColor ?? { r: 0.48, g: 0.34, b: 1.0, a: 1 },
    );
    this.distortionRingIntensity = clamp(options.distortionRingIntensity ?? 2.4, 0, 8);
    this.distortionChromatic = clamp(options.distortionChromatic ?? 0.65, 0, 1);
    this.distortionPhase = options.distortionPhase ?? 0;
    this.water =
      this.shadingModel === 'water' || options.water
        ? createDefaultWaterMaterialParams(options.water)
        : null;
    this.wetness = clamp(options.wetness ?? 0, 0, 1);
    this.wetPuddleScale = clamp(options.wetPuddleScale ?? 0, 0, 16);
    this.ssrIntensity = clamp(options.ssrIntensity ?? 1.0, 0, 2);
    this.subsurface = options.subsurface ? createSubsurfaceParams(options.subsurface) : null;
    this.dissolve = options.dissolve ? createDissolveParams(options.dissolve) : null;
    this.hologram = options.hologram ? createHologramParams(options.hologram) : null;
    this.foliageWind = options.foliageWind ? createFoliageWindParams(options.foliageWind) : null;
    this.parallax = options.parallax ? createParallaxParams(options.parallax) : null;
    this.stylized = options.stylized ? createStylizedMaterialParams(options.stylized) : null;
    this.terrainSplat = options.terrainSplat
      ? createTerrainSplatParams(options.terrainSplat)
      : null;
  }

  public get isTerrainSplat(): boolean {
    return Boolean(
      this.terrainSplat &&
      this.terrainSplat.weightMap &&
      this.terrainSplat.albedoAtlas &&
      this.terrainSplat.normalHeightAtlas,
    );
  }

  public get isWater(): boolean {
    return this.shadingModel === 'water';
  }

  public get isDistortion(): boolean {
    return this.shadingModel === 'distortion';
  }

  public get isTransparent(): boolean {
    return (
      this.alphaMode === 'blend' &&
      this.transmission <= 0.001 &&
      !this.isDistortion &&
      !this.isWater
    );
  }

  public get isRefractive(): boolean {
    return this.transmission > 0.001 && !this.isDistortion && !this.isWater;
  }

  public getPipelineState(): RenderPipelineState {
    return {
      depthTest: this.depthTest,
      depthWrite: this.depthWrite,
      depthCompare: this.depthCompare,
      cullMode: this.cullMode,
      blend: this.alphaMode === 'blend',
      blendMode: this.blendMode,
    };
  }
}
