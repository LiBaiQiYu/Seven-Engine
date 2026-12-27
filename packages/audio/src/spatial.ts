import { type Vec3Like, type Vector3, clamp } from '@ure/math';
import type { AudioDistanceCurve, AudioReverbPreset, AudioReverbZone } from './contracts';

export { STANDARD_ATTENUATION_PROFILES } from './spatial-profiles';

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
  readonly curve?: AudioDistanceCurve | undefined;
  readonly verticalWeight?: number | undefined;
  readonly panSoftness?: number | undefined;
  readonly occlusion?: number | undefined;
  readonly occlusionLowpassHz?: number | undefined;
  readonly combatLegibility?: boolean | undefined;
  readonly direction?: Vec3Like | undefined;
  readonly coneInnerAngleRad?: number | undefined;
  readonly coneOuterAngleRad?: number | undefined;
  readonly coneOuterGain?: number | undefined;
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

function evaluateDistanceCurve(
  curve: AudioDistanceCurve,
  dist: number,
  refDist: number,
  maxDist: number,
  rolloff: number,
): number {
  if (dist >= maxDist) return 0;
  if (dist <= refDist) return 1;
  const span = Math.max(maxDist - refDist, 1e-4);
  const t = clamp((dist - refDist) / span, 0, 1);

  if (curve === 'linear') {
    return 1 - t;
  }
  if (curve === 'smoothstep') {
    const inv = 1 - t;
    return clamp(inv * inv * (3 - 2 * inv), 0, 1);
  }
  if (curve === 'moba-hybrid') {
    const invDist = refDist / (refDist + rolloff * 0.68 * (dist - refDist));
    const cosFade = 0.5 + 0.5 * Math.cos(Math.PI * t);
    const blend = Math.pow(cosFade, 0.72);
    return clamp(invDist * blend, 0, 1);
  }
  // Exact legacy 'inverse' curve with quadratic edge fade.
  const invDist = refDist / (refDist + rolloff * (dist - refDist));
  const edgeFade = 1 - t * t;
  return clamp(invDist * edgeFade, 0, 1);
}

/**
 * Pure zero-allocation 3D acoustic solver (ADR-0114, ADR-0139):
 * - Backward-compatible exact inverse curve & raw dot-product pan when MOBA options are omitted
 * - Vertical distance weighting, smooth attenuation curves, soft horizontal stereo panning
 * - Directional source cones, rear-hemisphere head shadow, air absorption & Doppler shift
 * - Occlusion damping with combat-legibility floor so crucial MOBA skills stay audible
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
    const vWeight = input.verticalWeight !== undefined ? clamp(input.verticalWeight, 0, 1) : 1;
    const toSrc = input.scratchToSrc;
    const dx = input.sourcePosition.x - input.listenerPosition.x;
    const dyRaw = input.sourcePosition.y - input.listenerPosition.y;
    const dz = input.sourcePosition.z - input.listenerPosition.z;
    const dy = dyRaw * vWeight;
    toSrc.set(dx, dy, dz);
    const dist = toSrc.length();

    attenuation = evaluateDistanceCurve(
      input.curve ?? 'inverse',
      dist,
      input.refDistance,
      input.maxDistance,
      input.rolloffFactor,
    );

    if (dist > 1e-4) {
      const invLen = 1 / dist;
      const nx = dx * invLen;
      const ny = dy * invLen;
      const nz = dz * invLen;
      toSrc.set(nx, ny, nz);

      const dotRight =
        dx * input.listenerRight.x + dy * input.listenerRight.y + dz * input.listenerRight.z;
      const softness = Math.max(0, input.panSoftness ?? 0);
      if (softness > 0) {
        const horizDist = Math.hypot(dx, dz);
        pan = clamp(dotRight / Math.hypot(horizDist, softness), -1, 1);
      } else {
        pan = clamp(toSrc.dot(input.listenerRight), -1, 1);
      }

      if (
        input.direction &&
        input.coneInnerAngleRad !== undefined &&
        input.coneOuterAngleRad !== undefined
      ) {
        const dLen = Math.hypot(input.direction.x, input.direction.y, input.direction.z);
        if (dLen > 1e-4) {
          // Vector from source toward listener compared to source forward cone axis.
          const toListenerDot =
            (-dx * input.direction.x - dyRaw * input.direction.y - dz * input.direction.z) /
            (Math.max(1e-4, Math.hypot(dx, dyRaw, dz)) * dLen);
          const angle = Math.acos(clamp(toListenerDot, -1, 1));
          const inner = Math.max(0, input.coneInnerAngleRad * 0.5);
          const outer = Math.max(inner + 1e-4, input.coneOuterAngleRad * 0.5);
          if (angle > inner) {
            const ct = clamp((angle - inner) / (outer - inner), 0, 1);
            const outerGain = clamp(input.coneOuterGain ?? 0.35, 0, 1);
            attenuation *= 1 - (1 - outerGain) * ct;
            lowpassHz = Math.min(
              lowpassHz,
              lerpLog(baseCutoff, Math.min(baseCutoff, 4200), ct * 0.65),
            );
          }
        }
      }

      const absorption = clamp(input.airAbsorption, 0, 1);
      if (absorption > 0) {
        const frontDot = clamp(toSrc.dot(input.listenerForward), -1, 1);
        const rear = clamp(-frontDot, 0, 1);
        const distSpan = Math.max(input.maxDistance - input.refDistance, 1e-4);
        const distT = clamp((dist - input.refDistance) / distSpan, 0, 1);
        attenuation *= 1 - 0.18 * rear * absorption;
        const distCut = lerpLog(baseCutoff, Math.min(baseCutoff, 1800), distT * absorption);
        const rearCut = lerpLog(baseCutoff, Math.min(baseCutoff, 3200), rear * absorption);
        lowpassHz = clamp(Math.min(lowpassHz, Math.min(distCut, rearCut)), 200, 20000);
      }

      if (input.dopplerFactor > 0 && input.speedOfSound > 1e-3) {
        const relVel = input.scratchRelVel;
        relVel.subVectors(input.sourceVelocity, input.listenerVelocity);
        const vRadial = relVel.dot(toSrc);
        const c = input.speedOfSound;
        const denom = Math.max(c * 0.25, c + vRadial * input.dopplerFactor);
        const doppler = clamp(c / denom, 0.5, 2.0);
        pitch = clamp(input.pitch * doppler, 0.25, 4);
      }
    }

    const occ = clamp(input.occlusion ?? 0, 0, 1);
    if (occ > 0.001) {
      const combatGuard = input.combatLegibility === true;
      const gainFloor = combatGuard ? 0.7 : 0.32;
      const cutFloor = combatGuard ? 1600 : 620;
      attenuation *= 1 - occ * (1 - gainFloor);
      const occCut =
        input.occlusionLowpassHz !== undefined
          ? Math.max(cutFloor, input.occlusionLowpassHz)
          : lerpLog(lowpassHz, Math.min(lowpassHz, cutFloor), occ);
      lowpassHz = clamp(Math.min(lowpassHz, occCut), 200, 20000);
    }
  }

  out.gain = clamp(input.volume * attenuation * input.masterGain * input.busGain, 0, 2);
  out.pan = pan;
  out.pitch = pitch;
  out.lowpassHz = lowpassHz;
  return out;
}

export interface MobaListenerPoseInput {
  readonly cameraTarget: Vec3Like;
  readonly cameraYawRad: number;
  readonly groundY: number;
  readonly heroPosition?: Vec3Like | null | undefined;
  readonly heroBlend?: number | undefined;
  readonly elevationOffset?: number | undefined;
  readonly zoomDistance?: number | undefined;
}

export interface MobaListenerPoseOutput {
  readonly position: Vector3;
  readonly forward: Vector3;
  readonly up: Vector3;
  readonly right: Vector3;
}

/**
 * Computes a screen-aligned MOBA listening frame from an oblique top-down camera:
 * - Forward points horizontally "up screen" (`-sin(yaw), 0, -cos(yaw)`), matching `TopDownCameraController`
 * - Right points horizontally "right on screen" (`cos(yaw), 0, -sin(yaw)`)
 * - Position stays near the battlefield plane (controlled `elevationOffset`) so zooming out never crushes SFX volume
 */
