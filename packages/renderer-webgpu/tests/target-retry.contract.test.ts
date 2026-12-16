import { expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('releases partial targets and retains the last complete same-ID replacement', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const desc = {
    id: 'mrt',
    width: 32,
    height: 32,
    colorAttachments: 2,
    depthAttachment: true,
    generateColorMipmaps: true,
  };
  backend.createFramebuffer(desc);
  backend.createShadowMap('sun', 256);
  backend.resize(32, 32);
  const before = new Set(spy.liveTextures);
  const create = device.createTexture;
  let fail = '',
    allocations = 0;
  device.createTexture = (d) => {
    allocations++;
    if (d.label === fail) throw Error('allocate');
    const texture = create(d);
    if (d.label + ':view' === fail)
      texture.createView = () => {
        throw Error('view');
      };
    return texture;
  };
  function unchanged() {
    expect(spy.liveTextures.size).toBe(before.size);
    for (const old of before) expect(spy.liveTextures.has(old)).toBe(true);
  }
  for (fail of [
    'mrt:depth',
    'mrt:surface',
    'mrt:color:view',
    'mrt:depth:view',
    'mrt:surface:view',
  ]) {
    expect(() => backend.createFramebuffer({ ...desc, width: 64 })).toThrow();
    unchanged();
  }
  fail = 'sun:view';
  expect(() => backend.createShadowMap('sun', 512)).toThrow('view');
  unchanged();
  fail = 'ure.backbuffer.depth';
  expect(() => backend.resize(64, 64)).toThrow('allocate');
  backend.resize(32, 32);
  unchanged();
  fail = '';
  allocations = 0;
  expect(() => backend.createFramebuffer({ ...desc, width: 8193 })).toThrow(RangeError);
  expect(() => backend.createShadowMap('sun', 8193)).toThrow(RangeError);
  expect(() => backend.resize(32, 8193)).toThrow(RangeError);
  expect(allocations).toBe(0);
  backend.createFramebuffer({ ...desc, width: 64 });
  backend.createShadowMap('sun', 512);
  backend.resize(64, 64);
  expect(spy.liveTextures.size).toBe(before.size);
  backend.dispose();
  expect(spy.liveTextures.size).toBe(0);
});
