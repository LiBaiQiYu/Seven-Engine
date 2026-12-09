import { describe, expect, it } from 'vitest';
import {
  BrowserWorkerTransport,
  Engine,
  InlineWorkerTransport,
  LogLevel,
  ManualClock,
  WorkerComputePool,
  type WorkerLike,
  type WorkerMessageEnvelope,
} from '@ure/core';

describe('@ure/core WorkerComputePool & runtime Dynamic Resolution', () => {
  it('dispatches tasks across InlineWorkerTransport and BrowserWorkerTransport with Transferables', async () => {
    // 1. Deterministic InlineWorkerTransport
    const inline = new InlineWorkerTransport().registerHandler<
      { readonly values: Float32Array },
      number
    >('sum', ({ values }) => {
      let acc = 0;
      for (let i = 0; i < values.length; i++) acc += values[i] ?? 0;
      return acc;
    });

    // 2. Simulated BrowserWorkerTransport verifying request ID correlation + Transferable pass-through
    let transferredCount = 0;
    let terminated = false;
    const listeners = new Set<(ev: { data?: unknown; message?: string }) => void>();
    const fakeWorker: WorkerLike = {
      postMessage: (msg, transfer) => {
        transferredCount += transfer?.length ?? 0;
        const env = msg as WorkerMessageEnvelope<{ readonly values: Float32Array }>;
        let acc = 0;
        for (let i = 0; i < env.payload.values.length; i++) acc += env.payload.values[i] ?? 0;
        queueMicrotask(() => {
          for (const fn of listeners) fn({ data: { id: env.id, ok: true, result: acc } });
        });
      },
      addEventListener: (_type, fn) => listeners.add(fn),
      removeEventListener: (_type, fn) => listeners.delete(fn),
      terminate: () => {
        terminated = true;
      },
    };

    const browserTransport = new BrowserWorkerTransport(fakeWorker, 'mock-worker-0');
    const pool = new WorkerComputePool([inline, browserTransport]);
    expect(pool.getStats().workerCount).toBe(2);
    expect(pool.getStats().isMultiThreaded).toBe(true);

    const a = new Float32Array([1, 2, 3, 4]);
    const b = new Float32Array([10, 20, 30]);
    const [sumA, sumB] = await Promise.all([
      pool.run<{ values: Float32Array }, number>({ type: 'sum', payload: { values: a } }),
      pool.run<{ values: Float32Array }, number>({
        type: 'sum',
        payload: { values: b },
        transferables: [b.buffer],
      }),
    ]);

    expect(sumA).toBe(10);
    expect(sumB).toBe(60);
    expect(transferredCount).toBe(1);
    expect(pool.getStats().completedTasks).toBe(2);

    pool.dispose();
    expect(terminated).toBe(true);
  });

  it('toggles dynamic resolution smoothly at runtime on Engine without recreating the instance', async () => {
    const engine = new Engine({
      config: {
        logLevel: LogLevel.Silent,
        qualityTier: 'balanced',
        dynamicResolutionEnabled: false,
        initialViewport: { logicalWidth: 1000, logicalHeight: 600, devicePixelRatio: 1 },
      },
      clock: new ManualClock(0),
    });

    await engine.initialize();
    engine.start();

    // Disabled initially: even sustained 28ms frames keep renderScale = 1.0
    for (let i = 0; i < 25; i++) engine.tick(0.028);
    expect(engine.getViewport().renderScale).toBe(1);

    // Enable dynamically at runtime -> slow frames smoothly reduce renderScale
    engine.setDynamicResolutionEnabled(true);
    for (let i = 0; i < 40; i++) engine.tick(0.028);
    expect(engine.getViewport().renderScale).toBeLessThan(1);
    expect(engine.getViewport().renderScale).toBeGreaterThanOrEqual(0.7);

    // Fast frames smoothly recover renderScale upward
    const lowered = engine.getViewport().renderScale;
    for (let i = 0; i < 60; i++) engine.tick(0.008);
    expect(engine.getViewport().renderScale).toBeGreaterThan(lowered);

    engine.dispose();
  });
});
