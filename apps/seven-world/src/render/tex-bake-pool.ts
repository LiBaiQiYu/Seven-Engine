import {
  executeTexBakeJob,
  type BakedGroundAtlasPayload,
  type BakedPbrBuffersPayload,
  type BakedTexPayload,
  type TexBakeJob,
  type TexBakeWorkerRequest,
  type TexBakeWorkerResponse,
} from './tex-bake.worker';
import type { TexCacheDb } from './tex-cache-db';

export type { BakedGroundAtlasPayload, BakedPbrBuffersPayload, BakedTexPayload, TexBakeJob };

export interface TexBakeBatchResult {
  readonly results: Map<string, BakedTexPayload>;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly workersUsed: number;
}

export function texJobCacheKey(job: TexBakeJob): string {
  switch (job.kind) {
    case 'ground-atlas':
      return `tex|ground-atlas|dual|${job.size}`;
    case 'cliff':
      return `tex|cliff|${job.style}|${job.size}`;
    case 'leaf':
      return `tex|leaf|${job.style}|${job.size}`;
    case 'dire-leaf':
      return `tex|dire-leaf|${job.style}|${job.size}`;
    case 'core-pbr':
      return `tex|core-pbr|${job.preset}|${job.size}`;
  }
}

function isValidCachedPayload(job: TexBakeJob, raw: unknown): raw is BakedTexPayload {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== job.kind) return false;
  if (job.kind === 'ground-atlas') {
    return (
      typeof obj.width === 'number' &&
      typeof obj.height === 'number' &&
      obj.width === job.size * 4 &&
      obj.height === job.size * 2 &&
      obj.albedoData instanceof Uint8Array &&
      obj.nhData instanceof Uint8Array &&
      obj.albedoData.byteLength === obj.width * obj.height * 4 &&
      obj.nhData.byteLength === obj.width * obj.height * 4
    );
  }
  return (
    typeof obj.size === 'number' &&
    obj.size === job.size &&
    obj.albedoData instanceof Uint8Array &&
    obj.normalData instanceof Uint8Array &&
    obj.mrData instanceof Uint8Array &&
    obj.albedoData.byteLength === job.size * job.size * 4 &&
    obj.normalData.byteLength === job.size * job.size * 4 &&
    obj.mrData.byteLength === job.size * job.size * 4
  );
}

interface PendingJob {
  readonly resolve: (payload: BakedTexPayload) => void;
  readonly reject: (err: Error) => void;
}

/**
 * Parallel Web Worker procedural texture bake pool backed by IndexedDB caching.
 * Gracefully falls back to deterministic main-thread execution in Node/Vitest or when
 * Workers / IndexedDB are unavailable.
 */
export class TextureBakePool {
  private readonly workers: Worker[] = [];
  private readonly pending = new Map<number, PendingJob>();
  private nextReqId = 1;
  private nextWorkerIdx = 0;
  private workersDisabled = false;
  private disposed = false;

  public constructor(
    private readonly cacheDb: TexCacheDb | null = null,
    private readonly allowWorkers = true,
  ) {}

  private ensureWorkers(missCount: number): Worker[] {
    if (this.disposed || this.workersDisabled || !this.allowWorkers || missCount <= 0) return [];
    if (this.workers.length > 0) return this.workers;
    if (typeof Worker === 'undefined') return [];

    const hwCores =
      typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : 4;
    const targetCount = Math.min(missCount, Math.min(4, Math.max(2, hwCores - 1)));
    try {
      for (let i = 0; i < targetCount; i++) {
        const w = new Worker(new URL('./tex-bake.worker.ts', import.meta.url), {
          type: 'module',
        });
        w.addEventListener('message', (event: MessageEvent<TexBakeWorkerResponse>) => {
          const msg = event.data;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          if (msg.ok) entry.resolve(msg.payload);
          else entry.reject(new Error(msg.error));
        });
        w.addEventListener('error', (err) => {
          this.disableWorkersWithError(
            new Error(err.message || 'Procedural texture worker failed'),
          );
        });
        this.workers.push(w);
      }
    } catch {
      this.disableWorkersWithError(new Error('Failed to spawn texture bake worker pool'));
    }
    return this.workers;
  }

  private disableWorkersWithError(err: Error): void {
    this.workersDisabled = true;
    for (const w of this.workers) {
      try {
        w.terminate();
      } catch {
        // Ignore terminate errors.
      }
    }
    this.workers.length = 0;
    for (const [, entry] of this.pending) entry.reject(err);
    this.pending.clear();
  }

  private dispatchToWorker(workers: Worker[], job: TexBakeJob): Promise<BakedTexPayload> {
    const worker = workers[this.nextWorkerIdx % workers.length];
    this.nextWorkerIdx++;
    if (!worker) return Promise.reject(new Error('No worker available'));
    const id = this.nextReqId++;
    return new Promise<BakedTexPayload>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const req: TexBakeWorkerRequest = { id, job };
      try {
        worker.postMessage(req);
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async bakeAll(jobs: readonly TexBakeJob[]): Promise<TexBakeBatchResult> {
    const uniqueJobs = new Map<string, TexBakeJob>();
    for (const job of jobs) {
      const key = texJobCacheKey(job);
      if (!uniqueJobs.has(key)) uniqueJobs.set(key, job);
    }

    const results = new Map<string, BakedTexPayload>();
    const misses: { readonly key: string; readonly job: TexBakeJob }[] = [];

    const cacheDb = this.cacheDb;
    if (cacheDb?.isOpen()) {
      const entries = Array.from(uniqueJobs.entries());
      const cached = await Promise.all(entries.map(([key]) => cacheDb.get<unknown>(key)));
      for (let i = 0; i < entries.length; i++) {
        const pair = entries[i];
        if (!pair) continue;
        const [key, job] = pair;
        const hit = cached[i];
        if (isValidCachedPayload(job, hit)) {
          results.set(key, hit);
        } else {
          misses.push({ key, job });
        }
      }
    } else {
      for (const [key, job] of uniqueJobs) {
        misses.push({ key, job });
      }
    }

    const cacheHits = results.size;
    const cacheMisses = misses.length;
    const workers = this.ensureWorkers(cacheMisses);
    const persistTasks: Promise<void>[] = [];

    if (workers.length > 0) {
      await Promise.all(
        misses.map(async ({ key, job }) => {
          let payload: BakedTexPayload;
          try {
            payload = await this.dispatchToWorker(workers, job);
          } catch {
            // Safe deterministic fallback if a worker fails mid-boot.
            payload = executeTexBakeJob(job);
          }
          results.set(key, payload);
          if (this.cacheDb?.isOpen()) {
            persistTasks.push(this.cacheDb.put(key, payload));
          }
        }),
      );
    } else {
      for (const { key, job } of misses) {
        const payload = executeTexBakeJob(job);
        results.set(key, payload);
        if (this.cacheDb?.isOpen()) {
          persistTasks.push(this.cacheDb.put(key, payload));
        }
      }
    }

    if (persistTasks.length > 0) {
      await Promise.allSettled(persistTasks);
    }

    return {
      results,
      cacheHits,
      cacheMisses,
      workersUsed: workers.length,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const w of this.workers) {
      try {
        w.terminate();
      } catch {
        // Ignore terminate errors.
      }
    }
    this.workers.length = 0;
    this.pending.clear();
  }
}
