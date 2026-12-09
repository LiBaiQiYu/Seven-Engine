import { Vector3 } from '@ure/math';
import type { BoxShape, PlaneShape } from './colliders';
import { emitBoxFaceContacts, getBoxSupportPoint } from './narrow-phase-box-manifold';
import type { ContactEmitFn } from './narrow-phase-primitives';
import type { RigidBody } from './rigid-body';

/**
 * Oriented Box–Plane and full 15-axis SAT Box–Box contact generators (zero per-call heap allocations).
 */

const sAxis = new Vector3();
const sBestAxis = new Vector3();
const sCenterDiff = new Vector3();
const sContactPt = new Vector3();

const BOX_CORNER_SIGNS: readonly (readonly [number, number, number])[] = [
  [-1, -1, -1],
  [1, -1, -1],
  [-1, 1, -1],
  [1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [-1, 1, 1],
  [1, 1, 1],
];

/**
 * Collide an oriented `BoxShape` against an infinite `PlaneShape`.
 * Emits all penetrating box corners so cubes land flat and rest stably without wobbling.
 */
export function collideBoxPlane(
  boxBody: RigidBody,
  box: BoxShape,
  planeBody: RigidBody,
  plane: PlaneShape,
  emit: ContactEmitFn,
): void {
  const m = boxBody.orientationMatrix.elements;
  const pn = plane.normal;
  const hx = box.halfExtents.x;
  const hy = box.halfExtents.y;
  const hz = box.halfExtents.z;

  const axX = (m[0] ?? 0) * hx;
  const axY = (m[1] ?? 0) * hx;
  const axZ = (m[2] ?? 0) * hx;
  const ayX = (m[3] ?? 0) * hy;
  const ayY = (m[4] ?? 0) * hy;
  const ayZ = (m[5] ?? 0) * hy;
  const azX = (m[6] ?? 0) * hz;
  const azY = (m[7] ?? 0) * hz;
  const azZ = (m[8] ?? 0) * hz;

  const px = boxBody.position.x;
  const py = boxBody.position.y;
  const pz = boxBody.position.z;

  for (let i = 0; i < 8; i++) {
    const sign = BOX_CORNER_SIGNS[i];
    if (!sign) continue;
    const vx = px + sign[0] * axX + sign[1] * ayX + sign[2] * azX;
    const vy = py + sign[0] * axY + sign[1] * ayY + sign[2] * azY;
    const vz = pz + sign[0] * axZ + sign[1] * ayZ + sign[2] * azZ;

    const dist = vx * pn.x + vy * pn.y + vz * pn.z + plane.constant;
    if (dist < 0) {
      emit(boxBody, planeBody, vx, vy, vz, -pn.x, -pn.y, -pn.z, -dist);
    }
  }
}

function projectBoxHalfExtent(
  m: Float32Array,
  hx: number,
  hy: number,
  hz: number,
  axisX: number,
  axisY: number,
  axisZ: number,
): number {
  return (
    Math.abs((m[0] ?? 0) * axisX + (m[1] ?? 0) * axisY + (m[2] ?? 0) * axisZ) * hx +
    Math.abs((m[3] ?? 0) * axisX + (m[4] ?? 0) * axisY + (m[5] ?? 0) * axisZ) * hy +
    Math.abs((m[6] ?? 0) * axisX + (m[7] ?? 0) * axisY + (m[8] ?? 0) * axisZ) * hz
  );
}

/**
 * Full 15-axis Separating Axis Theorem (SAT) collision between two oriented 3D `BoxShape`s.
 */
export function collideBoxBox(
  bodyA: RigidBody,
  boxA: BoxShape,
  bodyB: RigidBody,
  boxB: BoxShape,
  emit: ContactEmitFn,
): void {
  const mA = bodyA.orientationMatrix.elements;
  const mB = bodyB.orientationMatrix.elements;

  sCenterDiff.subVectors(bodyB.position, bodyA.position);
  const dx = sCenterDiff.x;
  const dy = sCenterDiff.y;
  const dz = sCenterDiff.z;

  const hAx = boxA.halfExtents.x;
  const hAy = boxA.halfExtents.y;
  const hAz = boxA.halfExtents.z;
  const hBx = boxB.halfExtents.x;
  const hBy = boxB.halfExtents.y;
  const hBz = boxB.halfExtents.z;

  let minPen = Infinity;
  let bestAxisIndex = -1;

  const testAxis = (ax: number, ay: number, az: number, index: number, bias: number): boolean => {
    const lenSq = ax * ax + ay * ay + az * az;
    if (lenSq < 1e-8) return true;
    const invLen = 1 / Math.sqrt(lenSq);
    const nx = ax * invLen;
    const ny = ay * invLen;
    const nz = az * invLen;

    const projA = projectBoxHalfExtent(mA, hAx, hAy, hAz, nx, ny, nz);
    const projB = projectBoxHalfExtent(mB, hBx, hBy, hBz, nx, ny, nz);
    const dist = Math.abs(dx * nx + dy * ny + dz * nz);
    const overlap = projA + projB - dist;
    if (overlap <= 0) return false;

    if (overlap * bias < minPen) {
      minPen = overlap;
      bestAxisIndex = index;
      if (dx * nx + dy * ny + dz * nz < 0) {
        sBestAxis.set(-nx, -ny, -nz);
      } else {
        sBestAxis.set(nx, ny, nz);
      }
    }
    return true;
  };

  for (let i = 0; i < 3; i++) {
    if (!testAxis(mA[i * 3] ?? 0, mA[i * 3 + 1] ?? 0, mA[i * 3 + 2] ?? 0, i, 1.0)) return;
  }
  for (let i = 0; i < 3; i++) {
    if (!testAxis(mB[i * 3] ?? 0, mB[i * 3 + 1] ?? 0, mB[i * 3 + 2] ?? 0, 3 + i, 1.0)) return;
  }
  for (let i = 0; i < 3; i++) {
    const aix = mA[i * 3] ?? 0;
    const aiy = mA[i * 3 + 1] ?? 0;
    const aiz = mA[i * 3 + 2] ?? 0;
    for (let j = 0; j < 3; j++) {
      const bjx = mB[j * 3] ?? 0;
      const bjy = mB[j * 3 + 1] ?? 0;
      const bjz = mB[j * 3 + 2] ?? 0;
      sAxis.set(aiy * bjz - aiz * bjy, aiz * bjx - aix * bjz, aix * bjy - aiy * bjx);
      if (!testAxis(sAxis.x, sAxis.y, sAxis.z, 6 + i * 3 + j, 1.05)) return;
    }
  }

  if (bestAxisIndex === -1 || !Number.isFinite(minPen)) return;

  const nx = sBestAxis.x;
  const ny = sBestAxis.y;
  const nz = sBestAxis.z;

  if (bestAxisIndex < 3) {
    emitBoxFaceContacts(
      bodyA,
      bodyB,
      bodyA,
      boxA,
      bodyB,
      boxB,
      bestAxisIndex,
      nx,
      ny,
      nz,
      nx,
      ny,
      nz,
      minPen,
      emit,
    );
  } else if (bestAxisIndex < 6) {
    emitBoxFaceContacts(
      bodyA,
      bodyB,
      bodyB,
      boxB,
      bodyA,
      boxA,
      bestAxisIndex - 3,
      -nx,
      -ny,
      -nz,
      nx,
      ny,
      nz,
      minPen,
      emit,
    );
  } else {
    const pA = getBoxSupportPoint(bodyA, boxA, nx, ny, nz, sAxis);
    const pB = getBoxSupportPoint(bodyB, boxB, -nx, -ny, -nz, sContactPt);
    emit(
      bodyA,
      bodyB,
      (pA.x + pB.x) * 0.5,
      (pA.y + pB.y) * 0.5,
      (pA.z + pB.z) * 0.5,
      nx,
      ny,
      nz,
      minPen,
    );
  }
}
