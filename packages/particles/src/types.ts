import type { ColorLike, Vec3Like, Vector3 } from '@ure/math';

/**
 * Packed GPU instance stride per particle (12 floats = 48 bytes = 3 vec4 attributes):
 * `[posX, posY, posZ, size, r, g, b, a, rotationRad, frameIndex, stretchX, stretchY]`
 */
export const PARTICLE_INSTANCE_FLOATS = 12;

export type ParticleBlendMode = 'additive' | 'alpha';
export type ParticleBillboardMode = 'camera' | 'stretched';

export type EmitterShape =
  | { readonly kind: 'point' }
  | { readonly kind: 'sphere'; readonly radius: number }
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
  /** Optional infinite horizontal collision plane height `y = collisionPlaneY`. */
  readonly collisionPlaneY?: number | null | undefined;
  /** Optional custom surface height collision callback (overrides `collisionPlaneY` when provided). */
  readonly collisionFn?: ParticleCollisionFn | null | undefined;
  /** Optional external acceleration field sampler applied per particle each tick (ADR-0015). */
  readonly externalForceFn?: ParticleExternalForceFn | null | undefined;
  readonly bounceRestitution?: number | undefined;
  readonly bounceFriction?: number | undefined;
  readonly seed?: number | undefined;
  readonly enabled?: boolean | undefined;
}