export function computeMobaListenerPose(
  input: MobaListenerPoseInput,
  out: MobaListenerPoseOutput,
): MobaListenerPoseOutput {
  const sinY = Math.sin(input.cameraYawRad);
  const cosY = Math.cos(input.cameraYawRad);
  const blend = input.heroPosition ? clamp(input.heroBlend ?? 0.2, 0, 1) : 0;
  const px = input.heroPosition
    ? input.cameraTarget.x + (input.heroPosition.x - input.cameraTarget.x) * blend
    : input.cameraTarget.x;
  const pz = input.heroPosition
    ? input.cameraTarget.z + (input.heroPosition.z - input.cameraTarget.z) * blend
    : input.cameraTarget.z;
  const zoomLift =
    input.zoomDistance !== undefined ? clamp((input.zoomDistance - 24) * 0.08, 0, 3.2) : 0;
  const py = input.groundY + (input.elevationOffset ?? 3.6) + zoomLift;

  out.position.set(px, py, pz);
  out.forward.set(-sinY, 0, -cosY);
  out.right.set(cosY, 0, -sinY);
  out.up.set(0, 1, 0);
  return out;
}

export interface ReverbZoneEvalOutput {
  preset: AudioReverbPreset;
  wetLevel: number;
  activeZoneId: string | null;
}

/** Selects the highest-priority / strongest-blending acoustic reverb zone containing `listenerPos`. */
export function evaluateReverbZones(
  listenerPos: Vec3Like,
  zones: readonly AudioReverbZone[],
  fallbackPreset: AudioReverbPreset,
  fallbackWet: number,
  out: ReverbZoneEvalOutput,
): ReverbZoneEvalOutput {
  let bestPreset: AudioReverbPreset = fallbackPreset;
  let bestWet = fallbackWet;
  let bestZoneId: string | null = null;
  let bestScore = -1;

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (!z) continue;
    const dx = listenerPos.x - z.x;
    const dz = listenerPos.z - z.z;
    const dy = (listenerPos.y - z.y) * 0.25;
    const dist = Math.hypot(dx, dy, dz);
    const outer = z.radius + Math.max(0, z.blendWidth ?? 4);
    if (dist >= outer) continue;
    const t = dist <= z.radius ? 1 : 1 - (dist - z.radius) / Math.max(1e-3, outer - z.radius);
    const smoothT = t * t * (3 - 2 * t);
    const prio = z.priority ?? 0;
    const score = prio * 10 + smoothT;
    if (score > bestScore) {
      bestScore = score;
      bestPreset = z.preset;
      bestWet = fallbackWet + (z.wetLevel - fallbackWet) * smoothT;
      bestZoneId = z.id;
    }
  }

  out.preset = bestPreset;
  out.wetLevel = clamp(bestWet, 0, 1);
  out.activeZoneId = bestZoneId;
  return out;
}
