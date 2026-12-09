import { EPSILON, type Ray, Vector3 } from '@ure/math';
import type { BoxShape, CapsuleShape, PlaneShape, SphereShape } from './colliders';
import type { RaycastHit } from './contracts';
import { raycastHeightfield } from './narrow-phase-heightfield';
import type { RigidBody } from './rigid-body';

/**
 * Analytic raycast routines for all Phase-1 collider shapes (`Plane`, `Sphere`, oriented `Box`,
 * and oriented `Capsule`).
 */

function raycastPlane(
  ray: Ray,
  body: RigidBody,
  plane: PlaneShape,
  maxDistance: number,
): RaycastHit | null {
  const pn = plane.normal;
  const denom = ray.direction.x * pn.x + ray.direction.y * pn.y + ray.direction.z * pn.z;
  if (Math.abs(denom) <= EPSILON) return null;
  const t =
    -(ray.origin.x * pn.x + ray.origin.y * pn.y + ray.origin.z * pn.z + plane.constant) / denom;
  if (t < 0 || t > maxDistance) return null;

  const sign = denom < 0 ? 1 : -1;
  return {
    body,
    distance: t,
    point: ray.at(t, new Vector3()),
    normal: new Vector3(pn.x * sign, pn.y * sign, pn.z * sign),
  };
}

function raycastSphere(
  ray: Ray,
  body: RigidBody,
  sphere: SphereShape,
  maxDistance: number,
): RaycastHit | null {
  const ocx = ray.origin.x - body.position.x;
  const ocy = ray.origin.y - body.position.y;
  const ocz = ray.origin.z - body.position.z;
  const b = ocx * ray.direction.x + ocy * ray.direction.y + ocz * ray.direction.z;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - sphere.radius * sphere.radius;
  const disc = b * b - c;
  if (disc < 0) return null;

  const sqrtD = Math.sqrt(disc);
  let t = -b - sqrtD;
  if (t < 0) {
    t = -b + sqrtD;
    if (t < 0) return null;
  }
  if (t > maxDistance) return null;

  const point = ray.at(t, new Vector3());
  const normal = point.clone().sub(body.position).normalize();
  return { body, distance: t, point, normal };
}

function raycastBox(
  ray: Ray,
  body: RigidBody,
  box: BoxShape,
  maxDistance: number,
): RaycastHit | null {
  const m = body.orientationMatrix.elements;
  const dx = ray.origin.x - body.position.x;
  const dy = ray.origin.y - body.position.y;
  const dz = ray.origin.z - body.position.z;

  // Transform ray into local box space (R^T)
  const ox = dx * (m[0] ?? 0) + dy * (m[1] ?? 0) + dz * (m[2] ?? 0);
  const oy = dx * (m[3] ?? 0) + dy * (m[4] ?? 0) + dz * (m[5] ?? 0);
  const oz = dx * (m[6] ?? 0) + dy * (m[7] ?? 0) + dz * (m[8] ?? 0);

  const rx =
    ray.direction.x * (m[0] ?? 0) + ray.direction.y * (m[1] ?? 0) + ray.direction.z * (m[2] ?? 0);
  const ry =
    ray.direction.x * (m[3] ?? 0) + ray.direction.y * (m[4] ?? 0) + ray.direction.z * (m[5] ?? 0);
  const rz =
    ray.direction.x * (m[6] ?? 0) + ray.direction.y * (m[7] ?? 0) + ray.direction.z * (m[8] ?? 0);

  const origins = [ox, oy, oz] as const;
  const dirs = [rx, ry, rz] as const;
  const halves = [box.halfExtents.x, box.halfExtents.y, box.halfExtents.z] as const;

  let tMin = -Infinity;
  let tMax = Infinity;
  let hitAxis = -1;
  let hitSign = 1;

  for (let axis = 0; axis < 3; axis++) {
    const o = origins[axis] ?? 0;
    const d = dirs[axis] ?? 0;
    const h = halves[axis] ?? 0;
    if (Math.abs(d) < 1e-8) {
      if (o < -h || o > h) return null;
    } else {
      const inv = 1 / d;
      let t1 = (-h - o) * inv;
      let t2 = (h - o) * inv;
      let s = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        s = 1;
      }
      if (t1 > tMin) {
        tMin = t1;
        hitAxis = axis;
        hitSign = s;
      }
      if (t2 < tMax) {
        tMax = t2;
      }
      if (tMin > tMax) return null;
    }
  }

  const t = tMin >= 0 ? tMin : tMax >= 0 ? 0 : -1;
  if (t < 0 || t > maxDistance) return null;

  const localNx = hitAxis === 0 ? hitSign : 0;
  const localNy = hitAxis === 1 ? hitSign : 0;
  const localNz = hitAxis === 2 ? hitSign : 0;
  const normal = new Vector3(
    (m[0] ?? 0) * localNx + (m[3] ?? 0) * localNy + (m[6] ?? 0) * localNz,
    (m[1] ?? 0) * localNx + (m[4] ?? 0) * localNy + (m[7] ?? 0) * localNz,
    (m[2] ?? 0) * localNx + (m[5] ?? 0) * localNy + (m[8] ?? 0) * localNz,
  ).normalize();

  return { body, distance: t, point: ray.at(t, new Vector3()), normal };
}

