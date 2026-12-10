import type { MaterialOptions } from '@ure/renderer-core';
import type { GerstnerWaveDesc } from '@ure/water';

/**
 * Dota 2 ("Wandering Waters") inspired MOBA readability preset scoped strictly to
 * the `elevation-arena` demo (port 4174).
 *
 * Design priorities:
 * - Silhouette & ground-indicator readability over mirror realism
 * - Low-saturation jade-to-slate river bathymetry so hero colors & VFX pop
 * - Downstream-aligned subtle current normals (low aliasing, zero shoreline bobbing)
 * - Restrained blurred SSR (25-35% reflection weight, grazing Fresnel bias)
 * - Fast-clearing teamfight water wakes & oblique anti-glare sunlight
 */
export interface MobaArenaVisualPreset {
  readonly id: string;
  readonly label: string;
  readonly sunAzimuthDeg: number;
  readonly sunElevationDeg: number;
  readonly lighting: {
    readonly ambientIntensity: number;
    readonly iblIntensity: number;
    readonly sunIntensity: number;
    readonly exposure: number;
    readonly bloomThreshold: number;
    readonly bloomIntensity: number;
  };
  readonly ssr: {
    readonly intensity: number;
    readonly maxDistance: number;
    readonly thickness: number;
    readonly maxRoughness: number;
    readonly blurRadius: number;
    readonly edgeFade: number;
    readonly temporalBlend: number;
  };
  readonly terrain: {
    readonly wetness: number;
    readonly wetPuddleScale: number;
    readonly ssrIntensity: number;
  };
  readonly waterSurface: {
    readonly chopScale: number;
    readonly shoreWaveDamping: number;
    readonly waves: readonly GerstnerWaveDesc[];
  };
  readonly rippleField: {
    readonly waveStiffness: number;
    readonly damping: number;
    readonly foamDecay: number;
  };
  readonly waterSsrIntensity: number;
  readonly waterMaterial: Omit<
    NonNullable<MaterialOptions['water']>,
    'interactionTexture' | 'interactionBounds'
  >;
}

export const DOTA2_MOBA_PRESET: MobaArenaVisualPreset = {
  id: 'dota2-wandering-waters',
  label: 'Dota 2 河道可读性预设',
  sunAzimuthDeg: 54,
  sunElevationDeg: 52,
  lighting: {
    ambientIntensity: 0.58,
    iblIntensity: 0.72,
    sunIntensity: 2.45,
    exposure: 1.03,
    bloomThreshold: 1.25,
    bloomIntensity: 0.28,
  },
  ssr: {
    intensity: 0.72,
    maxDistance: 20,
    thickness: 0.24,
    maxRoughness: 0.42,
    blurRadius: 8.2,
    edgeFade: 0.18,
    temporalBlend: 0.84,
  },
  terrain: {
    wetness: 0.24,
    wetPuddleScale: 0.34,
    ssrIntensity: 0.55,
  },
  waterSurface: {
    chopScale: 0.035,
    shoreWaveDamping: 0.94,
    // Gentle downstream NW -> SE river current along (0.707, 0.707) with negligible vertical bobbing
    waves: [
      { dirX: 0.707, dirZ: 0.707, steepness: 0.045, wavelength: 8.6, speedScale: 0.92 },
      { dirX: 0.58, dirZ: 0.81, steepness: 0.032, wavelength: 5.4, speedScale: 1.02 },
      { dirX: 0.84, dirZ: 0.54, steepness: 0.022, wavelength: 3.3, speedScale: 1.1 },
      { dirX: 0.42, dirZ: 0.91, steepness: 0.015, wavelength: 2.1, speedScale: 1.18 },
    ],
  },
  rippleField: {
    waveStiffness: 0.22,
    damping: 0.928,
    foamDecay: 2.9,
  },
  waterSsrIntensity: 1.0,
  waterMaterial: {
    shallowColor: { r: 0.065, g: 0.225, b: 0.235, a: 1 },
    deepColor: { r: 0.018, g: 0.068, b: 0.095, a: 1 },
    absorptionRgb: [0.56, 0.24, 0.17],
    fresnelF0: 0.042,
    fresnelPower: 4.4,
    refractionStrength: 0.11,
    chromaticDispersion: 0.01,
    normalDetailScaleA: 0.54,
    normalDetailScaleB: 1.22,
    normalDetailStrength: 0.105,
    causticsScale: 0.78,
    causticsIntensity: 0.2,
    causticsSpeed: 0.68,
    causticsDepthFade: 0.76,
    foamCrestThreshold: 0.82,
    foamCrestIntensity: 0.07,
    foamShoreWidth: 0.12,
    foamShoreIntensity: 0.26,
    foamNoiseScale: 1.25,
    shoreWaveDamping: 0.94,
  },
};
