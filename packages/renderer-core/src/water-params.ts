import { type ColorLike } from '@ure/math';
import type { TextureHandle } from './handles';

/** Optional per-material water diagnostic views (default `'final'`). */
export type WaterDebugView =
  | 'final'
  | 'base-color'
  | 'normal'
  | 'roughness'
  | 'metallic'
  | 'fresnel'
  | 'environment-reflection'
  | 'direct-specular'
  | 'water-depth';

export const WATER_DEBUG_VIEWS: readonly WaterDebugView[] = [
  'final',
  'base-color',
  'normal',
  'roughness',
  'metallic',
  'fresnel',
  'environment-reflection',
  'direct-specular',
  'water-depth',
];

export function waterDebugViewToInt(view: WaterDebugView | undefined): number {
  const idx = view ? WATER_DEBUG_VIEWS.indexOf(view) : 0;
  return idx < 0 ? 0 : idx;
}

/** Parse a URL/query debug token (case-insensitive, kebab/snake/camel friendly). */
export function parseWaterDebugView(value: string | null | undefined): WaterDebugView {
  if (!value) return 'final';
  const compact = value
    .trim()
    .toLowerCase()
    .replace(/[-_\s]+/g, '');
  const aliases: Readonly<Record<string, WaterDebugView>> = {
    final: 'final',
    composite: 'final',
    basecolor: 'base-color',
    normal: 'normal',
    roughness: 'roughness',
    metal: 'metallic',
    metallic: 'metallic',
    fresnel: 'fresnel',
    environment: 'environment-reflection',
    environmentreflection: 'environment-reflection',
    envreflection: 'environment-reflection',
    reflection: 'environment-reflection',
    specular: 'direct-specular',
    directs: 'direct-specular',
    directspecular: 'direct-specular',
    depth: 'water-depth',
    waterdepth: 'water-depth',
  };
  return aliases[compact] ?? 'final';
}

/**
 * Backend-agnostic GPU fluid & ocean material parameters for `shadingModel: 'water'` (ADR-0017).
 * Matches `@ure/water` `packGerstnerUniforms` (`16` floats = 4 directional Gerstner waves) bit-for-bit.
 */
