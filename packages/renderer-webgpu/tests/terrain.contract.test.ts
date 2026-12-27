import { expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Matrix4, Frustum, Vector3 } from '@ure/math';
import { ForwardRenderer, Material } from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';
import { WGSL_TERRAIN } from '../src/wgsl-terrain';

it('selects terrain only for complete atlases and invalidates bindings on replacement', () => {
  const { device, context, spy } = createMockWebGpuDevice();
  const entries: string[] = [];
  const terrainGroups: { binding: number; resource: object }[][] = [];
  let lastEntryPoint = '';
  const pipeline = device.createRenderPipeline,
    group = device.createBindGroup;
  let groups = 0;
  device.createRenderPipeline = (d) => {
    lastEntryPoint = d.fragment?.entryPoint ?? '';
    entries.push(lastEntryPoint);
    return pipeline(d);
  };
  device.createBindGroup = (d) => {
    groups++;
    if (lastEntryPoint.startsWith('fs_terrain')) {
      terrainGroups.push(d.entries);
    }
    return group(d);
  };
  const backend = new WebGPUBackend({ device, context });
  backend.initialize(new CapabilityRegistry());
  const renderer = new ForwardRenderer(backend);
  const env = renderer.environment;
  env.sky.enabled = env.shadows.enabled = env.postProcess.enabled = false;
  const texture = (id: string) =>
    renderer.uploadTexture({ id, width: 1, height: 1, format: 'rgba8', data: new Uint8Array(4) });
  const material = new Material({
    id: 'ground',
    terrainSplat: { weightMap: texture('weight'), albedoAtlas: texture('color') },
  });
  const splat = material.terrainSplat;
  if (!splat) throw new Error('missing splat');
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
  splat.normalHeightAtlas = texture('detail');
  draw();
  expect(WGSL_TERRAIN).not.toMatch(/alphaMap|alphaSampler|heightMap|heightSampler/);
  expect(terrainGroups.length).toBeGreaterThan(0);
  const terrainBindings = terrainGroups[0]?.map((e) => e.binding) ?? [];
  expect(terrainBindings).not.toContain(17);
  expect(terrainBindings).not.toContain(18);
  expect(terrainBindings).not.toContain(22);
  expect(terrainBindings).not.toContain(23);
  const count = groups;
  splat.pomScale = 0.03;
  splat.layerTileAspect = [2.75, 1.0];
  splat.shoreWetLevel = -0.3;
  splat.shoreWetBandHeight = 0.45;
  splat.shoreWetStrength = 0.85;
  splat.dualBiome = true;
  material.wetness = 0.4;
  material.wetPuddleScale = 0.2;
  const origWrite = device.queue.writeBuffer.bind(device.queue);
  let sawTerrainTail = false;
  device.queue.writeBuffer = (buffer, offset, data, dataOffset, size) => {
    if (data instanceof Float32Array && size === 212) {
      expect(data[204]).toBeCloseTo(2.75, 5);
      expect(data[205]).toBeCloseTo(1.0, 5);
      expect(data[206]).toBeCloseTo(0.4, 5);
      expect(data[207]).toBeCloseTo(0.2, 5);
      expect(data[208]).toBeCloseTo(-0.3, 5);
      expect(data[209]).toBeCloseTo(0.45, 5);
      expect(data[210]).toBeCloseTo(0.85, 5);
      expect(data[211]).toBeCloseTo(1.0, 5);
      sawTerrainTail = true;
    }
    origWrite(buffer, offset, data, dataOffset, size);
  };
  draw();
  device.queue.writeBuffer = origWrite;
  expect(sawTerrainTail).toBe(true);
  expect(groups).toBe(count);
  splat.weightMap = texture('replacement');
  draw();
  expect(groups).toBe(count + 1);
  splat.normalHeightAtlas = null;
  draw();
  expect(entries).toEqual(['fs_main', 'fs_terrain']);
  splat.normalHeightAtlas = texture('detail2');
  env.ssr.enabled = env.volumetricFog.enabled = env.shadows.contactShadowsEnabled = false;
  env.postProcess.enabled = env.gtao.enabled = true;
  env.postProcess.bloomEnabled = env.postProcess.fxaaEnabled = false;
  const before = spy.drawCalls;
  draw();
  expect(entries.slice(-6)).toEqual([
    'fs_terrain_mrt',
    'fs_gtao',
    'fs_ao_x',
    'fs_ao_y',
    'fs_ao_composite',
    'fs_composite',
  ]);
  expect(spy.drawCalls - before).toBe(5);
  const warm = groups;
  env.gtao.debugView = 'ao-only';
  draw();
  expect(groups).toBe(warm);
  expect([...spy.liveTextures].filter((t) => t.width === 200 && t.height === 200)).toHaveLength(2);
  env.gtao.enabled = false;
  draw();
  expect([...spy.liveTextures].some((t) => t.width === 200 && t.height === 200)).toBe(false);
  const half = () =>
    [...spy.liveTextures].filter((t) => t.width === 200 && t.height === 200).length;
  env.shadows.contactShadowsEnabled = true;
  draw();
  expect(entries).toContain('fs_contact');
  expect(half()).toBe(0);
  env.shadows.contactShadowsEnabled = false;
  env.volumetricFog.enabled = true;
  env.volumetricFog.steps = 0;
  const start = spy.drawCalls;
  draw();
  expect(spy.drawCalls - start).toBe(4);
  expect(half()).toBe(2);
  env.volumetricFog.steps = 16;
  env.shadows.contactShadowsEnabled = true;
  env.gtao.enabled = true;
  const combined = spy.drawCalls;
  draw();
  expect(spy.drawCalls - combined).toBe(10);
  expect(half()).toBe(5);
  const stable = groups;
  env.volumetricFog.density = 0.04;
  draw();
  expect(groups).toBe(stable);
  env.volumetricFog.enabled = env.gtao.enabled = env.shadows.contactShadowsEnabled = false;
  draw();
  expect(half()).toBe(0);
  renderer.dispose();
  backend.dispose();
  expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
});
