import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { createBoxGeometry } from '@ure/geometry';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  DEBUG_LINE_FLOATS,
  ForwardRenderer,
  Material,
  RIBBON_VERTEX_FLOATS,
  type RenderCameraView,
  createDefaultEnvironment,
  createDefaultWaterMaterialParams,
} from '@ure/renderer-core';
import { WebGPUBackend, type GpuDeviceLike } from '../src';
import { createMockWebGpuDevice } from './mock-device';

function makeCamera(): RenderCameraView {
  const eye = new Vector3(0, 1.5, 4);
  const view = new Matrix4().lookAt(eye, Vector3.ZERO, Vector3.UP);
  const proj = new Matrix4().perspective(degToRad(45), 16 / 9, 0.1, 100, 'zero-to-one');
  const vp = new Matrix4().multiplyMatrices(proj, view);
  return {
    viewMatrix: view,
    projectionMatrix: proj,
    viewProjectionMatrix: vp,
    frustum: new Frustum().setFromViewProjection(vp),
    worldPosition: eye,
    near: 0.1,
    far: 100,
  };
}

function attachAsyncSpy(device: GpuDeviceLike) {
  let syncCalls = 0;
  let asyncCalls = 0;
  const syncLabels: string[] = [];
  const origSync = device.createRenderPipeline.bind(device);
  const pending: Array<() => void> = [];
  let hold = false;

  device.createRenderPipeline = (desc) => {
    syncCalls++;
    syncLabels.push(
      `${desc.vertex.entryPoint}/${desc.fragment?.entryPoint ?? 'depth'}/${desc.fragment?.targets[0]?.format ?? 'none'}/msaa=${desc.multisample?.count ?? 1}`,
    );
    return origSync(desc);
  };
  device.createRenderPipelineAsync = (desc) => {
    asyncCalls++;
    const pipeline = origSync(desc);
    if (!hold) return Promise.resolve(pipeline);
    return new Promise((resolve) => {
      pending.push(() => resolve(pipeline));
    });
  };
  return {
    get syncCalls() {
      return syncCalls;
    },
    get syncLabels() {
      return syncLabels;
    },
    get asyncCalls() {
      return asyncCalls;
    },
    resetSync() {
      syncCalls = 0;
      syncLabels.length = 0;
    },
    setHold(on: boolean) {
      hold = on;
    },
    flush() {
      const list = pending.splice(0, pending.length);
      for (const resolve of list) resolve();
    },
    get pendingCount() {
      return pending.length;
    },
  };
}

