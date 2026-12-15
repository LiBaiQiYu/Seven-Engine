import { it, expect, vi } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { GPU_BUFFER_USAGE, WebGPUBackend, type GpuDeviceLike } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

function setup() {
  const { device, context, spy } = createMockWebGpuDevice();
  const destroy = vi.fn(),
    unmap = vi.fn();
  const mapped = Promise.resolve();
  const indices: number[] = [];
  const timed: GpuDeviceLike = {
    ...device,
    features: new Set(['timestamp-query']),
    limits: { ...device.limits, maxVertexAttributes: 23 },
    createQuerySet: () => ({ destroy }),
    createBuffer(desc) {
      const buffer = device.createBuffer(desc);
      if (!(desc.usage & GPU_BUFFER_USAGE.MAP_READ)) return buffer;
      return {
        ...buffer,
        mapAsync: () => mapped,
        getMappedRange: () =>
          new BigUint64Array([0n, 500000n, 1000000n, 3000000n, 4000000n, 5000000n]).buffer,
        unmap,
      };
    },
    createCommandEncoder() {
      const raw = device.createCommandEncoder();
      return {
        ...raw,
        resolveQuerySet: vi.fn(),
        copyBufferToBuffer: vi.fn(),
        beginRenderPass(desc) {
          if (desc.timestampWrites) indices.push(desc.timestampWrites.beginningOfPassWriteIndex);
          return raw.beginRenderPass(desc);
        },
      };
    },
  };
  const backend = new WebGPUBackend({ device: timed, context });
  const capabilities = new CapabilityRegistry();
  backend.initialize(capabilities);
  const viewport = computeViewportMetrics(
    { logicalWidth: 16, logicalHeight: 16, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
  const frame = () => {
    const clear = { clearColor: true, clearDepth: true };
    backend.beginFrame(viewport, clear);
    backend.beginPassTimer('opaque');
    backend.clearTarget(clear);
    backend.clearTarget(clear);
    backend.endPassTimer('opaque');
    backend.endFrame();
  };
  return { frame, backend, capabilities, indices, spy, destroy, unmap, mapped, device };
}

it('groups physical passes, skips busy frames and releases the query set and buffers', async () => {
  const { frame, backend, capabilities, indices, spy, destroy, unmap, mapped } = setup();
  expect(capabilities.getLimit('webgpu', 'maxVertexAttribs')).toBe(23);
  frame();
  frame();
  expect(indices).toEqual([0, 2, 4]);
  expect(backend.getLastGpuFrameTimeMs()).toBeNull();
  await mapped;
  expect(backend.getGpuPassTimings()?.get('opaque')).toBe(3);
  expect(backend.getLastGpuFrameTimeMs()).toBe(3.5);
  expect(unmap).toHaveBeenCalledOnce();
  backend.dispose();
  expect(destroy).toHaveBeenCalledOnce();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});

it('ignores late readbacks when a replacement device lacks hardware timing', async () => {
  const { frame, backend, device, mapped, unmap } = setup();
  frame();
  backend.simulateDeviceLost();
  backend.restoreWithDevice(device);
  await mapped;
  expect(unmap).not.toHaveBeenCalled();
  expect(backend.getGpuPassTimings()).toBeNull();
  expect(backend.getLastGpuFrameTimeMs()).toBeNull();
  backend.dispose();
});
