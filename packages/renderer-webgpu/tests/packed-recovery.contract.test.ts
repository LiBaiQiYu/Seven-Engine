import { expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { Mesh, MeshPrimitive } from '@ure/geometry';
import { ForwardRenderer } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it.each([true, false])('restores only accepted packed prefixes (dynamic %s)', (dynamic) => {
  const first = createMockWebGpuDevice();
  const backend = new WebGPUBackend(first);
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const data = new Float32Array(2);
  new Uint8Array(data.buffer).set([1, 2, 3, 0, 4, 5, 6, 0]);
  const mesh = new Mesh('packed', 'packed', [
    new MeshPrimitive({
      id: 'p',
      topology: 'lines',
      vertices: {
        data,
        vertexCount: 2,
        strideBytes: 4,
        attributes: [
          {
            semantic: 'POSITION',
            location: 0,
            components: 3,
            type: 'uint8',
            strideBytes: 4,
            offsetBytes: 0,
          },
        ],
      },
    }),
  ]);
  renderer.uploadMesh(mesh, dynamic);
  const prefix = new Float32Array(1);
  new Uint8Array(prefix.buffer).set([7, 8, 9, 0]);
  expect(renderer.updateMeshVertices(mesh.id, 0, prefix)).toBe(true);
  expect(new Uint8Array(data.buffer)[0]).toBe(1);
  prefix.fill(0);
  if (dynamic) data.fill(0);
  backend.simulateDeviceLost();
  expect(renderer.updateMeshVertices(mesh.id, 0, prefix)).toBe(false);
  const next = createMockWebGpuDevice();
  const uploads: number[][] = [];
  next.device.queue.writeBuffer = (_buffer, _offset, values) => {
    if (values instanceof Float32Array && values.length === 16) uploads.push(Array.from(values));
  };
  backend.restoreWithDevice(next.device);
  expect(uploads).toContainEqual([7, 8, 9, 0, 0, 0, 0, 0, 4, 5, 6, 0, 0, 0, 0, 0]);
  renderer.dispose();
  backend.dispose();
  expect(next.spy.liveBuffers.size).toBe(0);
});
