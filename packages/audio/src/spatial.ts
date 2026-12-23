import { type Vector3, clamp } from '@ure/math';

export interface SpatialAcousticInput {
  readonly sourcePosition: Vector3;
  readonly sourceVelocity: Vector3;
  readonly listenerPosition: Vector3;
  readonly listenerForward: Vector3;
  readonly listenerRight: Vector3;
  readonly listenerVelocity: Vector3;
  readonly speedOfSound: number;
  readonly spatial: boolean;
  readonly volume: number;
  readonly pitch: number;
  readonly refDistance: number;
  readonly maxDistance: number;
  readonly rolloffFactor: number;
  readonly dopplerFactor: number;
  readonly airAbsorption: number;
  readonly baseLowpassHz: number;
  readonly masterGain: number;
  readonly busGain: number;
  readonly scratchToSrc: Vector3;
  readonly scratchRelVel: Vector3;
}

export interface SpatialAcousticOutput {
  gain: number;
  pan: number;
  pitch: number;
  lowpassHz: number;
}

function lerpLog(a: number, b: number, t: number): number {
  if (a <= 0 || b <= 0) return a + (b - a) * t;
  return a * Math.pow(b / a, t);
}

/**
 * Pure zero-allocation 3D acoustic solver (ADR-0114):
 * - Right-handed stereo panning & inverse-distance rolloff with quadratic edge fade
 * - Rear-hemisphere head shadow & distance air absorption (low-pass cutoff + subtle gain dip)
 * - Radial relative-velocity Doppler pitch modulation
 */
export function computeSpatialAcoustic(
  input: SpatialAcousticInput,
  out: SpatialAcousticOutput,
): SpatialAcousticOutput {
  const baseCutoff = clamp(input.baseLowpassHz, 200, 20000);
  let attenuation = 1;
  let pan = 0;
  let pitch = clamp(input.pitch, 0.25, 4);
  let lowpassHz = baseCutoff;

  if (input.spatial) {
    const toSrc = input.scratchToSrc;
    toSrc.subVectors(input.sourcePosition, input.listenerPosition);
    const dist = toSrc.length();

    if (dist >= input.maxDistance) {
      attenuation = 0;
    } else if (dist > input.refDistance) {
      const clampedDist = Math.min(dist, input.maxDistance);
      const invDist =
        input.refDistance /
        (input.refDistance + input.rolloffFactor * (clampedDist - input.refDistance));
      const edgeNorm = (clampedDist - input.refDistance) / (input.maxDistance - input.refDistance);
      const edgeFade = 1 - edgeNorm * edgeNorm;
      attenuation = clamp(invDist * edgeFade, 0, 1);
    }

    if (dist > 1e-4) {
      toSrc.scale(1 / dist);
      pan = clamp(toSrc.dot(input.listenerRight), -1, 1);

      const absorption = clamp(input.airAbsorption, 0, 1);
      if (absorption > 0) {
        const frontDot = clamp(toSrc.dot(input.listenerForward), -1, 1);
        const rear = clamp(-frontDot, 0, 1);
        const distSpan = Math.max(input.maxDistance - input.refDistance, 1e-4);
        const distT = clamp((dist - input.refDistance) / distSpan, 0, 1);
        attenuation *= 1 - 0.18 * rear * absorption;
        const distCut = lerpLog(baseCutoff, Math.min(baseCutoff, 1800), distT * absorption);
        const rearCut = lerpLog(baseCutoff, Math.min(baseCutoff, 3200), rear * absorption);
        lowpassHz = clamp(Math.min(distCut, rearCut), 200, 20000);
      }

      if (input.dopplerFactor > 0 && input.speedOfSound > 1e-3) {
        const relVel = input.scratchRelVel;
        relVel.subVectors(input.sourceVelocity, input.listenerVelocity);
        // Positive when source recedes along listener -> source direction.
        const vRadial = relVel.dot(toSrc);
        const c = input.speedOfSound;
        const denom = Math.max(c * 0.25, c + vRadial * input.dopplerFactor);
        const doppler = clamp(c / denom, 0.5, 2.0);
        pitch = clamp(input.pitch * doppler, 0.25, 4);
      }
    }
  }

  out.gain = clamp(input.volume * attenuation * input.masterGain * input.busGain, 0, 2);
  out.pan = pan;
  out.pitch = pitch;
  out.lowpassHz = lowpassHz;
  return out;
}