export interface WaterMaterialParams {
  /** Optional orthographic sea horizon. Fraction of UV height fading toward v=1. */
  horizonFade?: number;
  /** World units per meter for optical microdetail attenuation. */
  unitsPerMeter?: number;
  /** Animation clock in seconds driving Gerstner waves, caustics, normal scroll, and surf wash. */
  time: number;
  /** Packed 4 × vec4 `(dirX, dirZ, steepness, wavelength)` matching `@ure/water`. */
  readonly gerstnerWaves: Float32Array;
  /** Packed 4 × vec4 `(amplitudeScale, speedScale, phaseOffset, 0)` matching `@ure/water`. */
  readonly gerstnerParams: Float32Array;
  /** Shallow water scattering tint near beaches/lagoons. */
  readonly shallowColor: { r: number; g: number; b: number; a: number };
  /** Deep ocean scattering tint in abyssal water. */
  readonly deepColor: { r: number; g: number; b: number; a: number };
  /** Wavelength-dependent RGB Beer-Lambert extinction coefficients `[R, G, B]` (1/m). */
  absorptionRgb: [number, number, number];
  /** Liquid index of refraction (Snell's law `n2`, pure water = `1.333`, range `[1.0, 2.0]`). */
  ior: number;
  /** Water normal-incidence Fresnel reflectance `F0` (physical water = `0.02`). */
  fresnelF0: number;
  /** Fresnel exponent (default `5.0` Schlick). */
  fresnelPower: number;
  /** Screen-space underwater refraction UV bend scale (default `0.42`). */
  refractionStrength: number;
  /** Prismatic RGB chromatic split `[0, 1]` along refracted underwater ray. */
  chromaticDispersion: number;
  /** Multi-scale normal blending layer A spatial frequency. */
  normalDetailScaleA: number;
  /** Multi-scale normal blending layer B spatial frequency. */
  normalDetailScaleB: number;
  /** Combined detail normal blending strength `[0, 2]`. */
  normalDetailStrength: number;
  /** Scrolling wind velocity `[vx, vz]` for normal layer A. */
  normalScrollA: [number, number];
  /** Scrolling wind velocity `[vx, vz]` for normal layer B. */
  normalScrollB: [number, number];
  /** World-space seabed caustics pattern spatial frequency. */
  causticsScale: number;
  /** Seabed caustics brightness multiplier `[0, 3]`. */
  causticsIntensity: number;
  /** Caustics animation speed. */
  causticsSpeed: number;
  /** Exponential depth attenuation factor for seabed caustics. */
  causticsDepthFade: number;
  /** Seafoam HDR tint. */
  readonly foamColor: { r: number; g: number; b: number; a: number };
  /** Gerstner Jacobian crest threshold `[0, 1]` above which wave peaks form whitecaps. */
  foamCrestThreshold: number;
  /** Wave-crest whitecap intensity `[0, 2]`. */
  foamCrestIntensity: number;
  /** Shoreline & obstacle contact foam width in world meters. */
  foamShoreWidth: number;
  /** Shoreline contact surf foam intensity `[0, 2.5]`. */
  foamShoreIntensity: number;
  /** Cellular lacy foam noise frequency. */
  foamNoiseScale: number;
  /** Fraction `[0, 1]` of Gerstner wave height damped near shallow shorelines. */
  shoreWaveDamping: number;
  /** Enable gravity-accelerated fluid waterfall cascade shading on curved waterfall meshes. */
  waterfallMode: boolean;
  /** Vertical cascade flow speed multiplier `[0.2, 8]` when `waterfallMode` is enabled (default `2.2`). */
  waterfallFlowSpeed: number;
  /** Waterfall white-water streak, crest lip & plunge foam intensity `[0, 2.5]` (default `1.0`). */
  waterfallFoamIntensity: number;
  /** Optional dynamic `RGBA8` interaction texture (`R=nx, G=nz, B=foam, A=shoreDepth`). */
  interactionTexture: TextureHandle | null;
  /** World XZ coverage `[minX, minZ, sizeX, sizeZ]` for `interactionTexture`. */
  interactionBounds: [number, number, number, number];
  /** Tint applied to reflected sky/canopy environment (default white `{1,1,1,1}`). */
  readonly reflectionTint: { r: number; g: number; b: number; a: number };
  /** Scalar multiplier for sky/environment reflection strength (default `1.0`). */
  reflectionIntensity: number;
  /** Calm river shoreline absorption darkening `[0, 1]` (default `0.0`). */
  shoreEdgeDarken: number;
  /** World depth/distance band over which `shoreEdgeDarken` fades out (default `0.65`). */
  shoreDarkenWidth: number;
  /** Optional 2D river flow map (`R=vx, G=vz, B=speedMask, A=bedRelief`, ADR-0136). */
  flowTexture: TextureHandle | null;
  /** Dual-phase Vlachos advection strength in world meters/cycle (default `0.0`). */
  flowStrength: number;
  /** Dual-phase flow-map reset period in seconds (`>= 0.5`, default `3.2`). */
  flowCyclePeriod: number;
  /** Dark forest-canopy reflection tint along shaded shallow riverbanks. */
  readonly canopyColor: { r: number; g: number; b: number; a: number };
  /** Strength `[0, 1]` of overhanging canopy reflection occlusion near banks (default `0.0`). */
  canopyReflectionOcclusion: number;
  /** Optical depth modulation `[0, 2]` driven by `flowTexture.a` boulder-vs-channel relief. */
  bedReliefDepthScale: number;
  /** Base GGX micro-facet specular roughness (`[0.015, 0.35]`, default `0.024`). */
  specularRoughness: number;
  /** Isotropic underwater volumetric + caustic halo scattering for dynamic lights (`[0, 3]`, default `1.0`). */
  submergedLightScatter: number;
  /** Multiplier for direct solar GGX glitter & reflected sun-disc halo (`[0, 2]`, default `1.0`). */
  sunGlitterIntensity: number;
  /** Suspended-sediment shallow-water blur & extinction (`[0, 2]`, default `0.0`). */
  turbidity: number;
  /** Optional diagnostic layer view (`'final'` default; no effect on production rendering). */
  debugView: WaterDebugView;
}

