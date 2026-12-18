import { describe, expect, it } from 'vitest';
import { CapabilityRegistry, computeViewportMetrics, QUALITY_PRESETS } from '@ure/core';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  ForwardRenderer,
  type InstancedBillboardBatch,
} from '@ure/renderer-core';
import { WebGPUBackend } from '@ure/renderer-webgpu';
import { createMockWebGpuDevice } from './mock-device';

function createCamera() {
  return {
    viewMatrix: new Matrix4(),
    projectionMatrix: new Matrix4(),
    viewProjectionMatrix: new Matrix4(),
    frustum: new Frustum(),
    worldPosition: new Vector3(0, 0, 5),
    near: 0.1,
    far: 100,
  };
}

describe('ADR-0097 WebGPU lean standard particles and half-res pipeline', () => {
  it('routes lean standard batches to specialized HDR/encoded shaders and keeps full shader for procedural/soft batches', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const origPipeline = device.createRenderPipeline;
    const fragEntries: string[] = [];
    const bindGroupSizes: number[] = [];

    device.createRenderPipeline = (desc) => {
      if (desc.fragment?.entryPoint) fragEntries.push(desc.fragment.entryPoint);
      return origPipeline(desc);
    };
    const origBindGroup = device.createBindGroup;
    device.createBindGroup = (desc) => {
      bindGroupSizes.push(desc.entries.length);
      return origBindGroup(desc);
    };

    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = true;

    const viewport = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const cam = createCamera();
    const data = new Float32Array(4 * BILLBOARD_INSTANCE_FLOATS);

    // 1. HDR postprocess active -> lean standard additive should pick fs_billboard_standard_hdr (3 bindings, no depth)
    renderer.renderFrame(cam, viewport, [], undefined, undefined, [
      {
        id: 'lean-hdr',
        instanceData: data,
        instanceCount: 4,
        blendMode: 'additive',
        shadingMode: 'standard',
      },
    ]);
    expect(fragEntries).toContain('fs_billboard_standard_hdr');
    expect(fragEntries).not.toContain('fs_billboard');
    expect(bindGroupSizes[0]).toBe(3);

    // 2. Postprocess disabled -> lean standard picks fs_billboard_standard
    renderer.environment.postProcess.enabled = false;
    renderer.renderFrame(cam, viewport, [], undefined, undefined, [
      {
        id: 'lean-encoded',
        instanceData: data,
        instanceCount: 4,
        blendMode: 'alpha',
        shadingMode: 'standard',
      },
    ]);
    expect(fragEntries).toContain('fs_billboard_standard');

    // 3. Procedural fire batch still selects full fs_billboard
    renderer.renderFrame(cam, viewport, [], undefined, undefined, [
      {
        id: 'proc-fire',
        instanceData: data,
        instanceCount: 4,
        blendMode: 'additive',
        shadingMode: 'fire',
      },
    ]);
    expect(fragEntries).toContain('fs_billboard');

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });

  it('renders halfRes batches into 1/2-res target with cached once-per-frame depth downsample and cleans up all GPU resources', () => {
    const { device, context, spy } = createMockWebGpuDevice();
    const origPipeline = device.createRenderPipeline;
    const fragEntries: string[] = [];
    const createdTexSizes: { label: string | undefined; w: number; h: number }[] = [];

    device.createRenderPipeline = (desc) => {
      if (desc.fragment?.entryPoint) fragEntries.push(desc.fragment.entryPoint);
      return origPipeline(desc);
    };
    const origCreateTex = device.createTexture;
    device.createTexture = (desc) => {
      createdTexSizes.push({ label: desc.label, w: desc.size.width, h: desc.size.height });
      return origCreateTex(desc);
    };

    const backend = new WebGPUBackend({ device, context });
    backend.initialize(new CapabilityRegistry());
    const renderer = new ForwardRenderer(backend);
    renderer.environment.shadows.enabled = false;
    renderer.environment.postProcess.enabled = true;

    const viewport = computeViewportMetrics(
      { logicalWidth: 640, logicalHeight: 360, devicePixelRatio: 1 },
      QUALITY_PRESETS.quality,
    );
    const cam = createCamera();
    const data = new Float32Array(8 * BILLBOARD_INSTANCE_FLOATS);
    const batches: InstancedBillboardBatch[] = [
      {
        id: 'corona-half',
        instanceData: data,
        instanceCount: 8,
        blendMode: 'additive',
        shadingMode: 'standard',
        halfRes: true,
      },
      {
        id: 'smoke-half',
        instanceData: data,
        instanceCount: 8,
        blendMode: 'alpha',
        shadingMode: 'standard',
        halfRes: true,
      },
    ];

    renderer.renderFrame(cam, viewport, [], undefined, undefined, batches);

    // Half-resolution targets allocated at exact 1/2 dimensions (320x180)
    const halfColor = createdTexSizes.find((t) => t.label === 'ure.halfres-particles:color');
    const halfDepth = createdTexSizes.find((t) => t.label === 'ure.halfres-particles:depth');
    expect(halfColor).toEqual({ label: 'ure.halfres-particles:color', w: 320, h: 180 });
    expect(halfDepth).toEqual({ label: 'ure.halfres-particles:depth', w: 320, h: 180 });

    // Depth downsample, lean HDR billboard shader, and half-res composite pipelines all created
    expect(fragEntries).toContain('fs_depth_down');
    expect(fragEntries).toContain('fs_billboard_standard_hdr');
    expect(fragEntries).toContain('fs_halfres_composite');
    expect(backend.submittedInstancedCalls).toBe(2);

    // Re-rendering a second frame reuses existing half-res targets with zero new texture allocations
    const texCountAfterFirst = createdTexSizes.length;
    renderer.renderFrame(cam, viewport, [], undefined, undefined, batches);
    expect(createdTexSizes.length).toBe(texCountAfterFirst);

    renderer.dispose();
    backend.dispose();
    expect(spy.liveBuffers.size + spy.liveTextures.size).toBe(0);
  });
});
