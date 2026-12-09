import { AABB, Matrix3, type QuatLike, Quaternion, type Vec3Like, Vector3 } from '@ure/math';
import {
  type BodyType,
  type ColliderShape,
  DEFAULT_PHYSICS_MATERIAL,
  type PhysicsMaterial,
  computeColliderAABB,
  computeLocalInvInertia,
} from './colliders';

export interface RigidBodyOptions {
  readonly id: string;
  readonly type?: BodyType | undefined;
  readonly shape: ColliderShape;
  readonly mass?: number | undefined;
  readonly position?: Vec3Like | undefined;
  readonly rotation?: QuatLike | undefined;
  readonly linearVelocity?: Vec3Like | undefined;
  readonly angularVelocity?: Vec3Like | undefined;
  readonly material?: Partial<PhysicsMaterial> | undefined;
  readonly linearDamping?: number | undefined;
  readonly angularDamping?: number | undefined;
  readonly gravityScale?: number | undefined;
  readonly allowSleep?: boolean | undefined;
  readonly lockRotation?: boolean | undefined;
  readonly collisionGroup?: number | undefined;
  readonly collisionMask?: number | undefined;
  readonly isTrigger?: boolean | undefined;
}

/**
 * Built-in rigid body storing physical state, world-space inverse inertia tensor,
 * cached broad-phase AABB, and previous-tick pose for smooth render interpolation.
 */
export class RigidBody {
  public readonly id: string;
  public readonly type: BodyType;
  public readonly shape: ColliderShape;
  public readonly material: PhysicsMaterial;
  public readonly isTrigger: boolean;
  public collisionGroup: number;
  public collisionMask: number;

  public readonly position: Vector3;
  public readonly rotation: Quaternion;
  public readonly previousPosition: Vector3;
  public readonly previousRotation: Quaternion;

  public readonly linearVelocity: Vector3;
  public readonly angularVelocity: Vector3;
  public readonly force: Vector3 = new Vector3();
  public readonly torque: Vector3 = new Vector3();

  public readonly mass: number;
  public readonly invMass: number;
  public readonly localInvInertia: Vector3 = new Vector3();
  public readonly worldInvInertia: Matrix3 = new Matrix3();
  public readonly orientationMatrix: Matrix3 = new Matrix3();
  public readonly worldAABB: AABB = new AABB();

  public linearDamping: number;
  public angularDamping: number;
  public gravityScale: number;
  public allowSleep: boolean;
  public sleeping = false;
  public sleepTimer = 0;

  public constructor(options: RigidBodyOptions) {
    this.id = options.id;
    this.shape = options.shape;
    this.type =
      options.shape.kind === 'plane' || options.shape.kind === 'heightfield'
        ? 'static'
        : (options.type ??
          (options.isTrigger && options.mass === undefined ? 'static' : 'dynamic'));
    this.isTrigger = options.isTrigger ?? false;
    this.collisionGroup = options.collisionGroup ?? 1;
    this.collisionMask = options.collisionMask ?? 0xffffffff;

    this.material = {
      restitution: options.material?.restitution ?? DEFAULT_PHYSICS_MATERIAL.restitution,
      friction: options.material?.friction ?? DEFAULT_PHYSICS_MATERIAL.friction,
    };

    this.position = new Vector3().copy(options.position ?? Vector3.ZERO);
    this.rotation = new Quaternion().copy(options.rotation ?? Quaternion.IDENTITY).normalize();
    this.previousPosition = this.position.clone();
    this.previousRotation = this.rotation.clone();

    this.linearVelocity = new Vector3().copy(options.linearVelocity ?? Vector3.ZERO);
    this.angularVelocity = new Vector3().copy(options.angularVelocity ?? Vector3.ZERO);

    if (this.type === 'dynamic') {
      const m = Math.max(1e-4, options.mass ?? 1);
      this.mass = m;
      this.invMass = 1 / m;
      if (!options.lockRotation) {
        computeLocalInvInertia(this.shape, m, this.localInvInertia);
      }
    } else {
      this.mass = 0;
      this.invMass = 0;
      this.localInvInertia.set(0, 0, 0);
    }

    this.linearDamping = options.linearDamping ?? 0.04;
    this.angularDamping = options.angularDamping ?? 0.08;
    this.gravityScale = options.gravityScale ?? 1;
    this.allowSleep = options.allowSleep ?? true;

    this.updateDerivedState();
  }

  public get isDynamic(): boolean {
    return this.type === 'dynamic';
  }

  public get isStatic(): boolean {
    return this.type === 'static';
  }

  public wakeUp(): void {
    this.sleeping = false;
    this.sleepTimer = 0;
  }

