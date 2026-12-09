import { type Vec3Like, type Vector3, clamp } from '@ure/math';
import type { CapsuleShape } from './colliders';
import type { RigidBody } from './rigid-body';

/** Compute world-space hemisphere centers `(outTop, outBottom)` of a `CapsuleShape`. */
export function getCapsuleSegment(
  body: RigidBody,
  shape: CapsuleShape,
  outTop: Vector3,
  outBottom: Vector3,
): void {
  const e = body.orientationMatrix.elements;
  const ux = (e[3] ?? 0) * shape.halfHeight;
  const uy = (e[4] ?? 1) * shape.halfHeight;
  const uz = (e[5] ?? 0) * shape.halfHeight;
  outTop.set(body.position.x + ux, body.position.y + uy, body.position.z + uz);
  outBottom.set(body.position.x - ux, body.position.y - uy, body.position.z - uz);
}

/** Closest point on segment `[a, b]` to point `p`, written into `out`. */
export function closestPointOnSegment(
  a: Vec3Like,
  b: Vec3Like,
  p: Vec3Like,
  out: Vector3,
): Vector3 {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq <= 1e-10) {
    return out.copy(a);
  }
  const t = clamp(((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq, 0, 1);
  return out.set(a.x + abx * t, a.y + aby * t, a.z + abz * t);
}

/** Closest points `(outA, outB)` between 3D segments `[p1, q1]` and `[p2, q2]` (Ericson §5.1.9). */
export function closestPointsBetweenSegments(
  p1: Vec3Like,
  q1: Vec3Like,
  p2: Vec3Like,
  q2: Vec3Like,
  outA: Vector3,
  outB: Vector3,
): void {
  const d1x = q1.x - p1.x;
  const d1y = q1.y - p1.y;
  const d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x;
  const d2y = q2.y - p2.y;
  const d2z = q2.z - p2.z;
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= 1e-10 && e <= 1e-10) {
    outA.copy(p1);
    outB.copy(p2);
    return;
  }
  if (a <= 1e-10) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-10) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom > 1e-10 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  outA.set(p1.x + d1x * s, p1.y + d1y * s, p1.z + d1z * s);
  outB.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
}
