import { expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { ForwardRenderer } from '@ure/renderer-core';
import { WebGPUBackend, type GpuBufferLike } from '@ure/renderer-webgpu';
import { CLIP_FULL_MESH_FLOATS } from '../src/mesh-uniforms';
import { WGSL_PBR_SHADER } from '../src/wgsl-pbr';
import { createMockWebGpuDevice } from './mock-device';

it('uploads only changed grass ranges, separates live inputs and retires idle batches', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  env.sky.enabled = env.postProcess.enabled = env.shadows.enabled = false;
  const viewport = computeViewportMetrics(
    { logicalWidth: 400, logicalHeight: 400, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
  const vp = new Matrix4().perspective(1, 1, 0.1, 20, 'zero-to-one');
  const camera = {
    viewMatrix: new Matrix4(),
    projectionMatrix: vp,
    viewProjectionMatrix: vp,
    near: 0.1,
    far: 20,
    worldPosition: Vector3.ZERO,
    frustum: new Frustum().setFromViewProjection(vp),
  };
  const instanceData = new Float32Array(28).subarray(4);
  const green = { r: 0, g: 1, b: 0, a: 1 };
  const interactors = Array.from({ length: 9 }, (_, x) => ({ x, y: 0, z: 1, radius: 2 }));
  const batch = {
    id: 'grass',
    bladeMesh: renderer.uploadMesh(createBoxGeometry()),
    instanceData,
    instanceCount: 2,
    instanceVersion: 0,
    baseColor: green,
    tipColor: green,
    interactors,
  };
  const uploads: number[] = [];
  const buffers: GpuBufferLike[] = [];
  const liveInputs = new Set<GpuBufferLike>();
  let motion: number[] = [];
  device.queue.writeBuffer = (buffer, _offset, data, _start, size) => {
    if (data === instanceData) {
      uploads.push(size ?? 0);
      buffers.push(buffer);
    }
    if (data instanceof Float32Array && data.length === 56) {
      liveInputs.add(buffer);
      motion = Array.from(data);
    }
  };
  function draw() {
    return renderer.renderFrame(camera, viewport, [], undefined, undefined, [], null, [], [batch]);
  }
  env.wind.enabled = true;
  env.wind.impulses.push({ x: 1, y: 0, z: 0, radius: 2, strength: 4, progress: 0.5 });
  expect(draw().grassBlades).toBe(2);
  expect(motion.slice(16, 21)).toEqual([4, 0.5, 0, 0, 8]);
  expect(motion.slice(-4)).toEqual([7, 0, 1, 2]);
  env.wind.enabled = false;
  interactors.length = 0;
  draw();
  expect(motion[4]).toBe(0);
  expect(motion.slice(8, 21)).toEqual(Array(13).fill(0));
  expect(spy.drawIndexedCalls).toBe(2);
  expect(uploads).toEqual([16]);
  batch.instanceVersion++;
  draw();
  expect(buffers[1]).toBe(buffers[0]);
  batch.instanceCount = 3;
  draw();
  expect(uploads).toEqual([16, 16, 24]);
  expect(buffers[2]).not.toBe(buffers[0]);
  const first = buffers[0],
    grown = buffers[2];
  if (!first || !grown) throw new Error('Missing grass buffer');
  expect(spy.liveBuffers.has(first)).toBe(false);
  batch.instanceCount = 0;
  draw();
  expect(spy.liveBuffers.has(grown)).toBe(false);
  // Two batches may share a source view but need independent motion uniforms.
  const second = {
    ...batch,
    id: 'other',
    instanceCount: 1,
    instanceVersion: undefined,
    interactors: [{ x: 3, y: 0, z: 0, radius: 2 }],
  };
  batch.instanceCount = 2;
  const both = [batch, second];
  liveInputs.clear();
  uploads.length = 0;
  for (let i = 0; i < 2; i++) {
    const stats = renderer.renderFrame(
      camera,
      viewport,
      [],
      undefined,
      undefined,
      [],
      null,
      [],
      both,
    );
    expect(stats.grassCalls).toBe(2);
    expect(stats.grassBlades).toBe(3);
    expect(motion[20]).toBe(1);
  }
  expect(liveInputs.size).toBe(2);
  expect(uploads).toEqual([16, 8]);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveBuffers.size).toBe(0);
});

it('binds full CLIP_FULL_MESH_FLOATS uniform size and avoids duplicate @group(0) bindings in WGSL_PBR_SHADER', () => {
  const seenBindings = new Map<number, string>();
  const re = /@group\(0\)\s+@binding\((\d+)\)\s+var(?:<[^>]+>)?\s+(\w+)/g;
  let match: RegExpExecArray | null = re.exec(WGSL_PBR_SHADER);
  while (match !== null) {
    const slot = Number(match[1]);
    const name = match[2] ?? '';
    expect(
      seenBindings.has(slot),
      `duplicate binding ${slot}: ${seenBindings.get(slot)} vs ${name}`,
    ).toBe(false);
    seenBindings.set(slot, name);
    match = re.exec(WGSL_PBR_SHADER);
  }
  expect(seenBindings.get(27)).toBe('grass');

  const { device, context } = createMockWebGpuDevice();
  const capturedBinding0Sizes: number[] = [];
  const origCreateBindGroup = device.createBindGroup.bind(device);
  device.createBindGroup = (desc) => {
    const b0 = desc.entries.find((e) => e.binding === 0);
    if (
      b0 &&
      typeof b0.resource === 'object' &&
      b0.resource !== null &&
      'buffer' in b0.resource &&
      typeof b0.resource.buffer === 'object' &&
      b0.resource.buffer !== null &&
      'size' in b0.resource.buffer &&
      typeof b0.resource.buffer.size === 'number'
    ) {
      capturedBinding0Sizes.push(b0.resource.buffer.size);
    }
    return origCreateBindGroup(desc);
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  renderer.environment.sky.enabled =
    renderer.environment.postProcess.enabled =
    renderer.environment.shadows.enabled =
      false;
  const viewport = computeViewportMetrics(
    { logicalWidth: 400, logicalHeight: 400, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
  const vp = new Matrix4().perspective(1, 1, 0.1, 20, 'zero-to-one');
  const camera = {
    viewMatrix: new Matrix4(),
    projectionMatrix: vp,
    viewProjectionMatrix: vp,
    near: 0.1,
    far: 20,
    worldPosition: Vector3.ZERO,
    frustum: new Frustum().setFromViewProjection(vp),
  };
  renderer.renderFrame(
    camera,
    viewport,
    [],
    undefined,
    undefined,
    [],
    null,
    [],
    [
      {
        id: 'grass-size-check',
        bladeMesh: renderer.uploadMesh(createBoxGeometry()),
        instanceData: new Float32Array(8),
        instanceCount: 1,
        instanceVersion: 1,
        baseColor: { r: 0, g: 1, b: 0, a: 1 },
        tipColor: { r: 0, g: 1, b: 0, a: 1 },
      },
    ],
  );
  expect(capturedBinding0Sizes.length).toBeGreaterThanOrEqual(1);
  for (const size of capturedBinding0Sizes) {
    expect(size).toBeGreaterThanOrEqual(CLIP_FULL_MESH_FLOATS * 4);
  }
  renderer.dispose();
  backend.dispose();
});
