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
  const pose = data.slice();
  pose[0] = 77;
  expect(renderer.updateMeshVertices(box.id, 0, pose)).toBe(true);
  const expected = pose.slice();
  pose.fill(-10);
  backend.simulateDeviceLost();
  const duringLoss = renderer.updateMeshVertices(box.id, 0, data);
  expect(oldWrite).toHaveBeenCalledTimes(1);
  expect(first.spy.liveBuffers.size).toBe(0);
  const next = createMockWebGpuDevice();
  const write = vi.spyOn(next.device.queue, 'writeBuffer');
  backend.restoreWithDevice(next.device);
  const creation = write.mock.calls.find(
    (call) => call[2] instanceof Float32Array && call[2].length === data.length,
  );
  expect(creation?.[2]).toEqual(expected);
  expect(duringLoss).toBe(false);
  const restored = creation?.[0];
  expect(restored).toBeDefined();
  write.mockClear();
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

it.each([true, false])('retains only accepted prefixes over two losses (dynamic=%s)', (dynamic) => {
  const first = createMockWebGpuDevice();
  const backend = new WebGPUBackend(first);
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const mesh = createBoxGeometry();
  const source = mesh.primitives[0]?.vertices.data;
  if (!source) throw new Error('Missing vertices');
  const original = source.slice();
  const expected = source.slice();
  renderer.uploadMesh(mesh, dynamic);
  if (dynamic) source.fill(-33);
  const view = Float32Array.of(-1, 77, 88, -2).subarray(1, 3);
  expect(renderer.updateMeshVertices(mesh.id, 0, view)).toBe(true);
  expected.set(view);
  view.fill(-9);
  expect(renderer.updateMeshVertices(mesh.id, 0, view.subarray(1))).toBe(true);
  expected[0] = -9;
  view.fill(0);
  if (!dynamic) expect(source).toEqual(original);
  const spy = vi.spyOn(backend, 'updateMeshVertices');
  for (const index of [-1, 0.5, 1, NaN])
    expect(renderer.updateMeshVertices(mesh.id, index, view)).toBe(false);
  for (const length of [0, source.length + 1])
    expect(renderer.updateMeshVertices(mesh.id, 0, new Float32Array(length))).toBe(false);
  expect(spy).not.toHaveBeenCalled();
  spy.mockReturnValueOnce(false);
  expect(renderer.updateMeshVertices(mesh.id, 0, view)).toBe(false);
  const create = vi.spyOn(backend, 'createMesh');
  let live = first.spy.liveBuffers;
  for (let i = 0; i < 2; i++) {
    backend.simulateDeviceLost();
    expect(live.size).toBe(0);
    expect(renderer.updateMeshVertices(mesh.id, 0, view)).toBe(false);
    const next = createMockWebGpuDevice();
    live = next.spy.liveBuffers;
    backend.restoreWithDevice(next.device);
    const restored = create.mock.calls[i]?.[0].primitives[0]?.vertexData;
    expect(restored).toEqual(expected);
    expect(restored).toBe(create.mock.calls[0]?.[0].primitives[0]?.vertexData);
  }
  renderer.destroyMesh(mesh.id);
  renderer.destroyMesh(mesh.id);
  renderer.dispose();
  backend.dispose();
  expect(live.size).toBe(0);
});
