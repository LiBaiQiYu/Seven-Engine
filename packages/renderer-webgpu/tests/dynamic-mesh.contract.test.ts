import { expect, it, vi } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { ForwardRenderer, meshToGpuMeshDesc, type IRenderBackend } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('streams only the supplied view into the selected primitive without reallocating', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend: IRenderBackend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const primitive = meshToGpuMeshDesc(createBoxGeometry(), true).primitives[0];
  if (!primitive) throw new Error('Missing box');
  const skinVertexData = new Float32Array(primitive.vertexCount * 8);
  const full = primitive.vertexData.slice();
  const desc = {
    id: 'flags',
    primitives: [primitive, { ...primitive, vertexData: full, skinVertexData }],
  };
  const initialBuffers = spy.liveBuffers.size;
  const allocate = vi.spyOn(device, 'createBuffer');
  const write = vi.spyOn(device.queue, 'writeBuffer');
  const mesh = backend.createMesh(desc);
  const vertexBuffer = write.mock.calls.find((call) => call[2] === full)?.[0];
  expect(vertexBuffer).toBeDefined();
  const view = full.subarray(8, 24);
  allocate.mockClear();
  write.mockClear();
  expect(backend.updateMeshVertices).toBeDefined();
  backend.updateMeshVertices?.(mesh, 1, full);
  backend.updateMeshVertices?.(mesh, 1, view);
  expect(write).toHaveBeenCalledTimes(2);
  for (const [i, data] of [full, view].entries()) {
    const call = write.mock.calls[i];
    expect(call?.[0]).toBe(vertexBuffer);
    expect(call?.[1]).toBe(0);
    expect(call?.[2]).toBe(data);
  }
  expect(allocate).not.toHaveBeenCalled();
  backend.updateMeshVertices?.(mesh, -1, full);
  backend.updateMeshVertices?.(mesh, 2, full);
  backend.updateMeshVertices?.(mesh, 0, new Float32Array(full.length + 1));
  backend.updateMeshVertices?.(mesh, 0, new Float32Array(0));
  backend.destroyMesh(mesh);
  backend.updateMeshVertices?.(mesh, 1, full);
  expect(write).toHaveBeenCalledTimes(2);
  expect(spy.liveBuffers.size).toBe(initialBuffers);
  backend.dispose();
});

it('releases replaced buffers and routes updates to the restored device', () => {
  const first = createMockWebGpuDevice();
  const backend = new WebGPUBackend(first);
  backend.initialize(new CapabilityRegistry());
  const box = createBoxGeometry();
  const data = box.primitives[0]?.vertices.data;
  if (!data) throw new Error('Missing vertices');
  const desc = meshToGpuMeshDesc(box, true);
  const initial = new Set(first.spy.liveBuffers);
  backend.createMesh(desc);
  const original = [...first.spy.liveBuffers].filter((buffer) => !initial.has(buffer));
  const renderer = new ForwardRenderer(backend);
  renderer.uploadMesh(box, true);
  for (const buffer of original) expect(first.spy.liveBuffers.has(buffer)).toBe(false);
  const oldWrite = vi.spyOn(first.device.queue, 'writeBuffer');
  expect(renderer.updateMeshVertices(box.id, 0, data)).toBe(true);
  backend.simulateDeviceLost();
  renderer.updateMeshVertices(box.id, 0, data);
  expect(oldWrite).toHaveBeenCalledTimes(1);
  expect(first.spy.liveBuffers.size).toBe(0);
  const next = createMockWebGpuDevice();
  const write = vi.spyOn(next.device.queue, 'writeBuffer');
  backend.restoreWithDevice(next.device);
  const restored = write.mock.calls.find((call) => call[2] === data)?.[0];
  expect(restored).toBeDefined();
  write.mockClear();
  const pose = data.slice();
  expect(renderer.updateMeshVertices(box.id, 0, pose)).toBe(true);
  expect(write.mock.calls[0]?.[0]).toBe(restored);
  expect(write.mock.calls[0]?.[2]).toBe(pose);
  renderer.destroyMesh(box.id);
  expect(renderer.updateMeshVertices(box.id, 0, data)).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
  renderer.dispose();
  backend.dispose();
  expect(next.spy.liveBuffers.size).toBe(0);
});
