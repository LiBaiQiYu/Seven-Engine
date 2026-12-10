import type { ColorLike, Vec3Like } from '@ure/math';

/**
 * Backend-agnostic Volumetric Fog, Height/Distance Fog, Local Fog Volumes, and
 * Shadow-Coupled Volumetric Sun Shafts (God Rays) configuration (ADR-0020).
 */

export const MAX_LOCAL_FOG_VOLUMES = 4;

export type LocalFogVolumeShape = 'box' | 'sphere';

export interface LocalFogVolume {
  readonly id?: string | undefined;
  readonly shape: LocalFogVolumeShape;
  readonly center: Vec3Like;
  /** Half-extents `(hx, hy, hz)` for `'box'`, or radius `(r, r, r)` for `'sphere'`. */
  readonly halfExtents: Vec3Like;
  /** Multiplicative extinction boost inside this volume (e.g. `4..6` for sunlit indoor dust). */
  densityMultiplier: number;
  /** Ambient contrast scale inside the volume (e.g. `0.25` keeps sunlit shafts dramatic indoors). */
  ambientScale: number;
  /** Optional additive/tinted fog scatter color inside this volume. */
  readonly tint: { r: number; g: number; b: number; a: number };
  /** Soft edge feather `[0.05, 1.0]` relative to volume half-extents. */
  edgeSoftness: number;
  enabled: boolean;
}

export type VolumetricDebugView = 'final' | 'volumetric-only';

export interface VolumetricFogConfig {
  /** Master switch (default `false` so scenes without fog pay zero GPU overhead). */
  enabled: boolean;
  /** Base atmospheric extinction coefficient sigma (`0.001..0.06`, default `0.009`). */
  density: number;
  /** World-Y ground plane where height fog density peaks (default `0.0`). */
  baseHeight: number;
  /** Exponential vertical height-fog falloff in meters (`1..60`, default `5.5`). */
  heightFalloff: number;
  /** Minimum upper-atmosphere density fraction `[0, 1]` above `heightFalloff` (default `0.25`). */
  heightFloor: number;
  /** Maximum volumetric raymarch distance in meters (`12..220`, default `85`). */
  maxDistance: number;
  /** Analytic far-haze density beyond `maxDistance` preventing hard depth cutoffs (`0..1.5`). */
  farHazeDensity: number;
  /** Directional sunlight in-scattering radiance multiplier (`0..4`, default `1.25`). */
  sunScattering: number;
  /** Ambient shadowed-air scattering brightness (`0..1.5`, default `0.22`). */
  ambientIntensity: number;
  /** Primary forward Mie anisotropy `g1` in `[0.2, 0.92]` for glowing dust shafts (default `0.76`). */
  anisotropyForward: number;
  /** Secondary broad fill lobe `g2` in `[-0.2, 0.6]` so side-lit shafts stay sculpted (default `0.24`). */
  anisotropyBack: number;
  /** Upper clamp on dual-lobe Henyey-Greenstein phase avoiding blinding sun blowouts (default `1.2`). */
  phaseClamp: number;
  /** Near-camera shaft emphasis factor (`1.0..3.5`, tapers smoothly with distance, default `2.1`). */
  nearBoost: number;
  /** Raymarch steps per half-res pixel (`0` = analytic height fog only, `16 / 24 / 36`). */
  steps: number;
  /** Bilateral blur depth tolerance (`0.05..0.8`, default `0.30`). */
  blurDepthTolerance: number;
  /** Horizon/ambient fog tint. */
  readonly fogColor: ColorLike;
  /** Optional local dust / mist / spell fog volumes (max 4 active). */
  readonly volumes: LocalFogVolume[];
  /** Diagnostic toggle (`'final'` composite or `'volumetric-only'` isolated scattering). */
  debugView: VolumetricDebugView;
}

export function createLocalFogVolume(
  center: Vec3Like,
  halfExtents: Vec3Like,
  options: {
    readonly id?: string | undefined;
    readonly shape?: LocalFogVolumeShape | undefined;
    readonly densityMultiplier?: number | undefined;
    readonly ambientScale?: number | undefined;
    readonly tint?: ColorLike | undefined;
    readonly edgeSoftness?: number | undefined;
    readonly enabled?: boolean | undefined;
  } = {},
): LocalFogVolume {
  const t = options.tint ?? { r: 1, g: 0.96, b: 0.88, a: 1 };
  return {
    id: options.id,
    shape: options.shape ?? 'box',
    center: { x: center.x, y: center.y, z: center.z },
    halfExtents: {
      x: Math.max(0.1, halfExtents.x),
      y: Math.max(0.1, halfExtents.y),
      z: Math.max(0.1, halfExtents.z),
    },
    densityMultiplier: Math.max(0, options.densityMultiplier ?? 4.5),
    ambientScale: Math.max(0.05, Math.min(1, options.ambientScale ?? 0.25)),
    tint: { r: t.r, g: t.g, b: t.b, a: t.a },
    edgeSoftness: Math.max(0.05, Math.min(1, options.edgeSoftness ?? 0.28)),
    enabled: options.enabled ?? true,
  };
}

export function createDefaultVolumetricFogConfig(): VolumetricFogConfig {
  return {
    enabled: false,
    density: 0.009,
    baseHeight: 0.0,
    heightFalloff: 5.5,
    heightFloor: 0.25,
    maxDistance: 85,
    farHazeDensity: 0.36,
    sunScattering: 1.25,
    ambientIntensity: 0.22,
    anisotropyForward: 0.76,
    anisotropyBack: 0.24,
    phaseClamp: 1.2,
    nearBoost: 2.1,
    steps: 24,
    blurDepthTolerance: 0.3,
    fogColor: { r: 0.62, g: 0.74, b: 0.86, a: 1 },
    volumes: [],
    debugView: 'final',
  };
}
