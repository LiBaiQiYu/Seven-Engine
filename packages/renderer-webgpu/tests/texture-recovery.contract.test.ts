import { expect, it, vi } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { ForwardRenderer } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('restores only accepted texture data after caller reuse, failed writes and repeated loss', () => {
  const first = createMockWebGpuDevice();
  const backend = new WebGPUBackend(first);
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const pixels = new Uint8Array(10).subarray(2, 8);
  pixels.fill(13);
  renderer.uploadTexture({ id: 'initial', width: 2, height: 1, format: 'rgb8', data: pixels });
  renderer.uploadTexture({
    id: 'empty',
    width: 2,
    height: 1,
    format: 'rgb8',
    data: null,
    generateMipmaps: true,
  });
  pixels.fill(21);
  expect(renderer.updateTexture('empty', pixels)).toBe(true);
  pixels.fill(42);
  const write = vi.spyOn(backend, 'updateTexture');
  expect(renderer.updateTexture('empty', pixels.subarray(1))).toBe(false);
  expect(write).not.toHaveBeenCalled();
  write.mockImplementationOnce(() => {
    throw new Error('rejected');
  });
  expect(() => renderer.updateTexture('empty', pixels)).toThrow('rejected');
  const create = vi.spyOn(backend, 'createTexture');
  for (const value of [21, 33]) {
    backend.simulateDeviceLost();
    expect(renderer.updateTexture('empty', pixels)).toBe(false);
    const next = createMockWebGpuDevice();
    backend.restoreWithDevice(next.device);
    const initial = create.mock.calls.at(-2)?.[0];
    const empty = create.mock.calls.at(-1)?.[0];
    expect(initial?.data).toEqual(new Uint8Array(6).fill(13));
    expect(empty?.data).toEqual(new Uint8Array(6).fill(value));
    expect(next.spy.drawCalls).toBe(1);
    pixels.fill(33);
    expect(renderer.updateTexture('empty', pixels)).toBe(true);
    pixels.fill(0);
    expect(next.spy.drawCalls).toBe(2);
  }
  expect(create.mock.calls[1]?.[0]).toBe(create.mock.calls[3]?.[0]);
  renderer.destroyTexture('empty');
  expect(renderer.updateTexture('empty', pixels)).toBe(false);
  renderer.dispose();
  backend.dispose();
});
