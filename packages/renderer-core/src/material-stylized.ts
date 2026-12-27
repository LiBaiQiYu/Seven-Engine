import { Color, type ColorLike, clamp } from '@ure/math';
import type { TextureHandle } from './handles';

/**
 * Stylized unit/prop shading, 4-layer height-blended terrain splatting, and screen-space GTAO
 * contracts (ADR-0025). Pure backend-agnostic data structures with zero WebGL2/DOM dependencies.
 */

/**
 * Stylized PBR shading extensions for high-readability MOBA/stylized characters & props:
 * - Local-Y vertical luminance gradient (feet-dark -> head/crown-bright grounding)
 * - Decoupled Fresnel Rim Light with sky-hemisphere bias
 * - Dynamic hover/selection highlight Fresnel rim
 * - Optional world-space Triplanar UV projection for zero-stretch simple geometry
 * - Dual-lobe Clearcoat specular layer
 */
export interface StylizedMaterialParams {
  /** Strength `[0, 1]` of the local-Y vertical color/luminance gradient (default `0`). */
  gradientStrength: number;
  /** Multiplier applied near `gradientMinY` (feet/base grounding shadow). */
  readonly gradientBottomColor: Color;
  /** Multiplier applied near `gradientMaxY` (upper shoulders/crown luminance lift). */
  readonly gradientTopColor: Color;
  /** Local-space Y coordinate corresponding to bottom of gradient (default `0`). */
  gradientMinY: number;
  /** Local-space Y coordinate corresponding to top of gradient (default `1.6`). */
  gradientMaxY: number;
  /** Decoupled Fresnel Rim Light tint for strong silhouette readability. */
  readonly rimColor: Color;
  /** Rim Light intensity `[0, 4]` (default `0`). */
  rimIntensity: number;
  /** Rim Light Fresnel exponent `[1, 8]` (default `3.0`). */
  rimPower: number;
  /** Sky hemisphere weighting `[0, 1]` on Rim Light (`0` = uniform, `0.65` = top-lit Valve style). */
  rimSkyBias: number;
  /** Interactive hover/selection/target highlight Fresnel color. */
  readonly highlightColor: Color;
  /** Interactive highlight intensity `[0, 5]` (default `0`). */
  highlightIntensity: number;
  /** World-space Triplanar UV scale in tiles/meter (`0` = standard mesh UVs; `> 0` = Triplanar). */
  triplanarScale: number;
  /** Dual-lobe Clearcoat specular strength `[0, 1]` (default `0`). */
  clearcoat: number;
  /** Clearcoat microfacet roughness `[0.04, 1]` (default `0.12`). */
  clearcoatRoughness: number;
}

export interface StylizedMaterialParamsOptions {
  readonly gradientStrength?: number | undefined;
  readonly gradientBottomColor?: ColorLike | undefined;
  readonly gradientTopColor?: ColorLike | undefined;
  readonly gradientMinY?: number | undefined;
  readonly gradientMaxY?: number | undefined;
  readonly rimColor?: ColorLike | undefined;
  readonly rimIntensity?: number | undefined;
  readonly rimPower?: number | undefined;
  readonly rimSkyBias?: number | undefined;
  readonly highlightColor?: ColorLike | undefined;
  readonly highlightIntensity?: number | undefined;
  readonly triplanarScale?: number | undefined;
  readonly clearcoat?: number | undefined;
  readonly clearcoatRoughness?: number | undefined;
}

export function createStylizedMaterialParams(
  options?: StylizedMaterialParamsOptions,
): StylizedMaterialParams {
  return {
    gradientStrength: clamp(options?.gradientStrength ?? 0, 0, 1),
    gradientBottomColor: new Color().copy(
      options?.gradientBottomColor ?? { r: 0.66, g: 0.7, b: 0.76, a: 1 },
    ),
    gradientTopColor: new Color().copy(
      options?.gradientTopColor ?? { r: 1.14, g: 1.12, b: 1.07, a: 1 },
    ),
    gradientMinY: options?.gradientMinY ?? 0,
    gradientMaxY: options?.gradientMaxY ?? 1.6,
    rimColor: new Color().copy(options?.rimColor ?? { r: 0.56, g: 0.82, b: 1.0, a: 1 }),
    rimIntensity: clamp(options?.rimIntensity ?? 0, 0, 4),
    rimPower: clamp(options?.rimPower ?? 3.0, 1, 8),
    rimSkyBias: clamp(options?.rimSkyBias ?? 0.55, 0, 1),
    highlightColor: new Color().copy(options?.highlightColor ?? { r: 1.0, g: 0.28, b: 0.22, a: 1 }),
    highlightIntensity: clamp(options?.highlightIntensity ?? 0, 0, 5),
    triplanarScale: clamp(options?.triplanarScale ?? 0, 0, 32),
    clearcoat: clamp(options?.clearcoat ?? 0, 0, 1),
    clearcoatRoughness: clamp(options?.clearcoatRoughness ?? 0.12, 0.04, 1),
  };
}

