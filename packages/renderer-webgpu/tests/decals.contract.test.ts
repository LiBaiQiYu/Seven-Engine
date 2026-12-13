import { it, expect } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Matrix4, Vector3, Frustum } from '@ure/math';
import { createPlaneGeometry } from '@ure/geometry';
import { type DecalDesc, ForwardRenderer, Material } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('projects ordered decals from one depth copy and reuses independent slots', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const pipeline = device.createRenderPipeline,
    bind = device.createBindGroup;
  let groups = 0;
  const stages: string[] = [];
  const masks: number[] = [];
  const wetness: number[] = [];
  const loads: string[] = [];
  const encoder = device.createCommandEncoder;
  device.createCommandEncoder = () => {
    const enc = encoder(),
      begin = enc.beginRenderPass;
    enc.beginRenderPass = (d) => {
      const second = d.colorAttachments[1];
      if (second) {
        loads.push(second.loadOp);
        if (second.loadOp === 'clear')
          expect(second.clearValue).toEqual({ r: 0.5, g: 0.5, b: 1, a: 0 });
      }
      const pass = begin(d);
      pass.setBlendConstant = (v) => wetness.push(v.a);
      return pass;
    };
    return enc;
  };
  device.createBindGroup = (d) => {
    groups++;
    return bind(d);
  };
  device.createRenderPipeline = (d) => {
    if (d.fragment?.entryPoint === 'fs_decal_mrt') {
      masks.push(d.fragment.targets[1]?.writeMask ?? -1);
      expect(d.primitive.cullMode).toBe('front');
      expect(d.depthStencil).toMatchObject({ depthWriteEnabled: false, depthCompare: 'always' });
      expect(d.fragment.targets[0]?.blend?.color).toEqual({
        srcFactor: 'src-alpha',
        dstFactor: 'one-minus-src-alpha',
      });
    }
    stages.push(d.fragment?.entryPoint ?? '');
    return pipeline(d);
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  env.shadows.enabled = false;
  env.refraction.quality = 'half';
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

  const mesh = renderer.uploadMesh(createPlaneGeometry());
  const items = [
    {
      mesh,
      material: new Material({ id: 'floor' }),
      worldMatrix: new Matrix4().makeTranslation(0, -1, -4),
    },
  ];
  const stamp = {
    id: 'stamp',
    position: new Vector3(0, -1, -4),
    size: new Vector3(1, 1, 1),
    layerOrder: 2,
    opacity: 0.7,
  };
  const stamps: DecalDesc[] = [
    { ...stamp, pattern: 'puddle', wetnessBoost: 0.65 },
    { ...stamp, roughnessOverride: 0.22, id: 'early', layerOrder: 1, opacity: 0.4 },
    { ...stamp, id: 'expired', age: 1, lifetime: 1 },
  ];
  const draw = () =>
    renderer.renderFrame(camera, viewport, items, undefined, undefined, [], null, stamps);
  const writes: number[] = [];
  const slots = new Set<object>();
  device.queue.writeBuffer = (buffer, _offset, data) => {
    if (data instanceof Float32Array && data.length === 100) {
      slots.add(buffer);
      writes.push(data[75] ?? 0);
    }
  };
  expect(spy.shaderModules).not.toContain('ure.wgsl.decal');
  expect(draw().decalCalls).toBe(2);
  expect(backend.submittedDecalCalls).toBe(2);
  expect(spy.depthCopies).toBe(1);
  expect(slots.size).toBe(2);
  expect(writes[0]).toBeCloseTo(0.4);
  expect(writes[1]).toBeCloseTo(0.7);
  const count = groups;
  draw();
  expect(groups).toBe(count);
  expect(slots.size).toBe(2);
  expect(masks).toEqual([4, 15]);
  expect(wetness).toContain(0.65);
  expect(loads.slice(0, 2)).toEqual(['clear', 'load']);
  expect(stages).toContain('fs_main_mrt');
  stamps.length = 0;
  expect(draw().decalCalls).toBe(0);
  expect(spy.depthCopies).toBe(2);
  expect(stages).toContain('fs_main');
  env.ssr.enabled = true;
  env.ssr.debugView = 'normals-roughness';
  draw();
  expect(stages).toContain('fs_surface');
  expect(stages.filter((s) => s === 'fs_main_mrt')).toHaveLength(1);
  stamps.push({ ...stamp, id: 'wet', layerOrder: 1, wetnessBoost: 0.3 }, stamp);
  draw();
  expect(masks.slice(-2)).toEqual([12, 0]);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
