import { Matrix4, Frustum, Vector3 } from '@ure/math';
import { it, expect } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createDefaultEnvironment } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('reuses HDR bloom and FXAA targets and replaces them on resize', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const config = createDefaultEnvironment().postProcess;
  const source = backend.createFramebuffer({ id: 'scene', width: 801, height: 603 });
  const baseline = spy.liveTextures.size;
  const draw = (width: number) =>
    backend.renderPostProcess(
      source,
      computeViewportMetrics(
        { logicalWidth: width, logicalHeight: 603, devicePixelRatio: 1 },
        QUALITY_PRESETS.balanced,
      ),
      config,
    );
  draw(801);
  expect(spy.drawCalls).toBe(5);
  expect(spy.liveTextures.size).toBe(baseline + 3);
  const original = [...spy.liveTextures];
  draw(801);
  expect([...spy.liveTextures]).toEqual(original);
  draw(600);
  expect(spy.liveTextures.size).toBe(baseline + 3);
  expect([...spy.liveTextures].filter((x) => !original.includes(x))).toHaveLength(3);
  config.fxaaEnabled = config.bloomEnabled = false;
  draw(600);
  expect(spy.drawCalls).toBe(16);
  expect(spy.liveTextures.size).toBe(baseline);
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});

it('builds conservative depth levels on demand and releases them across resize and mode switches', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const create = device.createTexture,
    bind = device.createBindGroup;
  const blends: number[] = [];
  const previous: number[] = [];
  device.queue.writeBuffer = (_buffer, _offset, data) => {
    if (data instanceof Float32Array && data.length === 84) {
      blends.push(data[81] ?? -1);
      previous.push(data[48] ?? -1);
    }
  };
  const counts: number[] = [];
  let groups = 0;
  device.createTexture = (d) => {
    if (d.format === 'r32float') counts.push(d.mipLevelCount ?? 1);
    return create(d);
  };
  device.createBindGroup = (d) => {
    groups++;
    return bind(d);
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const environment = createDefaultEnvironment();
  const { ssr, postProcess } = environment;
  postProcess.fxaaEnabled = postProcess.bloomEnabled = false;
  ssr.enabled = true;
  ssr.debugView = 'hiz-depth';
  const projectionMatrix = new Matrix4().perspective(1, 1, 0.1, 100, backend.clipDepth);
  const camera = {
    viewMatrix: new Matrix4(),
    projectionMatrix,
    viewProjectionMatrix: projectionMatrix,
    worldPosition: Vector3.ZERO,
    frustum: new Frustum(),
    near: 0.1,
    far: 100,
  };
  const make = (height: number) =>
    backend.createFramebuffer({ id: 'scene', width: 617, height, colorAttachments: 2 });
  let source = make(385);
  const draw = () =>
    backend.renderPostProcess(
      source,
      computeViewportMetrics(
        { logicalWidth: 617, logicalHeight: source.height, devicePixelRatio: 1 },
        QUALITY_PRESETS.balanced,
      ),
      postProcess,
      null,
      null,
      { camera, config: ssr, environment },
    );
  const baseline = spy.liveTextures.size;
  draw();
  expect(counts).toEqual([7]);
  expect(spy.drawCalls).toBe(9);
  const allocated = groups;
  draw();
  expect(groups).toBe(allocated);
  source = make(385);
  draw();
  expect(groups).toBeGreaterThan(allocated);
  source = make(7);
  draw();
  expect(counts).toEqual([7, 3]);
  expect(spy.liveTextures.size).toBe(baseline + 2);
  ssr.debugView = 'ssr-only';
  ssr.hiZEnabled = false;
  const before = spy.drawCalls;
  draw();
  expect(spy.drawCalls - before).toBe(6);
  expect(spy.liveTextures.size).toBe(baseline + 5);
  expect(counts).toEqual([7, 3]);
  draw();
  const warm = groups;
  ssr.debugView = 'final';
  draw();
  expect(groups).toBe(warm);
  ssr.halfResolution = true;
  ssr.hiZEnabled = true;
  draw();
  expect(counts).toEqual([7, 3, 3]);
  expect(blends).toEqual([0, Math.fround(ssr.temporalBlend), Math.fround(ssr.temporalBlend), 0]);
  expect(previous[1]).toEqual(projectionMatrix.elements[0]);
  expect([...spy.liveTextures].filter((t) => t.width === 308 && t.height === 3)).toHaveLength(4);
  ssr.enabled = false;
  draw();
  expect(spy.liveTextures.size).toBe(baseline);
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
