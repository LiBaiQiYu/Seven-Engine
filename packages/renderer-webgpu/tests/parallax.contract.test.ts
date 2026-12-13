import { expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4, Frustum, Vector3 } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  createSubsurfaceParams,
  createStylizedMaterialParams,
} from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('updates POM without rebuilding bindings and clears stale height maps', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  let groups = 0;
  device.createBindGroup = () => {
    groups++;
    return {};
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  env.sky.enabled = env.shadows.enabled = env.postProcess.enabled = false;
  const material = new Material({ id: 'stone', parallax: {} });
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
  const viewport = computeViewportMetrics(
    { logicalWidth: 400, logicalHeight: 400, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
  const items = [
    {
      mesh: renderer.uploadMesh(createBoxGeometry()),
      material,
      worldMatrix: new Matrix4().makeTranslation(0, 0, -3),
    },
  ];
  const draw = () => renderer.renderFrame(camera, viewport, items);

  const params = material.parallax;
  if (!params) throw new Error('Missing parallax parameters');
  const packed: number[][] = [];
  device.queue.writeBuffer = (_b, _o, data, _start, size) => {
    if (data instanceof Float32Array && data.length === 236)
      packed.push([size ?? 0, data[159] ?? -1, ...data.slice(204, 211)]);
  };
  const map = (id: string) =>
    renderer.uploadTexture({ id, width: 2, height: 2, data: new Uint8Array(16) });
  draw();
  expect(packed.at(-1)?.slice(0, 2)).toEqual([168, 0]);
  params.heightTexture = map('first');
  draw();
  const warm = groups;
  expect(packed.at(-1)).toEqual([
    212,
    2,
    1,
    Math.fround(0.05),
    18,
    Math.fround(0.6),
    Math.fround(0.38),
    Math.fround(2.2),
    1,
  ]);
  params.displaceBaseUv = false;
  params.steps = 32;
  params.uvScale = 3;
  material.stylized = createStylizedMaterialParams({ rimIntensity: 1 });
  draw();
  expect(groups).toBe(warm);
  expect(packed.at(-1)?.slice(0, 5)).toEqual([212, 3, 3, Math.fround(0.05), 32]);
  expect(packed.at(-1)?.at(-1)).toBe(0);
  material.subsurface = createSubsurfaceParams();
  draw();
  expect(packed.at(-1)?.slice(0, 5)).toEqual([220, 7, 3, Math.fround(0.05), 32]);
  expect(groups).toBe(warm);
  material.subsurface = null;
  params.heightTexture = map('replacement');
  draw();
  expect(groups).toBe(warm + 1);
  material.stylized.triplanarScale = 1.2;
  draw();
  expect(packed.at(-1)?.slice(0, 2)).toEqual([188, 1]);
  material.stylized.triplanarScale = 0;
  params.scale = 0;
  draw();
  expect(packed.at(-1)?.slice(0, 2)).toEqual([188, 1]);
  params.scale = 0.08;
  params.heightTexture = null;
  material.stylized = null;
  draw();
  expect(packed.at(-1)?.slice(0, 2)).toEqual([168, 0]);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});
