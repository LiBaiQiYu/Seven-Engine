import type { BroadPhasePair, IBroadPhase } from './contracts';
import type { RigidBody } from './rigid-body';

function canCollide(a: RigidBody, b: RigidBody): boolean {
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
  private readonly cells = new Map<string, number[]>();
  private readonly seenPairs = new Set<number>();

  public constructor(cellSize: number = 4) {
    this.invCellSize = 1 / Math.max(0.25, cellSize);
  }

  public computePairs(bodies: readonly RigidBody[], outPairs: BroadPhasePair[]): number {
    this.cells.clear();
    this.seenPairs.clear();

    const planes: RigidBody[] = [];
    const finite: RigidBody[] = [];

    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b) continue;
      if (isGlobalSurface(b)) {
        planes.push(b);
      } else {
        finite.push(b);
      }
    }

    let pairCount = 0;
    for (const ground of planes) {
      const isHf = ground.shape.kind === 'heightfield';
      for (const body of finite) {
        if (
          canCollide(body, ground) &&
          (!isHf || body.worldAABB.intersectsAABB(ground.worldAABB))
        ) {
          pairCount = pushPair(outPairs, pairCount, body, ground);
        }
      }
    }

    const count = finite.length;
    for (let idx = 0; idx < count; idx++) {
      const body = finite[idx];
      if (!body) continue;
      const box = body.worldAABB;
      const minX = Math.floor(box.min.x * this.invCellSize);
      const maxX = Math.floor(box.max.x * this.invCellSize);
      const minY = Math.floor(box.min.y * this.invCellSize);
      const maxY = Math.floor(box.max.y * this.invCellSize);
      const minZ = Math.floor(box.min.z * this.invCellSize);
      const maxZ = Math.floor(box.max.z * this.invCellSize);

      for (let gx = minX; gx <= maxX; gx++) {
        for (let gy = minY; gy <= maxY; gy++) {
          for (let gz = minZ; gz <= maxZ; gz++) {
            const key = `${gx},${gy},${gz}`;
            let bucket = this.cells.get(key);
            if (!bucket) {
              bucket = [];
              this.cells.set(key, bucket);
            }
            for (let k = 0; k < bucket.length; k++) {
              const otherIdx = bucket[k];
              if (otherIdx === undefined) continue;
              const lo = Math.min(idx, otherIdx);
              const hi = Math.max(idx, otherIdx);
              const pairKey = lo * count + hi;
              if (this.seenPairs.has(pairKey)) continue;
              this.seenPairs.add(pairKey);

              const other = finite[otherIdx];
              if (
                other &&
                canCollide(body, other) &&
                body.worldAABB.intersectsAABB(other.worldAABB)
              ) {
                pairCount = pushPair(outPairs, pairCount, body, other);
              }
            }
            bucket.push(idx);
          }
        }
      }
    }

    return pairCount;
  }
}
