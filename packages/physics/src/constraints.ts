import { Vector3, clamp } from '@ure/math';
import type { PhysicsConstraint } from './contracts';
import type { RigidBody } from './rigid-body';

/**
 * Simple distance tether constraint maintaining fixed separation between two rigid bodies.
 */
export class DistanceConstraint implements PhysicsConstraint {
  public readonly id: string;
  public enabled = true;
  public readonly bodyA: RigidBody;
  public readonly bodyB: RigidBody;
  public restLength: number;
  public stiffness: number;

  private readonly diff = new Vector3();

  public constructor(
    id: string,
    bodyA: RigidBody,
    bodyB: RigidBody,
    restLength?: number,
    stiffness: number = 0.85,
  ) {
    this.id = id;
    this.bodyA = bodyA;
    this.bodyB = bodyB;
    this.restLength = restLength ?? bodyA.position.distanceTo(bodyB.position);
    this.stiffness = clamp(stiffness, 0.01, 1);
  }

  public solve(deltaTime: number): void {
    const invSum = this.bodyA.invMass + this.bodyB.invMass;
    if (invSum <= 0 || deltaTime <= 0) return;

    this.diff.subVectors(this.bodyB.position, this.bodyA.position);
    const dist = this.diff.length();
    if (dist <= 1e-6) return;

    const error = dist - this.restLength;
    const nx = this.diff.x / dist;
    const ny = this.diff.y / dist;
    const nz = this.diff.z / dist;

    const corr = (error * this.stiffness) / invSum;
    if (this.bodyA.isDynamic) {
      this.bodyA.position.x += nx * corr * this.bodyA.invMass;
      this.bodyA.position.y += ny * corr * this.bodyA.invMass;
      this.bodyA.position.z += nz * corr * this.bodyA.invMass;
    }
    if (this.bodyB.isDynamic) {
      this.bodyB.position.x -= nx * corr * this.bodyB.invMass;
      this.bodyB.position.y -= ny * corr * this.bodyB.invMass;
      this.bodyB.position.z -= nz * corr * this.bodyB.invMass;
    }

    const rvx = this.bodyB.linearVelocity.x - this.bodyA.linearVelocity.x;
    const rvy = this.bodyB.linearVelocity.y - this.bodyA.linearVelocity.y;
    const rvz = this.bodyB.linearVelocity.z - this.bodyA.linearVelocity.z;
    const relAlongAxis = rvx * nx + rvy * ny + rvz * nz;
    const j = (-relAlongAxis * this.stiffness) / invSum;

    if (this.bodyA.isDynamic) {
      this.bodyA.linearVelocity.x -= nx * j * this.bodyA.invMass;
      this.bodyA.linearVelocity.y -= ny * j * this.bodyA.invMass;
      this.bodyA.linearVelocity.z -= nz * j * this.bodyA.invMass;
    }
    if (this.bodyB.isDynamic) {
      this.bodyB.linearVelocity.x += nx * j * this.bodyB.invMass;
      this.bodyB.linearVelocity.y += ny * j * this.bodyB.invMass;
      this.bodyB.linearVelocity.z += nz * j * this.bodyB.invMass;
    }
  }
}
