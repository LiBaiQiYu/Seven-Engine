import type { SevenWorldQualityTier } from '../quality-config';
import type { MotionStateKind } from './motion-dynamics';
import type { RestMorphologyStage } from './rest-state-morphology';

export type FluidBuildStage = 1 | 2 | 3 | 4 | 5;

export type SingularityStateKind =
  'idle' | 'moving' | 'windup' | 'release' | 'casting' | 'channeling' | 'stasis' | 'stealth';

/** Chest gravitational singularity center in Enigma local space (Y-up, centered inside volumetric fluid cavity). */
export const SINGULARITY_CHEST_LOCAL = [0, 1.78, 0.0] as const;

export function parseFluidBuildStage(raw: string | null): FluidBuildStage | null {
  if (!raw) return null;
  const n = Number(raw.trim());
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5) return n;
  return null;
}

export interface SingularityPoseInput {
  readonly unitId: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly vx: number;
  readonly vz: number;
  readonly attackPhase: 'idle' | 'windup' | 'backswing';
  readonly channeling: boolean;
  readonly inStasis: boolean;
  readonly inBrushStealth: boolean;
  readonly hitFlashing: boolean;
  readonly squashY: number;
  readonly stretchXZ: number;
  readonly tiltBack: number;
  readonly tiltSide: number;
  readonly team: 'blue' | 'red';
  readonly simTimeSec: number;
  readonly dt: number;
  readonly qualityTier: SevenWorldQualityTier;
  readonly isInspectMode: boolean;
  readonly overrideYawRate?: number | undefined;
  readonly fluidStage?: FluidBuildStage | undefined;
}

/** Optional external pose override used by the ?motionTest=... visual harness. */
export interface SingularityMotionOverride {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly vx: number;
  readonly vz: number;
  readonly yawRate: number;
  readonly simTimeSec: number;
  readonly channeling?: boolean | undefined;
  readonly casting?: boolean | undefined;
  readonly cameraYaw?: number | undefined;
  readonly cameraPitchDeg?: number | undefined;
  readonly cameraDistance?: number | undefined;
}

/** Live read-only telemetry exposed to the motion test HUD & automated assertions. */
export interface SingularityMotionTelemetry {
  readonly state: MotionStateKind;
  readonly fluidStage: FluidBuildStage;
  readonly speed: number;
  readonly accelMag: number;
  readonly angularVel: number;
  readonly decelImpulse: number;
  readonly coreLagMag: number;
  readonly innerLagMag: number;
  readonly outerLagMag: number;
  readonly outerLagZ: number;
  readonly tipsLagMag: number;
  readonly angLagRad: number;
  readonly turnBank: number;
  readonly stretchAmount: number;
  readonly flowEnergy: number;
  readonly volumeRatio: number;
  readonly activeTendrils: number;
  readonly pbfParticles: number;
  readonly pbfDetachedCount: number;
  readonly pbfDensity: number;
  readonly coreVelX: number;
  readonly coreVelZ: number;
  readonly fluidVelX: number;
  readonly fluidVelZ: number;
  readonly coreLagDist: number;
  readonly outerDiskLagDist: number;
  readonly boxSpanMax: number;
  readonly restMorphWeight: number;
  readonly morphologyFit: number;
  readonly restStage: RestMorphologyStage;
  readonly heightToWidthRatio: number;
  readonly coreWidthFraction: number;
  readonly lowerTaperRatio: number;
  readonly waistPinchRatio: number;
  readonly groundWaveSpread: number;
  readonly groundContactGap: number;
  readonly armWaveReach: number;
  readonly armAsymmetry: number;
  readonly restEpisode: number;
  readonly simCpuMs: number;
}

export interface SingularityCoreState {
  horizonRadius: number;
  diskTilt: number;
  swirlSpeed: number;
  glowIntensity: number;
  castEnergy: number;
  channelEnergy: number;
  pointLightIntensity: number;
}

export interface LivingSingularityQualityBudget {
  readonly raySteps: number;
  readonly volumeSteps: number;
  readonly enableDistortionSphere: boolean;
  readonly enableLocalLight: boolean;
  readonly debrisCount: number;
  readonly moteCount: number;
  readonly activeTendrilCount: number;
  readonly pbfParticleCount: number;
  readonly volumetricTendrilCount: number;
  readonly tipLagFactor: number;
}

/** Resolve GPU/CPU budget & secondary deformation tiers for the active quality preset. */
export function resolveSingularityBudget(
  tier: SevenWorldQualityTier,
  isInspectMode: boolean,
): LivingSingularityQualityBudget {
  if (isInspectMode) {
    return {
      raySteps: 48,
      volumeSteps: 5,
      enableDistortionSphere: true,
      enableLocalLight: true,
      debrisCount: 12,
      moteCount: 18,
      activeTendrilCount: 8,
      pbfParticleCount: 72,
      volumetricTendrilCount: 8,
      tipLagFactor: 1.0,
    };
  }
  switch (tier) {
    case 'high':
      return {
        raySteps: 42,
        volumeSteps: 5,
        enableDistortionSphere: true,
        enableLocalLight: true,
        debrisCount: 12,
        moteCount: 16,
        activeTendrilCount: 8,
        pbfParticleCount: 72,
        volumetricTendrilCount: 8,
        tipLagFactor: 1.0,
      };
    case 'balanced':
      return {
        raySteps: 36,
        volumeSteps: 4,
        enableDistortionSphere: true,
        enableLocalLight: true,
        debrisCount: 8,
        moteCount: 10,
        activeTendrilCount: 8,
        pbfParticleCount: 72,
        volumetricTendrilCount: 8,
        tipLagFactor: 0.9,
      };
    case 'low':
      return {
        raySteps: 24,
        volumeSteps: 3,
        enableDistortionSphere: false,
        enableLocalLight: false,
        debrisCount: 6,
        moteCount: 6,
        activeTendrilCount: 4,
        pbfParticleCount: 40,
        volumetricTendrilCount: 4,
        tipLagFactor: 0.65,
      };
    case 'ultra-low':
      return {
        raySteps: 20,
        volumeSteps: 2,
        enableDistortionSphere: false,
        enableLocalLight: false,
        debrisCount: 4,
        moteCount: 4,
        activeTendrilCount: 0,
        pbfParticleCount: 28,
        volumetricTendrilCount: 0,
        tipLagFactor: 0.35,
      };
  }
}

export interface SingularityVec3Out {
  x: number;
  y: number;
  z: number;
}
