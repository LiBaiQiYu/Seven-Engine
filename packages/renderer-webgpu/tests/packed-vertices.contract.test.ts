import { expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import type { GpuPrimitiveDesc } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('converts mixed integer attributes and preserves untouched bytes on partial updates', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const values = new Float32Array(10).subarray(1, 9);
  const view = new DataView(values.buffer, values.byteOffset);
  for (const offset of [0, 16]) {
    view.setUint16(offset, 512, true);
    view.setUint16(offset + 2, 1025, true);
    view.setUint8(offset + 4, 255);
    view.setUint8(offset + 5, 128);
    view.setUint8(offset + 6, 0);
    view.setUint16(offset + 8, 65535, true);
    view.setUint16(offset + 10, 32768, true);
  }
  const prim: GpuPrimitiveDesc = {
    topology: 'lines',
    vertexCount: 2,
    triangleCount: 0,
    strideBytes: 16,
    vertexData: values,
    attributes: [
      {
        location: 0,
        type: 'uint16',
        components: 2,
        normalized: false,
        strideBytes: 16,
        offsetBytes: 0,
      },
      {
        location: 1,
        type: 'uint8',
        components: 3,
        normalized: true,
        strideBytes: 16,
        offsetBytes: 4,
      },
      {
        location: 2,
        type: 'uint16',
        components: 2,
        normalized: true,
        strideBytes: 16,
        offsetBytes: 8,
      },
    ],
  };
  const uploads: Float32Array[] = [];
  const sizes: (number | undefined)[] = [];
  device.queue.writeBuffer = (_buffer, _offset, data, _start, size) => {
    if (data instanceof Float32Array) {
      uploads.push(data);
      sizes.push(size);
    }
  };
  const mesh = backend.createMesh({ id: 'mixed', primitives: [prim] });
  const row = [512, 1025, 0, 1, Math.fround(128 / 255), 0, 1, Math.fround(32768 / 65535)];
  expect(Array.from(uploads[0] ?? [])).toEqual([...row, ...row]);
  values.fill(0);
  const prefix = new Float32Array(4).subarray(1, 2);
  new DataView(prefix.buffer, prefix.byteOffset).setUint16(0, 777, true);
  expect(backend.updateMeshVertices(mesh, 0, prefix)).toBe(true);
  expect(uploads[1]).toBe(uploads[0]);
  expect(sizes[1]).toBe(8);
  expect(Array.from(uploads[1] ?? [])).toEqual([777, 0, ...row.slice(2), ...row]);
  expect(backend.updateMeshVertices(mesh, 0, new Float32Array(9))).toBe(false);
  expect(uploads).toHaveLength(2);
  const live = spy.liveBuffers.size;
  expect(() =>
    backend.createMesh({ id: 'bad', primitives: [prim, { ...prim, vertexCount: 3 }] }),
  ).toThrow(RangeError);
  expect(spy.liveBuffers.size).toBe(live);
  backend.dispose();
  expect(spy.liveBuffers.size).toBe(0);
});
