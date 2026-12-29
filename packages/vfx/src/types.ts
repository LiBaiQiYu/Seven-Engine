import type { ColorLike, Quaternion, Vec3Like } from '@ure/math';
import type {
  BillboardShadingMode,
  DebugLinesBatch,
  InstancedBillboardBatch,
  RibbonBatch,
} from '@ure/renderer-core/contract';
import type { DecalDesc, DecalPattern, DistortionMode } from '@ure/renderer-core/material';
import type { LocalFogVolume, RenderSubmissionItem } from '@ure/renderer-core/pipeline';

/**
 * Backend-agnostic Composable VFX Track & Recipe contracts (ADR-0022).
 *
 * A single `VfxEffectRecipe` declaratively synchronizes decals, soft billboard particles,
 * screen-space distortion proxies, transient local fog volumes, crackling energy beams,
 * and dimensional portal surfaces under one deterministic timeline.
 */

export interface VfxTrackBase {
  readonly id?: string | undefined;
  readonly startTime?: number | undefined;
  readonly duration?: number | undefined;
}

export interface VfxDecalTrack extends VfxTrackBase {
  readonly kind: 'decal';
  readonly pattern: DecalPattern;
  readonly offset?: Vec3Like | undefined;
  readonly size: Vec3Like;
  readonly color?: ColorLike | undefined;
  readonly emissiveColor?: ColorLike | undefined;
  readonly emissiveIntensity?: number | undefined;
  readonly opacity?: number | undefined;
  readonly roughnessOverride?: number | undefined;
  readonly wetnessBoost?: number | undefined;
  readonly layerOrder?: number | undefined;
}

export type VfxParticleMotion =
  'radial-burst' | 'rising-embers' | 'vortex-orbit' | 'beam-sparks' | 'sinking-mist';

export interface VfxParticleTrack extends VfxTrackBase {
  readonly kind: 'particles';
  readonly motion: VfxParticleMotion;
  readonly count: number;
  readonly offset?: Vec3Like | undefined;
  readonly spawnRadius?: number | undefined;
  readonly speedMin?: number | undefined;
  readonly speedMax?: number | undefined;
  readonly sizeStart?: number | undefined;
  readonly sizeEnd?: number | undefined;
  readonly gravity?: number | undefined;
  /** Divergence-free Curl Noise swirl strength in m/s² (`0` = ballistic, ADR-0024). */
  readonly curlNoise?: number | undefined;
  readonly colorStart: ColorLike;
  readonly colorEnd?: ColorLike | undefined;
  readonly additive?: boolean | undefined;
  readonly blendMode?: 'additive' | 'alpha' | 'premultiplied' | undefined;
  readonly shadingMode?: BillboardShadingMode | undefined;
  /** Enable 3D screen-projected velocity-stretched billboards (ADR-0024). */
  readonly stretched?: boolean | undefined;
  readonly softFadeDistance?: number | undefined;
}

export interface VfxDistortionTrack extends VfxTrackBase {
  readonly kind: 'distortion';
  readonly mode: DistortionMode;
  readonly offset?: Vec3Like | undefined;
  readonly startRadius: number;
  readonly endRadius: number;
  readonly strength: number;
  readonly swirl?: number | undefined;
  readonly ringColor?: ColorLike | undefined;
  readonly ringIntensity?: number | undefined;
  readonly chromatic?: number | undefined;
}

export interface VfxLocalFogTrack extends VfxTrackBase {
  readonly kind: 'local-fog';
  readonly offset?: Vec3Like | undefined;
  readonly startRadius: number;
  readonly endRadius: number;
  readonly densityMultiplier: number;
  readonly ambientScale?: number | undefined;
  readonly tint: ColorLike;
}

export interface VfxEnergyBeamTrack extends VfxTrackBase {
  readonly kind: 'energy-beam';
  readonly startOffset?: Vec3Like | undefined;
  readonly endOffset?: Vec3Like | undefined;
  readonly segments?: number | undefined;
  readonly strands?: number | undefined;
  /** Number of forked secondary lightning branches shooting off the primary arc (ADR-0024). */
  readonly forks?: number | undefined;
  /** Camera-facing HDR ribbon half-width in world meters (`> 0` emits thick HDR ribbons, default `0.15`). */
  readonly ribbonWidth?: number | undefined;
  readonly jitterAmplitude?: number | undefined;
  readonly coreColor: ColorLike;
  readonly glowColor: ColorLike;
  readonly sparkSize?: number | undefined;
}

/** 3D faceted crystalline shard burst track (e.g. ground-erupting glacial ice spikes, ADR-0024). */
export interface VfxShardTrack extends VfxTrackBase {
  readonly kind: 'shards';
  readonly count: number;
  readonly offset?: Vec3Like | undefined;
  readonly spawnRadius: number;
  readonly scaleMin?: number | undefined;
  readonly scaleMax?: number | undefined;
  readonly heightMin?: number | undefined;
  readonly heightMax?: number | undefined;
  readonly color: ColorLike;
  readonly emissiveColor?: ColorLike | undefined;
}

export interface VfxPortalTrack extends VfxTrackBase {
  readonly kind: 'portal-disc';
  readonly offset?: Vec3Like | undefined;
  readonly radius: number;
  readonly primaryColor: ColorLike;
  readonly rimColor: ColorLike;
  readonly swirlSpeed?: number | undefined;
  readonly edgeIntensity?: number | undefined;
}

export type VfxTrack =
  | VfxDecalTrack
  | VfxParticleTrack
  | VfxDistortionTrack
  | VfxLocalFogTrack
  | VfxEnergyBeamTrack
  | VfxPortalTrack
  | VfxShardTrack;

export interface VfxEffectRecipe {
  readonly id: string;
  readonly duration: number;
  readonly loop?: boolean | undefined;
  readonly tracks: readonly VfxTrack[];
}

export interface VfxSpawnOptions {
  readonly position: Vec3Like;
  /** Optional world-space endpoint for dynamic `energy-beam` tracks. */
  readonly targetPosition?: Vec3Like | undefined;
  readonly rotation?: Quaternion | undefined;
  readonly scale?: number | undefined;
  readonly loop?: boolean | undefined;
  readonly seed?: number | undefined;
}

export interface VfxInstanceHandle {
  readonly id: number;
  readonly recipeId: string;
}

export interface VfxFrameOutputs {
  readonly decals: DecalDesc[];
  readonly billboards: InstancedBillboardBatch[];
  readonly ribbons: RibbonBatch[];
  readonly fogVolumes: LocalFogVolume[];
  readonly submissions: RenderSubmissionItem[];
  readonly beamLines: DebugLinesBatch | null;
}

export interface VfxManagerStats {
  readonly activeInstances: number;
  readonly activeParticles: number;
  readonly emittedDecals: number;
  readonly emittedFogVolumes: number;
  readonly emittedDistortions: number;
  readonly emittedBeamVertices: number;
}
