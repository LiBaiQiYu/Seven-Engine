import { it, expect } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('rebuilds every mip on NPOT updates and reuses the views and bindings', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const levels: number[] = [];
  const create = device.createTexture,
    group = device.createBindGroup;
  let groups = 0;
  device.createBindGroup = (d) => {
    groups++;
    return group(d);
  };
  device.createTexture = (d) => {
    const tex = create(d);
    if (d.label === 'npot') {
      expect(d.mipLevelCount).toBe(4);
      tex.createView = (options) => {
        if (options && options.baseMipLevel !== undefined) {
          expect(options.mipLevelCount).toBe(1);
          levels.push(options.baseMipLevel);
        }
        return {};
      };
    }
    return tex;
  };
  const data = new Uint8Array(9 * 3 * 3);
  const tex = backend.createTexture({
    id: 'npot',
    width: 9,
    height: 3,
    data,
    format: 'rgb8',
    generateMipmaps: true,
  });
  expect(spy.drawCalls).toBe(3);
  backend.updateTexture(tex, data);
  expect(spy.drawCalls).toBe(6);
  expect(groups).toBe(3);
  expect(levels).toEqual([0, 1, 2, 3]);
  backend.createTexture({
    id: 'single',
    width: 1,
    height: 1,
    data: new Uint8Array(4),
    generateMipmaps: true,
  });
  expect(spy.drawCalls).toBe(6);
  backend.dispose();
  expect(spy.liveTextures.size).toBe(0);
});
