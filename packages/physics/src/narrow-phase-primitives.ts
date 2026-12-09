import { EPSILON, type Vec3Like, Vector3, clamp } from '@ure/math';
import type { BoxShape, CapsuleShape, PlaneShape, SphereShape } from './colliders';
import type { RigidBody } from './rigid-body';
import {
  closestPointOnSegment,
  closestPointsBetweenSegments,
  getCapsuleSegment,
} from './segment-math';

/**
 * Contact emitter callback receiving world contact point, unit normal (from A toward B),
 * and positive penetration depth.
 */
export type ContactEmitFn = (
  bodyA: RigidBody,
  bodyB: RigidBody,
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  penetration: number,
) => void;

const sA0 = new Vector3();
const sA1 = new Vector3();
const sB0 = new Vector3();
const sB1 = new Vector3();
const sClosestA = new Vector3();
const sClosestB = new Vector3();

export function collideSpherePointVsSpherePoint(
  bodyA: RigidBody,
  posA: Vec3Like,
  rA: number,
  bodyB: RigidBody,
  posB: Vec3Like,
  rB: number,
  emit: ContactEmitFn,
): void {
  const dx = posB.x - posA.x;
  const dy = posB.y - posA.y;
  const dz = posB.z - posA.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  const rSum = rA + rB;
  if (distSq >= rSum * rSum) return;

  const dist = Math.sqrt(distSq);
  let nx = 0;
  let ny = 1;
  let nz = 0;
  if (dist > EPSILON) {
    const inv = 1 / dist;
    nx = dx * inv;
    ny = dy * inv;
    nz = dz * inv;
  }
  const pen = rSum - dist;
  const contactOffset = rA - pen * 0.5;
  emit(
    bodyA,
    bodyB,
    posA.x + nx * contactOffset,
    posA.y + ny * contactOffset,
    posA.z + nz * contactOffset,
    nx,
    ny,
    nz,
    pen,
  );
}

export function collideSphereSphere(
  a: RigidBody,
  sA: SphereShape,
  b: RigidBody,
  sB: SphereShape,
  emit: ContactEmitFn,
): void {
  collideSpherePointVsSpherePoint(a, a.position, sA.radius, b, b.position, sB.radius, emit);
}

export function collideSpherePlane(
  sphereBody: RigidBody,
  sphere: SphereShape,
  planeBody: RigidBody,
  plane: PlaneShape,
  emit: ContactEmitFn,
): void {
  const pn = plane.normal;
  const dist =
    sphereBody.position.x * pn.x +
    sphereBody.position.y * pn.y +
    sphereBody.position.z * pn.z +
    plane.constant;
  if (dist >= sphere.radius) return;

  const pen = sphere.radius - dist;
  // Normal from A (sphere) toward B (plane) is `-plane.normal`
  emit(
    sphereBody,
    planeBody,
    sphereBody.position.x - pn.x * dist,
    sphereBody.position.y - pn.y * dist,
    sphereBody.position.z - pn.z * dist,
    -pn.x,
    -pn.y,
    -pn.z,
    pen,
  );
}