export interface UnderwaterConfig {
  enabled: boolean;
  /** Approximate world Y water level masking underwater seabed caustics & sun shafts. */
  waterLevel: number;
  /** Smooth camera submersion factor in `[0, 1]` (`0` = above water, `1` = fully submerged). */
  submersion: number;
  /** Animation clock in seconds driving underwater caustics, sun shafts & refraction wobble. */
  time: number;
  /** Shallow underwater ambient/fog tint. */
  readonly fogColor: { r: number; g: number; b: number; a: number };
  /** Deep underwater distance fog color. */
  readonly deepColor: { r: number; g: number; b: number; a: number };
  /** Wavelength-dependent RGB underwater extinction `[R, G, B]` (red fades fastest). */
  absorptionRgb: [number, number, number];
  /** Global underwater distance fog density multiplier. */
  fogDensity: number;
  /** World-space seabed caustics brightness when viewed underwater. */
  causticsIntensity: number;
  /** World-space seabed caustics frequency. */
  causticsScale: number;
  /** Underwater caustics animation speed. */
  causticsSpeed: number;
  /** Volumetric-style underwater sunlight shaft intensity `[0, 2]`. */
  sunShaftIntensity: number;
  /** Subtle liquid underwater screen refraction wobble amplitude `[0, 1]`. */
  distortionStrength: number;
  /** Underwater mask edge vignette `[0, 1]`. */
  vignette: number;
}

function copyRgb(c: ColorLike): { r: number; g: number; b: number; a: number } {
  return { r: c.r, g: c.g, b: c.b, a: c.a };
}