function raycastCapsule(
  ray: Ray,
  body: RigidBody,
  cap: CapsuleShape,
  maxDistance: number,
): RaycastHit | null {
  const m = body.orientationMatrix.elements;
  const dx = ray.origin.x - body.position.x;
  const dy = ray.origin.y - body.position.y;
  const dz = ray.origin.z - body.position.z;

  const ox = dx * (m[0] ?? 0) + dy * (m[1] ?? 0) + dz * (m[2] ?? 0);
  const oy = dx * (m[3] ?? 0) + dy * (m[4] ?? 0) + dz * (m[5] ?? 0);
  const oz = dx * (m[6] ?? 0) + dy * (m[7] ?? 0) + dz * (m[8] ?? 0);

  const rx =
    ray.direction.x * (m[0] ?? 0) + ray.direction.y * (m[1] ?? 0) + ray.direction.z * (m[2] ?? 0);
  const ry =
    ray.direction.x * (m[3] ?? 0) + ray.direction.y * (m[4] ?? 0) + ray.direction.z * (m[5] ?? 0);
  const rz =
    ray.direction.x * (m[6] ?? 0) + ray.direction.y * (m[7] ?? 0) + ray.direction.z * (m[8] ?? 0);

  const r = cap.radius;
  const hh = cap.halfHeight;
  let bestT = Infinity;
  let lnx = 0;
  let lny = 1;
  let lnz = 0;

  // 1. Infinite cylinder x^2 + z^2 = r^2 clipped to y in [-hh, hh]
  const a = rx * rx + rz * rz;
  if (a > 1e-8) {
    const b = ox * rx + oz * rz;
    const c = ox * ox + oz * oz - r * r;
    const disc = b * b - a * c;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / a;
      if (t >= 0 && t <= maxDistance && t < bestT) {
        const hy = oy + ry * t;
        if (hy >= -hh && hy <= hh) {
          bestT = t;
          lnx = (ox + rx * t) / r;
          lny = 0;
          lnz = (oz + rz * t) / r;
        }
      }
    }
  }

  // 2. Top & bottom hemisphere caps
  for (const cy of [hh, -hh]) {
    const coy = oy - cy;
    const b = ox * rx + coy * ry + oz * rz;
    const c = ox * ox + coy * coy + oz * oz - r * r;
    const disc = b * b - c;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t >= 0 && t <= maxDistance && t < bestT) {
      bestT = t;
      lnx = (ox + rx * t) / r;
      lny = (oy + ry * t - cy) / r;
      lnz = (oz + rz * t) / r;
    }
  }

  if (!Number.isFinite(bestT)) return null;

  const normal = new Vector3(
    (m[0] ?? 0) * lnx + (m[3] ?? 0) * lny + (m[6] ?? 0) * lnz,
    (m[1] ?? 0) * lnx + (m[4] ?? 0) * lny + (m[7] ?? 0) * lnz,
    (m[2] ?? 0) * lnx + (m[5] ?? 0) * lny + (m[8] ?? 0) * lnz,
  ).normalize();

  return { body, distance: bestT, point: ray.at(bestT, new Vector3()), normal };
}

export function raycastBody(ray: Ray, body: RigidBody, maxDistance: number): RaycastHit | null {
  switch (body.shape.kind) {
    case 'plane':
      return raycastPlane(ray, body, body.shape, maxDistance);
    case 'sphere':
      return raycastSphere(ray, body, body.shape, maxDistance);
    case 'box':
      return raycastBox(ray, body, body.shape, maxDistance);
    case 'capsule':
      return raycastCapsule(ray, body, body.shape, maxDistance);
    case 'heightfield':
      return raycastHeightfield(ray, body, body.shape, maxDistance);
  }
}
