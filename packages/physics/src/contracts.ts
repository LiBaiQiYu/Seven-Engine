import { createModuleToken } from '@ure/core';
import type { AABB, Quaternion, Ray, Vec3Like, Vector3 } from '@ure/math';
import type { RigidBody, RigidBodyOptions } from './rigid-body';

/**
 * Pluggable physics pipeline contracts (URE-TD-001 §12, ADR-0005).
 * Every stage (`IBroadPhase`, `INarrowPhase`, `ICollisionSolver`, `ForceField`, `PhysicsConstraint`)
 * is replaceable independently without altering upper-layer engine or game systems.
 */

export interface BroadPhasePair {
  bodyA: RigidBody;
  bodyB: RigidBody;
}

/**
 * Canonical contact manifold entry.
 * `normal` is always a unit vector pointing FROM `bodyA` TOWARD `bodyB`.
 */
export interface ContactPoint {
  bodyA: RigidBody;
  bodyB: RigidBody;
  readonly point: Vector3;
  readonly normal: Vector3;
  penetration: number;
  restitution: number;
  friction: number;
  /** Accumulated normal impulse for Projected Gauss-Seidel convergence (reset per step). */
  normalImpulseSum: number;
  /** Fixed orthonormal tangent basis & accumulated friction impulses for 3D PGS Coulomb friction. */
  readonly tangent1: Vector3;
  readonly tangent2: Vector3;
  tangentImpulse1: number;
  tangentImpulse2: number;
  /** Target velocity bias from initial impact restitution (computed once per step). */
  restitutionBias: number;
}

export interface ForceField {
  readonly id?: string | undefined;
  enabled?: boolean | undefined;
  apply(body: RigidBody, deltaTime: number): void;
  /**
   * Optional zero-GC spatial acceleration sampler at `(position, velocity)` for particles
   * or kinematic controllers sharing the same physical field without coupling to `RigidBody`.
   */
  sampleAcceleration?(position: Vec3Like, velocity: Vec3Like, out: Vector3): boolean;
}

export interface PhysicsConstraint {
  readonly id: string;
  enabled: boolean;
  solve(deltaTime: number): void;
}

export interface RaycastHit {
  readonly body: RigidBody;
  readonly distance: number;
  readonly point: Vector3;
  readonly normal: Vector3;
}

export interface RaycastOptions {
  readonly maxDistance?: number | undefined;
  readonly collisionMask?: number | undefined;
  readonly includeTriggers?: boolean | undefined;
}

export interface PhysicsStepStats {
  readonly bodyCount: number;
  readonly dynamicBodyCount: number;
  readonly sleepingBodyCount: number;
  readonly broadPhasePairs: number;
  readonly contactCount: number;
  readonly broadPhaseTimeMs: number;
  readonly narrowPhaseTimeMs: number;
  readonly solverTimeMs: number;
  readonly totalStepTimeMs: number;
}

export interface PhysicsDebugContact {
  readonly point: Vector3;
  readonly normal: Vector3;
  readonly penetration: number;
}

export type PhysicsEventPhase = 'enter' | 'stay' | 'exit';

export interface PhysicsContactEvent {
  readonly phase: PhysicsEventPhase;
  readonly isTrigger: boolean;
  readonly bodyA: RigidBody;
  readonly bodyB: RigidBody;
  readonly point: Vector3;
  readonly normal: Vector3;
  readonly penetration: number;
}

export type PhysicsContactEventListener = (event: PhysicsContactEvent) => void;

export interface PhysicsDebugSnapshot {
  readonly bodies: readonly {
    readonly id: string;
    readonly position: Vector3;
    readonly rotation: Quaternion;
    readonly worldAABB: AABB;
    readonly sleeping: boolean;
  }[];
  readonly contacts: readonly PhysicsDebugContact[];
}

export interface IBroadPhase {
  readonly name: string;
  /** Populate `outPairs` with potentially overlapping body pairs (may reuse entries inside `outPairs`). */
  computePairs(bodies: readonly RigidBody[], outPairs: BroadPhasePair[]): number;
}

export interface INarrowPhase {
  readonly name: string;
  /** Generate contacts from candidate pairs into `outContacts` (returns contact count). */
  generateContacts(
    pairs: readonly BroadPhasePair[],
    pairCount: number,
    outContacts: ContactPoint[],
  ): number;
  /** Return previously generated contacts back to internal pool before next step. */
  releaseContacts(contacts: ContactPoint[]): void;
}

export interface ICollisionSolver {
  readonly name: string;
  iterations: number;
  solve(contacts: readonly ContactPoint[], contactCount: number, deltaTime: number): void;
}

export interface IPhysicsWorld {
  addBody(options: RigidBodyOptions | RigidBody): RigidBody;
  removeBody(id: string): boolean;
  getBody(id: string): RigidBody | undefined;
  getBodies(): readonly RigidBody[];

  addForceField(field: ForceField): void;
  removeForceField(field: ForceField): boolean;

  addConstraint(constraint: PhysicsConstraint): void;
  removeConstraint(id: string): boolean;

  step(fixedDeltaTime: number): PhysicsStepStats;
  raycast(ray: Ray, options?: RaycastOptions): RaycastHit | null;
  raycastAll(ray: Ray, options?: RaycastOptions): RaycastHit[];

  getCollisionEvents(): readonly PhysicsContactEvent[];
  getTriggerEvents(): readonly PhysicsContactEvent[];
  onCollision(listener: PhysicsContactEventListener): () => void;
  onTrigger(listener: PhysicsContactEventListener): () => void;

  getStats(): PhysicsStepStats;
  getDebugSnapshot(): PhysicsDebugSnapshot;
  clear(): void;
}

/** Strongly-typed DI token decoupling all callers from concrete physics implementations. */
export const PHYSICS_TOKEN = createModuleToken<IPhysicsWorld>(
  'ure.physics.world',
  'Active low-coupling built-in rigid body physics world',
);
