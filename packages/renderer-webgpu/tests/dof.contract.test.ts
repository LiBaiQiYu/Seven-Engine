import { it, expect } from 'vitest';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createDefaultEnvironment } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('requires depth and camera for HDR bokeh, supports FXAA and reuses both TAA inputs', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const entries: string[] = [];
  const pipeline = device.createRenderPipeline;
  device.createRenderPipeline = (d) => {
    entries.push(d.fragment?.entryPoint ?? '');
    return pipeline(d);
  };
  let groups = 0;
  device.createBindGroup = () => {
    groups++;
    return {};
  };
  const settings: number[][] = [];
  device.queue.writeBuffer = (_b, _o, data) => {
    if (data instanceof Float32Array && data.length === 112)
      settings.push(Array.from(data.slice(72, 79)));
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const { taa, postProcess: c } = createDefaultEnvironment();
  c.bloomEnabled = false;
  c.fxaaEnabled = c.dofEnabled = true;
  c.dofFocusDistance = c.dofFocusRange = c.dofMaxBlur = undefined;
  const projection = new Matrix4().perspective(0.8, 1, 0.25, 40, backend.clipDepth);
  const camera = {
    viewMatrix: new Matrix4(),
    projectionMatrix: projection,
    viewProjectionMatrix: projection,
    near: 0.25,
    far: 40,
    worldPosition: Vector3.ZERO,
    frustum: new Frustum(),
  };
  const make = (width: number, depthAttachment = true) =>
    backend.createFramebuffer({ id: 'dof', width, height: 301, depthAttachment });
  let src = make(501, false);
  const draw = (hasCamera = true) => {
    const n = spy.drawCalls;
    backend.renderPostProcess(
      src,
      computeViewportMetrics(
        { logicalWidth: src.width, logicalHeight: 301, devicePixelRatio: 1 },
        QUALITY_PRESETS.balanced,
      ),
      c,
      null,
      null,
      null,
      null,
      hasCamera
        ? { config: taa, unjitteredCamera: camera, jitterNdcX: 0, jitterNdcY: 0, frameIndex: 0 }
        : null,
    );
    return spy.drawCalls - n;
  };
  expect(draw()).toBe(2);
  src = make(501);
  expect(draw(false)).toBe(2);
  expect(entries).not.toContain('fs_dof');
  const baseline = spy.liveTextures.size;
  expect(draw()).toBe(3);
  expect(entries).toContain('fs_dof');
  expect(spy.liveTextures.size).toBe(baseline + 1);
  expect(settings.at(-1)).toEqual([10, 4.5, 6, 0, 0.25, 40, 0]);
  c.dofFocusDistance = 4;
  c.dofFocusRange = 2;
  c.dofMaxBlur = 7.5;
  projection.orthographic(-3, 3, -3, 3, 0.25, 40, backend.clipDepth);
  taa.enabled = true;
  expect(draw()).toBe(3);
  expect(settings.at(-1)).toEqual([4, 2, 7.5, 0, 0.25, 40, 1]);
  draw();
  const warm = groups;
  draw();
  draw();
  expect(groups).toBe(warm);
  src = make(503);
  draw();
  expect([...spy.liveTextures].filter((t) => t.width === 501)).toHaveLength(0);
  c.dofEnabled = taa.enabled = false;
  expect(draw()).toBe(2);
  expect(spy.liveTextures.size).toBe(baseline);
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
