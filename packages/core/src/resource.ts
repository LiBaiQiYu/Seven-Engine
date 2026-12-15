import { ResourceDisposedError, ResourceInUseError } from './errors';

/**
 * Resource lifecycle contracts and deterministic reverse-order disposal (URE-TD-001 §3.1, §15.3).
 */

export interface Disposable {
  readonly isDisposed: boolean;
  dispose(): void;
}

export type ResourceState = 'created' | 'active' | 'lost' | 'disposed';

/**
 * Reference-counted managed resource with explicit ownership, context-loss state tracking,
 * and protection against use-after-dispose or premature disposal while still referenced.
 */
export class ManagedResource implements Disposable {
  public readonly id: string;
  public readonly kind: string;

  private _state: ResourceState = 'active';
  private _refCount = 0;
  private readonly onDisposeCallback: (() => void) | undefined;

  public constructor(id: string, kind: string, onDispose?: () => void) {
    this.id = id;
    this.kind = kind;
    this.onDisposeCallback = onDispose;
  }

  public get state(): ResourceState {
    return this._state;
  }

  public get refCount(): number {
    return this._refCount;
  }

  public get isDisposed(): boolean {
    return this._state === 'disposed';
  }

  public assertUsable(): void {
    if (this._state === 'disposed') {
      throw new ResourceDisposedError(this.id);
    }
  }

  /** Increment active reference count. Throws if resource is already disposed. */
  public retain(): number {
    this.assertUsable();
    this._refCount++;
    return this._refCount;
  }

  /** Decrement active reference count (floored at 0). Returns remaining reference count. */
  public release(): number {
    if (this._refCount > 0) {
      this._refCount--;
    }
    return this._refCount;
  }

  /** Mark backing resource lost (e.g., WebGL context lost) pending rebuild. */
  public markLost(): void {
    if (this._state !== 'disposed') {
      this._state = 'lost';
    }
  }

  /** Mark backing resource restored after recovery. */
  public markRestored(): void {
    this.assertUsable();
    this._state = 'active';
  }

  /**
   * Dispose resource when `refCount === 0`, or force disposal during engine teardown.
   * Idempotent if already disposed.
   */
  public dispose(force: boolean = false): void {
    if (this._state === 'disposed') {
      return;
    }
    if (!force && this._refCount > 0) {
      throw new ResourceInUseError(this.id, this._refCount);
    }
    this._state = 'disposed';
    this._refCount = 0;
    this.onDisposeCallback?.();
  }
}

/**
 * Tracks engine-owned disposables and releases them in strict LIFO (reverse) order.
 */
export class DisposableRegistry {
  private readonly items: Disposable[] = [];
  private closed = false;

  /** Permanently end ownership before invoking cleanup callbacks. */
  public close(): unknown[] {
    if (this.closed) return [];
    this.closed = true;
    return this.disposeAll();
  }

  public register<T extends Disposable>(disposable: T): T {
    if (this.closed) throw new ResourceDisposedError('DisposableRegistry');
    this.items.push(disposable);
    return disposable;
  }

  public get size(): number {
    return this.items.length;
  }

  /** Dispose all registered items in reverse order, returning any collected errors. */
  public disposeAll(): unknown[] {
    const errors: unknown[] = [];
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (!item || item.isDisposed) continue;
      try {
        item.dispose();
      } catch (err: unknown) {
        errors.push(err);
      }
    }
    this.items.length = 0;
    return errors;
  }
}
