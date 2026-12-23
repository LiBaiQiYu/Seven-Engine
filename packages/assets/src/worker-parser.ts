import {
  InlineWorkerTransport,
  WorkerComputePool,
  type WorkerMessageEnvelope,
  type WorkerPoolStats,
  type WorkerResultEnvelope,
  type WorkerTransferable,
} from '@ure/core';
import { parseGlb } from './glb-parser';
import { type Ktx2Container, parseKtx2 } from './ktx2-parser';
import type { AssetLoadProgress, GltfAsset } from './types';

/** Task names shared between main-thread `AsyncAssetParser` and background task handlers (ADR-0119). */
export const ASSET_WORKER_TASKS = Object.freeze({
  PARSE_GLB: 'ure.assets.parseGlb',
  PARSE_KTX2: 'ure.assets.parseKtx2',
});

/** Structural abort signal compatible with standard `AbortSignal` without requiring DOM lib types. */
export interface AssetAbortSignal {
  readonly aborted: boolean;
}

export interface AssetParsePayload {
  readonly id: string;
  readonly buffer: ArrayBuffer;
}

export interface AssetWorkerParseOptions {
  readonly signal?: AssetAbortSignal | undefined;
  /** Transfer input `ArrayBuffer` ownership when posting to a multi-threaded transport (default `false`). */
  readonly transferInput?: boolean | undefined;
  readonly onProgress?: ((progress: AssetLoadProgress) => void) | undefined;
}

export interface AssetWorkerDispatchResult {
  readonly envelope: WorkerResultEnvelope;
  readonly transferables: WorkerTransferable[];
}

function createAbortError(id: string): Error {
  const err = new Error(`Asset parsing aborted for "${id}".`);
  err.name = 'AbortError';
  return err;
}

function addTransferable(
  set: Set<ArrayBuffer>,
  out: WorkerTransferable[],
  view: ArrayBufferView | ArrayBuffer | null | undefined,
): void {
  if (!view) return;
  const buf = view instanceof ArrayBuffer ? view : view.buffer;
  if (!(buf instanceof ArrayBuffer) || buf.byteLength === 0 || set.has(buf)) return;
  set.add(buf);
  out.push(buf);
}

/**
 * Collect unique underlying `ArrayBuffer`s owned by a parsed `GltfAsset` for zero-copy transfer.
 */
export function collectGltfTransferables(asset: GltfAsset): WorkerTransferable[] {
  const seen = new Set<ArrayBuffer>();
  const out: WorkerTransferable[] = [];
  for (const mesh of asset.meshes) {
    for (const prim of mesh.primitives) {
      addTransferable(seen, out, prim.vertices.data);
      addTransferable(seen, out, prim.indices);
      if (prim.skinning) {
        addTransferable(seen, out, prim.skinning.joints);
        addTransferable(seen, out, prim.skinning.weights);
      }
    }
  }
  for (const img of asset.images) {
    addTransferable(seen, out, img.data);
  }
  for (const skin of asset.skins) {
    addTransferable(seen, out, skin.inverseBindMatrices);
  }
  for (const clip of asset.animations) {
    for (const ch of clip.channels) {
      addTransferable(seen, out, ch.times);
      addTransferable(seen, out, ch.values);
    }
  }
  return out;
}

/** Collect unique underlying `ArrayBuffer`s from a parsed `Ktx2Container` for zero-copy transfer. */
export function collectKtx2Transferables(container: Ktx2Container): WorkerTransferable[] {
  const seen = new Set<ArrayBuffer>();
  const out: WorkerTransferable[] = [];
  for (const level of container.levels) {
    addTransferable(seen, out, level.data);
  }
  return out;
}

