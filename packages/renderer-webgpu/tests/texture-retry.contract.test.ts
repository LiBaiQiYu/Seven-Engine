import { expect, it, vi } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { ForwardRenderer } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('releases a failed replacement without invalidating the existing texture', () => {
  const first = createMockWebGpuDevice();
  const backend = new WebGPUBackend(first);
  backend.initialize(new CapabilityRegistry());
  const desc = { id: 'stream', width: 4, height: 4, data: new Uint8Array(64) };
  const handle = backend.createTexture(desc);
  const before = new Set(first.spy.liveTextures);
  vi.spyOn(first.device.queue, 'writeTexture').mockImplementationOnce(() => {
    throw new Error('write failed');
  });
  expect(() => backend.createTexture(desc)).toThrow('write failed');
  expect(first.spy.liveTextures.size).toBe(before.size);
  for (const texture of before) expect(first.spy.liveTextures.has(texture)).toBe(true);
  backend.updateTexture(handle, desc.data);
  backend.dispose();
  expect(first.spy.liveTextures.size).toBe(0);
});

it('rejects a smaller device before allocating an invalid texture, then restores on a capable device', () => {
  const first = createMockWebGpuDevice();
  const backend = new WebGPUBackend(first);
  const capabilities = new CapabilityRegistry();
  backend.initialize(capabilities);
  const renderer = new ForwardRenderer(backend);
  renderer.uploadTexture({ id: 'large', width: 8192, height: 1, data: new Uint8Array(8192 * 4) });
  backend.simulateDeviceLost();
  const small = createMockWebGpuDevice();
  const create = vi.spyOn(small.device, 'createTexture');
  const limited = {
    ...small.device,
    limits: { ...small.device.limits, maxTextureDimension2D: 4096 },
  };
  expect(() => backend.restoreWithDevice(limited)).toThrow(RangeError);
  expect(create.mock.calls.some(([d]) => d.label === 'large')).toBe(false);
  expect(backend.isContextLost).toBe(true);
  expect(small.spy.liveTextures.size + small.spy.liveBuffers.size).toBe(0);
  const next = createMockWebGpuDevice();
  const replacement = {
    ...next.device,
    limits: { ...next.device.limits, maxVertexAttributes: 24, maxTextureDimension2D: 16384 },
  };
  backend.restoreWithDevice(replacement);
  expect(backend.isContextLost).toBe(false);
  expect(capabilities.getLimit('webgpu', 'maxVertexAttribs')).toBe(24);
  expect(capabilities.getLimit('webgpu', 'maxTextureSize')).toBe(16384);
  expect(renderer.updateTexture('large', new Uint8Array(8192 * 4))).toBe(true);
  renderer.dispose();
  backend.dispose();
  expect(next.spy.liveTextures.size + next.spy.liveBuffers.size).toBe(0);
});
