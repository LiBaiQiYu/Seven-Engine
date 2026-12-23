import { describe, expect, it } from 'vitest';
import { CapabilityRegistry } from '@ure/core';
import { createDefaultEnvironment, type RenderCameraView } from '@ure/renderer-core';
import { Frustum, Matrix4, Vector3, degToRad } from '@ure/math';
import { WebGPUBackend } from '../src';
import { WebGpuMotionBlurPass } from '../src/motion-blur-pass';
import { WGSL_POST } from '../src/wgsl-post';
import { createMockWebGpuDevice } from './mock-device';

function cameraView(z = 6): RenderCameraView {
  const position = new Vector3(0, 0.5, z);
  const viewMatrix = new Matrix4().lookAt(position, Vector3.ZERO, Vector3.UP);
  const projectionMatrix = new Matrix4().perspective(degToRad(60), 16 / 9, 0.1, 100);
  const viewProjectionMatrix = new Matrix4().multiplyMatrices(projectionMatrix, viewMatrix);
  return {
    viewMatrix,
    projectionMatrix,
    viewProjectionMatrix,
    frustum: new Frustum().setFromViewProjection(viewProjectionMatrix),
    worldPosition: position,
    near: 0.1,
    far: 100,
  };
}

describe('WebGPU camera motion blur pass (ADR-0129)', () => {
  it('prewarms fs_motion_blur, binds previous-VP uniform, and reuses/resizes its HDR target', async () => {
    const { device, spy } = createMockWebGpuDevice();
    const boundEntries: number[][] = [];
    const written: Float32Array[] = [];
    const origBind = device.createBindGroup.bind(device);
    device.createBindGroup = (desc) => {
      boundEntries.push(desc.entries.map((e) => e.binding));
      return origBind(desc);
    };
    const origWrite = device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer = (buffer, offset, data, dataOffset, size) => {
      if (data instanceof Float32Array) written.push(new Float32Array(data));
      origWrite(buffer, offset, data, dataOffset, size);
    };
    const entries: string[] = [];
    const origPipeline = device.createRenderPipeline.bind(device);
    device.createRenderPipeline = (desc) => {
      entries.push(desc.fragment?.entryPoint ?? '');
      return origPipeline(desc);
    };
    device.createRenderPipelineAsync = async (desc) => {
      entries.push(desc.fragment?.entryPoint ?? '');
      return origPipeline(desc);
    };

    const pass = new WebGpuMotionBlurPass(device, {}, { label: 'test-post' });
    const first = await pass.prewarm(() => false);
    expect(first).toEqual({ compiled: 1, cached: 0, failed: 0 });
    const second = await pass.prewarm(() => false);
    expect(second).toEqual({ compiled: 0, cached: 1, failed: 0 });
    expect(entries).toContain('fs_motion_blur');

    const source = device.createTexture({
      size: { width: 640, height: 360 },
      format: 'rgba16float',
      usage: 1,
    });
    const depth = {};
    const camera = cameraView();
    const prev = new Matrix4().makeTranslation(0.25, 0.1, 0);
    const config = {
      ...createDefaultEnvironment().postProcess,
      motionBlur: 0.8,
      motionBlurSamples: 12,
    };
    const liveBefore = spy.liveTextures.size;
    const enc = device.createCommandEncoder();
    const out = pass.draw(enc, source, depth, 640, 360, camera, prev, config);
    expect(out).not.toBeNull();
    expect(spy.drawCalls).toBe(1);
    expect(spy.liveTextures.size).toBe(liveBefore + 1);
    expect(boundEntries.at(-1)).toEqual([0, 1, 6, 8]);
    const motionWrite = written.find((d) => d.length === 36);
    expect(motionWrite).toBeDefined();
    expect(motionWrite?.[32]).toBeCloseTo(0.8);
    expect(motionWrite?.[33]).toBe(12);
    expect(motionWrite?.[34]).toBeCloseTo(0.12);
    expect(Array.from(motionWrite?.slice(16, 32) ?? [])).toEqual(
      Array.from(prev.elements).map(Math.fround),
    );

    // Same size reuses target; resize replaces it and keeps a single live target.
    const again = pass.draw(
      device.createCommandEncoder(),
      source,
      depth,
      640,
      360,
      camera,
      prev,
      config,
    );
    expect(again).toBe(out);
    expect(spy.liveTextures.size).toBe(liveBefore + 1);
    const resized = pass.draw(
      device.createCommandEncoder(),
      source,
      depth,
      800,
      450,
      camera,
      prev,
      config,
    );
    expect(resized).not.toBe(out);
    expect(spy.liveTextures.size).toBe(liveBefore + 1);

    // Disabled shutter returns null; release() frees only the blur target.
    expect(
      pass.draw(device.createCommandEncoder(), source, depth, 800, 450, camera, prev, {
        ...config,
        motionBlur: 0,
      }),
    ).toBeNull();
    pass.release();
    expect(spy.liveTextures.size).toBe(liveBefore);
    pass.dispose();
    expect(spy.liveBuffers.size).toBe(0);
  });

  it('integrates optional motion blur in PostPass prewarm without touching 112-float Settings', async () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const env = createDefaultEnvironment();
    env.postProcess.enabled = true;
    env.postProcess.bloomEnabled = false;
    env.postProcess.motionBlur = 0.5;
    env.postProcess.fxaaEnabled = false;
    const plan = {
      meshes: [],
      billboards: [],
      hasGrass: false,
      hasDecals: false,
      environment: env,
      useHdrSceneTarget: true,
      useSurfaceMrt: false,
      sampleCount: 1 as const,
      includeShadows: false,
      includePostProcess: true,
      includeSky: false,
    };
    const res = await backend.prewarmPipelines(plan);
    expect(res.failedPipelines).toBe(0);
    expect(res.compiledPipelines).toBeGreaterThanOrEqual(2);
    const again = await backend.prewarmPipelines(plan);
    expect(again.compiledPipelines).toBe(0);
    expect(again.cachedPipelines).toBe(res.compiledPipelines);
    backend.dispose();
    expect(spy.liveBuffers.size).toBe(0);
    expect(spy.liveTextures.size).toBe(0);
    expect(WGSL_POST).toContain('52.9829189');
    expect(WGSL_POST).not.toContain('depth>=0.9998');
  });
});
