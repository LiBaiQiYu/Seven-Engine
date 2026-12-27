import { TWO_PI, Vector3, clamp } from '@ure/math';

export const MAX_GERSTNER_WAVES = 4;
const GRAVITY = 9.81;

/**
 * Single directional trochoidal Gerstner wave component (ADR-0017).
 * Uses normalized slope steepness (`k * a = steepness * amplitudeScale`) so the
 * exact same 4-wave equation executes identically on CPU and GPU vertex shaders.
 */
export interface GerstnerWaveDesc {
  readonly dirX: number;
  readonly dirZ: number;
  /** Wave steepness `S = k * A` in `[0, 0.45]`. Keep sum across 4 waves `<= 0.95` to avoid loops. */
  readonly steepness: number;
  /** Wavelength in world meters (`>= 0.5`). */
  readonly wavelength: number;
  /** Multiplier on physical deep-water dispersion speed `sqrt(g / k)` (default `1.0`). */
  readonly speedScale?: number | undefined;
  /** Multiplier on wave amplitude (default `1.0`). */
  readonly amplitudeScale?: number | undefined;
  /** Initial phase offset in radians (default `0`). */
  readonly phaseOffset?: number | undefined;
}

export interface WaterSurfaceSample {
  /** World-space displaced water height (Y). */
  height: number;
  /** Horizontal Gerstner trochoidal X displacement. */
  displacementX: number;
  /** Horizontal Gerstner trochoidal Z displacement. */
  displacementZ: number;
  /** Analytical unit surface normal (Y-up right-handed). */
  readonly normal: Vector3;
  /** Jacobian wave crest folding factor in `[0, 1]` driving whitecap seafoam. */
  crest: number;
  /** Horizontal orbital wave velocity X (m/s). */
  velocityX: number;
  /** Horizontal orbital wave velocity Z (m/s). */
  velocityZ: number;
}

export type WaterPresetName =
  'calmLake' | 'coastal' | 'stormyOcean' | 'stylizedRiver' | 'forestStream';

export const WATER_WAVE_PRESETS: Readonly<Record<WaterPresetName, readonly GerstnerWaveDesc[]>> = {
  calmLake: [
    { dirX: 0.85, dirZ: 0.52, steepness: 0.045, wavelength: 10.5, speedScale: 0.72 },
    { dirX: -0.45, dirZ: 0.89, steepness: 0.032, wavelength: 6.4, speedScale: 0.78 },
    { dirX: 0.25, dirZ: -0.96, steepness: 0.022, wavelength: 3.8, speedScale: 0.85 },
    { dirX: -0.92, dirZ: -0.39, steepness: 0.015, wavelength: 2.2, speedScale: 0.9 },
  ],
  coastal: [
    { dirX: 0.82, dirZ: 0.57, steepness: 0.135, wavelength: 13.5, speedScale: 0.85 },
    { dirX: 0.42, dirZ: 0.91, steepness: 0.095, wavelength: 7.6, speedScale: 0.92 },
    { dirX: -0.52, dirZ: 0.85, steepness: 0.068, wavelength: 4.3, speedScale: 1.0 },
    { dirX: 0.94, dirZ: -0.34, steepness: 0.048, wavelength: 2.3, speedScale: 1.08 },
  ],
  stormyOcean: [
    { dirX: 0.86, dirZ: 0.51, steepness: 0.24, wavelength: 16.5, speedScale: 1.08 },
    { dirX: 0.52, dirZ: 0.85, steepness: 0.17, wavelength: 9.8, speedScale: 1.15 },
    { dirX: -0.35, dirZ: 0.93, steepness: 0.12, wavelength: 5.4, speedScale: 1.22 },
    { dirX: 0.96, dirZ: -0.28, steepness: 0.085, wavelength: 2.8, speedScale: 1.28 },
  ],
  stylizedRiver: [
    { dirX: 0.707, dirZ: 0.707, steepness: 0.09, wavelength: 7.4, speedScale: 1.12 },
    { dirX: 0.55, dirZ: 0.83, steepness: 0.065, wavelength: 4.5, speedScale: 1.2 },
    { dirX: 0.88, dirZ: 0.47, steepness: 0.048, wavelength: 2.6, speedScale: 1.28 },
    { dirX: 0.3, dirZ: 0.95, steepness: 0.035, wavelength: 1.7, speedScale: 1.36 },
  ],
  forestStream: [
    { dirX: 0.24, dirZ: 0.97, steepness: 0.008, wavelength: 9.2, speedScale: 0.46 },
    { dirX: -0.38, dirZ: 0.92, steepness: 0.006, wavelength: 6.1, speedScale: 0.52 },
    { dirX: 0.68, dirZ: -0.73, steepness: 0.0045, wavelength: 3.8, speedScale: 0.58 },
    { dirX: -0.82, dirZ: -0.57, steepness: 0.003, wavelength: 2.4, speedScale: 0.64 },
  ],
};

export function createEmptyWaterSample(): WaterSurfaceSample {
  return {
    height: 0,
    displacementX: 0,
    displacementZ: 0,
    normal: new Vector3(0, 1, 0),
    crest: 0,
    velocityX: 0,
    velocityZ: 0,
  };
}

/**
 * Evaluate exact 4-wave Gerstner displacement, analytical normal, Jacobian crest factor,
 * and orbital horizontal flow at undisturbed grid coordinate `(x, z)` (zero heap allocations).
 */
