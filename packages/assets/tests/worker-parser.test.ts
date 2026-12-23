import { describe, expect, it, vi } from 'vitest';
import {
  BrowserWorkerTransport,
  WorkerComputePool,
  type WorkerLike,
  type WorkerMessageEnvelope,
} from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import {
  ASSET_WORKER_TASKS,
  AssetManager,
  AsyncAssetParser,
  buildGlbFromMesh,
  buildKtx2Container,
  collectGltfTransferables,
  createAssetWorkerMessageHandler,
  VK_FORMAT_R8G8B8A8_UNORM,
} from '../src';

function createMockThreadedWorker(): {
  worker: WorkerLike;
  transferredIn: ArrayBuffer[][];
  transferredOut: ArrayBuffer[][];
} {
  const handler = createAssetWorkerMessageHandler();
  const listeners = new Set<(ev: { data?: unknown; message?: string }) => void>();
  const transferredIn: ArrayBuffer[][] = [];
  const transferredOut: ArrayBuffer[][] = [];
  const worker: WorkerLike = {
    postMessage(message: unknown, transfer?: ArrayBuffer[]) {
      transferredIn.push(transfer ? [...transfer] : []);
      const env = message as WorkerMessageEnvelope;
      queueMicrotask(() => {
        const res = handler(env);
        transferredOut.push([...res.transferables]);
        for (const fn of listeners) fn({ data: res.envelope });
      });
    },
    addEventListener(type, listener) {
      if (type === 'message') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'message') listeners.delete(listener);
    },
    terminate: vi.fn(),
  };
  return { worker, transferredIn, transferredOut };
}

describe('AsyncAssetParser & AssetManager async loading (ADR-0119)', () => {
  it('parses GLB and KTX2 deterministically with inline fallback and progress', async () => {
    const parser = new AsyncAssetParser();
    const glb = buildGlbFromMesh(createBoxGeometry({ id: 'crate' }));
    const ratios: number[] = [];
    const asset = await parser.parseGlbAsync(glb, 'crate.glb', {
      onProgress: (p) => ratios.push(p.ratio),
    });
    expect(asset.meshes.length).toBe(1);
    expect(ratios).toEqual([0, 1]);
    expect(collectGltfTransferables(asset).length).toBeGreaterThan(0);

    const ktx2 = buildKtx2Container(2, 2, new Uint8Array(16), {
      vkFormat: VK_FORMAT_R8G8B8A8_UNORM,
    });
    const parsedKtx2 = await parser.parseKtx2Async(ktx2, 'tex.ktx2');
    expect(parsedKtx2.width).toBe(2);
    expect(parser.getStats().completedTasks).toBe(2);
    expect(parser.getStats().isMultiThreaded).toBe(false);
    parser.dispose();
  });

  it('transfers input and output buffers across BrowserWorkerTransport', async () => {
    const mock = createMockThreadedWorker();
    const pool = new WorkerComputePool([new BrowserWorkerTransport(mock.worker, 'asset-w0')]);
    const parser = new AsyncAssetParser(pool);
    const glb = buildGlbFromMesh(createBoxGeometry({ id: 'worker-box' }));

    const asset = await parser.parseGlbAsync(glb, 'worker-box.glb', { transferInput: true });
    expect(asset.meshes[0]?.id).toContain('worker-box');
    expect(mock.transferredIn[0]).toContain(glb);
    expect((mock.transferredOut[0]?.length ?? 0) > 0).toBe(true);
    expect(parser.getStats().isMultiThreaded).toBe(true);
    pool.dispose();
    expect(ASSET_WORKER_TASKS.PARSE_GLB).toBe('ure.assets.parseGlb');
  });

  it('supports AbortSignal pre-abort and AssetManager.loadGlbAsync progress pipeline', async () => {
    const glb = buildGlbFromMesh(createBoxGeometry({ id: 'async-crate' }));
    const controller = new AbortController();
    controller.abort();

    const parser = new AsyncAssetParser();
    await expect(
      parser.parseGlbAsync(glb, 'aborted.glb', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const manager = new AssetManager(
      {
        fetchArrayBuffer: vi.fn(async () => glb),
        fetchText: vi.fn(async () => ''),
      },
      parser,
    );
    const ratios: number[] = [];
    const loaded = await manager.loadGlbAsync('/models/async-crate.glb', {
      onProgress: (p) => ratios.push(p.ratio),
    });
    expect(loaded.meshes.length).toBe(1);
    expect(ratios[0]).toBe(0);
    expect(ratios).toContain(0.5);
    expect(ratios[ratios.length - 1]).toBe(1);
    manager.clear();
    parser.dispose();
  });
});
