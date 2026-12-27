/**
 * Configuration profiles for the Seven World GPU environment flame system.
 *
 * All flame types (torches, braziers, campfires) share one renderer, one procedural shader
 * extension and one particle/lighting pipeline; a profile only changes proportions, HDR
 * brightness, turbulence, particle budgets and warm point-light parameters.
 */
export type FlameProfileId = 'small-torch' | 'large-torch' | 'large-brazier' | 'campfire';

export interface FlameLightingProfile {
  /** Height offset above the flame base anchor (metres). */
  readonly offsetY: number;
  /** Linear RGB tint for the warm point light and smoke glow. */
  readonly color: { readonly r: number; readonly g: number; readonly b: number };
  /** Base point-light intensity at LOD0 (daylight). */
  readonly intensity: number;
  /** Point-light radius of influence (metres). */
  readonly range: number;
  /** Relative flicker multiplier (`1.0` ≈ ±10.5% multi-frequency wave). */
  readonly flicker: number;
}

export interface FlameProfile {
  readonly id: FlameProfileId;
  readonly label: string;
  /** Outer flame volume diameter scale (metres). */
  readonly width: number;
  /** Flame height above the base anchor (metres). */
  readonly height: number;
  /** Chromatic temperature bias (`0.85` cooler red, `1.12` hotter yellow-white). */
  readonly temperature: number;
  /** HDR emission multiplier for the outer flame shell. */
  readonly brightness: number;
  /** Domain-warp / erosion turbulence multiplier. */
  readonly turbulence: number;
  /** Steady sparks emitted per second per flame at LOD0. */
  readonly sparkRate: number;
  /** Spark lifetime bounds (seconds). */
  readonly sparkLifeMin: number;
  readonly sparkLifeMax: number;
  /** Base spark world size (metres). */
  readonly sparkSize: number;
  /** Smoke emitted per second at LOD0 (0 disables smoke even when `smokeEnabled`). */
  readonly smokeRate: number;
  readonly smokeEnabled: boolean;
  readonly smokeLife: number;
  /** Smoke puff size as a fraction of flame width. */
  readonly smokeSizeScale: number;
  readonly lighting: FlameLightingProfile;
}

/** LOD0 -> LOD1 -> LOD2 distances measured from the active camera to each flame anchor. */
export const FLAME_LOD_NEAR_METERS = 42;
export const FLAME_LOD_FAR_METERS = 70;

const WARM_LIGHT = { r: 1.0, g: 0.5, b: 0.16 } as const;

export const FLAME_PROFILES: Readonly<Record<FlameProfileId, FlameProfile>> = {
  'small-torch': {
    id: 'small-torch',
    label: '小型火炬',
    width: 0.34,
    height: 0.56,
    temperature: 1.0,
    brightness: 0.9,
    turbulence: 0.86,
    sparkRate: 0.9,
    sparkLifeMin: 0.55,
    sparkLifeMax: 1.0,
    sparkSize: 0.07,
    smokeRate: 0,
    smokeEnabled: false,
    smokeLife: 1.6,
    smokeSizeScale: 0.42,
    lighting: {
      offsetY: 0.25,
      color: WARM_LIGHT,
      intensity: 7.0,
      range: 8.2,
      flicker: 1.0,
    },
  },
  'large-torch': {
    id: 'large-torch',
    label: '大型火炬',
    width: 0.46,
    height: 0.84,
    temperature: 1.04,
    brightness: 1.0,
    turbulence: 0.94,
    sparkRate: 1.6,
    sparkLifeMin: 0.65,
    sparkLifeMax: 1.2,
    sparkSize: 0.08,
    smokeRate: 0,
    smokeEnabled: false,
    smokeLife: 1.8,
    smokeSizeScale: 0.45,
    lighting: {
      offsetY: 0.4,
      color: { r: 1.0, g: 0.5, b: 0.15 },
      intensity: 10.5,
      range: 11.0,
      flicker: 1.0,
    },
  },
  'large-brazier': {
    id: 'large-brazier',
    label: '大型火盆',
    width: 0.8,
    height: 1.04,
    temperature: 1.08,
    brightness: 1.1,
    turbulence: 1.0,
    sparkRate: 2.2,
    sparkLifeMin: 0.8,
    sparkLifeMax: 1.55,
    sparkSize: 0.092,
    smokeRate: 0.2,
    smokeEnabled: true,
    smokeLife: 2.5,
    smokeSizeScale: 0.55,
    lighting: {
      offsetY: 0.55,
      color: { r: 1.0, g: 0.5, b: 0.15 },
      intensity: 18.0,
      range: 14.0,
      flicker: 1.0,
    },
  },
  campfire: {
    id: 'campfire',
    label: '地面篝火',
    width: 1.16,
    height: 0.9,
    temperature: 1.02,
    brightness: 1.06,
    turbulence: 1.16,
    sparkRate: 3.2,
    sparkLifeMin: 0.9,
    sparkLifeMax: 1.8,
    sparkSize: 0.105,
    smokeRate: 0.55,
    smokeEnabled: true,
    smokeLife: 2.9,
    smokeSizeScale: 0.72,
    lighting: {
      offsetY: 0.45,
      color: { r: 1.0, g: 0.46, b: 0.13 },
      intensity: 18.5,
      range: 14.5,
      flicker: 1.1,
    },
  },
};

export function getFlameProfile(id: FlameProfileId | undefined): FlameProfile {
  return FLAME_PROFILES[id ?? 'large-brazier'];
}

/** Placement descriptor consumed by the flame system; callers may mix profiles in one map. */
export interface FlameAnchorSpec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly phase?: number | undefined;
  readonly profile?: FlameProfileId | undefined;
  /** Uniform size multiplier around the profile dimensions (default `1`). */
  readonly scale?: number | undefined;
  readonly enabled?: boolean | undefined;
}

/** Resolved flame anchor with its cached profile and deterministic per-anchor phase. */
export interface ResolvedFlameAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly phase: number;
  readonly profile: FlameProfile;
  readonly scale: number;
  readonly enabled: boolean;
}

export function resolveFlameAnchors(specs: readonly FlameAnchorSpec[]): ResolvedFlameAnchor[] {
  const out: ResolvedFlameAnchor[] = [];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    if (!s) continue;
    const profile = getFlameProfile(s.profile);
    out.push({
      x: s.x,
      y: s.y,
      z: s.z,
      phase: s.phase ?? i * 1.6180339,
      profile,
      scale: s.scale ?? 1,
      enabled: s.enabled ?? true,
    });
  }
  return out;
}

/** Deterministic scalar hash in `[0, 1)` used for stable per-anchor visual variation. */
export function flameHash01(value: number): number {
  const s = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
