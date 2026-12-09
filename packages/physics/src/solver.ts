import { clamp } from '@ure/math';
import type { ContactPoint, ICollisionSolver } from './contracts';
import type { RigidBody } from './rigid-body';

function applyAngularImpulse(
  body: RigidBody,
  rx: number,
  ry: number,
  rz: number,
  ix: number,
  iy: number,
  iz: number,
): void {
  const tx = ry * iz - rz * iy;
  const ty = rz * ix - rx * iz;
  const tz = rx * iy - ry * ix;
  const w = body.worldInvInertia.elements;
  body.angularVelocity.x += (w[0] ?? 0) * tx + (w[3] ?? 0) * ty + (w[6] ?? 0) * tz;
  body.angularVelocity.y += (w[1] ?? 0) * tx + (w[4] ?? 0) * ty + (w[7] ?? 0) * tz;
  body.angularVelocity.z += (w[2] ?? 0) * tx + (w[5] ?? 0) * ty + (w[8] ?? 0) * tz;
}

function angularTerm(
  body: RigidBody,
  rx: number,
  ry: number,
  rz: number,
  ax: number,
  ay: number,
  az: number,
): number {
  const cx = ry * az - rz * ay;
  const cy = rz * ax - rx * az;
  const cz = rx * ay - ry * ax;
  const w = body.worldInvInertia.elements;
  const ix = (w[0] ?? 0) * cx + (w[3] ?? 0) * cy + (w[6] ?? 0) * cz;
  const iy = (w[1] ?? 0) * cx + (w[4] ?? 0) * cy + (w[7] ?? 0) * cz;
  const iz = (w[2] ?? 0) * cx + (w[5] ?? 0) * cy + (w[8] ?? 0) * cz;
  return cx * ix + cy * iy + cz * iz;
}

export interface SequentialImpulseSolverOptions {
  readonly iterations?: number | undefined;
  readonly positionSlop?: number | undefined;
  readonly positionCorrectionPercent?: number | undefined;
  readonly bounceVelocityThreshold?: number | undefined;
}

/**
 * Iterative Sequential Impulse collision solver with angular impulse, Coulomb friction,
 * bounce threshold, and split positional stabilization (replaceable via `ICollisionSolver`).
 */
export class SequentialImpulseSolver implements ICollisionSolver {
  public readonly name = 'sequential-impulse';
  public iterations: number;

  private readonly slop: number;
  private readonly correctionPercent: number;
  private readonly bounceThreshold: number;

  public constructor(options: SequentialImpulseSolverOptions = {}) {
    this.iterations = Math.max(1, options.iterations ?? 8);
    this.slop = options.positionSlop ?? 0.004;
    this.correctionPercent = options.positionCorrectionPercent ?? 0.65;
    this.bounceThreshold = options.bounceVelocityThreshold ?? 1.0;
  }

