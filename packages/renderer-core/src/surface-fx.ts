import { type ColorLike, clamp } from '@ure/math';
import type { TextureHandle } from './handles';

/**
 * Advanced opt-in PBR Surface Material FX contracts (ADR-0022, URE-TD-001 §11.2):
 * Subsurface Scattering (SSS), Procedural 3D Edge-Glowing Dissolve, Sci-Fi/Arcane Hologram,
 * and Steep Parallax Occlusion Mapping (POM) with directional self-shadowing.
 */

export interface ParallaxParams {
  /** Heightmap texture (`R` channel: `0` = deep crevice, `1` = raised top surface). */
  heightTexture: TextureHandle | null;
  /** Tiling multiplier for height relief (`1` = match base UVs, `> 1` = tiled micro-relief across large terrain). */
  uvScale: number;
  /** Vertical relief depth in UV-scaled tangent space `[0, 0.2]` (default `0.05`). */
  scale: number;
  /** Steep parallax ray-march layer count `[4, 32]` (default `18`, adaptive with viewing angle). */
  steps: number;
  /** Directional relief self-shadowing occlusion strength `[0, 1]` (default `0.6`). */
  selfShadowStrength: number;
  /** Crevice cavity darkening / micro-AO from heightmap `[0, 1]` (default `0.38`). */
  cavityStrength: number;
  /** Analytic height-gradient normal perturbation strength `[0, 6]` (default `2.2`). */
  normalStrength: number;
  /** Displace baseColor/normal/roughness/AO UVs by parallax offset (default `true`). */
  displaceBaseUv: boolean;
}

export interface SubsurfaceParams {
  /** Backlit translucency & wrap-scatter strength `[0, 3]` (`0` = disabled). */
  strength: number;
  /** Internal medium absorption/transmittance tint (e.g. emerald jade, warm skin, honey amber). */
  readonly color: { r: number; g: number; b: number; a: number };
  /** Backlighting focus exponent `[1, 12]` (higher = tighter glow opposite the sun, default `3.5`). */
  power: number;
  /** Normal-assisted light-bending distortion `[0, 1]` (default `0.45`). */
  distortion: number;
}

export interface DissolveParams {
  /** Erosion progress `[0, 1]` (`0` = fully intact, `1` = fully disintegrated). */
  progress: number;
  /** Width of the glowing burn/energy edge `[0.01, 0.35]` (default `0.08`). */
  edgeWidth: number;
  /** HDR molten ember or arcane rim color along the dissolve boundary. */
  readonly edgeColor: { r: number; g: number; b: number; a: number };
  /** HDR emission multiplier along the dissolve rim (`[0, 8]`, feeds Bloom, default `3.4`). */
  edgeIntensity: number;
  /** 3D spatial FBM noise frequency `[0.25, 16]` (default `2.4`). */
  noiseScale: number;
}

export interface HologramParams {
  /** Master hologram effect blend `[0, 1]` (`0` = disabled). */
  strength: number;
  /** Primary holographic projection HDR color tint. */
  readonly color: { r: number; g: number; b: number; a: number };
  /** Horizontal scanlines per world meter `[4, 120]` (default `34`). */
  scanlineDensity: number;
  /** Animation clock in seconds driving scanline drift & subtle glitch flicker. */
  phase: number;
}

export function createSubsurfaceParams(
  partial: Partial<SubsurfaceParams> & { readonly color?: ColorLike | undefined } = {},
): SubsurfaceParams {
  const c = partial.color ?? { r: 0.25, g: 0.92, b: 0.58, a: 1 };
  return {
    strength: clamp(partial.strength ?? 1.0, 0, 3),
    color: { r: c.r, g: c.g, b: c.b, a: c.a },
    power: clamp(partial.power ?? 3.5, 1, 12),
    distortion: clamp(partial.distortion ?? 0.45, 0, 1),
  };
}

export function createDissolveParams(
  partial: Partial<DissolveParams> & { readonly edgeColor?: ColorLike | undefined } = {},
): DissolveParams {
  const c = partial.edgeColor ?? { r: 1.0, g: 0.42, b: 0.08, a: 1 };
  return {
    progress: clamp(partial.progress ?? 0, 0, 1),
    edgeWidth: clamp(partial.edgeWidth ?? 0.085, 0.01, 0.35),
    edgeColor: { r: c.r, g: c.g, b: c.b, a: c.a },
    edgeIntensity: clamp(partial.edgeIntensity ?? 3.4, 0, 8),
    noiseScale: clamp(partial.noiseScale ?? 2.4, 0.25, 16),
  };
}

export function createHologramParams(
  partial: Partial<HologramParams> & { readonly color?: ColorLike | undefined } = {},
): HologramParams {
  const c = partial.color ?? { r: 0.16, g: 0.88, b: 1.0, a: 1 };
  return {
    strength: clamp(partial.strength ?? 1.0, 0, 1),
    color: { r: c.r, g: c.g, b: c.b, a: c.a },
    scanlineDensity: clamp(partial.scanlineDensity ?? 34, 4, 120),
    phase: partial.phase ?? 0,
  };
}

export function createParallaxParams(partial: Partial<ParallaxParams> = {}): ParallaxParams {
  return {
    heightTexture: partial.heightTexture ?? null,
    uvScale: clamp(partial.uvScale ?? 1.0, 0.1, 128),
    scale: clamp(partial.scale ?? 0.05, 0, 0.2),
    steps: Math.round(clamp(partial.steps ?? 18, 4, 32)),
    selfShadowStrength: clamp(partial.selfShadowStrength ?? 0.6, 0, 1),
    cavityStrength: clamp(partial.cavityStrength ?? 0.38, 0, 1),
    normalStrength: clamp(partial.normalStrength ?? 2.2, 0, 6),
    displaceBaseUv: partial.displaceBaseUv ?? true,
  };
}
