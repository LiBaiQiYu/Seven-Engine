import { type Ray, type Vec3Like } from '@ure/math';
import { SweepAndPruneBroadPhase } from './broad-phase';
import type {
  BroadPhasePair,
  ContactPoint,
  ForceField,
  IBroadPhase,
  ICollisionSolver,
  INarrowPhase,
  IPhysicsWorld,
  PhysicsConstraint,
  PhysicsContactEvent,
  PhysicsContactEventListener,
  PhysicsDebugSnapshot,
  PhysicsStepStats,
  RaycastHit,
  RaycastOptions,
} from './contracts';
import { PhysicsEventTracker } from './event-tracker';
import { GravityField } from './force-fields';
import { integrateBodiesSymplectic, updateSleepStates } from './integrator';
import { DefaultNarrowPhase } from './narrow-phase';
import { raycastBody } from './raycast';
import { RigidBody, type RigidBodyOptions } from './rigid-body';
import { SequentialImpulseSolver } from './solver';
import { SphereBoxSweep } from './sphere-box-sweep';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

export interface PhysicsWorldOptions {
  /** Clamp fast dynamic spheres to their first solid static box hit. Off by default (ADR-0072). */
  readonly sphereBoxSweep?: boolean | undefined;
  /** Override default gravity (`(0, -9.81, 0)`). Pass `null` to disable built-in gravity field. */
  readonly gravity?: Vec3Like | null | undefined;
  readonly broadPhase?: IBroadPhase | undefined;
  readonly narrowPhase?: INarrowPhase | undefined;
  readonly solver?: ICollisionSolver | undefined;
  readonly solverIterations?: number | undefined;
  readonly sleepLinearThreshold?: number | undefined;
  readonly sleepAngularThreshold?: number | undefined;
  readonly sleepTimeThreshold?: number | undefined;
}

/**
 * Low-coupling built-in 3D rigid body physics world (URE-TD-001 §12, ADR-0005).
 *
 * All pipeline stages (`IBroadPhase`, `INarrowPhase`, `ICollisionSolver`, `ForceField`,
 * `PhysicsConstraint`) are injected by contract interface so any stage can be upgraded or
 * replaced independently without modifying callers.
 */
export class PhysicsWorld implements IPhysicsWorld {
  public readonly broadPhase: IBroadPhase;
  public readonly narrowPhase: INarrowPhase;
  public readonly solver: ICollisionSolver;

  private readonly sweep: SphereBoxSweep | undefined;
  private readonly bodies: RigidBody[] = [];
  private readonly bodiesById = new Map<string, RigidBody>();
  private readonly forceFields: ForceField[] = [];
  private readonly constraints: PhysicsConstraint[] = [];
  private readonly pairBuffer: BroadPhasePair[] = [];
  private readonly contactBuffer: ContactPoint[] = [];
  private readonly events = new PhysicsEventTracker();

  private readonly sleepLinSq: number;
  private readonly sleepAngSq: number;
  private readonly sleepTime: number;

  private lastStats: PhysicsStepStats = {
    bodyCount: 0,
    dynamicBodyCount: 0,
    sleepingBodyCount: 0,
    broadPhasePairs: 0,
    contactCount: 0,
    broadPhaseTimeMs: 0,
    narrowPhaseTimeMs: 0,
    solverTimeMs: 0,
    totalStepTimeMs: 0,
  };

  public constructor(options: PhysicsWorldOptions = {}) {
    this.sweep = options.sphereBoxSweep ? new SphereBoxSweep() : undefined;
    this.broadPhase = options.broadPhase ?? new SweepAndPruneBroadPhase();
    this.narrowPhase = options.narrowPhase ?? new DefaultNarrowPhase();
    this.solver =
      options.solver ?? new SequentialImpulseSolver({ iterations: options.solverIterations ?? 8 });

    const linThresh = options.sleepLinearThreshold ?? 0.2;
    const angThresh = options.sleepAngularThreshold ?? 0.2;
    this.sleepLinSq = linThresh * linThresh;
    this.sleepAngSq = angThresh * angThresh;
    this.sleepTime = options.sleepTimeThreshold ?? 0.5;

    if (options.gravity !== null) {
      this.forceFields.push(new GravityField(options.gravity ?? { x: 0, y: -9.81, z: 0 }));
    }
  }

  public addBody(bodyOrOptions: RigidBodyOptions | RigidBody): RigidBody {
    const body = bodyOrOptions instanceof RigidBody ? bodyOrOptions : new RigidBody(bodyOrOptions);
    if (this.bodiesById.has(body.id)) {
      throw new Error(`RigidBody with id "${body.id}" already exists in PhysicsWorld.`);
    }
    this.bodies.push(body);
    this.bodiesById.set(body.id, body);
    return body;
  }

  public removeBody(id: string): boolean {
    const body = this.bodiesById.get(id);
    if (!body) return false;
    this.bodiesById.delete(id);
    const idx = this.bodies.indexOf(body);
    if (idx !== -1) {
      this.bodies.splice(idx, 1);
    }
    return true;
  }

  public getBody(id: string): RigidBody | undefined {
    return this.bodiesById.get(id);
  }

  public getBodies(): readonly RigidBody[] {
    return this.bodies;
  }

  public addForceField(field: ForceField): void {
    if (!this.forceFields.includes(field)) {
      this.forceFields.push(field);
    }
  }

  public removeForceField(field: ForceField): boolean {
    const idx = this.forceFields.indexOf(field);
    if (idx === -1) return false;
    this.forceFields.splice(idx, 1);
    return true;
  }

