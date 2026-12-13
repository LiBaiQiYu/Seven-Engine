import { expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4, Frustum, Vector3 } from '@ure/math';
import {
  ForwardRenderer,
  Material,
  createIrradianceVolume,
  packIrradianceVolumeAtlas,
} from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

it('reuses the probe atlas until rebaked, replaced or resized', () => {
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
  const material = new Material({ id: 'probe' });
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
  draw();

  const make = (gridX: number) =>
    createIrradianceVolume({
      gridX,
      gridY: 3,
      gridZ: 2,
      boundsMin: { x: -1, y: -2, z: -4 },
      boundsMax: { x: 1, y: 2, z: 0 },
    });
  const uploads = spy.writeTextureCalls;
  env.gi.enabled = true;
  draw();
  expect(spy.writeTextureCalls).toBe(uploads);
  const v = make(2);
  env.gi.volume = v;
  draw();
  const warm = groups;
  draw();
  expect(spy.writeTextureCalls).toBe(uploads + 1);
  packIrradianceVolumeAtlas(v);
  draw();
  expect(spy.writeTextureCalls).toBe(uploads + 2);
  const next = make(2);
  packIrradianceVolumeAtlas(next);
  env.gi.volume = next;
  draw();
  expect(spy.writeTextureCalls).toBe(uploads + 3);
  expect(groups).toBe(warm);
  env.gi.volume = make(3);
  draw();
  expect(groups).toBe(warm + 1);
  expect([...spy.liveTextures].filter((t) => t.height === 6).map((t) => t.width)).toEqual([12]);
  env.gi.enabled = false;
  draw();
  expect(spy.writeTextureCalls).toBe(uploads + 4);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveTextures.size + spy.liveBuffers.size).toBe(0);
});
