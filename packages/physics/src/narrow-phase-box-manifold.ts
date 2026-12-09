import { Vector3, clamp } from '@ure/math';
import type { BoxShape } from './colliders';
import type { ContactEmitFn } from './narrow-phase-primitives';
import type { RigidBody } from './rigid-body';

const sFallbackPt = new Vector3();

export function getBoxSupportPoint(
  body: RigidBody,
  box: BoxShape,
  dirX: number,
  dirY: number,
  dirZ: number,
  out: Vector3,
): Vector3 {
  const m = body.orientationMatrix.elements;
  const sx = (m[0] ?? 0) * dirX + (m[1] ?? 0) * dirY + (m[2] ?? 0) * dirZ >= 0 ? 1 : -1;
  const sy = (m[3] ?? 0) * dirX + (m[4] ?? 0) * dirY + (m[5] ?? 0) * dirZ >= 0 ? 1 : -1;
  const sz = (m[6] ?? 0) * dirX + (m[7] ?? 0) * dirY + (m[8] ?? 0) * dirZ >= 0 ? 1 : -1;

  const lx = sx * box.halfExtents.x;
  const ly = sy * box.halfExtents.y;
  const lz = sz * box.halfExtents.z;

  return out.set(
    body.position.x + (m[0] ?? 0) * lx + (m[3] ?? 0) * ly + (m[6] ?? 0) * lz,
    body.position.y + (m[1] ?? 0) * lx + (m[4] ?? 0) * ly + (m[7] ?? 0) * lz,
    body.position.z + (m[2] ?? 0) * lx + (m[5] ?? 0) * ly + (m[8] ?? 0) * lz,
  );
}

/**
 * Emit multi-point face contact manifold between reference box and incident box along `refAxisIdx`.
 * Clamps the 4 vertices of the incident box's most anti-aligned face onto the reference face bounds
 * so stacked cubes rest flat without corner-tipping jitter.
 */
export function emitBoxFaceContacts(
  bodyA: RigidBody,
  bodyB: RigidBody,
  refBody: RigidBody,
  refBox: BoxShape,
  incBody: RigidBody,
  incBox: BoxShape,
  refAxisIdx: number,
  normalFromRefToIncX: number,
  normalFromRefToIncY: number,
  normalFromRefToIncZ: number,
  outNx: number,
  outNy: number,
  outNz: number,
  fallbackPen: number,
  emit: ContactEmitFn,
): void {
  const mInc = incBody.orientationMatrix.elements;
  const mRef = refBody.orientationMatrix.elements;

  let incAxis = 0;
  let maxDot = -1;
  let incFaceSign = -1;
  for (let i = 0; i < 3; i++) {
    const dot =
      (mInc[i * 3] ?? 0) * normalFromRefToIncX +
      (mInc[i * 3 + 1] ?? 0) * normalFromRefToIncY +
      (mInc[i * 3 + 2] ?? 0) * normalFromRefToIncZ;
    const absDot = Math.abs(dot);
    if (absDot > maxDot) {
      maxDot = absDot;
      incAxis = i;
      incFaceSign = dot >= 0 ? -1 : 1;
    }
  }

  const incHalves = [incBox.halfExtents.x, incBox.halfExtents.y, incBox.halfExtents.z] as const;
  const refHalves = [refBox.halfExtents.x, refBox.halfExtents.y, refBox.halfExtents.z] as const;
  const uInc = (incAxis + 1) % 3;
  const vInc = (incAxis + 2) % 3;
  const uRef = (refAxisIdx + 1) % 3;
  const vRef = (refAxisIdx + 2) % 3;

  const refAxisDot =
    (mRef[refAxisIdx * 3] ?? 0) * normalFromRefToIncX +
    (mRef[refAxisIdx * 3 + 1] ?? 0) * normalFromRefToIncY +
    (mRef[refAxisIdx * 3 + 2] ?? 0) * normalFromRefToIncZ;
  const refFaceSign = refAxisDot >= 0 ? 1 : -1;
  const refFaceDist = refHalves[refAxisIdx] ?? 0;

  const quadSigns: readonly (readonly [number, number])[] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  let emitted = 0;
  for (let q = 0; q < 4; q++) {
    const qs = quadSigns[q];
    if (!qs) continue;
    const localInc = [0, 0, 0];
    localInc[incAxis] = incFaceSign * (incHalves[incAxis] ?? 0);
    localInc[uInc] = qs[0] * (incHalves[uInc] ?? 0);
    localInc[vInc] = qs[1] * (incHalves[vInc] ?? 0);

    const lx = localInc[0] ?? 0;
    const ly = localInc[1] ?? 0;
    const lz = localInc[2] ?? 0;

    const wx = incBody.position.x + (mInc[0] ?? 0) * lx + (mInc[3] ?? 0) * ly + (mInc[6] ?? 0) * lz;
    const wy = incBody.position.y + (mInc[1] ?? 0) * lx + (mInc[4] ?? 0) * ly + (mInc[7] ?? 0) * lz;
    const wz = incBody.position.z + (mInc[2] ?? 0) * lx + (mInc[5] ?? 0) * ly + (mInc[8] ?? 0) * lz;

    const dx = wx - refBody.position.x;
    const dy = wy - refBody.position.y;
    const dz = wz - refBody.position.z;
    const rLocal = [
      dx * (mRef[0] ?? 0) + dy * (mRef[1] ?? 0) + dz * (mRef[2] ?? 0),
      dx * (mRef[3] ?? 0) + dy * (mRef[4] ?? 0) + dz * (mRef[5] ?? 0),
      dx * (mRef[6] ?? 0) + dy * (mRef[7] ?? 0) + dz * (mRef[8] ?? 0),
    ];

    const alongRef = (rLocal[refAxisIdx] ?? 0) * refFaceSign;
    const pen = refFaceDist - alongRef;
    if (pen <= 0) continue;

    const rU = rLocal[uRef] ?? 0;
    const rV = rLocal[vRef] ?? 0;
    const maxU = refHalves[uRef] ?? 0;
    const maxV = refHalves[vRef] ?? 0;
    if (Math.abs(rU) > maxU + 0.25 || Math.abs(rV) > maxV + 0.25) continue;

    rLocal[uRef] = clamp(rU, -maxU, maxU);
    rLocal[vRef] = clamp(rV, -maxV, maxV);

    const rx0 = rLocal[0] ?? 0;
    const ry0 = rLocal[1] ?? 0;
    const rz0 = rLocal[2] ?? 0;
    const cx =
      refBody.position.x + (mRef[0] ?? 0) * rx0 + (mRef[3] ?? 0) * ry0 + (mRef[6] ?? 0) * rz0;
    const cy =
      refBody.position.y + (mRef[1] ?? 0) * rx0 + (mRef[4] ?? 0) * ry0 + (mRef[7] ?? 0) * rz0;
    const cz =
      refBody.position.z + (mRef[2] ?? 0) * rx0 + (mRef[5] ?? 0) * ry0 + (mRef[8] ?? 0) * rz0;

    emit(bodyA, bodyB, cx, cy, cz, outNx, outNy, outNz, pen);
    emitted++;
  }

  if (emitted === 0) {
    getBoxSupportPoint(
      incBody,
      incBox,
      -normalFromRefToIncX,
      -normalFromRefToIncY,
      -normalFromRefToIncZ,
      sFallbackPt,
    );
    emit(
      bodyA,
      bodyB,
      sFallbackPt.x,
      sFallbackPt.y,
      sFallbackPt.z,
      outNx,
      outNy,
      outNz,
      fallbackPen,
    );
  }
}