export function createDefaultWaterMaterialParams(
  overrides?: Partial<WaterMaterialParams>,
): WaterMaterialParams {
  const waves = new Float32Array(16);
  const params = new Float32Array(16);
  // Default 4 coastal Gerstner waves matching WATER_WAVE_PRESETS.coastal
  waves.set([
    0.82, 0.57, 0.135, 13.5, 0.42, 0.91, 0.095, 7.6, -0.52, 0.85, 0.068, 4.3, 0.94, -0.34, 0.048,
    2.3,
  ]);
  params.set([1, 0.85, 0, 0, 1, 0.92, 0, 0, 1, 1.0, 0, 0, 1, 1.08, 0, 0]);
  if (overrides?.gerstnerWaves) waves.set(overrides.gerstnerWaves.subarray(0, 16));
  if (overrides?.gerstnerParams) params.set(overrides.gerstnerParams.subarray(0, 16));

  return {
    time: overrides?.time ?? 0,
    horizonFade: overrides?.horizonFade ?? 0,
    unitsPerMeter: overrides?.unitsPerMeter ?? 1,
    gerstnerWaves: waves,
    gerstnerParams: params,
    shallowColor: copyRgb(overrides?.shallowColor ?? { r: 0.06, g: 0.56, b: 0.62, a: 1 }),
    deepColor: copyRgb(overrides?.deepColor ?? { r: 0.015, g: 0.11, b: 0.24, a: 1 }),
    absorptionRgb: overrides?.absorptionRgb
      ? [overrides.absorptionRgb[0], overrides.absorptionRgb[1], overrides.absorptionRgb[2]]
      : [0.46, 0.16, 0.075],
    ior: overrides?.ior ?? 1.333,
    fresnelF0: overrides?.fresnelF0 ?? 0.02,
    fresnelPower: overrides?.fresnelPower ?? 5.0,
    refractionStrength: overrides?.refractionStrength ?? 0.34,
    chromaticDispersion: overrides?.chromaticDispersion ?? 0.06,
    normalDetailScaleA: overrides?.normalDetailScaleA ?? 0.58,
    normalDetailScaleB: overrides?.normalDetailScaleB ?? 1.55,
    normalDetailStrength: overrides?.normalDetailStrength ?? 0.56,
    normalScrollA: overrides?.normalScrollA
      ? [overrides.normalScrollA[0], overrides.normalScrollA[1]]
      : [0.16, 0.1],
    normalScrollB: overrides?.normalScrollB
      ? [overrides.normalScrollB[0], overrides.normalScrollB[1]]
      : [-0.12, 0.19],
    causticsScale: overrides?.causticsScale ?? 0.65,
    causticsIntensity: overrides?.causticsIntensity ?? 1.05,
    causticsSpeed: overrides?.causticsSpeed ?? 0.95,
    causticsDepthFade: overrides?.causticsDepthFade ?? 0.3,
    foamColor: copyRgb(overrides?.foamColor ?? { r: 0.94, g: 0.98, b: 1.0, a: 1 }),
    foamCrestThreshold: overrides?.foamCrestThreshold ?? 0.46,
    foamCrestIntensity: overrides?.foamCrestIntensity ?? 0.85,
    foamShoreWidth: overrides?.foamShoreWidth ?? 0.42,
    foamShoreIntensity: overrides?.foamShoreIntensity ?? 0.72,
    foamNoiseScale: overrides?.foamNoiseScale ?? 0.95,
    shoreWaveDamping: overrides?.shoreWaveDamping ?? 0.8,
    waterfallMode: overrides?.waterfallMode ?? false,
    waterfallFlowSpeed: overrides?.waterfallFlowSpeed ?? 2.2,
    waterfallFoamIntensity: overrides?.waterfallFoamIntensity ?? 1.0,
    interactionTexture: overrides?.interactionTexture ?? null,
    interactionBounds: overrides?.interactionBounds
      ? [
          overrides.interactionBounds[0],
          overrides.interactionBounds[1],
          overrides.interactionBounds[2],
          overrides.interactionBounds[3],
        ]
      : [-24, -24, 48, 48],
    reflectionTint: copyRgb(overrides?.reflectionTint ?? { r: 1, g: 1, b: 1, a: 1 }),
    reflectionIntensity: Math.max(0, overrides?.reflectionIntensity ?? 1.0),
    shoreEdgeDarken: Math.max(0, Math.min(1, overrides?.shoreEdgeDarken ?? 0.0)),
    shoreDarkenWidth: Math.max(0.05, overrides?.shoreDarkenWidth ?? 0.65),
    flowTexture: overrides?.flowTexture ?? null,
    flowStrength: Math.max(0, overrides?.flowStrength ?? 0.0),
    flowCyclePeriod: Math.max(0.5, overrides?.flowCyclePeriod ?? 3.2),
    canopyColor: copyRgb(overrides?.canopyColor ?? { r: 0.03, g: 0.075, b: 0.07, a: 1 }),
    canopyReflectionOcclusion: Math.max(
      0,
      Math.min(1, overrides?.canopyReflectionOcclusion ?? 0.0),
    ),
    bedReliefDepthScale: Math.max(0, Math.min(2, overrides?.bedReliefDepthScale ?? 0.0)),
    specularRoughness: Math.max(0.015, Math.min(0.35, overrides?.specularRoughness ?? 0.024)),
    submergedLightScatter: Math.max(0, Math.min(3, overrides?.submergedLightScatter ?? 1.0)),
    sunGlitterIntensity: Math.max(0, Math.min(2, overrides?.sunGlitterIntensity ?? 1.0)),
    turbidity: Math.max(0, Math.min(2, overrides?.turbidity ?? 0.0)),
    debugView: overrides?.debugView ?? 'final',
  };
}

export function createDefaultUnderwaterConfig(): UnderwaterConfig {
  return {
    enabled: false,
    waterLevel: 0,
    submersion: 0,
    time: 0,
    fogColor: { r: 0.06, g: 0.44, b: 0.54, a: 1 },
    deepColor: { r: 0.015, g: 0.11, b: 0.22, a: 1 },
    absorptionRgb: [0.24, 0.075, 0.042],
    fogDensity: 0.095,
    causticsIntensity: 1.25,
    causticsScale: 0.58,
    causticsSpeed: 1.1,
    sunShaftIntensity: 0.75,
    distortionStrength: 0.18,
    vignette: 0.24,
  };
}
