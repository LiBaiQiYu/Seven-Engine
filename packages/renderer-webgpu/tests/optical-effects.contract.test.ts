import { it, expect } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Matrix4, Vector3, Frustum } from '@ure/math';
import { createSphereGeometry } from '@ure/geometry';
import { ForwardRenderer, Material } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('keeps optical draws isolated, clears the distortion field and resolves it before bloom', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const pipeline = device.createRenderPipeline,
    encoder = device.createCommandEncoder;
  const stages: string[] = [],
    passes: string[] = [];
  device.createRenderPipeline = (d) => {
    const entry = d.fragment?.entryPoint ?? '';
    stages.push(entry);
    if (entry === 'fs_distortion_mrt') {
      expect(d.fragment?.targets[1]?.writeMask).toBe(15);
      expect(d.fragment?.targets[1]?.blend?.color).toEqual({ srcFactor: 'one', dstFactor: 'one' });
      expect(d.depthStencil).toBeUndefined();
      expect(d.fragment?.targets[0]?.blend?.color).toEqual({ srcFactor: 'one', dstFactor: 'one' });
    }
    return pipeline(d);
  };
  device.createCommandEncoder = () => {
    const enc = encoder(),
      begin = enc.beginRenderPass;
    enc.beginRenderPass = (d) => {
      if (
        d.colorAttachments.length === 2 &&
        !d.depthStencilAttachment &&
        d.colorAttachments[0]?.loadOp === 'clear'
      )
        expect(d.colorAttachments[1]?.clearValue).toEqual({ r: 0, g: 0, b: 0, a: 0 });
      const pass = begin(d);
      pass.setViewport = (_x, _y, w, h) =>
        passes.push(
          [
            w,
            h,
            d.colorAttachments[0]?.loadOp,
            d.depthStencilAttachment?.depthLoadOp ?? 'none',
          ].join('/'),
        );
      return pass;
    };
    return enc;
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
  const mesh = renderer.uploadMesh(createSphereGeometry());
  const portal = new Material({
    id: 'portal',
    transmission: 0.98,
    refractionStyle: 'portal',
    refractionPhase: 0.25,
    refractionThickness: 0.875,
    doubleSided: true,
    refractionDepthPrePass: false,
  });
  const horizons: number[] = [];
  const vortex = new Material({
    id: 'vortex',
    shadingModel: 'distortion',
    distortionHorizonRadius: 0.25,
    distortionRingIntensity: 1.25,
  });
  const projections: number[][] = [];
  device.queue.writeBuffer = (_buffer, _offset, data, _start, size) => {
    if (data instanceof Float32Array && size === 168 && data[155] === 1.25)
      horizons.push(data[150] ?? -1);
    if (data instanceof Float32Array && size === 188 && data[183] === 3)
      projections.push([data[180] ?? -1, data[166] ?? -1, data[185] ?? -1]);
  };
  const items = [
    portal,
    vortex,
    new Material({ id: 'surface', transmission: 0.8, roughness: 0.06, refractionStyle: 'water' }),
    new Material({ id: 'shell', transmission: 0.9, roughness: 0.06, refractionStyle: 'shield' }),
    new Material({ id: 'heat', shadingModel: 'distortion', distortionMode: 'heatwave' }),
    new Material({ id: 'wave', shadingModel: 'distortion', distortionMode: 'shockwave' }),
  ].map((material) => ({ material, mesh, worldMatrix: new Matrix4().makeTranslation(0, 0, -4) }));
  const lines = { vertices: new Float32Array(14), vertexCount: 2, depthTest: true };
  const draw = () => renderer.renderFrame(camera, viewport, items, undefined, undefined, [], lines);
  const stats = draw();
  expect(stats.distortionCalls).toBe(3);
  expect(horizons).toEqual([0.25]);
  expect(stats.refractionCalls).toBe(3);
  expect(projections).toEqual([[1, 0.875, 0.25]]);
  expect(stats.framebufferCopies).toBe(1);
  expect(passes).toContain('320/180/clear/none');
  expect(passes.at(-1)).toBe('640/360/load/load');
  expect(stages).toContain('fs_lens');
  expect(stages).toContain('fs_distortion_mrt');
  expect(stages).toContain('fs_warp');
  expect(stages.indexOf('fs_warp')).toBeLessThan(stages.indexOf('fs_extract'));
  const textures = [...spy.liveTextures],
    buffers = [...spy.liveBuffers],
    count = stages.length;
  vortex.distortionHorizonRadius = 0;
  portal.refractionPhase = 1.5;
  draw();
  expect(projections.at(-1)).toEqual([1, 0.875, 1.5]);
  expect(horizons.at(-1)).toBe(0);
  expect(stages.length).toBe(count);
  expect([...spy.liveTextures]).toEqual(textures);
  expect([...spy.liveBuffers]).toEqual(buffers);
  env.refraction.quality = 'full';
  draw();
  expect(passes).toContain('640/360/clear/none');
  env.refraction.quality = 'fallback';
  const fallback = draw();
  expect(fallback.distortionCalls).toBe(0);
  expect(fallback.framebufferCopies).toBe(0);
  expect(projections.at(-1)).toEqual([0, 0.875, 1.5]);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