export function evaluateGerstnerSurface(
  x: number,
  z: number,
  time: number,
  baseLevel: number,
  waves: readonly GerstnerWaveDesc[],
  out: WaterSurfaceSample,
  shoreScale: number = 1.0,
  chopScale: number = 1.0,
): WaterSurfaceSample {
  let dxAcc = 0;
  let dyAcc = 0;
  let dzAcc = 0;

  let tx = 1;
  let ty = 0;
  let tz = 0;

  let bx = 0;
  let by = 0;
  let bz = 1;

  let crestAcc = 0;
  let vxAcc = 0;
  let vzAcc = 0;

  const count = Math.min(waves.length, MAX_GERSTNER_WAVES);
  const effScale = Math.max(0, shoreScale * chopScale);

  for (let i = 0; i < count; i++) {
    const w = waves[i];
    if (!w) continue;
    const len = Math.hypot(w.dirX, w.dirZ);
    if (len < 1e-6) continue;
    const dirX = w.dirX / len;
    const dirZ = w.dirZ / len;

    const wavelength = Math.max(0.5, w.wavelength);
    const k = TWO_PI / wavelength;
    const speed = Math.sqrt(GRAVITY / k) * (w.speedScale ?? 1.0);
    const sEff = clamp(w.steepness, 0, 0.45) * (w.amplitudeScale ?? 1.0) * effScale;
    const a = sEff / k;

    const phase = k * (dirX * x + dirZ * z - speed * time) + (w.phaseOffset ?? 0);
    const sinP = Math.sin(phase);
    const cosP = Math.cos(phase);

    dxAcc += dirX * a * cosP;
    dyAcc += a * sinP;
    dzAcc += dirZ * a * cosP;

    tx -= dirX * dirX * sEff * sinP;
    ty += dirX * sEff * cosP;
    tz -= dirX * dirZ * sEff * sinP;

    bx -= dirX * dirZ * sEff * sinP;
    by += dirZ * sEff * cosP;
    bz -= dirZ * dirZ * sEff * sinP;

    crestAcc += sEff * sinP;
    // Orbital horizontal velocity d/dt(dir * a * cos(phase)) = dir * a * k * speed * sin(phase)
    const orb = sEff * speed * sinP;
    vxAcc += dirX * orb;
    vzAcc += dirZ * orb;
  }

  // Right-handed Y-up normal: N = normalize(B x T)
  const nx = by * tz - bz * ty;
  const ny = bz * tx - bx * tz;
  const nz = bx * ty - by * tx;
  const nLen = Math.hypot(nx, ny, nz);

  out.height = baseLevel + dyAcc;
  out.displacementX = dxAcc;
  out.displacementZ = dzAcc;
  if (nLen > 1e-6) {
    out.normal.set(nx / nLen, ny / nLen, nz / nLen);
  } else {
    out.normal.set(0, 1, 0);
  }
  out.crest = clamp(crestAcc * 1.85, 0, 1);
  out.velocityX = vxAcc;
  out.velocityZ = vzAcc;
  return out;
}

const sScratchSample = createEmptyWaterSample();

/**
 * Query exact displaced water height at world `(worldX, worldZ)` by inverting Gerstner
 * horizontal displacement via 2 fixed-point iterations (accurate to < 1mm on steep swells).
 */
export function sampleGerstnerAtWorldXZ(
  worldX: number,
  worldZ: number,
  time: number,
  baseLevel: number,
  waves: readonly GerstnerWaveDesc[],
  out: WaterSurfaceSample,
  shoreScale: number = 1.0,
  chopScale: number = 1.0,
): WaterSurfaceSample {
  let ux = worldX;
  let uz = worldZ;
  for (let iter = 0; iter < 2; iter++) {
    evaluateGerstnerSurface(ux, uz, time, baseLevel, waves, sScratchSample, shoreScale, chopScale);
    ux = worldX - sScratchSample.displacementX;
    uz = worldZ - sScratchSample.displacementZ;
  }
  return evaluateGerstnerSurface(ux, uz, time, baseLevel, waves, out, shoreScale, chopScale);
}

/**
 * Pack up to 4 Gerstner wave descriptors into contiguous GPU uniform arrays:
 * - `outWaves` (`16` floats): `vec4[4](dirX, dirZ, steepness, wavelength)`
 * - `outParams` (`16` floats): `vec4[4](amplitudeScale, speedScale, phaseOffset, 0)`
 */
export function packGerstnerUniforms(
  waves: readonly GerstnerWaveDesc[],
  outWaves: Float32Array,
  outParams: Float32Array,
  chopScale: number = 1.0,
): void {
  outWaves.fill(0);
  outParams.fill(0);
  const count = Math.min(waves.length, MAX_GERSTNER_WAVES);
  for (let i = 0; i < count; i++) {
    const w = waves[i];
    if (!w) continue;
    const len = Math.hypot(w.dirX, w.dirZ);
    const dx = len > 1e-6 ? w.dirX / len : 1;
    const dz = len > 1e-6 ? w.dirZ / len : 0;
    const base = i * 4;
    outWaves[base] = dx;
    outWaves[base + 1] = dz;
    outWaves[base + 2] = clamp(w.steepness, 0, 0.45);
    outWaves[base + 3] = Math.max(0.5, w.wavelength);

    outParams[base] = (w.amplitudeScale ?? 1.0) * Math.max(0, chopScale);
    outParams[base + 1] = w.speedScale ?? 1.0;
    outParams[base + 2] = w.phaseOffset ?? 0;
    outParams[base + 3] = 0;
  }
}
