import { expect, it, vi } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('uploads RGB and RGBA pixels, validates depth targets and frees replacements', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const baseline = spy.liveTextures.size;
  const uploads = vi.spyOn(device.queue, 'writeTexture');
  const create = vi.spyOn(device, 'createTexture');
  const desc = { id: 'texture', width: 2, height: 1 };
  const rgb = backend.createTexture({
    ...desc,
    format: 'rgb8',
    data: new Uint8Array([1, 2, 3, 4, 5, 6]),
    generateMipmaps: true,
  });
  expect(create.mock.calls.at(-1)?.[0]).toMatchObject({ format: 'rgba8unorm', mipLevelCount: 2 });
  expect(uploads.mock.calls[0]?.[1]).toEqual(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]));
  expect(() => backend.updateTexture(rgb, new Uint8Array(8))).toThrow(RangeError);
  const rgba = new Uint8Array(8);
  backend.createTexture({ ...desc, format: 'rgba8', data: rgba });
  expect(uploads.mock.calls.at(-1)?.[1]).toBe(rgba);
  expect(spy.liveTextures.size).toBe(baseline + 1);
  expect(() => backend.createTexture({ ...desc, format: 'depth24', data: rgba })).toThrow(
    RangeError,
  );
  const depth = backend.createTexture({ ...desc, format: 'depth24', data: null });
  expect(create.mock.calls.at(-1)?.[0].format).toBe('depth24plus');
  expect(() => backend.updateTexture(depth, rgba)).toThrow('depth24plus');
  backend.dispose();
  expect(spy.liveTextures.size).toBe(0);
});
