import { EngineError } from './errors';

/**
 * Platform-agnostic structured Worker compute pool with Transferable zero-copy support
 * and deterministic in-process fallback (URE-TD-001 §20.2, ADR-0011).
 */

export interface WorkerMessageEnvelope<TPayload = unknown> {
  readonly id: number;
  readonly type: string;
  readonly payload: TPayload;
}

export interface WorkerResultEnvelope<TResult = unknown> {
  readonly id: number;
  readonly ok: boolean;
  readonly result?: TResult | undefined;
  readonly error?: string | undefined;
}

/** Zero-copy transferable buffer handle (pure ES2022, structurally assignable to browser `Transferable`). */
export type WorkerTransferable = ArrayBuffer;

/** Minimal structural subset of standard Web Worker avoiding DOM type coupling in `@ure/core`. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: WorkerTransferable[]): void;
  addEventListener(
    type: 'message' | 'error',
    listener: (ev: { data?: unknown; message?: string }) => void,
  ): void;
  removeEventListener(
    type: 'message' | 'error',
    listener: (ev: { data?: unknown; message?: string }) => void,
  ): void;
  terminate(): void;
}

export interface WorkerTaskSubmission<TPayload = unknown> {
  readonly type: string;
  readonly payload: TPayload;
  readonly transferables?: readonly WorkerTransferable[] | undefined;
}

export interface IWorkerTransport {
  readonly transportId: string;
  readonly isMultiThreaded: boolean;
  execute<TPayload, TResult>(task: WorkerTaskSubmission<TPayload>): Promise<TResult>;
  dispose(): void;
}

export type InlineTaskHandler<TPayload = unknown, TResult = unknown> = (
  payload: TPayload,
) => TResult | Promise<TResult>;

/**
 * Deterministic single-thread fallback transport executing registered pure handlers inline.
 * Guarantees 100% deterministic execution in Node/Vitest and environments without Web Workers.
 */
export class InlineWorkerTransport implements IWorkerTransport {
  public readonly transportId = 'inline';
  public readonly isMultiThreaded = false;
  private readonly handlers = new Map<string, InlineTaskHandler>();
  private disposed = false;

  public registerHandler<TPayload, TResult>(
    type: string,
    handler: InlineTaskHandler<TPayload, TResult>,
  ): this {
    this.handlers.set(type, handler as InlineTaskHandler);
    return this;
  }

  public async execute<TPayload, TResult>(task: WorkerTaskSubmission<TPayload>): Promise<TResult> {
    if (this.disposed) {
      throw new EngineError('InlineWorkerTransport has been disposed.', {
        code: 'RESOURCE_DISPOSED',
      });
    }
    const handler = this.handlers.get(task.type);
    if (!handler) {
      throw new EngineError(`No worker handler registered for task type "${task.type}".`, {
        code: 'MODULE_SERVICE_ERROR',
      });
    }
    return (await handler(task.payload)) as TResult;
  }

  public dispose(): void {
    this.disposed = true;
    this.handlers.clear();
  }
}

/**
 * Real Web Worker transport wrapping a `WorkerLike` instance with request ID correlation
 * and zero-copy `Transferable` `ArrayBuffer` transfers.
 */
export class BrowserWorkerTransport implements IWorkerTransport {
  public readonly transportId: string;
  public readonly isMultiThreaded = true;

  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();
  private nextId = 1;
  private disposed = false;

  private readonly onMessage = (ev: { data?: unknown }): void => {
    const env = ev.data as WorkerResultEnvelope | undefined;
    if (!env || typeof env.id !== 'number') return;
    const entry = this.pending.get(env.id);
    if (!entry) return;
    this.pending.delete(env.id);
    if (env.ok) {
      entry.resolve(env.result);
    } else {
      entry.reject(
        new EngineError(env.error ?? 'Worker task failed.', { code: 'MODULE_SERVICE_ERROR' }),
      );
    }
  };

  private readonly onError = (ev: { message?: string }): void => {
    const err = new EngineError(ev.message ?? 'Unhandled Web Worker error.', {
      code: 'MODULE_SERVICE_ERROR',
    });
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
  };

  public constructor(
    private readonly worker: WorkerLike,
    id: string = 'web-worker',
  ) {
    this.transportId = id;
    this.worker.addEventListener('message', this.onMessage);
    this.worker.addEventListener('error', this.onError);
  }

  public execute<TPayload, TResult>(task: WorkerTaskSubmission<TPayload>): Promise<TResult> {
    if (this.disposed) {
      return Promise.reject(
        new EngineError('BrowserWorkerTransport has been disposed.', {
          code: 'RESOURCE_DISPOSED',
        }),
      );
    }
    const id = this.nextId++;
    return new Promise<TResult>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      const envelope: WorkerMessageEnvelope<TPayload> = {
        id,
        type: task.type,
        payload: task.payload,
      };
      if (task.transferables && task.transferables.length > 0) {
        this.worker.postMessage(envelope, [...task.transferables]);
      } else {
        this.worker.postMessage(envelope);
      }
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.removeEventListener('message', this.onMessage);
    this.worker.removeEventListener('error', this.onError);
    const err = new EngineError('Worker transport disposed before task completed.', {
      code: 'RESOURCE_DISPOSED',
    });
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
    this.worker.terminate();
  }
}

export interface WorkerPoolStats {
  readonly workerCount: number;
  readonly isMultiThreaded: boolean;
  readonly completedTasks: number;
  readonly failedTasks: number;
  readonly inFlightTasks: number;
}

/**
 * Round-robin background compute task dispatcher abstracting Web Worker pools vs inline fallback.
 */
export class WorkerComputePool {
  private readonly transports: readonly IWorkerTransport[];
  private cursor = 0;
  private completedTasks = 0;
  private failedTasks = 0;
  private inFlightTasks = 0;
  private disposed = false;

  public constructor(transports: readonly IWorkerTransport[]) {
    if (transports.length === 0) {
      throw new EngineError('WorkerComputePool requires at least one transport.', {
        code: 'CONFIGURATION_INVALID',
      });
    }
    this.transports = [...transports];
  }

  public getStats(): WorkerPoolStats {
    return {
      workerCount: this.transports.length,
      isMultiThreaded: this.transports.some((t) => t.isMultiThreaded),
      completedTasks: this.completedTasks,
      failedTasks: this.failedTasks,
      inFlightTasks: this.inFlightTasks,
    };
  }

  public async run<TPayload, TResult>(task: WorkerTaskSubmission<TPayload>): Promise<TResult> {
    if (this.disposed) {
      throw new EngineError('WorkerComputePool has been disposed.', { code: 'RESOURCE_DISPOSED' });
    }
    const transport = this.transports[this.cursor % this.transports.length];
    this.cursor = (this.cursor + 1) % this.transports.length;
    if (!transport) {
      throw new EngineError('No worker transport available.', { code: 'MODULE_SERVICE_ERROR' });
    }

    this.inFlightTasks++;
    try {
      const res = await transport.execute<TPayload, TResult>(task);
      this.completedTasks++;
      return res;
    } catch (err) {
      this.failedTasks++;
      throw err;
    } finally {
      this.inFlightTasks--;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const t of this.transports) t.dispose();
  }
}
