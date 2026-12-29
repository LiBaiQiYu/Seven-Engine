import { afterEach, expect, it, vi } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { openWebGpuSession } from '../src';
import { formatWebGpuAdapterName } from '../src/browser-device';
import { createMockWebGpuDevice } from './mock-device';

afterEach(() => vi.unstubAllGlobals());

function browserDevice() {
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
function setup() {
  const first = browserDevice(),
    next = browserDevice();
  const requestAdapter = vi
    .fn()
    .mockResolvedValueOnce({ requestDevice: async () => first.device })
    .mockResolvedValue({ requestDevice: async () => next.device, info: { vendor: 'replacement' } });
  vi.stubGlobal('navigator', {
    gpu: { requestAdapter, getPreferredCanvasFormat: () => 'bgra8unorm' },
  });
  return {
    first,
    next,
    requestAdapter,
    open: () => openWebGpuSession({ getContext: () => first.context }, vi.fn()),
  };
}
it('reacquires one device, rebuilds on the same context and validates with its replacement', async () => {
  const { first, next, requestAdapter, open } = setup();
  const session = await open();
  const capabilities = new CapabilityRegistry();
  session.backend.initialize(capabilities);
  next.device.limits = { ...next.device.limits, maxTextureDimension2D: 16384 };
  const restored = vi.fn();
  session.backend.onContextRestored(restored);
  session.backend.simulateDeviceLost();
  await Promise.all([session.recover(), session.recover()]);
  expect(restored).toHaveBeenCalledTimes(1);
  expect(requestAdapter).toHaveBeenCalledTimes(2);
  expect(first.spy.configuredCount).toBe(2);
  expect(session.adapter).toBe('replacement');
  expect(capabilities.getLimit('webgpu', 'maxTextureSize')).toBe(16384);
  await session.validate(() => {});
  expect(next.device.popErrorScope).toHaveBeenCalledOnce();
  expect(first.device.destroy).toHaveBeenCalledOnce();
  session.dispose();
  expect(next.device.destroy).toHaveBeenCalledOnce();
});
it('stays lost if rebuilding resources fails, then accepts a fresh device', async () => {
  const { first, next, requestAdapter, open } = setup();
  const session = await open();
  session.backend.initialize(new CapabilityRegistry());
  const broken = browserDevice();
  requestAdapter.mockResolvedValueOnce({ requestDevice: async () => broken.device });
  const off = session.backend.onContextRestored(() => {
    throw new Error('Resource rebuild failed');
  });
  session.backend.simulateDeviceLost();
  await expect(session.recover()).rejects.toThrow('Resource rebuild failed');
  expect(session.backend.isContextLost).toBe(true);
  expect(broken.spy.liveBuffers.size).toBe(0);
  expect(broken.device.destroy).toHaveBeenCalledOnce();
  off();
  await session.recover();
  expect(session.backend.isContextLost).toBe(false);
  expect(first.device.destroy).toHaveBeenCalledOnce();
  session.dispose();
  expect(next.device.destroy).toHaveBeenCalledOnce();
});
it('keeps a rejected replacement retryable and releases a device delivered after disposal', async () => {
  const { next, requestAdapter, open } = setup();
  const session = await open();
  session.backend.initialize(new CapabilityRegistry());
  session.backend.simulateDeviceLost();
  requestAdapter.mockResolvedValueOnce(null);
  await expect(session.recover()).rejects.toThrow();
  expect(session.backend.isContextLost).toBe(true);
  const recovery = session.recover();
  await Promise.resolve();
  session.dispose();
  await recovery;
  expect(next.device.destroy).toHaveBeenCalledOnce();
});

it('formats software fallback WebGPU adapter names honestly while preserving hardware labels', () => {
  const req = async () => browserDevice().device;
  expect(
    formatWebGpuAdapterName(
      {
        requestDevice: req,
        isFallbackAdapter: true,
        info: { vendor: 'google', architecture: 'swiftshader', description: '' },
      },
      'bgra8unorm',
    ),
  ).toBe('google swiftshader');
  expect(
    formatWebGpuAdapterName(
      {
        requestDevice: req,
        isFallbackAdapter: true,
        info: { vendor: 'generic', description: '' },
      },
      'bgra8unorm',
    ),
  ).toBe('generic (software fallback)');
  expect(
    formatWebGpuAdapterName(
      {
        requestDevice: req,
        info: { vendor: 'nvidia', description: 'NVIDIA GeForce RTX 4080' },
      },
      'bgra8unorm',
    ),
  ).toBe('NVIDIA GeForce RTX 4080');
});