/**
 * 4-Layer Height-Blended Terrain Material parameters using two 2×2 packed tileable PBR atlases,
 * world-space Triplanar cliff projection, biome-masked Steep POM, and painterly macro variation.
 */
export interface TerrainSplatParams {
  /** World-UV RGBA splat weight map (`R=layer0, G=layer1, B=layer2, A=layer3`). */
  weightMap: TextureHandle | null;
  /** 2×2 packed tileable sRGB Albedo atlas (`0=TL, 1=TR, 2=BL, 3=BR`). */
  albedoAtlas: TextureHandle | null;
  /** 2×2 packed tileable PBR detail atlas (`RG=tangent normal XY, B=roughness, A=height`). */
  normalHeightAtlas: TextureHandle | null;
  /** Per-layer UV tiling frequency across the terrain (`tiles per [0, 1] terrain UV`). */
  layerTileScales: [number, number, number, number];
  /** Non-square UV tiling aspect multiplier `[uAspect, vAspect]` applied to planar layers (default `[1, 1]`). */
  layerTileAspect: [number, number];
  /** Per-layer POM relief multiplier `[0, 1]` (keeps grass soft while carving deep stone relief). */
  layerPomWeights: [number, number, number, number];
  /** Per-layer tangent normal strength `[0, 3]`. */
  layerNormalScales: [number, number, number, number];
  /** Height-blend transition width `[0.03, 0.6]` (smaller = sharper crack/crevice intrusion). */
  heightBlendContrast: number;
  /** Atlas quadrant index (`0..3`) projected via world-space Triplanar UVs on steep cliffs. */
  triplanarCliffLayer: number;
  /** World-space tiles-per-meter frequency for Triplanar cliff rock projection. */
  triplanarScale: number;
  /** Geometric `N.y` blend bounds `[steepEnd, flatStart]` (`0 < steepEnd < flatStart <= 1`). */
  cliffSlopeRange: [number, number];
  /** Large-scale painterly macro color/value modulation strength `[0, 0.45]` to break tiling. */
  macroVariationStrength: number;
  /** World-space frequency of macro painterly color variation. */
  macroScale: number;
  /** Blend factor `[0, 1]` for optional `material.baseColorTexture` macro biome color tinting. */
  biomeTintStrength: number;
  /** Steep POM vertical relief depth (`0` disables POM). */
  pomScale: number;
  /** Steep POM max ray-march layers (`4..24`). */
  pomSteps: number;
  /** POM directional sun micro self-shadowing `[0, 1]`. */
  pomSelfShadow: number;
  /** POM recessed mortar crevice AO `[0, 1]`. */
  pomCavity: number;
  /** World-space waterline elevation for shoreline wetness band (default `0`). */
  shoreWetLevel: number;
  /** Vertical height above `shoreWetLevel` over which shoreline wetness fades out (`<= 0` disables). */
  shoreWetBandHeight: number;
  /** Maximum shoreline wetness darkening/glossiness strength `[0, 1]` (default `0`). */
  shoreWetStrength: number;
  /** Enable `4×2` dual-biome atlas (`0..3` = Biome A, `4..7` = Biome B) blended by `baseColorTexture.a`. */
  dualBiome: boolean;
}

export interface TerrainSplatParamsOptions {
  readonly weightMap?: TextureHandle | null | undefined;
  readonly albedoAtlas?: TextureHandle | null | undefined;
  readonly normalHeightAtlas?: TextureHandle | null | undefined;
  readonly layerTileScales?: readonly [number, number, number, number] | undefined;
  readonly layerTileAspect?: readonly [number, number] | undefined;
  readonly layerPomWeights?: readonly [number, number, number, number] | undefined;
  readonly layerNormalScales?: readonly [number, number, number, number] | undefined;
  readonly heightBlendContrast?: number | undefined;
  readonly triplanarCliffLayer?: number | undefined;
  readonly triplanarScale?: number | undefined;
  readonly cliffSlopeRange?: readonly [number, number] | undefined;
  readonly macroVariationStrength?: number | undefined;
  readonly macroScale?: number | undefined;
  readonly biomeTintStrength?: number | undefined;
  readonly pomScale?: number | undefined;
  readonly pomSteps?: number | undefined;
  readonly pomSelfShadow?: number | undefined;
  readonly pomCavity?: number | undefined;
  readonly shoreWetLevel?: number | undefined;
  readonly shoreWetBandHeight?: number | undefined;
  readonly shoreWetStrength?: number | undefined;
  readonly dualBiome?: boolean | undefined;
}

