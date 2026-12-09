import { ObjectPool } from '@ure/core';
import { Vector3 } from '@ure/math';
import type { BroadPhasePair, ContactPoint, INarrowPhase } from './contracts';
import { collideBoxBox, collideBoxPlane } from './narrow-phase-box';
import {
  collideBoxHeightfield,
  collideCapsuleHeightfield,
  collideSphereHeightfield,
} from './narrow-phase-heightfield';
import {
  type ContactEmitFn,
  collideCapsuleBox,
  collideCapsuleCapsule,
  collideCapsulePlane,
  collideSphereBoxAtPoint,
  collideSphereCapsule,
  collideSpherePlane,
  collideSphereSphere,
} from './narrow-phase-primitives';
import type { RigidBody } from './rigid-body';

/**
 * Default zero-GC NarrowPhase dispatcher supporting all pairwise combinations of
 * `Sphere`, `Box`, `Capsule`, and `Plane` backed by `@ure/core`'s `ObjectPool<ContactPoint>`.
 */
export class DefaultNarrowPhase implements INarrowPhase {
  public readonly name = 'default-narrow-phase';

  private readonly contactPool: ObjectPool<ContactPoint>;

  public constructor(initialPoolSize: number = 128) {
    this.contactPool = new ObjectPool<ContactPoint>({
      factory: () => ({
        bodyA: undefined as unknown as RigidBody,
        bodyB: undefined as unknown as RigidBody,
        point: new Vector3(),
        normal: new Vector3(),
        penetration: 0,
        restitution: 0,
        friction: 0,
        normalImpulseSum: 0,
        tangent1: new Vector3(),
        tangent2: new Vector3(),
        tangentImpulse1: 0,
        tangentImpulse2: 0,
        restitutionBias: 0,
      }),
      initialSize: initialPoolSize,
      maxSize: 4096,
    });
  }

  public releaseContacts(contacts: ContactPoint[]): void {
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[i];
      if (c) this.contactPool.release(c);
    }
    contacts.length = 0;
  }

  public generateContacts(
    pairs: readonly BroadPhasePair[],
    pairCount: number,
    outContacts: ContactPoint[],
  ): number {
    this.releaseContacts(outContacts);

    const emit: ContactEmitFn = (bodyA, bodyB, px, py, pz, nx, ny, nz, penetration) => {
      if (penetration <= 0) return;
      const contact = this.contactPool.acquire();
      contact.bodyA = bodyA;
      contact.bodyB = bodyB;
      contact.point.set(px, py, pz);
      contact.normal.set(nx, ny, nz);
      contact.penetration = penetration;
      contact.restitution = Math.max(bodyA.material.restitution, bodyB.material.restitution);
      contact.friction = Math.sqrt(bodyA.material.friction * bodyB.material.friction);
      contact.normalImpulseSum = 0;
      contact.tangent1.set(0, 0, 0);
      contact.tangent2.set(0, 0, 0);
      contact.tangentImpulse1 = 0;
      contact.tangentImpulse2 = 0;
      contact.restitutionBias = 0;
      outContacts.push(contact);
    };

    for (let i = 0; i < pairCount; i++) {
      const pair = pairs[i];
      if (!pair) continue;
      this.dispatchPair(pair.bodyA, pair.bodyB, emit);
    }

    return outContacts.length;
  }

  private dispatchPair(a: RigidBody, b: RigidBody, emit: ContactEmitFn): void {
    const sa = a.shape;
    const sb = b.shape;

    if (sa.kind === 'sphere') {
      if (sb.kind === 'sphere') collideSphereSphere(a, sa, b, sb, emit);
      else if (sb.kind === 'plane') collideSpherePlane(a, sa, b, sb, emit);
      else if (sb.kind === 'heightfield') collideSphereHeightfield(a, sa, b, sb, emit);
      else if (sb.kind === 'box') collideSphereBoxAtPoint(a, a.position, sa.radius, b, sb, emit);
      else if (sb.kind === 'capsule') collideSphereCapsule(a, sa, b, sb, emit);
      return;
    }

    if (sa.kind === 'box') {
      if (sb.kind === 'sphere') collideSphereBoxAtPoint(b, b.position, sb.radius, a, sa, emit);
      else if (sb.kind === 'plane') collideBoxPlane(a, sa, b, sb, emit);
      else if (sb.kind === 'heightfield') collideBoxHeightfield(a, sa, b, sb, emit);
      else if (sb.kind === 'box') collideBoxBox(a, sa, b, sb, emit);
      else if (sb.kind === 'capsule') collideCapsuleBox(b, sb, a, sa, emit);
      return;
    }

    if (sa.kind === 'capsule') {
      if (sb.kind === 'sphere') collideSphereCapsule(b, sb, a, sa, emit);
      else if (sb.kind === 'plane') collideCapsulePlane(a, sa, b, sb, emit);
      else if (sb.kind === 'heightfield') collideCapsuleHeightfield(a, sa, b, sb, emit);
      else if (sb.kind === 'box') collideCapsuleBox(a, sa, b, sb, emit);
      else if (sb.kind === 'capsule') collideCapsuleCapsule(a, sa, b, sb, emit);
      return;
    }

    if (sa.kind === 'heightfield') {
      if (sb.kind === 'sphere') collideSphereHeightfield(b, sb, a, sa, emit);
      else if (sb.kind === 'box') collideBoxHeightfield(b, sb, a, sa, emit);
      else if (sb.kind === 'capsule') collideCapsuleHeightfield(b, sb, a, sa, emit);
      return;
    }

    // sa.kind === 'plane'
    if (sb.kind === 'sphere') collideSpherePlane(b, sb, a, sa, emit);
    else if (sb.kind === 'box') collideBoxPlane(b, sb, a, sa, emit);
    else if (sb.kind === 'capsule') collideCapsulePlane(b, sb, a, sa, emit);
  }
}
