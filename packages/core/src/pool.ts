/**
 * Generic zero-GC object pool for hot-path allocations (physics contacts, ray hits,
 * render items, particle batches; ADR-0003).
 */

export interface ObjectPoolOptions<T> {
  readonly factory: () => T;
  readonly reset?: ((item: T) => void) | undefined;
  readonly initialSize?: number | undefined;
  readonly maxSize?: number | undefined;
}

export interface ObjectPoolStats {
  readonly active: number;
  readonly pooled: number;
  readonly peakActive: number;
  readonly createdTotal: number;
  readonly droppedTotal: number;
}

export class ObjectPool<T> {
  private readonly factory: () => T;
  private readonly reset: ((item: T) => void) | undefined;
  private readonly maxSize: number;
  private readonly freeList: T[] = [];

  private activeCount = 0;
  private peakActiveCount = 0;
  private createdCount = 0;
  private droppedCount = 0;

  public constructor(options: ObjectPoolOptions<T>) {
    this.factory = options.factory;
    this.reset = options.reset;
    this.maxSize = options.maxSize ?? Number.POSITIVE_INFINITY;
    const initial = options.initialSize ?? 0;
    if (initial > 0) {
      this.prewarm(initial);
    }
  }

  /** Pre-allocate instances up to `count` pooled items (capped by `maxSize`). */
  public prewarm(count: number): void {
    const target = Math.min(count, this.maxSize);
    while (this.freeList.length < target) {
      this.freeList.push(this.factory());
      this.createdCount++;
    }
  }

  /** Acquire a pooled instance or allocate one when the free list is empty. */
  public acquire(): T {
    let item = this.freeList.pop();
    if (item === undefined) {
      item = this.factory();
      this.createdCount++;
    }
    this.activeCount++;
    if (this.activeCount > this.peakActiveCount) {
      this.peakActiveCount = this.activeCount;
    }
    return item;
  }

  /** Reset and return an instance to the pool (drops if pool is already at `maxSize`). */
  public release(item: T): void {
    if (this.activeCount > 0) {
      this.activeCount--;
    }
    if (this.reset) {
      this.reset(item);
    }
    if (this.freeList.length < this.maxSize) {
      this.freeList.push(item);
    } else {
      this.droppedCount++;
    }
  }

  /** Release all idle cached items from the free list. */
  public clear(): void {
    this.freeList.length = 0;
  }

  public getStats(): ObjectPoolStats {
    return {
      active: this.activeCount,
      pooled: this.freeList.length,
      peakActive: this.peakActiveCount,
      createdTotal: this.createdCount,
      droppedTotal: this.droppedCount,
    };
  }
}
