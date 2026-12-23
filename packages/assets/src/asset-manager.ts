import { ManagedResource } from '@ure/core';
import { parseGlb } from './glb-parser';
import { type Ktx2Container, parseKtx2 } from './ktx2-parser';
import {
  type AssetFetcher,
  type AssetKind,
  type AssetLoadProgress,
  DefaultAssetFetcher,
  type GltfAsset,
} from './types';
import { AsyncAssetParser, type AssetWorkerParseOptions } from './worker-parser';

interface CacheEntry<T = unknown> {
  readonly resource: ManagedResource;
  readonly data: T;
  readonly estimatedBytes: number;
  readonly dependencies: Set<string>;
}

export interface AssetPreloadTask {
  readonly id: string;
  readonly kind: AssetKind;
  readonly loader: () => Promise<unknown>;
}

export interface AssetManagerStats {
  readonly cachedCount: number;
  readonly inFlightCount: number;
  readonly totalRefCount: number;
  readonly estimatedBytes: number;
}

function estimateAssetBytes(data: unknown): number {
  if (data === null || data === undefined) return 0;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  if (typeof data === 'string') return data.length * 2;
  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (typeof obj['totalBytes'] === 'number') return obj['totalBytes'];
    if (obj['data'] && ArrayBuffer.isView(obj['data'])) return obj['data'].byteLength;
    if (Array.isArray(obj['meshes'])) {
      let bytes = 0;
      for (const m of obj['meshes'] as {
        primitives?: { vertices?: { data?: Float32Array }; indices?: ArrayBufferView }[];
      }[]) {
        for (const p of m.primitives ?? []) {
          bytes += p.vertices?.data?.byteLength ?? 0;
          bytes += p.indices?.byteLength ?? 0;
        }
      }
      if (Array.isArray(obj['images'])) {
        for (const img of obj['images'] as { data?: Uint8Array }[]) {
          bytes += img.data?.byteLength ?? 0;
        }
      }
      return bytes;
    }
  }
  return 256;
}

/**
 * Runtime asset loader with concurrent request deduplication, reference-counted caching,
 * dependency tracking, KTX2/GLB loading, preloading progress, and memory estimation (URE-TD-001 §15).
 */
export class AssetManager {
  private readonly fetcher: AssetFetcher;
  private readonly parser: AsyncAssetParser | null;
  private ownedParser: AsyncAssetParser | null = null;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  public constructor(fetcher: AssetFetcher = new DefaultAssetFetcher(), parser?: AsyncAssetParser) {
    this.fetcher = fetcher;
    this.parser = parser ?? null;
  }

  private getParser(): AsyncAssetParser {
    if (this.parser) return this.parser;
    this.ownedParser ??= new AsyncAssetParser();
    return this.ownedParser;
  }

  public has(id: string): boolean {
    return this.cache.has(id);
  }

  public get<T>(id: string): T | undefined {
    return this.cache.get(id)?.data as T | undefined;
  }

  public getRefCount(id: string): number {
    return this.cache.get(id)?.resource.refCount ?? 0;
  }

  public getDependencies(id: string): readonly string[] {
    const entry = this.cache.get(id);
    return entry ? [...entry.dependencies] : [];
  }

  /**
   * Declare that cached `parentId` depends on cached `dependencyId`.
   * Retains `dependencyId` automatically so it can never be unloaded while `parentId` is alive.
   */
  public registerDependency(parentId: string, dependencyId: string): boolean {
    if (parentId === dependencyId) return false;
    const parent = this.cache.get(parentId);
    const dep = this.cache.get(dependencyId);
    if (!parent || !dep) return false;
    if (parent.dependencies.has(dependencyId)) return true;
    parent.dependencies.add(dependencyId);
    dep.resource.retain();
    return true;
  }

  public retain(id: string): number {
    const entry = this.cache.get(id);
    if (!entry) return 0;
    return entry.resource.retain();
  }

