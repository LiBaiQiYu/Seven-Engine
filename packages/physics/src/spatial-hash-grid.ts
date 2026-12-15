import type { RigidBody } from './rigid-body';

const MAX_VISITS = 1048576;

function capacity(n: number): number {
  let size = 16;
  while (size < n) size *= 2;
  return size;
}

/** Index-only FIFO chains. A hash collision is not a shared cell. */
export class SpatialHashGrid {
  private readonly heads: Int32Array;
  private readonly tails: Int32Array;
  private readonly next: Int32Array;
  private readonly indices: Int32Array;
  private readonly coordinates: Float64Array;
  private readonly seen: Int32Array;
  private used = 0;
  private mask: number;

  public constructor(visits: number, bodies: number) {
    const size = capacity(visits);
    this.mask = size - 1;
    this.heads = new Int32Array(size);
    this.tails = new Int32Array(size);
    this.next = new Int32Array(size);
    this.indices = new Int32Array(size);
    this.coordinates = new Float64Array(3 * size);
    this.seen = new Int32Array(capacity(bodies));
  }

  public get bytes(): number {
    return (
      this.heads.byteLength +
      this.tails.byteLength +
      this.next.byteLength +
      this.indices.byteLength +
      this.coordinates.byteLength +
      this.seen.byteLength
    );
  }

  public prepare(visits: number, bodies: number): SpatialHashGrid {
    if (visits > this.heads.length || bodies > this.seen.length) {
      return new SpatialHashGrid(
        Math.max(visits, this.heads.length),
        Math.max(bodies, this.seen.length),
      );
    }
    // A temporary peak must not make later small frames clear the entire high-water storage.
    this.mask = capacity(visits) - 1;
    this.heads.fill(0, 0, this.mask + 1);
    this.seen.fill(0, 0, bodies);
    this.used = 0;
    return this;
  }

  /** Links use one-based indices, so fresh zero-filled buffers are empty. */
  public append(x: number, y: number, z: number, body: number): number {
    const slot =
      (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & this.mask;
    const head = this.heads[slot] ?? 0;
    const node = this.used++;
    this.coordinates[node * 3] = x;
    this.coordinates[node * 3 + 1] = y;
    this.coordinates[node * 3 + 2] = z;
    this.indices[node] = body;
    this.next[node] = 0;
    if (head === 0) this.heads[slot] = node + 1;
    else this.next[this.tails[slot] ?? 0] = node + 1;
    this.tails[slot] = node;
    return head;
  }

  public following(link: number): number {
    return this.next[link - 1] ?? 0;
  }

  public candidate(link: number, x: number, y: number, z: number, body: number): number {
    const node = link - 1;
    const index = this.indices[node] ?? -1;
    if (index === body || this.seen[index] === body + 1) return -1;
    const at = node * 3;
    if (
      this.coordinates[at] !== x ||
      this.coordinates[at + 1] !== y ||
      this.coordinates[at + 2] !== z
    )
      return -1;
    this.seen[index] = body + 1;
    return index;
  }
}

export function cellVisits(body: RigidBody, inv: number): number {
  const { min, max } = body.worldAABB;
  const x = Math.floor(min.x * inv),
    y = Math.floor(min.y * inv),
    z = Math.floor(min.z * inv);
  const a = Math.floor(max.x * inv),
    b = Math.floor(max.y * inv),
    c = Math.floor(max.z * inv);
  if (
    !Number.isSafeInteger(x) ||
    !Number.isSafeInteger(y) ||
    !Number.isSafeInteger(z) ||
    !Number.isSafeInteger(a) ||
    !Number.isSafeInteger(b) ||
    !Number.isSafeInteger(c)
  )
    return Infinity;
  return (a - x + 1) * (b - y + 1) * (c - z + 1);
}
export function exceedsBudget(visits: number): boolean {
  return visits > MAX_VISITS;
}

/** Order two earlier bodies by first shared cell with current, stable on ties. */
export function laterCell(current: RigidBody, a: RigidBody, b: RigidBody, inv: number): boolean {
  const m = current.worldAABB.min,
    u = a.worldAABB.min,
    v = b.worldAABB.min;
  const dx = Math.floor(Math.max(m.x, u.x) * inv) - Math.floor(Math.max(m.x, v.x) * inv);
  if (dx !== 0) return dx > 0;
  const dy = Math.floor(Math.max(m.y, u.y) * inv) - Math.floor(Math.max(m.y, v.y) * inv);
  if (dy !== 0) return dy > 0;
  return Math.floor(Math.max(m.z, u.z) * inv) > Math.floor(Math.max(m.z, v.z) * inv);
}
