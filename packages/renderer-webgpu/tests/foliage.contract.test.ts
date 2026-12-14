import { expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  createDissolveParams,
  createFoliageWindParams,
  ForwardRenderer,
  Material,
  MESH_INSTANCE_FLOATS,
  packMeshInstance,
} from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('keeps foliage motion identical across ordinary and instanced draws and all shadow cascades', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  env.sky.enabled = env.postProcess.enabled = false;
  env.shadows.technique = 'csm';
  env.shadows.cascadeCount = 3;
  const wind = env.wind;
  Object.assign(wind.direction, { x: 0, y: 0, z: 1 });
  Object.assign(wind, { enabled: true, speed: 6, gustStrength: 1, gustFrequency: 2, time: 3 });
  wind.impulses.push(
    { x: 1, y: 2, z: 3, radius: 4, strength: 5, progress: 0.25 },
    { x: 6, y: 7, z: 8, radius: 9, strength: 10, progress: 0.5 },
    { x: 10, y: 11, z: 12, radius: 13, strength: 14, progress: 0.75 },
  );
  const params = createFoliageWindParams({
    trunkStrength: 0.25,
    branchStrength: 0.5,
    flutterStrength: 0.125,
    treeHeight: 7,
    phaseOffset: 1.5,
  });
  const material = new Material({ id: 'tree', foliageWind: params });
  const mesh = renderer.uploadMesh(createBoxGeometry());
  const worldMatrix = new Matrix4().makeTranslation(0, 0, -4);
  const instanceData = new Float32Array(MESH_INSTANCE_FLOATS);
  packMeshInstance(instanceData, 0, worldMatrix);
  const batch = { mesh, material, instanceData, id: 'forest', version: 1, instanceCount: 1 };
  const viewport = computeViewportMetrics(
    { logicalWidth: 400, logicalHeight: 400, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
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
  let instances = 0;
  const writes: number[][] = [];
  device.queue.writeBuffer = (_buffer, _offset, data, _start, size) => {
    if (data === instanceData) instances++;
    if (data instanceof Float32Array && size && [32, 60, 168, 260].includes(size))
      writes.push(Array.from(data.slice(0, size)));
  };
  function draw() {
    writes.length = 0;
    renderer.renderFrame(
      camera,
      viewport,
      [{ mesh, material, worldMatrix }],
      undefined,
      undefined,
      [],
      null,
      [],
      [],
      [],
      [batch],
    );
    return writes.map((data) => data.length);
  }
  const active = [60, 60, 60, 60, 60, 60, 260, 260];
  const idle = [32, 32, 32, 32, 32, 32, 168, 168];
  expect(draw()).toEqual(active);
  for (const data of writes)
    expect(data.slice(-24)).toEqual([
      0, 0, 1, 1.5, 6, 1, 2, 3, 0.25, 0.5, 0.125, 7, 1, 2, 3, 4, 6, 7, 8, 9, 5, 0.25, 10, 0.5,
    ]);
  wind.impulses.length = 0;
  wind.time = 4;
  expect(draw()).toEqual(active);
  for (const data of writes) {
    expect(data.at(-17)).toBe(4);
    expect(data.slice(-12)).toEqual(Array(12).fill(0));
  }
  wind.enabled = false;
  expect(draw()).toEqual(idle);
  wind.enabled = true;
  material.foliageWind = null;
  expect(draw()).toEqual(idle);
  material.foliageWind = params;
  const live = spy.liveBuffers.size;
  const pipelines = spy.lines.filter((line) => line.startsWith('triangle-list')).length;
  expect(draw()).toEqual(active);
  expect(spy.liveBuffers.size).toBe(live);
  expect(spy.lines.filter((line) => line.startsWith('triangle-list'))).toHaveLength(pipelines);
  material.dissolve = createDissolveParams({ progress: 0.25, noiseScale: 4 });
  expect(draw()).toEqual(active);
  for (const data of writes.slice(0, 6)) expect(data.slice(32, 34)).toEqual([0.25, 4]);
  expect(instances).toBe(1);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});
