import { it, expect } from 'vitest';
import { Matrix4, Vector3, Frustum } from '@ure/math';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createDefaultEnvironment } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('alternates HDR history, excludes motion diagnostics and restores FXAA when TAA stops', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const bind = device.createBindGroup,
    pipeline = device.createRenderPipeline;
  let groups = 0;
  const entries: string[] = [],
    valid: number[] = [],
    sharp: number[] = [],
    previous: number[] = [];
  device.createBindGroup = (d) => {
    groups++;
    return bind(d);
  };
  device.createRenderPipeline = (d) => {
    entries.push(d.fragment?.entryPoint ?? '');
    return pipeline(d);
  };
  device.queue.writeBuffer = (_b, _o, d) => {
    if (!(d instanceof Float32Array)) return;
    if (d.length === 36) {
      valid.push(d[34] ?? -1);
      previous.push(d[28] ?? -1);
    }
    if (d.length === 112) sharp.push(d[11] ?? -1);
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const { taa, postProcess } = createDefaultEnvironment();
  taa.enabled = true;
  postProcess.fxaaEnabled = postProcess.bloomEnabled = true;
  const vp = new Matrix4();
  const camera = {
    viewMatrix: new Matrix4(),
    projectionMatrix: new Matrix4(),
    viewProjectionMatrix: vp,
    near: 0.1,
    far: 40,
    worldPosition: Vector3.ZERO,
    frustum: new Frustum(),
  };
  const make = (width: number) => backend.createFramebuffer({ id: 'scene', width, height: 301 });
  let src = make(501);
  const draw = () =>
    backend.renderPostProcess(
      src,
      computeViewportMetrics(
        { logicalWidth: src.width, logicalHeight: 301, devicePixelRatio: 1 },
        QUALITY_PRESETS.balanced,
      ),
      postProcess,
      null,
      null,
      null,
      null,
      { config: taa, unjitteredCamera: camera, jitterNdcX: 0, jitterNdcY: 0, frameIndex: 0 },
    );
  vp.makeTranslation(1, 0, 0);
  draw();
  vp.makeTranslation(2, 0, 0);
  draw();
  const warm = groups;
  taa.debugView = 'motion-vectors';
  draw();
  taa.debugView = 'final';
  draw();
  expect(groups).toBe(warm);
  expect(entries).toContain('fs_taa');
  expect(entries).not.toContain('fs_fxaa');
  expect(sharp[0]).toBeCloseTo(taa.sharpenStrength);
  expect(sharp[2]).toBe(0);
  expect(previous.slice(1, 3)).toEqual([1, 2]);
  vp.makeTranslation(3, 0, 0);
  src = make(501);
  draw();
  expect(previous.at(-1)).toBe(3);
  draw();
  src = make(503);
  draw();
  expect([...spy.liveTextures].filter((t) => t.width === 501)).toHaveLength(0);
  draw();
  taa.enabled = false;
  draw();
  expect(entries).toContain('fs_fxaa');
  expect(sharp.at(-1)).toBe(0);
  taa.enabled = true;
  draw();
  src = backend.createFramebuffer({ id: 'scene', width: 503, height: 301, depthAttachment: false });
  draw();
  expect(sharp.at(-1)).toBe(0);
  expect(valid).toEqual([0, 1, 1, 0, 0, 1, 0, 1, 0]);
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
