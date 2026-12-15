import type { BroadPhasePair, IBroadPhase } from './contracts';
import type { RigidBody } from './rigid-body';
import { SpatialHashGrid, cellVisits, exceedsBudget, laterCell } from './spatial-hash-grid';

export function canCollide(a: RigidBody, b: RigidBody): boolean {
  if (a.type === 'static' && b.type === 'static') return false;
  const hasTrigger = a.isTrigger || b.isTrigger;
  if (!a.isDynamic && !b.isDynamic && !hasTrigger) return false;
  if (!hasTrigger) {
    if (a.sleeping && b.sleeping) return false;
    if (a.sleeping && !b.isDynamic) return false;
    if (b.sleeping && !a.isDynamic) return false;
  }
  if ((a.collisionGroup & b.collisionMask) === 0 || (b.collisionGroup & a.collisionMask) === 0) {
    return false;
  }
  return true;
}

function isGlobalSurface(body: RigidBody): boolean {
  return body.shape.kind === 'plane' || body.shape.kind === 'heightfield';
}

function pushPair(outPairs: BroadPhasePair[], count: number, a: RigidBody, b: RigidBody): number {
  const existing = outPairs[count];
  if (existing) {
    existing.bodyA = a;
    existing.bodyB = b;
  } else {
    outPairs.push({ bodyA: a, bodyB: b });
  }
  return count + 1;
}

/**
 * 1D X-axis Sweep-and-Prune (SAP) BroadPhase (default high-performance choice for general 3D scenes).
 * Reuses internal arrays and `outPairs` slots for zero steady-state allocations.
 */
export class SweepAndPruneBroadPhase implements IBroadPhase {
  public readonly name = 'sweep-and-prune';

  private readonly sorted: RigidBody[] = [];
  private readonly planes: RigidBody[] = [];

  public computePairs(bodies: readonly RigidBody[], outPairs: BroadPhasePair[]): number {
    this.sorted.length = 0;
    this.planes.length = 0;

    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b) continue;
      if (isGlobalSurface(b)) {
        this.planes.push(b);
      } else {
        this.sorted.push(b);
      }
    }

    // Insertion sort excels on frame-coherent physics scenes (near O(n) in steady motion)
    for (let i = 1; i < this.sorted.length; i++) {
      const key = this.sorted[i];
      if (!key) continue;
      const keyMinX = key.worldAABB.min.x;
      let j = i - 1;
      while (j >= 0) {
        const prev = this.sorted[j];
        if (!prev || prev.worldAABB.min.x <= keyMinX) break;
        this.sorted[j + 1] = prev;
        j--;
      }
      this.sorted[j + 1] = key;
    }

    let pairCount = 0;

    // Pair every finite body with infinite planes and terrain heightfields
    for (let p = 0; p < this.planes.length; p++) {
      const ground = this.planes[p];
      if (!ground) continue;
      const isHf = ground.shape.kind === 'heightfield';
      for (let i = 0; i < this.sorted.length; i++) {
        const body = this.sorted[i];
        if (
          body &&
          canCollide(body, ground) &&
          (!isHf || body.worldAABB.intersectsAABB(ground.worldAABB))
        ) {
          pairCount = pushPair(outPairs, pairCount, body, ground);
        }
      }
    }

    // Sweep X-axis intervals and verify full 3D AABB overlap
    for (let i = 0; i < this.sorted.length; i++) {
      const a = this.sorted[i];
      if (!a) continue;
      const aMaxX = a.worldAABB.max.x;
      for (let j = i + 1; j < this.sorted.length; j++) {
        const b = this.sorted[j];
        if (!b) continue;
        if (b.worldAABB.min.x > aMaxX) {
          break;
        }
        if (
          canCollide(a, b) &&
          a.worldAABB.max.y >= b.worldAABB.min.y &&
          a.worldAABB.min.y <= b.worldAABB.max.y &&
          a.worldAABB.max.z >= b.worldAABB.min.z &&
          a.worldAABB.min.z <= b.worldAABB.max.z
        ) {
          pairCount = pushPair(outPairs, pairCount, a, b);
        }
      }
    }

    return pairCount;
  }
}

/**
 * Uniform 3D Spatial Hash Grid BroadPhase — interchangeable with SAP via `IBroadPhase`
 * (excels for large uniformly distributed dynamic swarms).
 */
export class SpatialHashBroadPhase implements IBroadPhase {
  public readonly name = 'spatial-hash';

  private readonly invCellSize: number;
  private grid: SpatialHashGrid | undefined;

  public constructor(cellSize: number = 4) {
    this.invCellSize = 1 / Math.max(0.25, cellSize);
  }

  /** Retained typed-array payload, excluding caller-owned pair slots. */
  public get capacityBytes(): number {
    return this.grid?.bytes ?? 0;
  }

  public release(): void {
    this.grid = undefined;
  }

  public computePairs(bodies: readonly RigidBody[], outPairs: BroadPhasePair[]): number {
    let visits = 0;
    let count = 0;
    const inv = this.invCellSize;
    for (let i = 0; i < bodies.length; i++) {
      const ground = bodies[i];
      if (!ground) continue;
      if (!isGlobalSurface(ground)) {
        visits += cellVisits(ground, inv);
        continue;
      }
      for (let j = 0; j < bodies.length; j++) {
        const body = bodies[j];
        if (
          body &&
          !isGlobalSurface(body) &&
          canCollide(body, ground) &&
          (ground.shape.kind !== 'heightfield' || body.worldAABB.intersectsAABB(ground.worldAABB))
        ) {
          count = pushPair(outPairs, count, body, ground);
        }
      }
    }
    if (!visits) return count;
    if (exceedsBudget(visits)) return this.direct(bodies, outPairs, count);
    const grid = (this.grid =
      this.grid?.prepare(visits, bodies.length) ?? new SpatialHashGrid(visits, bodies.length));
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (!body || isGlobalSurface(body)) continue;
      const { min, max } = body.worldAABB;
      const x0 = Math.floor(min.x * inv),
        y0 = Math.floor(min.y * inv),
        z0 = Math.floor(min.z * inv);
      const x1 = Math.floor(max.x * inv),
        y1 = Math.floor(max.y * inv),
        z1 = Math.floor(max.z * inv);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          for (let z = z0; z <= z1; z++) {
            let link = grid.append(x, y, z, i);
            while (link) {
              const j = grid.candidate(link, x, y, z, i);
              link = grid.following(link);
              if (j < 0) continue;
              const other = bodies[j];
              if (
                other &&
                canCollide(body, other) &&
                body.worldAABB.intersectsAABB(other.worldAABB)
              ) {
                count = pushPair(outPairs, count, body, other);
              }
            }
          }
        }
      }
    }
    return count;
  }

  private direct(bodies: readonly RigidBody[], out: BroadPhasePair[], count: number): number {
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (!body || isGlobalSurface(body)) continue;
      const start = count;
      for (let j = 0; j < i; j++) {
        const other = bodies[j];
        if (
          !other ||
          isGlobalSurface(other) ||
          !canCollide(body, other) ||
          !body.worldAABB.intersectsAABB(other.worldAABB)
        )
          continue;
        count = pushPair(out, count, body, other);
        let k = count - 1;
        const pair = out[k];
        if (!pair) continue;
        while (k > start) {
          const prev = out[k - 1];
          if (!prev || !laterCell(body, prev.bodyB, other, this.invCellSize)) break;
          out[k--] = prev;
        }
        out[k] = pair;
      }
    }
    return count;
  }
}