  public solve(contacts: readonly ContactPoint[], contactCount: number): void {
    if (contactCount === 0) return;

    // Wake sleeping bodies only when impacted by an actively moving dynamic body
    const wakeVelSq = 0.04;
    for (let i = 0; i < contactCount; i++) {
      const c = contacts[i];
      if (!c || c.bodyA.isTrigger || c.bodyB.isTrigger) continue;
      if (
        c.bodyA.sleeping &&
        c.bodyB.isDynamic &&
        !c.bodyB.sleeping &&
        (c.bodyB.linearVelocity.lengthSq() > wakeVelSq ||
          c.bodyB.angularVelocity.lengthSq() > wakeVelSq)
      ) {
        c.bodyA.wakeUp();
      }
      if (
        c.bodyB.sleeping &&
        c.bodyA.isDynamic &&
        !c.bodyA.sleeping &&
        (c.bodyA.linearVelocity.lengthSq() > wakeVelSq ||
          c.bodyA.angularVelocity.lengthSq() > wakeVelSq)
      ) {
        c.bodyB.wakeUp();
      }
    }

    // 0. Precompute per-contact initial restitution bias & reset accumulated PGS impulses
    for (let i = 0; i < contactCount; i++) {
      const c = contacts[i];
      if (!c || c.bodyA.isTrigger || c.bodyB.isTrigger) continue;
      c.normalImpulseSum = 0;
      c.tangentImpulse1 = 0;
      c.tangentImpulse2 = 0;

      // Build deterministic orthonormal tangent basis (t1, t2) perpendicular to contact normal
      const nx = c.normal.x;
      const ny = c.normal.y;
      const nz = c.normal.z;
      if (Math.abs(nx) < 0.7) {
        const len = Math.hypot(nz, -ny) || 1;
        c.tangent1.set(0, -nz / len, ny / len);
      } else {
        const len = Math.hypot(-nz, nx) || 1;
        c.tangent1.set(-nz / len, 0, nx / len);
      }
      c.tangent2.crossVectors(c.normal, c.tangent1).normalize();

      const a = c.bodyA;
      const b = c.bodyB;
      const rAx = c.point.x - a.position.x;
      const rAy = c.point.y - a.position.y;
      const rAz = c.point.z - a.position.z;
      const rBx = c.point.x - b.position.x;
      const rBy = c.point.y - b.position.y;
      const rBz = c.point.z - b.position.z;

      const vAx = a.linearVelocity.x + (a.angularVelocity.y * rAz - a.angularVelocity.z * rAy);
      const vAy = a.linearVelocity.y + (a.angularVelocity.z * rAx - a.angularVelocity.x * rAz);
      const vAz = a.linearVelocity.z + (a.angularVelocity.x * rAy - a.angularVelocity.y * rAx);
      const vBx = b.linearVelocity.x + (b.angularVelocity.y * rBz - b.angularVelocity.z * rBy);
      const vBy = b.linearVelocity.y + (b.angularVelocity.z * rBx - b.angularVelocity.x * rBz);
      const vBz = b.linearVelocity.z + (b.angularVelocity.x * rBy - b.angularVelocity.y * rBx);

      const vn0 = (vBx - vAx) * c.normal.x + (vBy - vAy) * c.normal.y + (vBz - vAz) * c.normal.z;
      c.restitutionBias = vn0 < -this.bounceThreshold ? -c.restitution * vn0 : 0;
    }

    // 1. Iterative Projected Gauss-Seidel (accumulated impulse clamped) velocity resolution
    for (let iter = 0; iter < this.iterations; iter++) {
      for (let i = 0; i < contactCount; i++) {
        const c = contacts[i];
        if (!c || c.bodyA.isTrigger || c.bodyB.isTrigger) continue;
        this.solveContactVelocity(c);
      }
    }

    // 2. Positional penetration stabilization: apply ONCE per contiguous (bodyA, bodyB) manifold
    // using the deepest contact so multi-corner manifolds never over-push bodies into mid-air.
    let i = 0;
    while (i < contactCount) {
      const first = contacts[i];
      if (!first || first.bodyA.isTrigger || first.bodyB.isTrigger) {
        i++;
        continue;
      }
      let deepest = first;
      let j = i + 1;
      while (j < contactCount) {
        const next = contacts[j];
        if (!next || next.bodyA !== first.bodyA || next.bodyB !== first.bodyB) break;
        if (next.penetration > deepest.penetration) {
          deepest = next;
        }
        j++;
      }
      i = j;

      const a = deepest.bodyA;
      const b = deepest.bodyB;
      const invSum = a.invMass + b.invMass;
      if (invSum <= 0) continue;

      const excess = Math.max(deepest.penetration - this.slop, 0);
      if (excess <= 0) continue;
      const mag = (excess * this.correctionPercent) / invSum;
      const nx = deepest.normal.x;
      const ny = deepest.normal.y;
      const nz = deepest.normal.z;

      if (a.isDynamic) {
        a.position.x -= nx * mag * a.invMass;
        a.position.y -= ny * mag * a.invMass;
        a.position.z -= nz * mag * a.invMass;
      }
      if (b.isDynamic) {
        b.position.x += nx * mag * b.invMass;
        b.position.y += ny * mag * b.invMass;
        b.position.z += nz * mag * b.invMass;
      }
    }
  }

