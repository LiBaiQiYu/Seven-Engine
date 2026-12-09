/**
 * Generational Entity IDs packed into 31-bit positive SMIs (20-bit index + 11-bit generation).
 * Zero heap allocations per entity and O(1) ABA-safe liveness checks (ADR-0012).
 */

declare const ENTITY_ID_BRAND: unique symbol;

export type EntityId = number & { readonly [ENTITY_ID_BRAND]?: true };

export const ENTITY_INDEX_BITS = 20;
export const ENTITY_INDEX_MASK = (1 << ENTITY_INDEX_BITS) - 1; // 1,048,575 max concurrent entities
export const ENTITY_GEN_MASK = 0x7ff; // 11-bit generation (0..2047)
export const INVALID_ENTITY = -1 as EntityId;

export function makeEntityId(index: number, generation: number): EntityId {
  return (((generation & ENTITY_GEN_MASK) << ENTITY_INDEX_BITS) |
    (index & ENTITY_INDEX_MASK)) as EntityId;
}

export function entityIndex(entity: EntityId): number {
  return (entity as number) & ENTITY_INDEX_MASK;
}

export function entityGeneration(entity: EntityId): number {
  return ((entity as number) >>> ENTITY_INDEX_BITS) & ENTITY_GEN_MASK;
}

/**
 * O(1) generational entity slot allocator with LIFO free-list reuse.
 */
export class EntityAllocator {
  private generations: Uint16Array;
  private alive: Uint8Array;
  private readonly freeList: number[] = [];
  private highWater = 0;
  private _activeCount = 0;

  public constructor(initialCapacity: number = 256) {
    const cap = Math.max(32, initialCapacity);
    this.generations = new Uint16Array(cap);
    this.alive = new Uint8Array(cap);
  }

  public get activeCount(): number {
    return this._activeCount;
  }

  public get capacity(): number {
    return this.generations.length;
  }

  public allocate(): EntityId {
    let idx: number;
    if (this.freeList.length > 0) {
      idx = this.freeList.pop() ?? this.highWater++;
    } else {
      idx = this.highWater++;
      this.ensureCapacity(idx + 1);
    }
    this.alive[idx] = 1;
    this._activeCount++;
    return makeEntityId(idx, this.generations[idx] ?? 0);
  }

  public free(entity: EntityId): boolean {
    if (!this.isAlive(entity)) return false;
    const idx = entityIndex(entity);
    this.alive[idx] = 0;
    this.generations[idx] = ((this.generations[idx] ?? 0) + 1) & ENTITY_GEN_MASK;
    this.freeList.push(idx);
    this._activeCount--;
    return true;
  }

  public isAlive(entity: EntityId): boolean {
    if ((entity as number) < 0) return false;
    const idx = entityIndex(entity);
    if (idx >= this.highWater) return false;
    return this.alive[idx] === 1 && this.generations[idx] === entityGeneration(entity);
  }

  public collectAlive(out: EntityId[]): EntityId[] {
    out.length = 0;
    for (let idx = 0; idx < this.highWater; idx++) {
      if (this.alive[idx] === 1) {
        out.push(makeEntityId(idx, this.generations[idx] ?? 0));
      }
    }
    return out;
  }

  /** Restore exact entity IDs (index + generation) during deterministic snapshot deserialization. */
  public restoreAliveEntities(entities: readonly EntityId[]): void {
    this.clear();
    let maxIdx = -1;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e === undefined || (e as number) < 0) continue;
      const idx = entityIndex(e);
      if (idx > maxIdx) maxIdx = idx;
    }
    this.highWater = maxIdx + 1;
    this.ensureCapacity(this.highWater);

    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e === undefined || (e as number) < 0) continue;
      const idx = entityIndex(e);
      this.generations[idx] = entityGeneration(e);
      this.alive[idx] = 1;
      this._activeCount++;
    }
    for (let idx = 0; idx < this.highWater; idx++) {
      if (this.alive[idx] === 0) {
        this.freeList.push(idx);
      }
    }
  }

  public clear(): void {
    this.generations.fill(0);
    this.alive.fill(0);
    this.freeList.length = 0;
    this.highWater = 0;
    this._activeCount = 0;
  }

  private ensureCapacity(required: number): void {
    if (required <= this.generations.length) return;
    let next = this.generations.length * 2;
    while (next < required) next *= 2;
    const nextGen = new Uint16Array(next);
    nextGen.set(this.generations);
    this.generations = nextGen;

    const nextAlive = new Uint8Array(next);
    nextAlive.set(this.alive);
    this.alive = nextAlive;
  }
}
