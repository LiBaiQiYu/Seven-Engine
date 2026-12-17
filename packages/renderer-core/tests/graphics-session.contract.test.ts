import { describe, expect, it, vi } from 'vitest';
import { LifecycleStateError, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  type GraphicsBackendAdapter,
  type GraphicsStatusEvent,
  Material,
  MockRenderBackend,
  type RenderCameraView,
  createGraphicsSession,
} from '../src';

function createCameraView(
  clipDepth: 'minus-one-to-one' | 'zero-to-one' = 'minus-one-to-one',
): RenderCameraView {
  const eye = new Vector3(0, 1.5, 4);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 16 / 9, 0.1, 100, clipDepth);
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.1,
    far: 100,
  };
}

describe('GraphicsSession standalone lifecycle contract (ADR-0090)', () => {
  it('creates, resizes, renders, and disposes a still life without Engine', async () => {
    const mock = new MockRenderBackend();
    const surfaceSizes: Array<[number, number]> = [];
    const order: string[] = [];
    const origDispose = mock.dispose.bind(mock);

    const adapter: GraphicsBackendAdapter = {
      backend: mock,
      deviceInfo: 'Mock GPU 1.0',
      resizeSurface(w, h) {
        surfaceSizes.push([w, h]);
      },
      dispose() {
        order.push('adapter');
        origDispose();
      },
    };

    const session = await createGraphicsSession({
      backend: adapter,
      viewport: { logicalWidth: 320, logicalHeight: 180, devicePixelRatio: 2 },
      quality: 'quality',
    });
    const origRendererDispose = session.renderer.dispose.bind(session.renderer);
    session.renderer.dispose = () => {
      order.push('renderer');
      origRendererDispose();
    };

    expect(session.state).toBe('ready');
    expect(session.backendId).toBe('mock');
    expect(session.deviceInfo).toBe('Mock GPU 1.0');
    expect(session.fallbackUsed).toBe(false);
    expect(session.attempts).toEqual([{ id: 'mock', ok: true }]);
    expect(session.viewport.physicalWidth).toBe(640);
    expect(session.viewport.physicalHeight).toBe(360);
    expect(surfaceSizes).toEqual([[640, 360]]);

    const mesh = session.uploadMesh(createBoxGeometry());
    const mat = new Material({ id: 'cube', shadingModel: 'pbr', roughness: 0.4 });
    const stats = session.render({
      camera: createCameraView(session.clipDepth),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(stats.drawCalls).toBeGreaterThanOrEqual(1);
    expect(stats.gpuMeshes).toBe(1);

    // Changing quality adjusts DPR cap and syncs surface + backend size.
    const perfVp = session.setQuality('performance');
    expect(perfVp.effectiveDpr).toBe(QUALITY_PRESETS.performance.maxDpr);
    expect(perfVp.effectiveDpr).toBeLessThan(2);
    expect(surfaceSizes[surfaceSizes.length - 1]).toEqual([
      perfVp.physicalWidth,
      perfVp.physicalHeight,
    ]);

    // Dispose frees renderer BEFORE backend adapter and is idempotent.
    session.dispose();
    session.dispose();
    expect(session.isDisposed).toBe(true);
    expect(session.state).toBe('disposed');
    expect(order).toEqual(['renderer', 'adapter']);
    expect(() => session.uploadMesh(createBoxGeometry())).toThrow(LifecycleStateError);
    expect(
      session.render({
        camera: createCameraView(),
        items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
      }).gpuMeshes,
    ).toBe(0);
  });

  it('evaluates ordered backend candidates with transparent fallback audit trail', async () => {
    const failedDispose = vi.fn();
    const fallbackBackend = new MockRenderBackend();
    const session = await createGraphicsSession({
      backends: [
        {
          id: 'webgpu',
          async create() {
            throw new Error('Adapter unavailable');
          },
        },
        {
          id: 'broken-init',
          create() {
            const broken = new MockRenderBackend();
            broken.initialize = () => {
              throw new Error('Init exploded');
            };
            return { backend: broken, dispose: failedDispose };
          },
        },
        {
          id: 'webgl2',
          create() {
            return { backend: fallbackBackend, dispose: () => fallbackBackend.dispose() };
          },
        },
      ],
    });

    expect(failedDispose).toHaveBeenCalledOnce();
    expect(session.fallbackUsed).toBe(true);
    expect(session.attempts).toEqual([
      { id: 'webgpu', ok: false, error: 'Adapter unavailable' },
      { id: 'broken-init', ok: false, error: 'Init exploded' },
      { id: 'webgl2', ok: true },
    ]);
    session.dispose();
  });

  it('aborts async initialization cleanly and disposes late adapters without falling back', async () => {
    const controller = new AbortController();
    const lateDispose = vi.fn();
    const fallbackCreate = vi.fn();

    let resolveCreate!: (adapter: GraphicsBackendAdapter) => void;
    const pending = createGraphicsSession({
      signal: controller.signal,
      backends: [
        {
          id: 'slow-gpu',
          create() {
            return new Promise<GraphicsBackendAdapter>((resolve) => {
              resolveCreate = resolve;
            });
          },
        },
        {
          id: 'fallback',
          create: fallbackCreate,
        },
      ],
    });

    controller.abort(new Error('user-cancelled'));
    resolveCreate({ backend: new MockRenderBackend(), dispose: lateDispose });

    await expect(pending).rejects.toThrow('user-cancelled');
    expect(lateDispose).toHaveBeenCalledOnce();
    expect(fallbackCreate).not.toHaveBeenCalled();
  });

  it('handles context loss, auto-recovery, failed recovery retry, and disposal during recovery', async () => {
    const mock = new MockRenderBackend();
    const events: GraphicsStatusEvent[] = [];
    let recoverMode: 'succeed' | 'fail' | 'hang' = 'fail';
    let finishHang!: () => void;

    const adapter: GraphicsBackendAdapter = {
      backend: mock,
      deviceInfo: 'Recoverable GPU',
      async recover() {
        if (recoverMode === 'fail') throw new Error('Transient adapter denial');
        if (recoverMode === 'hang') {
          await new Promise<void>((resolve) => {
            finishHang = resolve;
          });
        }
        mock.simulateContextRestored();
      },
      dispose() {
        mock.dispose();
      },
    };

    const session = await createGraphicsSession({
      backend: adapter,
      autoRecover: true,
      viewport: { logicalWidth: 200, logicalHeight: 100, devicePixelRatio: 1 },
      onStatusChange(ev) {
        events.push(ev);
      },
    });
    const mesh = session.uploadMesh(createBoxGeometry());
    const mat = new Material({ id: 'm', shadingModel: 'pbr' });

    // 1. Trigger loss while recoverMode === 'fail': enters lost -> recovering -> failed (no silent API swap).
    mock.simulateContextLost();
    await vi.waitFor(() => expect(session.state).toBe('failed'));
    expect(events.map((e) => e.state)).toEqual(['lost', 'recovering', 'failed']);

    // Drawing while lost/failed is a safe no-op.
    const drawsWhileLost = mock.recordedDraws.length;
    session.render({
      camera: createCameraView(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(mock.recordedDraws.length).toBe(drawsWhileLost);

    // 2. Manual retry succeeds and restores tracked resources + rendering.
    recoverMode = 'succeed';
    const recovered = await session.recover();
    expect(recovered).toBe(true);
    expect(session.state).toBe('ready');
    expect(session.getMeshHandle(mesh.id)).toBeDefined();
    session.render({
      camera: createCameraView(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(mock.recordedDraws.length).toBeGreaterThan(drawsWhileLost);

    // 3. Disposing while a recovery is in flight stays disposed and ignores late resolution.
    recoverMode = 'hang';
    mock.simulateContextLost();
    await vi.waitFor(() => expect(session.state).toBe('recovering'));
    session.dispose();
    expect(session.state).toBe('disposed');
    finishHang();
    await Promise.resolve();
    expect(session.state).toBe('disposed');
    expect(session.isDisposed).toBe(true);
  });

  it('respects autoRecover: false and invokes adapter.validate on renderValidated', async () => {
    const mock = new MockRenderBackend();
    const recoverSpy = vi.fn(async () => {
      mock.simulateContextRestored();
    });
    const validateSpy = vi.fn(async (draw: () => void) => {
      draw();
    });

    const session = await createGraphicsSession({
      backend: {
        backend: mock,
        recover: recoverSpy,
        validate: validateSpy,
        dispose: () => mock.dispose(),
      },
      autoRecover: false,
    });

    const mesh = session.uploadMesh(createBoxGeometry());
    const mat = new Material({ id: 'v', shadingModel: 'pbr' });
    await session.renderValidated({
      camera: createCameraView(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(validateSpy).toHaveBeenCalledOnce();

    mock.simulateContextLost();
    expect(session.state).toBe('lost');
    expect(recoverSpy).not.toHaveBeenCalled();

    expect(await session.recover()).toBe(true);
    expect(recoverSpy).toHaveBeenCalledOnce();
    expect(session.state).toBe('ready');
    session.dispose();
  });
});
