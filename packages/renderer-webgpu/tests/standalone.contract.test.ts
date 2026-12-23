import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  Material,
  MockRenderBackend,
  type RenderCameraView,
  createGraphicsSession,
  createWhiteFurnaceHdr,
} from '@ure/renderer-core';
import { WebGPUBackend, openWebGPUGraphicsBackend, webgpuBackendCandidate } from '../src';
import { createMockWebGpuDevice } from './mock-device';

afterEach(() => vi.unstubAllGlobals());

function createBrowserDevice() {
  const { device, context, spy } = createMockWebGpuDevice();
  const destroy = vi.fn();
  return {
    context,
    spy,
    device: {
      ...device,
      destroy,
      addEventListener: vi.fn(),
      pushErrorScope: vi.fn(),
      popErrorScope: vi.fn().mockResolvedValue(null),
    },
  };
}

function createCameraView(): RenderCameraView {
  const eye = new Vector3(0, 1.5, 4);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 1, 0.1, 50, 'zero-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.1,
    far: 50,
  };
}

describe('WebGPU standalone graphics adapter contract (ADR-0090)', () => {
  it('leaves canvas untainted when requestDevice rejects so fallback can reuse the same canvas', async () => {
    const getContext = vi.fn();
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: vi.fn().mockResolvedValue({
          requestDevice: vi.fn().mockRejectedValue(new Error('Device request denied')),
        }),
        getPreferredCanvasFormat: () => 'bgra8unorm',
      },
    });

    const fallback = new MockRenderBackend();
    const session = await createGraphicsSession({
      backends: [
        webgpuBackendCandidate({ canvas: { width: 100, height: 100, getContext } }),
        {
          id: 'webgl2',
          create: () => ({ backend: fallback, dispose: () => fallback.dispose() }),
        },
      ],
    });

    expect(getContext).not.toHaveBeenCalled();
    expect(session.backendId).toBe('mock');
    expect(session.fallbackUsed).toBe(true);
    expect(session.attempts[0]).toEqual({
      id: 'webgpu',
      ok: false,
      error: 'Device request denied',
    });
    session.dispose();
  });

  it('runs create, resize, renderValidated, automatic device recovery, and dispose without Engine', async () => {
    const first = createBrowserDevice();
    const second = createBrowserDevice();
    const requestAdapter = vi
      .fn()
      .mockResolvedValueOnce({
        requestDevice: async () => first.device,
        info: { description: 'Mock WebGPU #1' },
      })
      .mockResolvedValue({
        requestDevice: async () => second.device,
        info: { description: 'Mock WebGPU #2' },
      });
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter, getPreferredCanvasFormat: () => 'bgra8unorm' },
    });

    const canvas = {
      width: 10,
      height: 10,
      getContext: (kind: string) => (kind === 'webgpu' ? first.context : null),
    };
    const states: string[] = [];
    const session = await createGraphicsSession({
      backends: [webgpuBackendCandidate({ canvas })],
      viewport: { logicalWidth: 160, logicalHeight: 120, devicePixelRatio: 2 },
      quality: 'quality',
      autoRecover: true,
      onStatusChange: (ev) => states.push(ev.state),
    });

    expect(session.backendId).toBe('webgpu');
    expect(session.clipDepth).toBe('zero-to-one');
    expect(session.deviceInfo).toBe('Mock WebGPU #1');
    expect(canvas.width).toBe(320);
    expect(canvas.height).toBe(240);

    const mesh = session.uploadMesh(createBoxGeometry());
    const mat = new Material({ id: 'box', shadingModel: 'pbr' });
    await session.renderValidated({
      camera: createCameraView(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(first.device.popErrorScope).toHaveBeenCalledOnce();

    // Simulate device loss and verify automatic replacement + resource rebuild.
    expect(session.backend).toBeInstanceOf(WebGPUBackend);
    if (session.backend instanceof WebGPUBackend) {
      session.backend.simulateDeviceLost();
    }
    await vi.waitFor(() => expect(session.state).toBe('ready'));
    expect(states).toEqual(['lost', 'recovering', 'ready']);
    expect(session.deviceInfo).toBe('Mock WebGPU #2');
    expect(first.device.destroy).toHaveBeenCalledOnce();

    await session.renderValidated({
      camera: createCameraView(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(second.device.popErrorScope).toHaveBeenCalledOnce();

    session.dispose();
    expect(second.device.destroy).toHaveBeenCalledOnce();
    expect(session.isDisposed).toBe(true);
  });

  it('provides backend-agnostic environment baking through the standalone adapter', async () => {
    const browser = createBrowserDevice();
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: vi.fn().mockResolvedValue({
          requestDevice: async () => browser.device,
          info: { description: 'Mock WebGPU Baker' },
        }),
        getPreferredCanvasFormat: () => 'bgra8unorm',
      },
    });
    const adapter = await openWebGPUGraphicsBackend({
      canvas: {
        width: 16,
        height: 16,
        getContext: (kind: string) => (kind === 'webgpu' ? browser.context : null),
      },
    });
    expect(typeof adapter.bakeEnvironment).toBe('function');
    const result = await adapter.bakeEnvironment?.(createWhiteFurnaceHdr(8, 4, 1), {
      id: 'adapter-bake',
      cubemapSize: 8,
      mipLevels: 2,
      prefilterSamples: 8,
      brdfLutSize: 8,
      brdfLutSamples: 8,
    });
    expect(result?.baked.id).toBe('adapter-bake');
    expect(result?.baked.prefilteredCubemap.mips).toHaveLength(2);
    // Mock device has no compute pipeline entry points, so the CPU LKG fallback is selected.
    expect(result?.backendUsed).toBe('cpu-lkg');
    adapter.dispose();
  });

  it('destroys a device arriving after AbortSignal cancellation without touching canvas.getContext', async () => {
    const late = createBrowserDevice();
    let resolveDevice!: (dev: typeof late.device) => void;
    const getContext = vi.fn();
    vi.stubGlobal('navigator', {
      gpu: {
        requestAdapter: vi.fn().mockResolvedValue({
          requestDevice: () =>
            new Promise<typeof late.device>((resolve) => {
              resolveDevice = resolve;
            }),
        }),
        getPreferredCanvasFormat: () => 'bgra8unorm',
      },
    });

    const controller = new AbortController();
    const pending = createGraphicsSession({
      signal: controller.signal,
      backends: [webgpuBackendCandidate({ canvas: { getContext } })],
    });

    await Promise.resolve();
    controller.abort(new Error('cancelled-mid-device'));
    resolveDevice(late.device);

    await expect(pending).rejects.toThrow('cancelled-mid-device');
    expect(late.device.destroy).toHaveBeenCalledOnce();
    expect(getContext).not.toHaveBeenCalled();
  });
});