describe('WebGPU async pipeline prewarm contract (ADR-0110)', () => {
  it('prewarms meshes, shadows, billboards, ribbons, sky, and post-process with zero sync compiles on renderFrame', async () => {
    const { device, context } = createMockWebGpuDevice();
    const counters = attachAsyncSpy(device);
    const backend = new WebGPUBackend({ device, context, presentationFormat: 'bgra8unorm' });
    backend.initialize(new CapabilityRegistry());

    const env = createDefaultEnvironment();
    env.shadows.enabled = true;
    env.sun.castShadow = true;
    env.sky.enabled = true;
    env.postProcess.enabled = true;
    env.postProcess.bloomEnabled = true;
    env.postProcess.bloomIntensity = 0.5;
    env.postProcess.dofEnabled = true;
    env.postProcess.fxaaEnabled = true;
    env.postProcess.msaaSamples = 4;

    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'prewarm.cube' }));
    const matA = new Material({ id: 'matA', shadingModel: 'pbr', castShadow: true });
    const bb = {
      id: 'bb',
      instanceData: new Float32Array(BILLBOARD_INSTANCE_FLOATS),
      instanceCount: 1,
      blendMode: 'alpha' as const,
      shadingMode: 'standard' as const,
    };
    const rb = {
      id: 'rb',
      vertices: new Float32Array(RIBBON_VERTEX_FLOATS * 3),
      vertexCount: 3,
      blendMode: 'additive' as const,
    };
    const items = [{ mesh: box, material: matA, worldMatrix: new Matrix4(), castShadow: true }];

    const first = await renderer.prewarm({
      items,
      billboardBatches: [bb],
      ribbonBatches: [rb],
    });
    expect(first.asyncSupported).toBe(true);
    expect(first.cancelled).toBe(false);
    expect(first.failedPipelines).toBe(0);
    expect(first.compiledPipelines).toBeGreaterThanOrEqual(10);
    expect(counters.asyncCalls).toBe(first.compiledPipelines);
    expect(counters.syncLabels).toEqual([]);
    expect(counters.syncCalls).toBe(0);

    // Second prewarm hits cache completely.
    const asyncBefore = counters.asyncCalls;
    const second = await renderer.prewarm({
      items,
      billboardBatches: [bb],
      ribbonBatches: [rb],
    });
    expect(second.compiledPipelines).toBe(0);
    expect(second.cachedPipelines).toBe(first.compiledPipelines);
    expect(counters.asyncCalls).toBe(asyncBefore);

    // Cache-hit parity: real renderFrame triggers ZERO synchronous createRenderPipeline calls.
    counters.resetSync();
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.renderFrame(makeCamera(), vp, items, undefined, 0xffffffff, [bb], null, [], [], [rb]);
    expect(counters.syncLabels).toEqual([]);
    expect(counters.syncCalls).toBe(0);
    renderer.dispose();
    backend.dispose();
  });

  it('deduplicates identical mesh/material items within one prewarm call', async () => {
    const { device, context } = createMockWebGpuDevice();
    const counters = attachAsyncSpy(device);
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = false;
    env.sky.enabled = false;
    env.postProcess.enabled = false;
    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'dup.cube' }));
    const mat = new Material({ id: 'dup.mat', shadingModel: 'pbr', castShadow: false });

    const res = await renderer.prewarm({
      items: [
        { mesh: box, material: mat, worldMatrix: new Matrix4() },
        { mesh: box, material: mat, worldMatrix: new Matrix4().makeTranslation(2, 0, 0) },
        { mesh: box, material: mat, worldMatrix: new Matrix4().makeTranslation(4, 0, 0) },
      ],
    });
    expect(counters.asyncCalls).toBe(1);
    expect(res.compiledPipelines).toBe(1);
    expect(res.cachedPipelines).toBe(2);
    renderer.dispose();
    backend.dispose();
  });

  it('falls back to synchronous compilation when createRenderPipelineAsync is absent', async () => {
    const { device, context } = createMockWebGpuDevice();
    let syncCalls = 0;
    const orig = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      syncCalls++;
      return orig(desc);
    };
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = false;
    env.sky.enabled = false;
    env.postProcess.enabled = false;
    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'sync.cube' }));
    const mat = new Material({ id: 'sync.mat', shadingModel: 'pbr', castShadow: false });
    const items = [{ mesh: box, material: mat, worldMatrix: new Matrix4(), castShadow: false }];

    const res = await renderer.prewarm({ items });
    expect(res.asyncSupported).toBe(false);
    expect(res.compiledPipelines).toBe(1);
    expect(syncCalls).toBe(1);

    // Subsequent renderFrame still hits cache with 0 extra compilations.
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.renderFrame(makeCamera(), vp, items);
    expect(syncCalls).toBe(1);
    renderer.dispose();
    backend.dispose();
  });

  it('discards stale pipelines on mid-flight abort and device loss/restore', async () => {
    const { device, context } = createMockWebGpuDevice();
    const counters = attachAsyncSpy(device);
    counters.setHold(true);
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = false;
    env.sky.enabled = false;
    env.postProcess.enabled = false;
    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'abort.cube' }));
    const mat = new Material({ id: 'abort.mat', shadingModel: 'pbr', castShadow: false });
    const items = [{ mesh: box, material: mat, worldMatrix: new Matrix4(), castShadow: false }];

    // Mid-flight AbortSignal cancellation.
    const ctrl = new AbortController();
    const p1 = renderer.prewarm({ items, signal: ctrl.signal });
    expect(counters.pendingCount).toBe(1);
    ctrl.abort();
    counters.flush();
    const r1 = await p1;
    expect(r1.cancelled).toBe(true);

    // Mid-flight device loss & restore must not pollute restored device cache.
    const p2 = renderer.prewarm({ items });
    backend.simulateDeviceLost();
    counters.flush();
    const r2 = await p2;
    expect(r2.cancelled).toBe(true);

    const next = createMockWebGpuDevice();
    const nextCounters = attachAsyncSpy(next.device);
    backend.restoreWithDevice(next.device);
    const r3 = await renderer.prewarm({ items });
    expect(r3.cancelled).toBe(false);
    expect(r3.compiledPipelines).toBe(1);
    expect(nextCounters.asyncCalls).toBe(1);
    renderer.dispose();
    backend.dispose();
  });

  it('prewarms water, grass, GTAO, half-res smoke, distortion warp, decals & debug lines with zero sync compiles (ADR-0144)', async () => {
    const { device, context } = createMockWebGpuDevice();
    const counters = attachAsyncSpy(device);
    const backend = new WebGPUBackend({ device, context, presentationFormat: 'bgra8unorm' });
    backend.initialize(new CapabilityRegistry());

    const env = createDefaultEnvironment();
    env.shadows.enabled = false;
    env.sky.enabled = false;
    env.postProcess.enabled = true;
    env.postProcess.bloomEnabled = false;
    env.postProcess.fxaaEnabled = false;
    env.gtao.enabled = true;

    const renderer = new ForwardRenderer(backend, env);
    const box = renderer.uploadMesh(createBoxGeometry({ id: 'p144.box' }));
    const waterMat = new Material({
      id: 'p144.water',
      shadingModel: 'pbr',
      water: createDefaultWaterMaterialParams(),
      castShadow: false,
    });
    const distMat = new Material({
      id: 'p144.dist',
      shadingModel: 'distortion',
      distortionMode: 'shockwave',
      castShadow: false,
    });
    const items = [
      { mesh: box, material: waterMat, worldMatrix: new Matrix4(), castShadow: false },
      { mesh: box, material: distMat, worldMatrix: new Matrix4(), castShadow: false },
    ];
    const grassBatch = {
      id: 'p144.grass',
      bladeMesh: box,
      instanceData: new Float32Array(8),
      instanceCount: 1,
      baseColor: { r: 0.1, g: 0.25, b: 0.08, a: 1 },
      tipColor: { r: 0.28, g: 0.52, b: 0.16, a: 1 },
    };
    const smokeBatch = {
      id: 'p144.smoke',
      instanceData: new Float32Array(BILLBOARD_INSTANCE_FLOATS),
      instanceCount: 1,
      blendMode: 'alpha' as const,
      shadingMode: 'smoke' as const,
      halfRes: true,
    };
    const decal = {
      id: 'p144.decal',
      position: { x: 0, y: 0, z: 0 },
      size: { x: 2, y: 2, z: 2 },
      pattern: 'scorch' as const,
      color: { r: 0.1, g: 0.1, b: 0.1, a: 0.8 },
      opacity: 0.8,
      roughnessOverride: 0.9,
    };
    const lines = {
      vertices: new Float32Array(DEBUG_LINE_FLOATS * 2),
      vertexCount: 2,
      depthTest: true,
    };

    const res = await renderer.prewarm({
      items,
      grassBatches: [grassBatch],
      billboardBatches: [smokeBatch],
      decals: [decal],
      includeDebugLines: true,
    });
    expect(res.cancelled).toBe(false);
    expect(res.failedPipelines).toBe(0);
    expect(counters.syncLabels).toEqual([]);
    expect(counters.syncCalls).toBe(0);
    expect(res.compiledPipelines).toBeGreaterThanOrEqual(15);

    counters.resetSync();
    const vp = computeViewportMetrics(
      { logicalWidth: 800, logicalHeight: 600, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    renderer.renderFrame(
      makeCamera(),
      vp,
      items,
      undefined,
      0xffffffff,
      [smokeBatch],
      lines,
      [decal],
      [grassBatch],
    );
    expect(counters.syncLabels).toEqual([]);
    expect(counters.syncCalls).toBe(0);
    renderer.dispose();
    backend.dispose();
  });
});
