import type { Vector3 } from '@ure/math';
import type { ContactPoint, PhysicsContactEvent, PhysicsContactEventListener } from './contracts';
import type { RigidBody } from './rigid-body';

interface ActivePairRecord {
  bodyA: RigidBody;
  bodyB: RigidBody;
  isTrigger: boolean;
  readonly point: Vector3;
  readonly normal: Vector3;
  penetration: number;
}

/**
 * Deterministic per-tick Collision & Trigger lifecycle tracker (`enter` / `stay` / `exit`).
 * Deduplicates multi-point manifolds so each colliding body pair emits exactly one event per step
 * and separates solid collisions from non-blocking triggers (ADR-0012).
 */
export class PhysicsEventTracker {
  private prevPairs = new Map<string, ActivePairRecord>();
  private currPairs = new Map<string, ActivePairRecord>();

  private readonly collisionEvents: PhysicsContactEvent[] = [];
  private readonly triggerEvents: PhysicsContactEvent[] = [];
  private readonly collisionListeners = new Set<PhysicsContactEventListener>();
  private readonly triggerListeners = new Set<PhysicsContactEventListener>();

  public getCollisionEvents(): readonly PhysicsContactEvent[] {
    return this.collisionEvents;
  }

  public getTriggerEvents(): readonly PhysicsContactEvent[] {
    return this.triggerEvents;
  }

  public onCollision(listener: PhysicsContactEventListener): () => void {
    this.collisionListeners.add(listener);
    return () => this.collisionListeners.delete(listener);
  }

  public onTrigger(listener: PhysicsContactEventListener): () => void {
    this.triggerListeners.add(listener);
    return () => this.triggerListeners.delete(listener);
  }

  public update(contacts: readonly ContactPoint[], contactCount: number): void {
    this.currPairs.clear();
    this.collisionEvents.length = 0;
    this.triggerEvents.length = 0;

    for (let i = 0; i < contactCount; i++) {
      const c = contacts[i];
      if (!c) continue;
      const aFirst = c.bodyA.id <= c.bodyB.id;
      const bodyA = aFirst ? c.bodyA : c.bodyB;
      const bodyB = aFirst ? c.bodyB : c.bodyA;
      const key = `${bodyA.id}\0${bodyB.id}`;
      const isTrigger = bodyA.isTrigger || bodyB.isTrigger;

      const existing = this.currPairs.get(key);
      if (!existing) {
        this.currPairs.set(key, {
          bodyA,
          bodyB,
          isTrigger,
          point: c.point.clone(),
          normal: aFirst ? c.normal.clone() : c.normal.clone().negate(),
          penetration: c.penetration,
        });
      } else if (c.penetration > existing.penetration) {
        existing.point.copy(c.point);
        if (aFirst) existing.normal.copy(c.normal);
        else existing.normal.copy(c.normal).negate();
        existing.penetration = c.penetration;
      }
    }

    // Enter & Stay events
    for (const [key, rec] of this.currPairs.entries()) {
      const phase = this.prevPairs.has(key) ? 'stay' : 'enter';
      const ev: PhysicsContactEvent = {
        phase,
        isTrigger: rec.isTrigger,
        bodyA: rec.bodyA,
        bodyB: rec.bodyB,
        point: rec.point,
        normal: rec.normal,
        penetration: rec.penetration,
      };
      if (rec.isTrigger) this.triggerEvents.push(ev);
      else this.collisionEvents.push(ev);
    }

    // Exit events
    for (const [key, rec] of this.prevPairs.entries()) {
      if (this.currPairs.has(key)) continue;
      const ev: PhysicsContactEvent = {
        phase: 'exit',
        isTrigger: rec.isTrigger,
        bodyA: rec.bodyA,
        bodyB: rec.bodyB,
        point: rec.point,
        normal: rec.normal,
        penetration: 0,
      };
      if (rec.isTrigger) this.triggerEvents.push(ev);
      else this.collisionEvents.push(ev);
    }

    // Swap active maps for next fixed step
    const tmp = this.prevPairs;
    this.prevPairs = this.currPairs;
    this.currPairs = tmp;

    // Notify subscribers
    if (this.collisionListeners.size > 0) {
      for (let i = 0; i < this.collisionEvents.length; i++) {
        const ev = this.collisionEvents[i];
        if (!ev) continue;
        for (const fn of this.collisionListeners) fn(ev);
      }
    }
    if (this.triggerListeners.size > 0) {
      for (let i = 0; i < this.triggerEvents.length; i++) {
        const ev = this.triggerEvents[i];
        if (!ev) continue;
        for (const fn of this.triggerListeners) fn(ev);
      }
    }
  }

  public clear(): void {
    this.prevPairs.clear();
    this.currPairs.clear();
    this.collisionEvents.length = 0;
    this.triggerEvents.length = 0;
  }
}