  public release(id: string): number {
    const entry = this.cache.get(id);
    if (!entry) return 0;
    return entry.resource.release();
  }

  public register<T>(id: string, kind: AssetKind, data: T, onDispose?: () => void): T {
    const existing = this.cache.get(id);
    if (existing) {
      existing.resource.retain();
      return existing.data as T;
    }
    const resource = new ManagedResource(id, kind, onDispose);
    resource.retain();
    this.cache.set(id, {
      resource,
      data,
      estimatedBytes: estimateAssetBytes(data),
      dependencies: new Set(),
    });
    return data;
  }

  public async load<T>(
    id: string,
    kind: AssetKind,
    loader: () => Promise<T>,
    onDispose?: () => void,
  ): Promise<T> {
    const cached = this.cache.get(id);
    if (cached) {
      cached.resource.retain();
      return cached.data as T;
    }

    const pending = this.inFlight.get(id);
    if (pending) {
      const value = (await pending) as T;
      this.retain(id);
      return value;
    }

    const promise = (async () => {
      try {
        const data = await loader();
        const resource = new ManagedResource(id, kind, onDispose);
        resource.retain();
        this.cache.set(id, {
          resource,
          data,
          estimatedBytes: estimateAssetBytes(data),
          dependencies: new Set(),
        });
        return data;
      } finally {
        this.inFlight.delete(id);
      }
    })();

    this.inFlight.set(id, promise);
    return promise;
  }

  public loadGlb(
    url: string,
    onProgress?: (progress: AssetLoadProgress) => void,
  ): Promise<GltfAsset> {
    return this.load(url, 'gltf', async () => {
      onProgress?.({ id: url, loadedBytes: 0, totalBytes: 0, ratio: 0 });
      const buffer = await this.fetcher.fetchArrayBuffer(url);
      onProgress?.({
        id: url,
        loadedBytes: buffer.byteLength,
        totalBytes: buffer.byteLength,
        ratio: 1,
      });
      return parseGlb(buffer, url);
    });
  }

  /** Fetch and parse a GLB asset via `AsyncAssetParser` (background pool or inline fallback, ADR-0119). */
  public loadGlbAsync(url: string, options?: AssetWorkerParseOptions): Promise<GltfAsset> {
    return this.load(url, 'gltf', async () => {
      if (options?.signal?.aborted) {
        const err = new Error(`Asset load aborted for "${url}".`);
        err.name = 'AbortError';
        throw err;
      }
      options?.onProgress?.({ id: url, loadedBytes: 0, totalBytes: 0, ratio: 0 });
      const buffer = await this.fetcher.fetchArrayBuffer(url);
      if (options?.signal?.aborted) {
        const err = new Error(`Asset load aborted for "${url}".`);
        err.name = 'AbortError';
        throw err;
      }
      options?.onProgress?.({
        id: url,
        loadedBytes: buffer.byteLength,
        totalBytes: buffer.byteLength,
        ratio: 0.5,
      });
      return this.getParser().parseGlbAsync(buffer, url, {
        signal: options?.signal,
        transferInput: options?.transferInput ?? true,
        onProgress: (p) =>
          options?.onProgress?.({
            id: url,
            loadedBytes: p.loadedBytes,
            totalBytes: p.totalBytes,
            ratio: 0.5 + p.ratio * 0.5,
          }),
      });
    });
  }

