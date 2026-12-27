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
  const flowTex = renderer.uploadTexture({
    id: 'flow',
    width: 1,
    height: 1,
    format: 'rgba8',
    colorSpace: 'linear',
    data: new Uint8Array([128, 200, 255, 128]),
    generateMipmaps: false,
  });
  const items = [0, 1].map((i) => ({
    mesh,
    material: new Material({
      id: 'water' + i,
      shadingModel: 'water',
      water: {
        waterfallMode: i === 1,
        waterfallFlowSpeed: 3.5,
        waterfallFoamIntensity: 0.75,
        reflectionIntensity: 0.82,
        reflectionTint: { r: 0.56, g: 0.74, b: 0.8, a: 1 },
        shoreEdgeDarken: 0.42,
        shoreDarkenWidth: 0.72,
        flowTexture: flowTex,
        flowStrength: 0.34,
        flowCyclePeriod: 3.4,
        canopyReflectionOcclusion: 0.74,
        bedReliefDepthScale: 0.56,
        canopyColor: { r: 0.024, g: 0.056, b: 0.054, a: 1 },
        specularRoughness: 0.086,
        submergedLightScatter: 1.38,
        sunGlitterIntensity: 0.035,
        turbidity: 0.78,
      },
    }),
    worldMatrix: new Matrix4().makeTranslation(i, -1, -4),
  }));
  env.underwater.enabled = true;
  env.underwater.submersion = 1;
  const draw = () => renderer.renderFrame(camera, viewport, items);
  expect(spy.shaderModules).not.toContain('ure.wgsl.water');
  const modes: number[] = [];
  let expectHasFlow = 1;
  device.queue.writeBuffer = (_buffer, _offset, data) => {
    if (data instanceof Float32Array && data.length === 288) {
      modes.push(data[155] ?? -1);
      expect(data[95]).toBeCloseTo(1.38, 5);
      expect(data[174]).toBe(3.5);
      expect(data[175]).toBe(0.75);
      expect(data[269]).toBeCloseTo(0.82, 5);
      expect(data[270]).toBeCloseTo(0.42, 5);
      expect(data[271]).toBe(expectHasFlow);
      expect(data[272]).toBeCloseTo(0.56, 5);
      expect(data[273]).toBeCloseTo(0.74, 5);
      expect(data[274]).toBeCloseTo(0.8, 5);
      expect(data[275]).toBeCloseTo(0.72, 5);
      expect(data[276]).toBeCloseTo(0.34, 5);
      expect(data[277]).toBeCloseTo(3.4, 5);
      expect(data[278]).toBeCloseTo(0.74, 5);
      expect(data[279]).toBeCloseTo(0.56, 5);
      expect(data[280]).toBeCloseTo(0.024, 5);
      expect(data[281]).toBeCloseTo(0.056, 5);
      expect(data[282]).toBeCloseTo(0.054, 5);
      expect(data[283]).toBeCloseTo(0.086, 5);
      expect(data[284]).toBeCloseTo(0.035, 5);
      expect(data[285]).toBeCloseTo(0.78, 5);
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
  const flowBefore = groups;
  if (items[0]?.material.water) items[0].material.water.flowTexture = null;
  if (items[1]?.material.water) items[1].material.water.flowTexture = null;
  expectHasFlow = 0;
  draw();
  expect(groups).toBe(flowBefore + 2);
  renderer.destroyTexture(flowTex.id);
  env.underwater.submersion = 0;
  draw();
  expect(spy.liveTextures.size).toBe(textures.length - 2);
  env.refraction.quality = 'fallback';
  expect(draw().waterCalls).toBe(2);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