  public addConstraint(constraint: PhysicsConstraint): void {
    this.constraints.push(constraint);
  }

  public removeConstraint(id: string): boolean {
    const idx = this.constraints.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.constraints.splice(idx, 1);
    return true;
  }

  /** Advance rigid-body simulation by one fixed timestep `fixedDeltaTime` (seconds). */
  public step(fixedDeltaTime: number): PhysicsStepStats {
    const totalStart = nowMs();
    if (!Number.isFinite(fixedDeltaTime) || fixedDeltaTime <= 0) {
      return this.lastStats;
    }

    // 1. Capture previous poses, apply ForceFields, integrate velocities & positions
    const dynamicCount = integrateBodiesSymplectic(this.bodies, this.forceFields, fixedDeltaTime);

    // 2. BroadPhase
    const bpStart = nowMs();
    this.sweep?.apply(this.bodies);
    const pairCount = this.broadPhase.computePairs(this.bodies, this.pairBuffer);
    const bpTime = nowMs() - bpStart;

    // 3. NarrowPhase (pooled contacts)
    const npStart = nowMs();
    const contactCount = this.narrowPhase.generateContacts(
      this.pairBuffer,
      pairCount,
      this.contactBuffer,
    );
    const npTime = nowMs() - npStart;

    // 4. Collision Solver & Constraints
    const solverStart = nowMs();
    this.solver.solve(this.contactBuffer, contactCount, fixedDeltaTime);
    for (let i = 0; i < this.constraints.length; i++) {
      const con = this.constraints[i];
      if (con && con.enabled) {
        con.solve(fixedDeltaTime);
      }
    }
    const solverTime = nowMs() - solverStart;

    // 4.5. Emit deduplicated Collision & Trigger lifecycle events (enter / stay / exit)
    this.events.update(this.contactBuffer, contactCount);

    // 5. Refresh derived AABBs/inertia after positional stabilization & update sleep timers
    const sleepingCount = updateSleepStates(
      this.bodies,
      fixedDeltaTime,
      this.sleepLinSq,
      this.sleepAngSq,
      this.sleepTime,
    );

    this.lastStats = {
      bodyCount: this.bodies.length,
      dynamicBodyCount: dynamicCount,
      sleepingBodyCount: sleepingCount,
      broadPhasePairs: pairCount,
      contactCount,
      broadPhaseTimeMs: bpTime,
      narrowPhaseTimeMs: npTime,
      solverTimeMs: solverTime,
      totalStepTimeMs: nowMs() - totalStart,
    };
    return this.lastStats;
  }

  public raycast(ray: Ray, options: RaycastOptions = {}): RaycastHit | null {
    const maxDist = options.maxDistance ?? Infinity;
    const mask = options.collisionMask ?? 0xffffffff;
    const includeTriggers = options.includeTriggers ?? false;

    let closest: RaycastHit | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < this.bodies.length; i++) {
      const body = this.bodies[i];
      if (!body) continue;
      if (!includeTriggers && body.isTrigger) continue;
      if ((body.collisionGroup & mask) === 0) continue;

      if (body.shape.kind !== 'plane') {
        const aabbHit = ray.intersectAABB(body.worldAABB);
        if (aabbHit === null || aabbHit > bestDist) continue;
      }

      const hit = raycastBody(ray, body, bestDist);
      if (hit && hit.distance < bestDist) {
        bestDist = hit.distance;
        closest = hit;
      }
    }

    return closest;
  }

  public raycastAll(ray: Ray, options: RaycastOptions = {}): RaycastHit[] {
    const maxDist = options.maxDistance ?? Infinity;
    const mask = options.collisionMask ?? 0xffffffff;
    const includeTriggers = options.includeTriggers ?? false;
    const hits: RaycastHit[] = [];

    for (let i = 0; i < this.bodies.length; i++) {
      const body = this.bodies[i];
      if (!body) continue;
      if (!includeTriggers && body.isTrigger) continue;
      if ((body.collisionGroup & mask) === 0) continue;

      if (body.shape.kind !== 'plane') {
        const aabbHit = ray.intersectAABB(body.worldAABB);
        if (aabbHit === null || aabbHit > maxDist) continue;
      }

      const hit = raycastBody(ray, body, maxDist);
      if (hit) hits.push(hit);
    }

    hits.sort((a, b) => a.distance - b.distance);
    return hits;
  }

  public getCollisionEvents(): readonly PhysicsContactEvent[] {
    return this.events.getCollisionEvents();
  }

  public getTriggerEvents(): readonly PhysicsContactEvent[] {
    return this.events.getTriggerEvents();
  }

  public onCollision(listener: PhysicsContactEventListener): () => void {
    return this.events.onCollision(listener);
  }

  public onTrigger(listener: PhysicsContactEventListener): () => void {
    return this.events.onTrigger(listener);
  }

  public getStats(): PhysicsStepStats {
    return this.lastStats;
  }

  public getDebugSnapshot(): PhysicsDebugSnapshot {
    return {
      bodies: this.bodies.map((b) => ({
        id: b.id,
        position: b.position.clone(),
        rotation: b.rotation.clone(),
        worldAABB: b.worldAABB.clone(),
        sleeping: b.sleeping,
      })),
      contacts: this.contactBuffer.map((c) => ({
        point: c.point.clone(),
        normal: c.normal.clone(),
        penetration: c.penetration,
      })),
    };
  }

  public clear(): void {
    this.events.clear();
    this.narrowPhase.releaseContacts(this.contactBuffer);
    this.pairBuffer.length = 0;
    this.bodies.length = 0;
    this.bodiesById.clear();
    this.constraints.length = 0;
  }
}