  /** Fetch and parse a KTX2 container via `AsyncAssetParser` (ADR-0119). */
  public loadKtx2Async(url: string, options?: AssetWorkerParseOptions): Promise<Ktx2Container> {
    return this.load(url, 'ktx2', async () => {
      if (options?.signal?.aborted) {
        const err = new Error(`Asset load aborted for "${url}".`);
        err.name = 'AbortError';
        throw err;
      }
      options?.onProgress?.({ id: url, loadedBytes: 0, totalBytes: 0, ratio: 0 });
      const buffer = await this.fetcher.fetchArrayBuffer(url);
      if (options?.signal?.aborted) {
        const err = new Error(`Asset load aborted for "${url}".`);
        err.name = 'AbortError';
        throw err;
      }
      options?.onProgress?.({
        id: url,
        loadedBytes: buffer.byteLength,
        totalBytes: buffer.byteLength,
        ratio: 0.5,
      });
      return this.getParser().parseKtx2Async(buffer, url, {
        signal: options?.signal,
        transferInput: options?.transferInput ?? true,
        onProgress: (p) =>
          options?.onProgress?.({
            id: url,
            loadedBytes: p.loadedBytes,
            totalBytes: p.totalBytes,
            ratio: 0.5 + p.ratio * 0.5,
          }),
      });
    });
  }

  public loadGlbFromBuffer(id: string, buffer: ArrayBuffer): GltfAsset {
    const existing = this.cache.get(id);
    if (existing) {
      existing.resource.retain();
      return existing.data as GltfAsset;
    }
    return this.register(id, 'gltf', parseGlb(buffer, id));
  }

  public loadKtx2(
    url: string,
    onProgress?: (progress: AssetLoadProgress) => void,
  ): Promise<Ktx2Container> {
    return this.load(url, 'ktx2', async () => {
      onProgress?.({ id: url, loadedBytes: 0, totalBytes: 0, ratio: 0 });
      const buffer = await this.fetcher.fetchArrayBuffer(url);
      onProgress?.({
        id: url,
        loadedBytes: buffer.byteLength,
        totalBytes: buffer.byteLength,
        ratio: 1,
      });
      return parseKtx2(buffer, url);
    });
  }

  public loadKtx2FromBuffer(id: string, buffer: ArrayBuffer): Ktx2Container {
    const existing = this.cache.get(id);
    if (existing) {
      existing.resource.retain();
      return existing.data as Ktx2Container;
    }
    return this.register(id, 'ktx2', parseKtx2(buffer, id));
  }

  /** Preload a batch of assets concurrently with aggregate progress reporting. */
  public async preload(
    tasks: readonly AssetPreloadTask[],
    onProgress?: (completed: number, total: number, ratio: number) => void,
  ): Promise<void> {
    const total = tasks.length;
    if (total === 0) {
      onProgress?.(0, 0, 1);
      return;
    }
    let completed = 0;
    onProgress?.(0, total, 0);
    await Promise.all(
      tasks.map(async (task) => {
        await this.load(task.id, task.kind, task.loader);
        completed++;
        onProgress?.(completed, total, completed / total);
      }),
    );
  }

  /** Iteratively unload all cached assets whose `refCount === 0`, cascading dependency releases. */
  public unloadUnused(): number {
    let totalRemoved = 0;
    let passRemoved = 0;
    do {
      passRemoved = 0;
      for (const [id, entry] of [...this.cache.entries()]) {
        if (entry.resource.refCount === 0) {
          for (const depId of entry.dependencies) {
            this.release(depId);
          }
          entry.dependencies.clear();
          entry.resource.dispose();
          this.cache.delete(id);
          passRemoved++;
          totalRemoved++;
        }
      }
    } while (passRemoved > 0);
    return totalRemoved;
  }

  public clear(): void {
    for (const entry of this.cache.values()) {
      entry.dependencies.clear();
      entry.resource.dispose(true);
    }
    this.cache.clear();
    this.inFlight.clear();
    this.ownedParser?.dispose();
    this.ownedParser = null;
  }

  public getStats(): AssetManagerStats {
    let totalRefCount = 0;
    let estimatedBytes = 0;
    for (const entry of this.cache.values()) {
      totalRefCount += entry.resource.refCount;
      estimatedBytes += entry.estimatedBytes;
    }
    return {
      cachedCount: this.cache.size,
      inFlightCount: this.inFlight.size,
      totalRefCount,
      estimatedBytes,
    };
  }
}