/** Register deterministic GLB & KTX2 parse handlers on an `InlineWorkerTransport`. */
export function registerAssetWorkerHandlers(
  transport: InlineWorkerTransport,
): InlineWorkerTransport {
  transport.registerHandler<AssetParsePayload, GltfAsset>(ASSET_WORKER_TASKS.PARSE_GLB, (p) =>
    parseGlb(p.buffer, p.id),
  );
  transport.registerHandler<AssetParsePayload, Ktx2Container>(ASSET_WORKER_TASKS.PARSE_KTX2, (p) =>
    parseKtx2(p.buffer, p.id),
  );
  return transport;
}

/**
 * Pure message dispatcher for background thread entry scripts.
 * Decodes `ASSET_WORKER_TASKS` envelopes and returns zero-copy `transferables` alongside the result.
 */
export function createAssetWorkerMessageHandler(): (
  envelope: WorkerMessageEnvelope,
) => AssetWorkerDispatchResult {
  return (envelope: WorkerMessageEnvelope): AssetWorkerDispatchResult => {
    try {
      const payload = envelope.payload as AssetParsePayload;
      if (envelope.type === ASSET_WORKER_TASKS.PARSE_GLB) {
        const asset = parseGlb(payload.buffer, payload.id);
        return {
          envelope: { id: envelope.id, ok: true, result: asset },
          transferables: collectGltfTransferables(asset),
        };
      }
      if (envelope.type === ASSET_WORKER_TASKS.PARSE_KTX2) {
        const container = parseKtx2(payload.buffer, payload.id);
        return {
          envelope: { id: envelope.id, ok: true, result: container },
          transferables: collectKtx2Transferables(container),
        };
      }
      return {
        envelope: {
          id: envelope.id,
          ok: false,
          error: `Unsupported asset task type "${envelope.type}".`,
        },
        transferables: [],
      };
    } catch (error) {
      return {
        envelope: {
          id: envelope.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
        transferables: [],
      };
    }
  };
}

/**
 * Background-capable GLB / KTX2 parser delegating to a `@ure/core` `WorkerComputePool`.
 * Defaults to a deterministic inline single-thread transport when no external pool is provided.
 */
export class AsyncAssetParser {
  private readonly pool: WorkerComputePool;
  private readonly ownsPool: boolean;

  public constructor(pool?: WorkerComputePool) {
    if (pool) {
      this.pool = pool;
      this.ownsPool = false;
    } else {
      const inline = registerAssetWorkerHandlers(new InlineWorkerTransport());
      this.pool = new WorkerComputePool([inline]);
      this.ownsPool = true;
    }
  }

  public getStats(): WorkerPoolStats {
    return this.pool.getStats();
  }

  public async parseGlbAsync(
    buffer: ArrayBuffer,
    id: string = 'memory.glb',
    options?: AssetWorkerParseOptions,
  ): Promise<GltfAsset> {
    return this.runParse<GltfAsset>(ASSET_WORKER_TASKS.PARSE_GLB, buffer, id, options);
  }

  public async parseKtx2Async(
    buffer: ArrayBuffer,
    id: string = 'memory.ktx2',
    options?: AssetWorkerParseOptions,
  ): Promise<Ktx2Container> {
    return this.runParse<Ktx2Container>(ASSET_WORKER_TASKS.PARSE_KTX2, buffer, id, options);
  }

  public dispose(): void {
    if (this.ownsPool) this.pool.dispose();
  }

  private async runParse<T>(
    type: string,
    buffer: ArrayBuffer,
    id: string,
    options?: AssetWorkerParseOptions,
  ): Promise<T> {
    if (options?.signal?.aborted) throw createAbortError(id);
    const totalBytes = buffer.byteLength;
    options?.onProgress?.({ id, loadedBytes: 0, totalBytes, ratio: 0 });
    const useTransfer = Boolean(options?.transferInput && this.pool.getStats().isMultiThreaded);
    const result = await this.pool.run<AssetParsePayload, T>({
      type,
      payload: { id, buffer },
      ...(useTransfer ? { transferables: [buffer] } : {}),
    });
    if (options?.signal?.aborted) throw createAbortError(id);
    options?.onProgress?.({ id, loadedBytes: totalBytes, totalBytes, ratio: 1 });
    return result;
  }
}