  /** Snapshot current pose at start of a fixed step for visual render interpolation. */
  public capturePreviousTransform(): void {
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
  }

  /** Interpolate between previous and current fixed-step poses by `alpha` in `[0, 1]`. */
  public getInterpolatedTransform(
    alpha: number,
    outPosition: Vector3,
    outRotation: Quaternion,
  ): void {
    outPosition.lerpVectors(this.previousPosition, this.position, alpha);
    outRotation.slerpQuaternions(this.previousRotation, this.rotation, alpha);
  }

  public applyForce(force: Vec3Like): void {
    if (!this.isDynamic) return;
    this.wakeUp();
    this.force.add(force);
  }

  public applyForceAtPoint(force: Vec3Like, worldPoint: Vec3Like): void {
    if (!this.isDynamic) return;
    this.wakeUp();
    this.force.add(force);
    const rx = worldPoint.x - this.position.x;
    const ry = worldPoint.y - this.position.y;
    const rz = worldPoint.z - this.position.z;
    this.torque.x += ry * force.z - rz * force.y;
    this.torque.y += rz * force.x - rx * force.z;
    this.torque.z += rx * force.y - ry * force.x;
  }

  public applyTorque(torque: Vec3Like): void {
    if (!this.isDynamic) return;
    this.wakeUp();
    this.torque.add(torque);
  }

  public applyImpulse(impulse: Vec3Like): void {
    if (!this.isDynamic) return;
    this.wakeUp();
    this.linearVelocity.addScaledVector(impulse, this.invMass);
  }

  public applyImpulseAtPoint(impulse: Vec3Like, worldPoint: Vec3Like): void {
    if (!this.isDynamic) return;
    this.wakeUp();
    this.linearVelocity.addScaledVector(impulse, this.invMass);

    const rx = worldPoint.x - this.position.x;
    const ry = worldPoint.y - this.position.y;
    const rz = worldPoint.z - this.position.z;
    const tx = ry * impulse.z - rz * impulse.y;
    const ty = rz * impulse.x - rx * impulse.z;
    const tz = rx * impulse.y - ry * impulse.x;

    const e = this.worldInvInertia.elements;
    this.angularVelocity.x += (e[0] ?? 0) * tx + (e[3] ?? 0) * ty + (e[6] ?? 0) * tz;
    this.angularVelocity.y += (e[1] ?? 0) * tx + (e[4] ?? 0) * ty + (e[7] ?? 0) * tz;
    this.angularVelocity.z += (e[2] ?? 0) * tx + (e[5] ?? 0) * ty + (e[8] ?? 0) * tz;
  }

  public clearAccumulators(): void {
    this.force.set(0, 0, 0);
    this.torque.set(0, 0, 0);
  }

  /** Recompute orientation matrix, world inverse inertia `R * I_inv * R^T`, and tight world AABB. */
  public updateDerivedState(): void {
    this.orientationMatrix.fromQuaternion(this.rotation);
    computeColliderAABB(this.shape, this.position, this.rotation, this.worldAABB);

    const ix = this.localInvInertia.x;
    const iy = this.localInvInertia.y;
    const iz = this.localInvInertia.z;
    const w = this.worldInvInertia.elements;
    if (ix === 0 && iy === 0 && iz === 0) {
      w.fill(0);
      return;
    }

    const r = this.orientationMatrix.elements;
    const r00 = r[0] ?? 0;
    const r10 = r[1] ?? 0;
    const r20 = r[2] ?? 0;
    const r01 = r[3] ?? 0;
    const r11 = r[4] ?? 0;
    const r21 = r[5] ?? 0;
    const r02 = r[6] ?? 0;
    const r12 = r[7] ?? 0;
    const r22 = r[8] ?? 0;

    // R * diag(ix, iy, iz) * R^T (symmetric 3x3)
    const a00 = r00 * ix;
    const a10 = r10 * ix;
    const a20 = r20 * ix;
    const a01 = r01 * iy;
    const a11 = r11 * iy;
    const a21 = r21 * iy;
    const a02 = r02 * iz;
    const a12 = r12 * iz;
    const a22 = r22 * iz;

    w[0] = a00 * r00 + a01 * r01 + a02 * r02;
    w[1] = a10 * r00 + a11 * r01 + a12 * r02;
    w[2] = a20 * r00 + a21 * r01 + a22 * r02;
    w[3] = w[1];
    w[4] = a10 * r10 + a11 * r11 + a12 * r12;
    w[5] = a20 * r10 + a21 * r11 + a22 * r12;
    w[6] = w[2];
    w[7] = w[5];
    w[8] = a20 * r20 + a21 * r21 + a22 * r22;
  }
}
