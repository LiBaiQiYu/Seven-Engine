import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, QUALITY_PRESETS, computeViewportMetrics } from '@ure/core';
import { DEFAULT_BLOOM_LEVEL_DECAY, createDefaultEnvironment } from '@ure/renderer-core';
import { WebGPUBackend } from '../src';
import { createMockWebGpuDevice } from './mock-device';

function viewport(width: number, height: number) {
  return computeViewportMetrics(
    { logicalWidth: width, logicalHeight: height, devicePixelRatio: 1 },
    QUALITY_PRESETS.balanced,
  );
}

describe('WebGPU multi-scale bloom pyramid (ADR-0128)', () => {
  it('allocates per-level HDR targets, avoids writeBuffer races, and releases on disable/dispose', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const writes = new Map<object, Float32Array[]>();
    const origWrite = device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer = (buffer, offset, data, dataOffset, size) => {
      if (data instanceof Float32Array && data.length === 116) {
        const list = writes.get(buffer) ?? [];
        list.push(new Float32Array(data));
        writes.set(buffer, list);
      }
      origWrite(buffer, offset, data, dataOffset, size);
    };
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const config = createDefaultEnvironment().postProcess;
    config.bloomEnabled = true;
    config.bloomIntensity = 0.5;
    config.bloomThreshold = 1;
    config.bloomRadius = 1.3;
    config.bloomLevels = 3;
    config.fxaaEnabled = false;

    const source = backend.createFramebuffer({ id: 'scene', width: 801, height: 603 });
    const baseline = spy.liveTextures.size;
    writes.clear();
    backend.renderPostProcess(source, viewport(801, 603), config);
    // 3 levels * 3 passes + 2 progressive upsample merges + composite.
    expect(spy.drawCalls).toBe(12);
    expect(spy.liveTextures.size).toBe(baseline + 6);
    // Extract buffer keeps threshold = 1.0 and is never overwritten by merge weight.
    for (const history of writes.values()) {
      const thresholds = history.map((d) => d[8]);
      if (thresholds.includes(1)) {
        expect(thresholds.every((v) => v === 1)).toBe(true);
      }
    }
    expect(Array.from(writes.values()).some((h) => h.some((d) => d[8] === 1))).toBe(true);
    expect(DEFAULT_BLOOM_LEVEL_DECAY).toBeLessThan(1);

    // Reusing targets should not leak or allocate new textures.
    backend.renderPostProcess(source, viewport(801, 603), config);
    expect(spy.liveTextures.size).toBe(baseline + 6);

    // Resize reallocates the same number of targets.
    backend.renderPostProcess(source, viewport(600, 450), config);
    expect(spy.liveTextures.size).toBe(baseline + 6);

    // Pyramid shrinks and frees deeper-level textures.
    config.bloomLevels = 1;
    backend.renderPostProcess(source, viewport(600, 450), config);
    expect(spy.drawCalls).toBeGreaterThan(12);
    expect(spy.liveTextures.size).toBe(baseline + 2);

    // Disabling bloom releases all pyramid targets while keeping other resources.
    config.bloomEnabled = false;
    backend.renderPostProcess(source, viewport(600, 450), config);
    expect(spy.liveTextures.size).toBe(baseline);

    backend.dispose();
    expect(spy.liveTextures.size).toBe(0);
    expect(spy.liveBuffers.size).toBe(0);
  });

  it('prewarms bloom pyramid pipelines asynchronously and hits cache afterwards', async () => {
    const { device, context } = createMockWebGpuDevice();
    let asyncCalls = 0;
    let syncCalls = 0;
    const originalAsync = device.createRenderPipelineAsync;
    const originalSync = device.createRenderPipeline.bind(device);
    device.createRenderPipelineAsync = (desc) => {
      asyncCalls++;
      return originalAsync ? originalAsync(desc) : Promise.resolve(originalSync(desc));
    };
    device.createRenderPipeline = (desc) => {
      syncCalls++;
      return originalSync(desc);
    };
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.shadows.enabled = false;
    env.sky.enabled = false;
    env.postProcess.enabled = true;
    env.postProcess.bloomEnabled = true;
    env.postProcess.bloomIntensity = 0.5;
    env.postProcess.bloomLevels = 3;
    const res = await backend.prewarmPipelines({
      meshes: [],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: env,
      useHdrSceneTarget: true,
      useSurfaceMrt: false,
      sampleCount: 1,
      includeShadows: false,
      includePostProcess: true,
      includeSky: false,
    });
    expect(res.asyncSupported).toBe(true);
    expect(res.failedPipelines).toBe(0);
    expect(res.compiledPipelines).toBeGreaterThanOrEqual(4);
    expect(asyncCalls).toBe(res.compiledPipelines);
    expect(syncCalls).toBe(0);
    const second = await backend.prewarmPipelines({
      meshes: [],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: env,
      useHdrSceneTarget: true,
      useSurfaceMrt: false,
      sampleCount: 1,
      includeShadows: false,
      includePostProcess: true,
      includeSky: false,
    });
    expect(second.compiledPipelines).toBe(0);
    expect(second.cachedPipelines).toBe(res.compiledPipelines);
    expect(asyncCalls).toBe(res.compiledPipelines);
    backend.dispose();
  });
});
