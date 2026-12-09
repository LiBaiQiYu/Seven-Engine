import { type EntityId, entityIndex } from './entity';

/**
 * Strongly-typed ECS Component definitions and O(1) Sparse-Set `ComponentStore<T>` (ADR-0012).
 */

declare const COMPONENT_DEF_BRAND: unique symbol;

export interface ComponentDefOptions<T> {
  /** Optional custom JSON-safe serializer (defaults to identity/structured clone when omitted). */
  readonly serialize?: ((value: T) => unknown) | undefined;
  readonly deserialize?: ((raw: unknown) => T) | undefined;
  /** Set `false` to exclude transient runtime handles from `EcsWorld.serialize()`. Default `true`. */
  readonly serializable?: boolean | undefined;
}

export interface ComponentDefRef {
  readonly name: string;
  readonly serializable: boolean;
}

export interface ComponentDef<T> extends ComponentDefRef {
  readonly serialize?: ((value: T) => unknown) | undefined;
  readonly deserialize?: ((raw: unknown) => T) | undefined;
  readonly [COMPONENT_DEF_BRAND]?: T;
}

/** Define a strongly-typed component token usable across isolated `EcsWorld` instances. */
export function defineComponent<T>(
  name: string,
  options: ComponentDefOptions<T> = {},
): ComponentDef<T> {
  return Object.freeze({
    name,
    serializable: options.serializable ?? true,
    serialize: options.serialize,
    deserialize: options.deserialize,
  });
}

/**
 * Cache-friendly Sparse-Set storage for one component type:
 * - O(1) `has`, `get`, `set`, and swap-and-pop `remove`
 * - Tight contiguous dense arrays (`denseEntities`, `denseValues`) with zero iteration holes
 */
export class ComponentStore<T> {
  public readonly def: ComponentDef<T>;

  private sparse: Int32Array;
  private readonly denseEntities: EntityId[] = [];
  private readonly denseValues: T[] = [];

  public constructor(def: ComponentDef<T>, initialSparseCapacity: number = 256) {
    this.def = def;
    this.sparse = new Int32Array(Math.max(32, initialSparseCapacity));
    this.sparse.fill(-1);
  }

  public get size(): number {
    return this.denseEntities.length;
  }

  public has(entity: EntityId): boolean {
    const idx = entityIndex(entity);
    if (idx >= this.sparse.length) return false;
    const denseIdx = this.sparse[idx] ?? -1;
    return denseIdx !== -1 && this.denseEntities[denseIdx] === entity;
  }

  public get(entity: EntityId): T | undefined {
    const idx = entityIndex(entity);
    if (idx >= this.sparse.length) return undefined;
    const denseIdx = this.sparse[idx] ?? -1;
    if (denseIdx === -1 || this.denseEntities[denseIdx] !== entity) return undefined;
    return this.denseValues[denseIdx];
  }

  public set(entity: EntityId, value: T): void {
    const idx = entityIndex(entity);
    this.ensureSparseCapacity(idx + 1);
    const existing = this.sparse[idx] ?? -1;
    if (existing !== -1 && this.denseEntities[existing] === entity) {
      this.denseValues[existing] = value;
      return;
    }
    const denseIdx = this.denseEntities.length;
    this.sparse[idx] = denseIdx;
    this.denseEntities.push(entity);
    this.denseValues.push(value);
  }

  public remove(entity: EntityId): boolean {
    const idx = entityIndex(entity);
    if (idx >= this.sparse.length) return false;
    const denseIdx = this.sparse[idx] ?? -1;
    if (denseIdx === -1 || this.denseEntities[denseIdx] !== entity) return false;

    const lastIdx = this.denseEntities.length - 1;
    if (denseIdx !== lastIdx) {
      const movedEntity = this.denseEntities[lastIdx];
      const movedValue = this.denseValues[lastIdx];
      if (movedEntity !== undefined && movedValue !== undefined) {
        this.denseEntities[denseIdx] = movedEntity;
        this.denseValues[denseIdx] = movedValue;
        this.sparse[entityIndex(movedEntity)] = denseIdx;
      }
    }
    this.denseEntities.pop();
    this.denseValues.pop();
    this.sparse[idx] = -1;
    return true;
  }

  public getEntityAt(denseIndex: number): EntityId | undefined {
    return this.denseEntities[denseIndex];
  }

  public getValueAt(denseIndex: number): T | undefined {
    return this.denseValues[denseIndex];
  }

  public clear(): void {
    this.sparse.fill(-1);
    this.denseEntities.length = 0;
    this.denseValues.length = 0;
  }

  private ensureSparseCapacity(required: number): void {
    if (required <= this.sparse.length) return;
    let nextCap = this.sparse.length * 2;
    while (nextCap < required) nextCap *= 2;
    const next = new Int32Array(nextCap);
    next.fill(-1);
    next.set(this.sparse);
    this.sparse = next;
  }
}
