import type { SkyConfig } from './lighting';

/** Extension keys stored in `SkyConfig.extensions` (quarantined for `pelican-ride`, ADR-0142). */
export const SEASCAPE_SKY_KEY = 'experimental.seascape';
export const SINGULARITY_SKY_KEY = 'experimental.singularity';

/** Screen-aligned procedural horizon for side views, including orthographic cameras. */
export interface SeascapeConfig {
  /** Width divided by height, positive. */
  aspect: number;
  /** Fraction of viewport height measured from the top. */
  horizon: number;
  /** Fraction of viewport width from the left. */
  sunX: number;
  /** Solar elevation above the horizon in viewport heights. */
  sunHeight: number;
  /** Simulation seconds and independent horizontal travel in viewport heights. */
  seconds: number;
  drift: number;
}

/**
 * Lens and luminous accretion flow over a procedural star field (ADR-0077).
 * The centre is normalized from the top left. Radius uses viewport heights.
 */
export interface SingularitySkyConfig {
  aspect: number;
  centerX: number;
  centerY: number;
  radius: number;
  /** Counter-clockwise inclination in radians. */
  angle: number;
  /** Simulation seconds and lateral starfield translation in viewport heights. */
  seconds: number;
  drift: number;
  /** Background light deflection, 0 for an unwarped reference, 1 for full strength. */
  strength: number;
  /** Optional 24 x 64 surface-density grid, radial major, r = 6..24 GM/c^2. */
  density?: Float64Array | undefined;
  /** Kerr spin a/M and 8 x 5 x 10 gas snapshot (ADR-0079). Overrides the sheet. */
  spin?: number;
  volume?: Float64Array;
  /** Three scattering mean intensities per zone, low to high frequency. */
  intensity?: Float64Array;
}

export function getSkySeascape(sky: SkyConfig): SeascapeConfig | undefined {
  const val = sky.extensions?.[SEASCAPE_SKY_KEY];
  return val ? (val as SeascapeConfig) : undefined;
}

export function setSkySeascape(sky: SkyConfig, config: SeascapeConfig | undefined): void {
  if (config === undefined) {
    if (sky.extensions) Reflect.deleteProperty(sky.extensions, SEASCAPE_SKY_KEY);
    return;
  }
  sky.extensions ??= {};
  sky.extensions[SEASCAPE_SKY_KEY] = config;
}

export function getSkySingularity(sky: SkyConfig): SingularitySkyConfig | undefined {
  const val = sky.extensions?.[SINGULARITY_SKY_KEY];
  return val ? (val as SingularitySkyConfig) : undefined;
}

export function setSkySingularity(sky: SkyConfig, config: SingularitySkyConfig | undefined): void {
  if (config === undefined) {
    if (sky.extensions) Reflect.deleteProperty(sky.extensions, SINGULARITY_SKY_KEY);
    return;
  }
  sky.extensions ??= {};
  sky.extensions[SINGULARITY_SKY_KEY] = config;
}

// Three normalized bytes per exact float keep the fragment uniform budget
// below the WebGL2 minimum. Radiance is compressed before quantization.
export function packDiskDensity(out: Float32Array, offset: number, grid?: Float64Array): boolean {
  if (!grid || grid.length !== 1536) return false;
  if (offset < 0 || !Number.isInteger(offset) || out.length < offset + 512)
    throw new RangeError('Disk buffer');
  for (let i = 0; i < 1536; i += 3) {
    out[offset + i / 3] =
      encodeDensity(grid[i] ?? 0) +
      256 * encodeDensity(grid[i + 1] ?? 0) +
      65536 * encodeDensity(grid[i + 2] ?? 0);
  }
  return true;
}
function encodeDensity(value: number) {
  return value > 0 ? Math.round(255 * (1 - 1 / (1 + value * 1.8))) : 0;
}

function quantize(value: number, max: number) {
  return Math.max(0, Math.min(max, Math.round(value)));
}
// Two integer-valued floats per cell. 6:6:6:6 gas, 5:4 velocity,
// 5:5:5 square-root encoded mean intensities. No backend-specific types.
export function packKerrVolume(
  out: Float32Array,
  offset: number,
  gas?: Float64Array,
  mean?: Float64Array,
) {
  if (gas?.length !== 2400) return false;
  if (offset < 0 || !Number.isInteger(offset) || out.length < offset + 800)
    throw new RangeError('Kerr buffer');
  for (let i = 0; i < 400; i++) {
    const k = i * 6;
    out[offset++] =
      quantize((gas[k] ?? 0) * 40, 63) +
      64 * quantize((gas[k + 1] ?? 0) * 3200, 63) +
      4096 * quantize((gas[k + 2] ?? 0) * 1200, 63) +
      262144 * quantize((gas[k + 5] ?? 0) * 36 + 32, 63);
    let word =
      quantize((gas[k + 3] ?? 0) * 48 + 16, 31) + 32 * quantize((gas[k + 4] ?? 0) * 48 + 8, 15);
    for (let f = 0; f < 3; f++)
      word += quantize(Math.sqrt(Math.max(0, mean?.[3 * i + f] ?? 0)) * 23, 31) << (9 + 5 * f);
    out[offset++] = word;
  }
  return true;
}
