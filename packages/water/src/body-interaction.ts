import { clamp } from '@ure/math';

/**
 * Physical description of an object or ability disturbing the water surface.
 * Scale of ripples, directional wakes, foam, and spray is derived directly from
 * displaced submerged volume and kinetic motion intensity (speed, plunge, or energy).
 */
export interface WaterBodyInteraction {
  readonly x: number;
  readonly z: number;
  /** Horizontal footprint radius of the submerged body/event in meters. */
  readonly radius: number;
  /** Displaced submerged volume in cubic meters (`~0.02` pebble, `~0.2` wading unit, `~4.0` giant impact). */
  readonly submergedVolume: number;
  /** Horizontal velocity along world X (m/s) — drives directional Kelvin bow/stern wake. */
  readonly vx?: number | undefined;
  /** Horizontal velocity along world Z (m/s). */
  readonly vz?: number | undefined;
  /** Vertical velocity along world Y (m/s, negative = plunging downward into water). */
  readonly vy?: number | undefined;
  /** Optional non-rigid energy impulse (blast / shockwave / vortex) in `[0, 10]`. */
  readonly energy?: number | undefined;
  /** Elapsed frame step in seconds for continuous motion (omit or `<= 0` for discrete impact). */
  readonly deltaTime?: number | undefined;
}

export type WaterDisturbanceTier = 'calm' | 'micro-ripple' | 'wake' | 'splash' | 'surge';

export interface WaterDisturbanceResult {
  readonly tier: WaterDisturbanceTier;
  /** Normalized disturbance intensity `[0, 1]`. */
  readonly intensity: number;
  /** Effective ripple footprint radius in meters. */
  readonly waveRadius: number;
  /** Peak surface displacement amplitude applied to the wave solver. */
  readonly waveAmplitude: number;
  /** Recommended spray/droplet burst count for particle emitters (`0` for calm/micro). */
  readonly sprayParticles: number;
}

export interface EvaluatedWaterDisturbance extends WaterDisturbanceResult {
  readonly foamAmount: number;
  readonly isDirectionalWake: boolean;
  readonly dirX: number;
  readonly dirZ: number;
}

/**
 * Classify a submerged body's volume and kinetic motion into physical water disturbance parameters
 * (`calm` -> `micro-ripple` -> `wake` -> `splash` -> `surge`) without allocating buffers.
 */
export function evaluateWaterBodyDisturbance(
  body: WaterBodyInteraction,
): EvaluatedWaterDisturbance {
  const vol = Math.max(0.004, body.submergedVolume);
  const charLen = Math.cbrt(vol);
  const vx = body.vx ?? 0;
  const vz = body.vz ?? 0;
  const vHoriz = Math.hypot(vx, vz);
  const vPlunge = Math.max(0, -(body.vy ?? 0));
  const energy = Math.max(0, body.energy ?? 0);

  const motionEnergy = (vHoriz * 0.14 + vPlunge * 0.28) * (0.28 + 0.72 * charLen) + energy * 0.24;
  const intensity = clamp(motionEnergy, 0, 1);

  if (intensity < 0.04) {
    return {
      tier: 'calm',
      intensity,
      waveRadius: 0,
      waveAmplitude: 0,
      sprayParticles: 0,
      foamAmount: 0,
      isDirectionalWake: false,
      dirX: 1,
      dirZ: 0,
    };
  }

  const tier: WaterDisturbanceTier =
    intensity < 0.22
      ? 'micro-ripple'
      : intensity < 0.52
        ? 'wake'
        : intensity < 0.8
          ? 'splash'
          : 'surge';

  const baseRad = Math.max(0.28, body.radius);
  const waveRadius = clamp(baseRad * (1.05 + intensity * 1.15) + charLen * 0.28, 0.38, 4.2);
  const dtScale =
    body.deltaTime && body.deltaTime > 0 ? clamp(body.deltaTime * 22, 0.12, 1.0) : 1.0;
  const waveAmplitude = clamp((0.06 + intensity * 0.86) * dtScale, 0.02, 1.05);
  const foamAmount =
    tier === 'micro-ripple'
      ? 0
      : tier === 'wake'
        ? clamp((intensity - 0.2) * 0.45 * dtScale, 0, 0.22)
        : clamp((intensity - 0.35) * 1.15, 0.15, 0.92);
  const sprayParticles =
    tier === 'micro-ripple'
      ? 0
      : tier === 'wake'
        ? Math.round((intensity - 0.2) * 10 * dtScale)
        : tier === 'splash'
          ? Math.round(10 + (intensity - 0.52) * 48)
          : Math.round(26 + (intensity - 0.8) * 95);

  const isDirectionalWake = vHoriz > 0.35 && vPlunge < 1.5 && energy < 0.6;
  const invV = vHoriz > 1e-4 ? 1 / vHoriz : 0;

  return {
    tier,
    intensity,
    waveRadius,
    waveAmplitude,
    sprayParticles,
    foamAmount,
    isDirectionalWake,
    dirX: vx * invV,
    dirZ: vz * invV,
  };
}
