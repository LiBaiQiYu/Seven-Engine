import { type Ray, Vector3 } from '@ure/math';
import type { Heightmap } from './heightmap';

export interface TerrainHit {
  readonly point: Vector3;
  readonly normal: Vector3;
  readonly distance: number;
  readonly u: number;
  readonly v: number;
  readonly cellX: number;
  readonly cellZ: number;
}

/** Exact Möller-Trumbore ray vs triangle intersection returning hit distance `t`, or `null`. */
function intersectTriangle(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  maxDist: number,
): number | null {
  const e1x = bx - ax;
  const e1y = by - ay;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2y = cy - ay;
  const e2z = cz - az;

  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-8) return null;

  const invDet = 1 / det;
  const tx = ox - ax;
  const ty = oy - ay;
  const tz = oz - az;
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-5 || u > 1 + 1e-5) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < -1e-5 || u + v > 1 + 1e-5) return null;

  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  if (t < 0 || t > maxDist) return null;
  return t;
}

function intersectAabbSlab(
  ray: Ray,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  maxDist: number,
): { readonly tMin: number; readonly tMax: number } | null {
  let tMin = 0;
  let tMax = maxDist;
  const axes: [number, number, number, number][] = [
    [ray.origin.x, ray.direction.x, minX, maxX],
    [ray.origin.y, ray.direction.y, minY, maxY],
    [ray.origin.z, ray.direction.z, minZ, maxZ],
  ];
  for (const [o, d, bMin, bMax] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < bMin || o > bMax) return null;
    } else {
      let t1 = (bMin - o) / d;
      let t2 = (bMax - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return null;
    }
  }
  return { tMin, tMax };
}

/**
 * Exact 2D Grid DDA + Möller-Trumbore triangle raycast against a `Heightmap` (URE-TD-001 §11.2).
 * Visits cells strictly in front-to-back order along the ray so the first hit is guaranteed closest.
 */
export function raycastHeightmap(
  heightmap: Heightmap,
  ray: Ray,
  maxDistance: number = 1000,
): TerrainHit | null {
  const b = heightmap.bounds;
  const slab = intersectAabbSlab(
    ray,
    b.min.x,
    b.min.y - 1e-3,
    b.min.z,
    b.max.x,
    b.max.y + 1e-3,
    b.max.z,
    maxDistance,
  );
  if (!slab) return null;

  const ox = ray.origin.x;
  const oy = ray.origin.y;
  const oz = ray.origin.z;
  const dx = ray.direction.x;
  const dy = ray.direction.y;
  const dz = ray.direction.z;

  const startX = ox + dx * slab.tMin;
  const startZ = oz + dz * slab.tMin;

  let gx = Math.floor((startX - heightmap.originX) / heightmap.cellSizeX);
  let gz = Math.floor((startZ - heightmap.originZ) / heightmap.cellSizeZ);
  gx = Math.max(0, Math.min(heightmap.cellsX - 1, gx));
  gz = Math.max(0, Math.min(heightmap.cellsZ - 1, gz));

  const stepX = dx > 1e-8 ? 1 : dx < -1e-8 ? -1 : 0;
  const stepZ = dz > 1e-8 ? 1 : dz < -1e-8 ? -1 : 0;

  const nextBorderX = heightmap.gridToWorldX(stepX > 0 ? gx + 1 : gx);
  const nextBorderZ = heightmap.gridToWorldZ(stepZ > 0 ? gz + 1 : gz);
  let tMaxX = stepX !== 0 ? (nextBorderX - ox) / dx : Infinity;
  let tMaxZ = stepZ !== 0 ? (nextBorderZ - oz) / dz : Infinity;
  const tDeltaX = stepX !== 0 ? Math.abs(heightmap.cellSizeX / dx) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(heightmap.cellSizeZ / dz) : Infinity;

  const maxSteps = heightmap.cellsX + heightmap.cellsZ + 4;
  let bestT = Infinity;
  let bestCellX = -1;
  let bestCellZ = -1;

  for (let s = 0; s < maxSteps; s++) {
    if (gx < 0 || gx >= heightmap.cellsX || gz < 0 || gz >= heightmap.cellsZ) break;

    const x0 = heightmap.gridToWorldX(gx);
    const x1 = heightmap.gridToWorldX(gx + 1);
    const z0 = heightmap.gridToWorldZ(gz);
    const z1 = heightmap.gridToWorldZ(gz + 1);
    const h00 = heightmap.getSample(gx, gz);
    const h10 = heightmap.getSample(gx + 1, gz);
    const h01 = heightmap.getSample(gx, gz + 1);
    const h11 = heightmap.getSample(gx + 1, gz + 1);

    // Test both exact triangles of cell (gx, gz): (0,0)-(0,1)-(1,1) and (0,0)-(1,1)-(1,0)
    const tA = intersectTriangle(
      ox,
      oy,
      oz,
      dx,
      dy,
      dz,
      x0,
      h00,
      z0,
      x0,
      h01,
      z1,
      x1,
      h11,
      z1,
      maxDistance,
    );
    if (tA !== null && tA < bestT) {
      bestT = tA;
      bestCellX = gx;
      bestCellZ = gz;
    }
    const tB = intersectTriangle(
      ox,
      oy,
      oz,
      dx,
      dy,
      dz,
      x0,
      h00,
      z0,
      x1,
      h11,
      z1,
      x1,
      h10,
      z0,
      maxDistance,
    );
    if (tB !== null && tB < bestT) {
      bestT = tB;
      bestCellX = gx;
      bestCellZ = gz;
    }

    const nextCellT = Math.min(tMaxX, tMaxZ);
    if (bestT <= nextCellT + 1e-4) break;
    if (nextCellT > slab.tMax + 1e-4) break;

    if (tMaxX < tMaxZ) {
      gx += stepX;
      tMaxX += tDeltaX;
    } else {
      gz += stepZ;
      tMaxZ += tDeltaZ;
    }
  }

  if (!Number.isFinite(bestT)) return null;

  const hitX = ox + dx * bestT;
  const hitY = oy + dy * bestT;
  const hitZ = oz + dz * bestT;
  return {
    point: new Vector3(hitX, hitY, hitZ),
    normal: heightmap.getNormalAt(hitX, hitZ, new Vector3()),
    distance: bestT,
    u: (hitX - heightmap.originX) / heightmap.worldWidth,
    v: (hitZ - heightmap.originZ) / heightmap.worldDepth,
    cellX: bestCellX,
    cellZ: bestCellZ,
  };
}
