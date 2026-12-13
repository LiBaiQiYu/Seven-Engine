import { it, expect } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Matrix4, Frustum, Vector3 } from '@ure/math';
import { ForwardRenderer, type RibbonBatch, RIBBON_VERTEX_FLOATS } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('streams independent ribbon batches, shares depth and reuses pipelines across frames', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const pipeline = device.createRenderPipeline;
  const blends: unknown[] = [],
    uploads: number[] = [],
    params: number[][] = [];
  const vertices = new Float32Array(24 * RIBBON_VERTEX_FLOATS);
  device.createRenderPipeline = (d) => {
    if (d.vertex.entryPoint === 'vs_ribbon') {
      expect(d.vertex.buffers[0]).toMatchObject({ arrayStride: 48, stepMode: 'vertex' });
      expect(d.depthStencil).toMatchObject({ depthWriteEnabled: false, depthCompare: 'less' });
      blends.push(d.fragment?.targets[0]?.blend?.color);
    }
    return pipeline(d);
  };
  device.queue.writeBuffer = (_b, _o, data, _start, size) => {
    if (data === vertices) uploads.push(size ?? 0);
    if (data instanceof Float32Array && data.length === 32 && data[19] === 6.25)
      params.push([data[20] ?? 0, data[21] ?? 0, data[22] ?? 0, data[27] ?? 0]);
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
  const beam = {
    id: 'beam',
    vertices,
    vertexCount: 6,
    coreSharpness: 6.25,
    coreIntensity: 4.5,
    time: 0.25,
    softFadeDistance: 0.5,
  };
  const batches: RibbonBatch[] = [
    beam,
    { ...beam, id: 'trail', vertexCount: 12, blendMode: 'premultiplied' },
    { ...beam, id: 'arc', blendMode: 'alpha', softFadeDistance: 0 },
    { ...beam, id: 'bad', vertexCount: 30 },
  ];
  const draw = () =>
    renderer.renderFrame(camera, viewport, [], undefined, undefined, [], null, [], [], batches);
  expect(draw().framebufferCopies).toBe(1);
  expect(uploads).toEqual([72, 144, 72]);
  expect(params).toEqual([
    [4.5, 0.25, 0, 0.5],
    [4.5, 0.25, 1, 0.5],
    [4.5, 0.25, 0, 0],
  ]);
  expect(blends).toEqual([
    { srcFactor: 'src-alpha', dstFactor: 'one' },
    { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
  ]);
  const buffers = [...spy.liveBuffers];
  beam.time = 1;
  draw();
  expect(params[3]?.[1]).toBe(1);
  expect([...spy.liveBuffers]).toEqual(buffers);
  beam.vertexCount = 24;
  draw();
  expect(uploads.slice(-3)).toEqual([288, 144, 72]);
  expect(blends).toHaveLength(3);
  renderer.environment.refraction.quality = 'fallback';
  expect(draw().framebufferCopies).toBe(0);
  expect(params.at(-3)?.[3]).toBe(0);
  renderer.environment.refraction.quality = 'half';
  expect(draw().framebufferCopies).toBe(1);
  expect(params.at(-3)?.[3]).toBe(0.5);
  renderer.environment.postProcess.enabled = false;
  expect(draw().framebufferCopies).toBe(0);
  expect(params.at(-3)?.[3]).toBe(0);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});
