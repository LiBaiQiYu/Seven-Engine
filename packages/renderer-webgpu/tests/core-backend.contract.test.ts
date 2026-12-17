import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import { CoreMaterial, type RenderCameraView, createCoreGraphicsSession } from '@ure/renderer-core';
import { WebGPUCoreBackend, webgpuCoreBackendCandidate } from '../src';
import { createMockWebGpuDevice } from './mock-device';

afterEach(() => vi.unstubAllGlobals());

function createBrowserDevice() {
  const { device, context, spy } = createMockWebGpuDevice();
  return {
    context,
    spy,
    device: {
      ...device,
      destroy: vi.fn(),
      addEventListener: vi.fn(),
      pushErrorScope: vi.fn(),
      popErrorScope: vi.fn().mockResolvedValue(null),
    },
  };
}

function makeCamera(): RenderCameraView {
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

describe('WebGPUCoreBackend lazy pipeline & recovery contract (ADR-0091)', () => {
  it('lazily compiles only 1 shader module for minimal PBR and recovers cleanly on device loss', async () => {
    const first = createBrowserDevice();
    const second = createBrowserDevice();
    const requestAdapter = vi
      .fn()
      .mockResolvedValueOnce({
        requestDevice: async () => first.device,
        info: { description: 'Mock Core WebGPU #1' },
      })
      .mockResolvedValue({
        requestDevice: async () => second.device,
        info: { description: 'Mock Core WebGPU #2' },
      });
    vi.stubGlobal('navigator', {
      gpu: { requestAdapter, getPreferredCanvasFormat: () => 'bgra8unorm' },
    });

    const canvas = {
      width: 100,
      height: 100,
      getContext: (kind: string) => (kind === 'webgpu' ? first.context : null),
    };
    const session = await createCoreGraphicsSession({
      backends: [webgpuCoreBackendCandidate({ canvas })],
      viewport: { logicalWidth: 160, logicalHeight: 160, devicePixelRatio: 1 },
      quality: 'quality',
    });

    expect(session.backend).toBeInstanceOf(WebGPUCoreBackend);
    expect(session.backend.getCompiledProgramCount?.()).toBe(0);

    const mesh = session.uploadMesh(createBoxGeometry());
    const mat = new CoreMaterial({ id: 'cube', shadingModel: 'pbr', roughness: 0.35 });
    const stats = await session.renderValidated({
      camera: makeCamera(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(stats.compiledPrograms).toBe(1);
    expect(first.device.popErrorScope).toHaveBeenCalledOnce();

    if (session.backend instanceof WebGPUCoreBackend) {
      session.backend.simulateDeviceLost();
    }
    await vi.waitFor(() => expect(session.state).toBe('ready'));
    expect(session.deviceInfo).toBe('Mock Core WebGPU #2');
    expect(first.device.destroy).toHaveBeenCalledOnce();

    const after = await session.renderValidated({
      camera: makeCamera(),
      items: [{ mesh, material: mat, worldMatrix: new Matrix4() }],
    });
    expect(after.compiledPrograms).toBe(1);

    session.dispose();
    expect(second.device.destroy).toHaveBeenCalledOnce();
  });
});
