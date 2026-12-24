import type { CompiledMap } from './map-compiler';

/** Pure deterministic geometry & hashing helpers for M1 combat simulation. */

export function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Minimum squared distance from point (px, pz) to segment (ax, az)-(bx, bz). */
export function distToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-8) return wx * wx + wz * wz;
  const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

/** Find safe dash endpoint along direction (dirX, dirZ) up to maxDist. */
export function resolveDashEndpoint(
  map: CompiledMap,
  startX: number,
  startZ: number,
  dirX: number,
  dirZ: number,
  maxDist: number,
  canCrossCliff: boolean,
): { x: number; z: number; dist: number } {
  const step = 0.5;
  if (canCrossCliff) {
    // Search backward from maxDist to land on the farthest valid ground even across parapets.
    for (let d = maxDist; d >= 0; d -= step) {
      const tx = startX + dirX * d;
      const tz = startZ + dirZ * d;
      if (map.isWalkable(tx, tz)) {
        return { x: tx, z: tz, dist: d };
      }
    }
    return { x: startX, z: startZ, dist: 0 };
  }

  let lastX = startX;
  let lastZ = startZ;
  let lastD = 0;
  for (let d = step; d <= maxDist; d += step) {
    const tx = startX + dirX * d;
    const tz = startZ + dirZ * d;
    if (!map.isWalkable(tx, tz)) break;
    lastX = tx;
    lastZ = tz;
    lastD = d;
  }
  return { x: lastX, z: lastZ, dist: lastD };
}

export class Fnv1aHasher {
  private h = 2166136261;

  public pushInt(v: number): void {
    this.h ^= v | 0;
    this.h = Math.imul(this.h, 16777619);
  }

  public pushFloat(v: number, scale = 1000): void {
    this.pushInt(Math.round(v * scale));
  }

  public digest(): number {
    return this.h >>> 0;
  }
}
