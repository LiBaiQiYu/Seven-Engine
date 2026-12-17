import type { ColorLike, Vec3Like, Vector3 } from '@ure/math';

/**
 * Packed GPU instance stride per particle (12 floats = 48 bytes = 3 vec4 attributes):
 * `[posX, posY, posZ, size, r, g, b, a, rotationRad, frameIndex, stretchX, stretchY]`
 */
export const PARTICLE_INSTANCE_FLOATS = 12;

export type ParticleBlendMode = 'additive' | 'alpha' | 'premultiplied';
export type ParticleBillboardMode = 'camera' | 'stretched' | 'aligned';
export type ParticleShadingMode = 'standard' | 'fire' | 'smoke' | 'spark' | 'frost' | 'electric';

export type EmitterShape =
  | { readonly kind: 'point' }
  | {
      readonly kind: 'sphere';
      readonly radius: number;
      /** Inner radius ratio in `[0, 1]`: `0` = solid volume (default), `1` = exact surface shell. */
      readonly radiusRange?: number | undefined;
      /** Emit initial velocity radially outward from sphere center. */
      readonly radialVelocity?: boolean | undefined;
    }
  | {
      readonly kind: 'sphereShell';
      readonly radius: number;
      /** Optional inward shell thickness in world units (`0` = exact surface shell). */
      readonly thickness?: number | undefined;
      /** Emit initial velocity radially outward (default `true` for `sphereShell`). */
      readonly radialVelocity?: boolean | undefined;
    }
  | { readonly kind: 'cone'; readonly radius: number; readonly angle: number }
  | { readonly kind: 'box'; readonly halfExtents: Vec3Like };

export interface ColorStop {
  /** Normalized particle age in `[0, 1]`. */
  readonly time: number;
  readonly color: ColorLike;
}

export interface ScalarStop {
  /** Normalized particle age in `[0, 1]`. */
  readonly time: number;
  readonly value: number;
}

/**
 * Optional collision surface height provider (e.g. `(x, _y, z) => terrain.getHeightAt(x, z)`).
 * Returns surface Y at `(x, z)` or `null` if no collision exists there.
 */
export type ParticleCollisionFn = (x: number, y: number, z: number) => number | null;

/**
 * Optional zero-GC external acceleration field callback (e.g. sampling `@ure/physics` `SingularityField`
 * without coupling `@ure/particles` to `@ure/physics`, ADR-0015).
 */
export type ParticleExternalForceFn = (
  px: number,
  py: number,
  pz: number,
  vx: number,
  vy: number,
  vz: number,
  outAcceleration: Vector3,
) => void;

export interface ParticleEmitterConfig {
  readonly id: string;
  readonly maxParticles?: number | undefined;
  readonly position?: Vec3Like | undefined;
  readonly shape?: EmitterShape | undefined;
  /** Particles emitted continuously per second. */
  readonly emissionRate?: number | undefined;
  readonly minLifetime?: number | undefined;
  readonly maxLifetime?: number | undefined;
  readonly minSpeed?: number | undefined;
  readonly maxSpeed?: number | undefined;
  readonly velocityDirection?: Vec3Like | undefined;
  readonly velocitySpread?: number | undefined;
  readonly acceleration?: Vec3Like | undefined;
  readonly drag?: number | undefined;
  readonly minSize?: number | undefined;
  readonly maxSize?: number | undefined;
  /** Per-particle horizontal quad scale multiplier range `[minScaleX, maxScaleX]` (default `1`). */
  readonly minScaleX?: number | undefined;
  readonly maxScaleX?: number | undefined;
  /** Per-particle vertical quad scale multiplier range `[minScaleY, maxScaleY]` (default `1`). */
  readonly minScaleY?: number | undefined;
  readonly maxScaleY?: number | undefined;
  /** Optional per-axis anisotropic quad scale curves over normalized lifetime `[0, 1]`. */
  readonly scaleXOverLifetime?: readonly ScalarStop[] | undefined;
  readonly scaleYOverLifetime?: readonly ScalarStop[] | undefined;
  readonly minAngularVelocity?: number | undefined;
  readonly maxAngularVelocity?: number | undefined;
  readonly colorOverLifetime?: readonly ColorStop[] | undefined;
  readonly sizeOverLifetime?: readonly ScalarStop[] | undefined;
  /** Sprite sheet columns/rows for texture animation. */
  readonly textureTilesX?: number | undefined;
  readonly textureTilesY?: number | undefined;
  readonly textureAnimCycles?: number | undefined;
  readonly blendMode?: ParticleBlendMode | undefined;
  readonly billboardMode?: ParticleBillboardMode | undefined;
  /** Stylized procedural shader mode (`'standard' | 'fire' | 'smoke' | 'spark' | 'frost' | 'electric'`). */
  readonly shadingMode?: ParticleShadingMode | undefined;
  /** Screen-space velocity elongation scale when `billboardMode === 'stretched'` (default `0.18`). */
  readonly stretchFactor?: number | undefined;
  /** Divergence-free 3D Curl Noise turbulence acceleration in m/s² (`0` = disabled, ADR-0024). */
  readonly curlNoiseStrength?: number | undefined;
  /** Spatial frequency of Curl Noise swirls in rad/m (default `1.2`). */
  readonly curlNoiseFrequency?: number | undefined;
  /** Temporal evolution speed of Curl Noise field (default `1.0`). */
  readonly curlNoiseSpeed?: number | undefined;
  /** Optional infinite horizontal collision plane height `y = collisionPlaneY`. */
  readonly collisionPlaneY?: number | null | undefined;
  /** Optional custom surface height collision callback (overrides `collisionPlaneY` when provided). */
  readonly collisionFn?: ParticleCollisionFn | null | undefined;
  /** Optional external acceleration field sampler applied per particle each tick (ADR-0015). */
  readonly externalForceFn?: ParticleExternalForceFn | null | undefined;
  readonly bounceRestitution?: number | undefined;
  readonly bounceFriction?: number | undefined;
  readonly seed?: number | undefined;
  /** Optional prewarm duration in seconds executed automatically on construction (`0` = disabled). */
  readonly prewarmSeconds?: number | undefined;
  /** Fixed step size in seconds during prewarm (default `1 / 30`). */
  readonly prewarmStep?: number | undefined;
  readonly enabled?: boolean | undefined;
}
