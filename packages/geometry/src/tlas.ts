import { Matrix4, Ray, Vector3 } from '@ure/math';
import { type MeshBVH, intersectMeshBVH } from './bvh';
import type { MeshRayHit } from './mesh-ops';

export interface SceneTLASInstance {
  readonly id: string;
  readonly bvh: MeshBVH;
  readonly worldMatrix: Matrix4;
  readonly invWorldMatrix: Matrix4;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
}

export interface SceneTLASHit extends MeshRayHit {
  readonly instanceId: string;
}

/** Precompute world-space bounds and inverse transform for a BLAS instance inside a `SceneTLAS`. */
export function createTLASInstance(
  id: string,
  bvh: MeshBVH,
  worldMatrix: Matrix4,
): SceneTLASInstance {
  const invWorldMatrix = new Matrix4().copy(worldMatrix);
  if (!invWorldMatrix.invert()) invWorldMatrix.identity();
  const b = bvh.primitive.bounds;
  const corners = [
    [b.min.x, b.min.y, b.min.z],
    [b.max.x, b.min.y, b.min.z],
    [b.min.x, b.max.y, b.min.z],
    [b.max.x, b.max.y, b.min.z],
    [b.min.x, b.min.y, b.max.z],
    [b.max.x, b.min.y, b.max.z],
    [b.min.x, b.max.y, b.max.z],
    [b.max.x, b.max.y, b.max.z],
  ] as const;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const tmp = new Vector3();
  for (const c of corners) {
    tmp.set(c[0], c[1], c[2]);
    worldMatrix.transformPoint(tmp, tmp);
    if (tmp.x < minX) minX = tmp.x;
    if (tmp.y < minY) minY = tmp.y;
    if (tmp.z < minZ) minZ = tmp.z;
    if (tmp.x > maxX) maxX = tmp.x;
    if (tmp.y > maxY) maxY = tmp.y;
    if (tmp.z > maxZ) maxZ = tmp.z;
  }
  return { id, bvh, worldMatrix, invWorldMatrix, minX, minY, minZ, maxX, maxY, maxZ };
}

function slabHit(
  inst: SceneTLASInstance,
  ox: number,
  oy: number,
  oz: number,
  invDx: number,
  invDy: number,
  invDz: number,
  bestT: number,
): boolean {
  let t1 = (inst.minX - ox) * invDx;
  let t2 = (inst.maxX - ox) * invDx;
  let tMin = Math.min(t1, t2);
  let tMax = Math.max(t1, t2);
  t1 = (inst.minY - oy) * invDy;
  t2 = (inst.maxY - oy) * invDy;
  tMin = Math.max(tMin, Math.min(t1, t2));
  tMax = Math.min(tMax, Math.max(t1, t2));
  t1 = (inst.minZ - oz) * invDz;
  t2 = (inst.maxZ - oz) * invDz;
  tMin = Math.max(tMin, Math.min(t1, t2));
  tMax = Math.min(tMax, Math.max(t1, t2));
  return tMax >= Math.max(0, tMin) && tMin <= bestT;
}

/** Intersect a world-space `Ray` against a list of transformed BLAS instances (TLAS broad-phase + BLAS narrow-phase). */
export function intersectSceneTLAS(
  instances: readonly SceneTLASInstance[],
  worldRay: Ray,
  doubleSided: boolean = true,
): SceneTLASHit | null {
  const ox = worldRay.origin.x;
  const oy = worldRay.origin.y;
  const oz = worldRay.origin.z;
  const dx = worldRay.direction.x;
  const dy = worldRay.direction.y;
  const dz = worldRay.direction.z;
  const invDx = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12;
  const invDy = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12;
  const invDz = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12;

  const localOrigin = new Vector3();
  const localEnd = new Vector3();
  const worldEnd = new Vector3(ox + dx, oy + dy, oz + dz);
  const localRay = new Ray();
  let best: SceneTLASHit | null = null;
  let bestT = Infinity;

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    if (!inst || !slabHit(inst, ox, oy, oz, invDx, invDy, invDz, bestT)) continue;
    inst.invWorldMatrix.transformPoint(worldRay.origin, localOrigin);
    inst.invWorldMatrix.transformPoint(worldEnd, localEnd);
    localEnd.sub(localOrigin);
    const dirScale = localEnd.length();
    if (dirScale < 1e-9) continue;
    localRay.origin.copy(localOrigin);
    localRay.direction.copy(localEnd).scale(1 / dirScale);
    const hit = intersectMeshBVH(inst.bvh, localRay, doubleSided);
    if (!hit) continue;
    const worldDist = hit.distance / dirScale;
    if (worldDist < bestT) {
      bestT = worldDist;
      best = {
        instanceId: inst.id,
        distance: worldDist,
        primitiveIndex: hit.primitiveIndex,
        triangleIndex: hit.triangleIndex,
      };
    }
  }
  return best;
}
