import { it, expect } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Matrix4, Vector3, Frustum } from '@ure/math';
import { createPlaneGeometry } from '@ure/geometry';
import { ForwardRenderer, Material } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('shares the seabed snapshot, reuses draw slots and resolves underwater before bloom', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const pipeline = device.createRenderPipeline,
    bind = device.createBindGroup;
  let groups = 0;
  const stages: string[] = [];
  device.createBindGroup = (d) => {
    groups++;
    return bind(d);
  };
  device.createRenderPipeline = (d) => {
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

  const mesh = renderer.uploadMesh(createPlaneGeometry({ widthSegments: 8, depthSegments: 8 }));
  const items = [0, 1].map((i) => ({
    mesh,
    material: new Material({
      id: 'water' + i,
      shadingModel: 'water',
      water: { waterfallMode: i === 1, waterfallFlowSpeed: 3.5, waterfallFoamIntensity: 0.75 },
    }),
    worldMatrix: new Matrix4().makeTranslation(i, -1, -4),
  }));
  env.underwater.enabled = true;
  env.underwater.submersion = 1;
  const draw = () => renderer.renderFrame(camera, viewport, items);
  expect(spy.shaderModules).not.toContain('ure.wgsl.water');
  const modes: number[] = [];
  device.queue.writeBuffer = (_buffer, _offset, data) => {
    if (data instanceof Float32Array && data.length === 192) {
      modes.push(data[155] ?? -1);
      expect(data[174]).toBe(3.5);
      expect(data[175]).toBe(0.75);
    }
  };
  const stats = draw();
  expect(modes.sort()).toEqual([0, 1]);
  expect(stats.waterCalls).toBe(2);
  expect(stats.framebufferCopies).toBe(1);
  expect(spy.shaderModules.filter((s) => s === 'ure.wgsl.water')).toHaveLength(1);
  expect(stages).toContain('fs_underwater');
  expect(stages.indexOf('fs_underwater')).toBeLessThan(stages.indexOf('fs_extract'));
  const textures = [...spy.liveTextures],
    buffers = [...spy.liveBuffers],
    count = groups;
  for (const item of items) if (item.material.water) item.material.water.time += 1;
  draw();
  expect(groups).toBe(count);
  expect([...spy.liveTextures]).toEqual(textures);
  expect([...spy.liveBuffers]).toEqual(buffers);
  const mask = renderer.uploadTexture({
    id: 'overlay',
    width: 1,
    height: 1,
    format: 'rgba8',
    data: new Uint8Array([255, 0, 0, 255]),
    generateMipmaps: false,
  });
  env.worldOverlay.enabled = true;
  env.worldOverlay.texture = mask;
  draw();
  expect(groups).toBe(count + 2);
  renderer.updateTexture(mask.id, new Uint8Array([0, 255, 0, 255]));
  draw();
  expect(groups).toBe(count + 2);
  expect([...spy.liveBuffers]).toEqual(buffers);
  env.worldOverlay.enabled = false;
  renderer.destroyTexture(mask.id);
  env.underwater.submersion = 0;
  draw();
  expect(spy.liveTextures.size).toBe(textures.length - 1);
  env.refraction.quality = 'fallback';
  expect(draw().waterCalls).toBe(2);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