export function collideSphereBoxAtPoint(
  bodyA: RigidBody,
  sphereCenter: Vec3Like,
  radius: number,
  boxBody: RigidBody,
  box: BoxShape,
  emit: ContactEmitFn,
): void {
  const m = boxBody.orientationMatrix.elements;
  const dx = sphereCenter.x - boxBody.position.x;
  const dy = sphereCenter.y - boxBody.position.y;
  const dz = sphereCenter.z - boxBody.position.z;

  // Transform sphere center into Box local coordinates (R^T * d)
  const lx = dx * (m[0] ?? 0) + dy * (m[1] ?? 0) + dz * (m[2] ?? 0);
  const ly = dx * (m[3] ?? 0) + dy * (m[4] ?? 0) + dz * (m[5] ?? 0);
  const lz = dx * (m[6] ?? 0) + dy * (m[7] ?? 0) + dz * (m[8] ?? 0);

  const hx = box.halfExtents.x;
  const hy = box.halfExtents.y;
  const hz = box.halfExtents.z;

  const cx = clamp(lx, -hx, hx);
  const cy = clamp(ly, -hy, hy);
  const cz = clamp(lz, -hz, hz);

  const rx = lx - cx;
  const ry = ly - cy;
  const rz = lz - cz;
  const distSq = rx * rx + ry * ry + rz * rz;
  if (distSq > radius * radius) return;

  let localNx: number;
  let localNy: number;
  let localNz: number;
  let pen: number;

  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    const inv = 1 / dist;
    // Normal points from Sphere(A) toward Box(B), i.e., `-normalize(r)`
    localNx = -rx * inv;
    localNy = -ry * inv;
    localNz = -rz * inv;
    pen = radius - dist;
  } else {
    // Sphere center is inside box: push out along nearest face
    const ox = hx - Math.abs(lx);
    const oy = hy - Math.abs(ly);
    const oz = hz - Math.abs(lz);
    if (ox <= oy && ox <= oz) {
      localNx = lx >= 0 ? -1 : 1;
      localNy = 0;
      localNz = 0;
      pen = ox + radius;
    } else if (oy <= oz) {
      localNx = 0;
      localNy = ly >= 0 ? -1 : 1;
      localNz = 0;
      pen = oy + radius;
    } else {
      localNx = 0;
      localNy = 0;
      localNz = lz >= 0 ? -1 : 1;
      pen = oz + radius;
    }
  }

  // Transform normal and closest point back to world space
  const wnx = (m[0] ?? 0) * localNx + (m[3] ?? 0) * localNy + (m[6] ?? 0) * localNz;
  const wny = (m[1] ?? 0) * localNx + (m[4] ?? 0) * localNy + (m[7] ?? 0) * localNz;
  const wnz = (m[2] ?? 0) * localNx + (m[5] ?? 0) * localNy + (m[8] ?? 0) * localNz;

  const wpx = boxBody.position.x + (m[0] ?? 0) * cx + (m[3] ?? 0) * cy + (m[6] ?? 0) * cz;
  const wpy = boxBody.position.y + (m[1] ?? 0) * cx + (m[4] ?? 0) * cy + (m[7] ?? 0) * cz;
  const wpz = boxBody.position.z + (m[2] ?? 0) * cx + (m[5] ?? 0) * cy + (m[8] ?? 0) * cz;

  emit(bodyA, boxBody, wpx, wpy, wpz, wnx, wny, wnz, pen);
}

export function collideSphereCapsule(
  sphereBody: RigidBody,
  sphere: SphereShape,
  capBody: RigidBody,
  cap: CapsuleShape,
  emit: ContactEmitFn,
): void {
  getCapsuleSegment(capBody, cap, sB0, sB1);
  closestPointOnSegment(sB0, sB1, sphereBody.position, sClosestB);
  collideSpherePointVsSpherePoint(
    sphereBody,
    sphereBody.position,
    sphere.radius,
    capBody,
    sClosestB,
    cap.radius,
    emit,
  );
}

export function collideCapsulePlane(
  capBody: RigidBody,
  cap: CapsuleShape,
  planeBody: RigidBody,
  plane: PlaneShape,
  emit: ContactEmitFn,
): void {
  getCapsuleSegment(capBody, cap, sA0, sA1);
  const pn = plane.normal;

  for (const endPt of [sA0, sA1]) {
    const dist = endPt.x * pn.x + endPt.y * pn.y + endPt.z * pn.z + plane.constant;
    if (dist < cap.radius) {
      const pen = cap.radius - dist;
      emit(
        capBody,
        planeBody,
        endPt.x - pn.x * dist,
        endPt.y - pn.y * dist,
        endPt.z - pn.z * dist,
        -pn.x,
        -pn.y,
        -pn.z,
        pen,
      );
    }
  }
}

export function collideCapsuleCapsule(
  a: RigidBody,
  capA: CapsuleShape,
  b: RigidBody,
  capB: CapsuleShape,
  emit: ContactEmitFn,
): void {
  getCapsuleSegment(a, capA, sA0, sA1);
  getCapsuleSegment(b, capB, sB0, sB1);
  closestPointsBetweenSegments(sA0, sA1, sB0, sB1, sClosestA, sClosestB);
  collideSpherePointVsSpherePoint(a, sClosestA, capA.radius, b, sClosestB, capB.radius, emit);
}

export function collideCapsuleBox(
  capBody: RigidBody,
  cap: CapsuleShape,
  boxBody: RigidBody,
  box: BoxShape,
  emit: ContactEmitFn,
): void {
  getCapsuleSegment(capBody, cap, sA0, sA1);
  // Sample closest point on capsule axis to box center plus both end hemispheres for stability
  closestPointOnSegment(sA0, sA1, boxBody.position, sClosestA);
  collideSphereBoxAtPoint(capBody, sClosestA, cap.radius, boxBody, box, emit);

  if (cap.halfHeight > 1e-4) {
    if (sA0.distanceToSq(sClosestA) > 1e-4) {
      collideSphereBoxAtPoint(capBody, sA0, cap.radius, boxBody, box, emit);
    }
    if (sA1.distanceToSq(sClosestA) > 1e-4) {
      collideSphereBoxAtPoint(capBody, sA1, cap.radius, boxBody, box, emit);
    }
  }
}
