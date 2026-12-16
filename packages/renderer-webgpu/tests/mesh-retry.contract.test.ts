import { expect, it, vi } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';
import { createBoxGeometry } from '@ure/geometry';
import { meshToGpuMeshDesc } from '@ure/renderer-core';

it('rolls back every buffer of a failed multi-primitive replacement', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const box = meshToGpuMeshDesc(createBoxGeometry());
  const prim = box.primitives[0];
  if (!prim) throw Error('missing box');
  const old = backend.createMesh(box);
  const before = new Set(spy.liveBuffers);
  const part = {
    ...prim,
    attributes: prim.attributes.slice(0, 1),
    skinVertexData: new Float32Array(prim.vertexCount * 8),
  };
  const desc = { id: box.id, primitives: [part, part] };
  const write = device.queue.writeBuffer;
  for (let fail = 1; fail <= 6; fail++) {
    let n = 0;
    device.queue.writeBuffer = (...args) => {
      if (++n === fail) throw Error('interrupted');
      write(...args);
    };
    expect(() => backend.createMesh(desc)).toThrow('interrupted');
    expect(spy.liveBuffers.size).toBe(before.size);
    for (const b of before) expect(spy.liveBuffers.has(b)).toBe(true);
  }
  device.queue.writeBuffer = write;
  expect(backend.updateMeshVertices(old, 0, prim.vertexData)).toBe(true);
  backend.createMesh(desc);
  backend.dispose();
  expect(spy.liveBuffers.size).toBe(0);
});

it('does not replay a rejected packed suffix when a shorter prefix succeeds', () => {
  const { device, context } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const data = new Float32Array([1, 2, 3, 0]);
  new Uint8Array(data.buffer)[12] = 255;
  const mesh = backend.createMesh({
    id: 'partial',
    primitives: [
      {
        vertexCount: 1,
        vertexData: data,
        triangleCount: 0,
        topology: 'points',
        strideBytes: 16,
        attributes: [
          {
            location: 0,
            type: 'float32',
            components: 3,
            normalized: false,
            strideBytes: 16,
            offsetBytes: 0,
          },
          {
            location: 2,
            type: 'uint8',
            components: 2,
            normalized: true,
            strideBytes: 16,
            offsetBytes: 12,
          },
        ],
      },
    ],
  });
  const write = vi.spyOn(device.queue, 'writeBuffer');
  write.mockImplementationOnce(() => {
    throw Error('rejected');
  });
  expect(() => backend.updateMeshVertices(mesh, 0, new Float32Array(4))).toThrow('rejected');
  backend.updateMeshVertices(mesh, 0, new Float32Array([7]));
  expect(write.mock.calls.at(-1)?.[2]).toEqual(new Float32Array([7, 2, 3, 0, 0, 0, 1, 0]));
  backend.dispose();
});