export function createTerrainSplatParams(options?: TerrainSplatParamsOptions): TerrainSplatParams {
  const ts = options?.layerTileScales ?? [9, 10, 12, 8];
  const ta = options?.layerTileAspect ?? [1, 1];
  const pw = options?.layerPomWeights ?? [0.0, 0.22, 1.0, 0.35];
  const ns = options?.layerNormalScales ?? [0.85, 1.0, 1.45, 1.35];
  const sr = options?.cliffSlopeRange ?? [0.68, 0.88];
  const low = clamp(Math.min(sr[0], sr[1]), 0.1, 0.96);
  const high = clamp(Math.max(sr[0], sr[1]), low + 0.02, 0.995);

  return {
    weightMap: options?.weightMap ?? null,
    albedoAtlas: options?.albedoAtlas ?? null,
    normalHeightAtlas: options?.normalHeightAtlas ?? null,
    layerTileScales: [
      Math.max(0.25, ts[0]),
      Math.max(0.25, ts[1]),
      Math.max(0.25, ts[2]),
      Math.max(0.25, ts[3]),
    ],
    layerTileAspect: [Math.max(0.05, ta[0]), Math.max(0.05, ta[1])],
    layerPomWeights: [
      clamp(pw[0], 0, 1),
      clamp(pw[1], 0, 1),
      clamp(pw[2], 0, 1),
      clamp(pw[3], 0, 1),
    ],
    layerNormalScales: [
      clamp(ns[0], 0, 3),
      clamp(ns[1], 0, 3),
      clamp(ns[2], 0, 3),
      clamp(ns[3], 0, 3),
    ],
    heightBlendContrast: clamp(options?.heightBlendContrast ?? 0.16, 0.03, 0.6),
    triplanarCliffLayer: clamp(Math.floor(options?.triplanarCliffLayer ?? 3), 0, 3),
    triplanarScale: clamp(options?.triplanarScale ?? 0.38, 0.05, 8),
    cliffSlopeRange: [low, high],
    macroVariationStrength: clamp(options?.macroVariationStrength ?? 0.16, 0, 0.45),
    macroScale: clamp(options?.macroScale ?? 0.085, 0.01, 2),
    biomeTintStrength: clamp(options?.biomeTintStrength ?? 0.72, 0, 1),
    pomScale: clamp(options?.pomScale ?? 0.065, 0, 0.25),
    pomSteps: clamp(Math.round(options?.pomSteps ?? 16), 4, 24),
    pomSelfShadow: clamp(options?.pomSelfShadow ?? 0.65, 0, 1),
    pomCavity: clamp(options?.pomCavity ?? 0.42, 0, 1),
    shoreWetLevel: options?.shoreWetLevel ?? 0,
    shoreWetBandHeight: Math.max(0, options?.shoreWetBandHeight ?? 0),
    shoreWetStrength: clamp(options?.shoreWetStrength ?? 0, 0, 1),
    dualBiome: options?.dualBiome ?? false,
  };
}

export type GtaoDebugView = 'final' | 'ao-only';

/**
 * Half-Resolution Ground-Truth Ambient Occlusion (GTAO) + Depth-Aware Bilateral Blur configuration.
 */
export interface GtaoConfig {
  enabled: boolean;
  /** World-space horizon sampling radius in meters (`0.2..6.0`, default `1.35`). */
  radius: number;
  /** Occlusion darkening strength (`0..2.0`, default `0.78`). */
  intensity: number;
  /** Normal-angle self-occlusion bias (`0.01..0.35`, default `0.06`). */
  bias: number;
  /** Steps per horizon direction (`2..5`, default `3`; 4 directions × 2 sides × steps). */
  steps: number;
  /** Depth-edge preservation sharpness during bilateral blur & upsample (`4..80`, default `28`). */
  bilateralSharpness: number;
  /** Enable Jimenez multi-bounce chromatic AO approximation to prevent muddy gray crevices. */
  multiBounce: boolean;
  /** Debug visualization mode (`'final'` or `'ao-only'`). */
  debugView: GtaoDebugView;
}

export function createDefaultGtaoConfig(overrides?: Partial<GtaoConfig>): GtaoConfig {
  return {
    enabled: overrides?.enabled ?? false,
    radius: clamp(overrides?.radius ?? 1.35, 0.2, 6.0),
    intensity: clamp(overrides?.intensity ?? 0.78, 0, 2.0),
    bias: clamp(overrides?.bias ?? 0.06, 0.01, 0.35),
    steps: clamp(Math.round(overrides?.steps ?? 3), 2, 5),
    bilateralSharpness: clamp(overrides?.bilateralSharpness ?? 28, 4, 80),
    multiBounce: overrides?.multiBounce ?? true,
    debugView: overrides?.debugView ?? 'final',
  };
}
