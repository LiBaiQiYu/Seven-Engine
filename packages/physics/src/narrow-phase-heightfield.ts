import { type Ray, type Vec3Like, Vector3 } from '@ure/math';
import type { BoxShape, CapsuleShape, HeightfieldShape, SphereShape } from './colliders';
import type { RaycastHit } from './contracts';
import type { ContactEmitFn } from './narrow-phase-primitives';
import type { RigidBody } from './rigid-body';
import { getCapsuleSegment } from './segment-math';

/**
 * NarrowPhase contact generation and exact DDA + Möller–Trumbore raycasting for `HeightfieldShape`
 * (ADR-0012). Zero heap allocations in collision hot paths.
 */

const sNormal = new Vector3();
const sCapA = new Vector3();
const sCapB = new Vector3();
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
 * Sample world height and exact upward triangle face normal of a `HeightfieldShape` at `(worldX, worldZ)`.
 * Returns `null` if `(worldX, worldZ)` falls outside the heightfield footprint.
 */
export function sampleHeightfieldSurface(
  hf: HeightfieldShape,
  bodyPos: Vec3Like,
  worldX: number,
  worldZ: number,
  outNormal: Vector3,
): number | null {
  const localX = worldX - bodyPos.x - hf.originX;
  const localZ = worldZ - bodyPos.z - hf.originZ;
  if (localX < 0 || localX > hf.worldWidth || localZ < 0 || localZ > hf.worldDepth) {
    return null;
  }

  const cellsX = hf.widthSamples - 1;
  const cellsZ = hf.depthSamples - 1;
  const gxFloat = localX / hf.cellSizeX;
  const gzFloat = localZ / hf.cellSizeZ;
  const gx = Math.min(Math.max(0, Math.floor(gxFloat)), cellsX - 1);
  const gz = Math.min(Math.max(0, Math.floor(gzFloat)), cellsZ - 1);
  const fx = gxFloat - gx;
  const fz = gzFloat - gz;

  const w = hf.widthSamples;
  const h00 = hf.heights[gz * w + gx] ?? 0;
  const h10 = hf.heights[gz * w + gx + 1] ?? 0;
  const h01 = hf.heights[(gz + 1) * w + gx] ?? 0;
  const h11 = hf.heights[(gz + 1) * w + gx + 1] ?? 0;

  let localY: number;
  let dhdx: number;
  let dhdz: number;
  if (fx <= fz) {
    // Lower-left triangle: (0,0) - (0,1) - (1,1)
    localY = h00 + fx * (h11 - h01) + fz * (h01 - h00);
    dhdx = (h11 - h01) / hf.cellSizeX;
    dhdz = (h01 - h00) / hf.cellSizeZ;
  } else {
    // Upper-right triangle: (0,0) - (1,1) - (1,0)
    localY = h00 + fx * (h10 - h00) + fz * (h11 - h10);
    dhdx = (h10 - h00) / hf.cellSizeX;
    dhdz = (h11 - h10) / hf.cellSizeZ;
  }

  outNormal.set(-dhdx, 1, -dhdz).normalize();
  return bodyPos.y + localY;
}

function collidePointRadiusVsHeightfield(
  body: RigidBody,
  px: number,
  py: number,
  pz: number,
  radius: number,
  hfBody: RigidBody,
  hf: HeightfieldShape,
  emit: ContactEmitFn,
): void {
  const surfY = sampleHeightfieldSurface(hf, hfBody.position, px, pz, sNormal);
  if (surfY === null) return;

  // Exact perpendicular distance from point to the local sloped triangle plane
  const perpDist = (py - surfY) * sNormal.y;
  const maxThickness = Math.max(radius * 4, 2.0);
  if (perpDist >= radius || perpDist < -maxThickness) return;

  const pen = radius - perpDist;
  emit(
    body,
    hfBody,
    px - sNormal.x * perpDist,
    py - sNormal.y * perpDist,
    pz - sNormal.z * perpDist,
    -sNormal.x,
    -sNormal.y,
    -sNormal.z,
    pen,
  );
}

export function collideSphereHeightfield(
  sphereBody: RigidBody,
  sphere: SphereShape,
  hfBody: RigidBody,
  hf: HeightfieldShape,
  emit: ContactEmitFn,
): void {
  collidePointRadiusVsHeightfield(
    sphereBody,
    sphereBody.position.x,
    sphereBody.position.y,
    sphereBody.position.z,
    sphere.radius,
    hfBody,
    hf,
    emit,
  );
}

export function collideCapsuleHeightfield(
  capBody: RigidBody,
  cap: CapsuleShape,
  hfBody: RigidBody,
  hf: HeightfieldShape,
  emit: ContactEmitFn,
): void {
  getCapsuleSegment(capBody, cap, sCapA, sCapB);
  collidePointRadiusVsHeightfield(capBody, sCapA.x, sCapA.y, sCapA.z, cap.radius, hfBody, hf, emit);
  collidePointRadiusVsHeightfield(capBody, sCapB.x, sCapB.y, sCapB.z, cap.radius, hfBody, hf, emit);
}

