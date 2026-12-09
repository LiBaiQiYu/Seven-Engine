import type { ForceField } from './contracts';
import type { RigidBody } from './rigid-body';

/**
 * Symplectic Euler motion integration and island sleep evaluation extracted cleanly from
 * `PhysicsWorld` to keep files small and future integrators (e.g. RK4 / Verlet) swappable.
 */

export function integrateQuaternion(body: RigidBody, dt: number): void {
  const wx = body.angularVelocity.x;
  const wy = body.angularVelocity.y;
  const wz = body.angularVelocity.z;
  if (wx === 0 && wy === 0 && wz === 0) return;

  const q = body.rotation;
  const halfDt = 0.5 * dt;
  const dx = (wx * q.w + wy * q.z - wz * q.y) * halfDt;
  const dy = (wy * q.w + wz * q.x - wx * q.z) * halfDt;
  const dz = (wz * q.w + wx * q.y - wy * q.x) * halfDt;
  const dw = (-wx * q.x - wy * q.y - wz * q.z) * halfDt;

  q.x += dx;
  q.y += dy;
  q.z += dz;
  q.w += dw;
  q.normalize();
}

export function integrateBodiesSymplectic(
  bodies: readonly RigidBody[],
  forceFields: readonly ForceField[],
  dt: number,
): number {
  let dynamicCount = 0;

  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    if (!body) continue;
    body.capturePreviousTransform();

    if (body.isDynamic) {
      dynamicCount++;
      if (body.sleeping) {
        body.clearAccumulators();
        continue;
      }

      for (let f = 0; f < forceFields.length; f++) {
        const field = forceFields[f];
        if (field && field.enabled !== false) {
          field.apply(body, dt);
        }
      }

      body.linearVelocity.addScaledVector(body.force, body.invMass * dt);

      const w = body.worldInvInertia.elements;
      const tx = body.torque.x;
      const ty = body.torque.y;
      const tz = body.torque.z;
      body.angularVelocity.x += ((w[0] ?? 0) * tx + (w[3] ?? 0) * ty + (w[6] ?? 0) * tz) * dt;
      body.angularVelocity.y += ((w[1] ?? 0) * tx + (w[4] ?? 0) * ty + (w[7] ?? 0) * tz) * dt;
      body.angularVelocity.z += ((w[2] ?? 0) * tx + (w[5] ?? 0) * ty + (w[8] ?? 0) * tz) * dt;

      body.linearVelocity.scale(Math.exp(-body.linearDamping * dt));
      body.angularVelocity.scale(Math.exp(-body.angularDamping * dt));

      body.position.addScaledVector(body.linearVelocity, dt);
      integrateQuaternion(body, dt);

      body.clearAccumulators();
      body.updateDerivedState();
    } else if (body.type === 'kinematic') {
      body.position.addScaledVector(body.linearVelocity, dt);
      integrateQuaternion(body, dt);
      body.updateDerivedState();
    }
  }

  return dynamicCount;
}

export function updateSleepStates(
  bodies: readonly RigidBody[],
  dt: number,
  sleepLinSq: number,
  sleepAngSq: number,
  sleepTimeThreshold: number,
): number {
  let sleepingCount = 0;
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i];
    if (!body || !body.isDynamic) continue;
    if (!body.sleeping) {
      body.updateDerivedState();
      if (
        body.allowSleep &&
        body.linearVelocity.lengthSq() < sleepLinSq &&
        body.angularVelocity.lengthSq() < sleepAngSq
      ) {
        body.sleepTimer += dt;
        if (body.sleepTimer >= sleepTimeThreshold) {
          body.sleeping = true;
          body.linearVelocity.set(0, 0, 0);
          body.angularVelocity.set(0, 0, 0);
        }
      } else {
        body.sleepTimer = 0;
      }
    }
    if (body.sleeping) sleepingCount++;
  }
  return sleepingCount;
}