  private solveContactVelocity(c: ContactPoint): void {
    const a = c.bodyA;
    const b = c.bodyB;
    const invMassSum = a.invMass + b.invMass;
    if (invMassSum <= 0) return;

    const rAx = c.point.x - a.position.x;
    const rAy = c.point.y - a.position.y;
    const rAz = c.point.z - a.position.z;
    const rBx = c.point.x - b.position.x;
    const rBy = c.point.y - b.position.y;
    const rBz = c.point.z - b.position.z;

    const vAx = a.linearVelocity.x + (a.angularVelocity.y * rAz - a.angularVelocity.z * rAy);
    const vAy = a.linearVelocity.y + (a.angularVelocity.z * rAx - a.angularVelocity.x * rAz);
    const vAz = a.linearVelocity.z + (a.angularVelocity.x * rAy - a.angularVelocity.y * rAx);

    const vBx = b.linearVelocity.x + (b.angularVelocity.y * rBz - b.angularVelocity.z * rBy);
    const vBy = b.linearVelocity.y + (b.angularVelocity.z * rBx - b.angularVelocity.x * rBz);
    const vBz = b.linearVelocity.z + (b.angularVelocity.x * rBy - b.angularVelocity.y * rBx);

    const rvx = vBx - vAx;
    const rvy = vBy - vAy;
    const rvz = vBz - vAz;

    const nx = c.normal.x;
    const ny = c.normal.y;
    const nz = c.normal.z;
    const vn = rvx * nx + rvy * ny + rvz * nz;

    const denomN =
      invMassSum +
      angularTerm(a, rAx, rAy, rAz, nx, ny, nz) +
      angularTerm(b, rBx, rBy, rBz, nx, ny, nz);
    if (denomN <= 1e-8) return;

    // Projected Gauss-Seidel accumulated normal impulse clamping (>= 0)
    const deltaJn = (-vn + c.restitutionBias) / denomN;
    const prevJn = c.normalImpulseSum;
    c.normalImpulseSum = Math.max(0, prevJn + deltaJn);
    const jn = c.normalImpulseSum - prevJn;

    if (jn !== 0) {
      const jnx = nx * jn;
      const jny = ny * jn;
      const jnz = nz * jn;

      if (a.isDynamic) {
        a.linearVelocity.x -= jnx * a.invMass;
        a.linearVelocity.y -= jny * a.invMass;
        a.linearVelocity.z -= jnz * a.invMass;
        applyAngularImpulse(a, rAx, rAy, rAz, -jnx, -jny, -jnz);
      }
      if (b.isDynamic) {
        b.linearVelocity.x += jnx * b.invMass;
        b.linearVelocity.y += jny * b.invMass;
        b.linearVelocity.z += jnz * b.invMass;
        applyAngularImpulse(b, rBx, rBy, rBz, jnx, jny, jnz);
      }
    }

    // 3D Coulomb friction along fixed orthonormal tangent axes (t1, t2)
    if (c.friction <= 0 || c.normalImpulseSum <= 0) return;
    const maxFriction = c.normalImpulseSum * c.friction;
    c.tangentImpulse1 = this.solveFrictionAxis(
      a,
      b,
      rAx,
      rAy,
      rAz,
      rBx,
      rBy,
      rBz,
      invMassSum,
      c.tangent1.x,
      c.tangent1.y,
      c.tangent1.z,
      c.tangentImpulse1,
      maxFriction,
    );
    c.tangentImpulse2 = this.solveFrictionAxis(
      a,
      b,
      rAx,
      rAy,
      rAz,
      rBx,
      rBy,
      rBz,
      invMassSum,
      c.tangent2.x,
      c.tangent2.y,
      c.tangent2.z,
      c.tangentImpulse2,
      maxFriction,
    );
  }

  private solveFrictionAxis(
    a: RigidBody,
    b: RigidBody,
    rAx: number,
    rAy: number,
    rAz: number,
    rBx: number,
    rBy: number,
    rBz: number,
    invMassSum: number,
    tx: number,
    ty: number,
    tz: number,
    prevSum: number,
    maxFriction: number,
  ): number {
    const vAx = a.linearVelocity.x + (a.angularVelocity.y * rAz - a.angularVelocity.z * rAy);
    const vAy = a.linearVelocity.y + (a.angularVelocity.z * rAx - a.angularVelocity.x * rAz);
    const vAz = a.linearVelocity.z + (a.angularVelocity.x * rAy - a.angularVelocity.y * rAx);
    const vBx = b.linearVelocity.x + (b.angularVelocity.y * rBz - b.angularVelocity.z * rBy);
    const vBy = b.linearVelocity.y + (b.angularVelocity.z * rBx - b.angularVelocity.x * rBz);
    const vBz = b.linearVelocity.z + (b.angularVelocity.x * rBy - b.angularVelocity.y * rBx);

    const denomT =
      invMassSum +
      angularTerm(a, rAx, rAy, rAz, tx, ty, tz) +
      angularTerm(b, rBx, rBy, rBz, tx, ty, tz);
    if (denomT <= 1e-8) return prevSum;

    const vt = (vBx - vAx) * tx + (vBy - vAy) * ty + (vBz - vAz) * tz;
    const nextSum = clamp(prevSum - vt / denomT, -maxFriction, maxFriction);
    const jt = nextSum - prevSum;
    if (jt === 0) return nextSum;

    const jtx = tx * jt;
    const jty = ty * jt;
    const jtz = tz * jt;

    if (a.isDynamic) {
      a.linearVelocity.x -= jtx * a.invMass;
      a.linearVelocity.y -= jty * a.invMass;
      a.linearVelocity.z -= jtz * a.invMass;
      applyAngularImpulse(a, rAx, rAy, rAz, -jtx, -jty, -jtz);
    }
    if (b.isDynamic) {
      b.linearVelocity.x += jtx * b.invMass;
      b.linearVelocity.y += jty * b.invMass;
      b.linearVelocity.z += jtz * b.invMass;
      applyAngularImpulse(b, rBx, rBy, rBz, jtx, jty, jtz);
    }
    return nextSum;
  }
}