export function collideBoxHeightfield(
  boxBody: RigidBody,
  box: BoxShape,
  hfBody: RigidBody,
  hf: HeightfieldShape,
  emit: ContactEmitFn,
): void {
  const m = boxBody.orientationMatrix.elements;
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
    const cx = px + sign[0] * axX + sign[1] * ayX + sign[2] * azX;
    const cy = py + sign[0] * axY + sign[1] * ayY + sign[2] * azY;
    const cz = pz + sign[0] * axZ + sign[1] * ayZ + sign[2] * azZ;
    collidePointRadiusVsHeightfield(boxBody, cx, cy, cz, 0, hfBody, hf, emit);
  }
}

function intersectRayTriangle(
  ray: Ray,
  v0x: number,
  v0y: number,
  v0z: number,
  v1x: number,
  v1y: number,
  v1z: number,
  v2x: number,
  v2y: number,
  v2z: number,
  maxDistance: number,
): number | null {
  const e1x = v1x - v0x;
  const e1y = v1y - v0y;
  const e1z = v1z - v0z;
  const e2x = v2x - v0x;
  const e2y = v2y - v0y;
  const e2z = v2z - v0z;

  const dx = ray.direction.x;
  const dy = ray.direction.y;
  const dz = ray.direction.z;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-8) return null;

  const invDet = 1 / det;
  const tx = ray.origin.x - v0x;
  const ty = ray.origin.y - v0y;
  const tz = ray.origin.z - v0z;
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-6 || u > 1 + 1e-6) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < -1e-6 || u + v > 1 + 1e-6) return null;

  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t >= 0 && t <= maxDistance ? t : null;
}

/** Exact 2D grid DDA + Möller–Trumbore raycast against a `HeightfieldShape` (supports LOS & picking). */
export function raycastHeightfield(
  ray: Ray,
  hfBody: RigidBody,
  hf: HeightfieldShape,
  maxDistance: number,
): RaycastHit | null {
  const tStart = ray.intersectAABB(hfBody.worldAABB);
  if (tStart === null || tStart > maxDistance) return null;

  const ox = hfBody.position.x + hf.originX;
  const oy = hfBody.position.y;
  const oz = hfBody.position.z + hf.originZ;
  const cellsX = hf.widthSamples - 1;
  const cellsZ = hf.depthSamples - 1;

  const startT = Math.max(0, tStart - 1e-3);
  const startX = ray.origin.x + ray.direction.x * startT;
  const startZ = ray.origin.z + ray.direction.z * startT;

  let gx = Math.min(cellsX - 1, Math.max(0, Math.floor((startX - ox) / hf.cellSizeX)));
  let gz = Math.min(cellsZ - 1, Math.max(0, Math.floor((startZ - oz) / hf.cellSizeZ)));

  const stepX = ray.direction.x > 0 ? 1 : ray.direction.x < 0 ? -1 : 0;
  const stepZ = ray.direction.z > 0 ? 1 : ray.direction.z < 0 ? -1 : 0;
  const tDeltaX = stepX !== 0 ? Math.abs(hf.cellSizeX / ray.direction.x) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(hf.cellSizeZ / ray.direction.z) : Infinity;

  let tMaxX =
    stepX !== 0
      ? (ox + (gx + (stepX > 0 ? 1 : 0)) * hf.cellSizeX - ray.origin.x) / ray.direction.x
      : Infinity;
  let tMaxZ =
    stepZ !== 0
      ? (oz + (gz + (stepZ > 0 ? 1 : 0)) * hf.cellSizeZ - ray.origin.z) / ray.direction.z
      : Infinity;

  const maxSteps = cellsX + cellsZ + 4;
  const w = hf.widthSamples;

  for (let step = 0; step < maxSteps; step++) {
    if (gx < 0 || gx >= cellsX || gz < 0 || gz >= cellsZ) break;

    const x0 = ox + gx * hf.cellSizeX;
    const x1 = x0 + hf.cellSizeX;
    const z0 = oz + gz * hf.cellSizeZ;
    const z1 = z0 + hf.cellSizeZ;

    const y00 = oy + (hf.heights[gz * w + gx] ?? 0);
    const y10 = oy + (hf.heights[gz * w + gx + 1] ?? 0);
    const y01 = oy + (hf.heights[(gz + 1) * w + gx] ?? 0);
    const y11 = oy + (hf.heights[(gz + 1) * w + gx + 1] ?? 0);

    const tA = intersectRayTriangle(ray, x0, y00, z0, x0, y01, z1, x1, y11, z1, maxDistance);
    const tB = intersectRayTriangle(ray, x0, y00, z0, x1, y11, z1, x1, y10, z0, maxDistance);

    let bestT: number | null = null;
    if (tA !== null && tB !== null) bestT = Math.min(tA, tB);
    else if (tA !== null) bestT = tA;
    else if (tB !== null) bestT = tB;

    if (bestT !== null) {
      const hitPt = ray.at(bestT, new Vector3());
      const norm = new Vector3();
      sampleHeightfieldSurface(hf, hfBody.position, hitPt.x, hitPt.z, norm);
      return { body: hfBody, distance: bestT, point: hitPt, normal: norm };
    }

    const nextT = Math.min(tMaxX, tMaxZ);
    if (nextT > maxDistance) break;
    if (tMaxX < tMaxZ) {
      tMaxX += tDeltaX;
      gx += stepX;
    } else {
      tMaxZ += tDeltaZ;
      gz += stepZ;
    }
  }

  return null;
}
