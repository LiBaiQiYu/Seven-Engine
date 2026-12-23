import { it, expect } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Matrix4, Frustum, Vector3 } from '@ure/math';
import { ForwardRenderer, type InstancedBillboardBatch } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('binds velocity only for complete streams, updates particle parameters and reuses both layouts', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const pipeline = device.createRenderPipeline;
  const entries: string[] = [],
    uploads: number[] = [],
    sizes: number[] = [],
    params: number[][] = [];
  const velocities = new Float32Array(12);
  device.createRenderPipeline = (d) => {
    if (d.fragment?.entryPoint === 'fs_billboard') {
      entries.push(d.vertex.entryPoint);
      if (d.vertex.entryPoint === 'vs_stretched')
        expect(d.vertex.buffers[1]).toMatchObject({
          arrayStride: 12,
          stepMode: 'instance',
          attributes: [{ format: 'float32x3', offset: 0, shaderLocation: 3 }],
        });
      else expect(d.vertex.buffers).toHaveLength(1);
    }
    return pipeline(d);
  };
  device.queue.writeBuffer = (_b, _o, data, _start, size) => {
    if (data === velocities) uploads.push(size ?? 0);
    if (data instanceof Float32Array && data.length === 68) {
      sizes.push(size ?? 0);
      params.push([...data.slice(32, 36)]);
      if (data[32] === 1 || data[32] === 2 || data[32] === 4)
        expect(data[44]).toBeCloseTo(
          renderer.environment.sun.intensity * renderer.environment.sun.color.r * 0.55,
        );
    }
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  renderer.environment.shadows.enabled = false;
  const viewport = computeViewportMetrics(
    { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
  const vp = new Matrix4().perspective(1, 16 / 9, 0.1, 30, backend.clipDepth);
  const camera = {
    viewMatrix: new Matrix4(),
    projectionMatrix: vp,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: Vector3.ZERO,
    near: 0.1,
    far: 30,
  };

  const base = {
    id: 'fx',
    instanceData: new Float32Array(48),
    instanceCount: 2,
    stretchFactor: 0.25,
    time: 1.5,
    blendMode: 'premultiplied' as const,
  };
  const batches: InstancedBillboardBatch[] = [
    { ...base, shadingMode: 'spark', velocityData: velocities },
    { ...base, shadingMode: 'fire', velocityData: new Float32Array(5) },
    { ...base, shadingMode: 'smoke' },
    { ...base, shadingMode: 'frost' },
    { ...base, shadingMode: 'electric' },
    base,
  ];
  const draw = () => renderer.renderFrame(camera, viewport, [], undefined, undefined, batches);
  draw();
  expect(params).toEqual([3, 1, 2, 4, 5, 0].map((mode) => [mode, 1.5, 1, 0.25]));
  expect(sizes).toEqual([68, 68, 68, 68, 68, 68]);
  expect(uploads).toEqual([6]);
  const buffers = [...spy.liveBuffers];
  renderer.environment.sun.intensity = 0;
  draw();
  expect([...spy.liveBuffers]).toEqual(buffers);
  batches[0] = {
    ...base,
    instanceCount: 4,
    shadingMode: 'electric',
    time: 2,
    velocityData: velocities,
  };
  draw();
  expect(uploads).toEqual([6, 6, 12]);
  expect(params[12]).toEqual([5, 2, 1, 0.25]);
  batches[0] = base;
  draw();
  expect(uploads).toHaveLength(3);
  expect(entries).toEqual(['vs_stretched', 'vs_billboard']);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});
