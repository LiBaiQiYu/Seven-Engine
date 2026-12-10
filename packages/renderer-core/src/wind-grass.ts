import { type ColorLike, clamp } from '@ure/math';
import type { MeshHandle } from './handles';

/** Packed floats per GPU grass instance: `[x, y, z, yaw, height, width, colorVar, lean]`. */
export const GRASS_INSTANCE_FLOATS = 8;

/** Maximum live interactive trample/parting sphere slots per GPU grass batch. */
export const MAX_GRASS_INTERACTORS = 8;

/** Maximum localized radial wind shockwave impulses uploaded to foliage/grass shaders. */
export const MAX_WIND_IMPULSES = 2;

export interface WindImpulseUniform {
  x: number;
  y: number;
  z: number;
  radius: number;
  strength: number;
  /** Normalized `[0, 1]` lifetime progress driving expanding gust wavefront. */
  progress: number;
}

export interface WindConfig {
  enabled: boolean;
  /** World-space horizontal wind unit vector. */
  readonly direction: { x: number; y: number; z: number };
  /** Steady wind speed in m/s (`[0, 30]`). */
  speed: number;
  /** Gust modulation strength `[0, 2.5]`. */
  gustStrength: number;
  /** Gust wave frequency `[0.05, 5]`. */
  gustFrequency: number;
  /** Fine leaf/blade flutter turbulence `[0, 2.5]`. */
  turbulence: number;
  /** Elapsed wind clock in seconds. */
  time: number;
  /** Up to 2 active localized radial wind shockwave impulses. */
  readonly impulses: WindImpulseUniform[];
}

export function createDefaultWindConfig(): WindConfig {
  return {
    enabled: false,
    direction: { x: 0.85, y: 0, z: 0.52 },
    speed: 4.2,
    gustStrength: 0.55,
    gustFrequency: 0.65,
    turbulence: 0.45,
    time: 0,
    impulses: [],
  };
}

/**
 * Opt-in 3-tier hierarchical GPU vertex wind displacement for dynamic trees & foliage (ADR-0023).
 * Shared identically by both main PBR and CSM Shadow vertex passes so ground shadows sway in sync.
 */
export interface FoliageWindParams {
  /** Whole-trunk / primary sway amplitude `[0, 2]` (scales smoothly as `(localY / treeHeight)^1.8`). */
  trunkStrength: number;
  /** Secondary branch-tip radial bend amplitude `[0, 2]`. */
  branchStrength: number;
  /** High-frequency outer leaf flutter amplitude `[0, 1.5]`. */
  flutterStrength: number;
  /** Nominal local-space tree height in meters for normalized height bend curve (`> 0.5`). */
  treeHeight: number;
  /** Per-tree spatial phase offset in radians preventing synchronized robotic swaying. */
  phaseOffset: number;
}

export function createFoliageWindParams(
  partial: Partial<FoliageWindParams> = {},
): FoliageWindParams {
  return {
    trunkStrength: clamp(partial.trunkStrength ?? 0.32, 0, 2.5),
    branchStrength: clamp(partial.branchStrength ?? 0.24, 0, 2.5),
    flutterStrength: clamp(partial.flutterStrength ?? 0.14, 0, 1.5),
    treeHeight: Math.max(0.5, partial.treeHeight ?? 6.0),
    phaseOffset: partial.phaseOffset ?? 0,
  };
}

export interface GrassInteractorUniform {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
}

export interface GrassBatch {
  readonly id: string;
  readonly bladeMesh: MeshHandle;
  /** Packed `instanceCount * 8` floats: `[x, y, z, yaw, height, width, colorVar, lean]`. */
  readonly instanceData: Float32Array;
  readonly instanceCount: number;
  /** Bump only when `instanceData` changes so static GPU meadow VBOs upload once (zero per-frame copy). */
  readonly instanceVersion?: number | undefined;
  /** Deep shadowed grass root albedo tint. */
  readonly baseColor: ColorLike;
  /** Sunlit upper grass blade tip albedo tint. */
  readonly tipColor: ColorLike;
  /** Optional warm/golden backlit Subsurface Scattering tint along upper blade tips. */
  readonly subsurfaceColor?: ColorLike | undefined;
  /** Backlit SSS translucency multiplier `[0, 3]` (default `1.2`). */
  readonly subsurfaceStrength?: number | undefined;
  /** Wind responsiveness multiplier `[0, 3]` (default `1.0`). */
  readonly windStrength?: number | undefined;
  /** Surface roughness `[0.1, 1.0]` (default `0.48`). */
  readonly roughness?: number | undefined;
  /** Up to 8 live sphere interactors parting & flattening nearby grass blades in real time. */
  readonly interactors?: readonly GrassInteractorUniform[] | undefined;
}
