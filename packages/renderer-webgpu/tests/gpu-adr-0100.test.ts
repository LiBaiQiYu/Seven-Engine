import { describe, expect, it, vi } from 'vitest';
import { createDefaultEnvironment } from '@ure/renderer-core';
import { Frustum, Matrix4, Vector3 } from '@ure/math';
import { FogPass } from '../src/fog-pass';
import { MainFrame } from '../src/main-frame';
import { MeshPipelines, meshLayout } from '../src/mesh-pipeline';
import { WebGpuResourceStore } from '../src/webgpu-resources';
import type { GpuDeviceLike, GpuShaderModuleLike } from '../src/gpu-types';

function makeDevice() {
  const createTexture = vi.fn((desc: { label?: string; width?: number }) => {
    const destroy = vi.fn();
    return {
      label: desc.label,
      width: 128,
      height: 128,
      destroy,
      createView: () => ({ label: `${desc.label ?? 'tex'}:view` }),
    };
  });
  const beginRenderPass = vi.fn(() => ({
    setViewport: vi.fn(),
    setPipeline: vi.fn(),
    setBindGroup: vi.fn(),
    draw: vi.fn(),
    end: vi.fn(),
  }));
  const copyTextureToTexture = vi.fn();
  const createRenderPipeline = vi.fn(() => ({ getBindGroupLayout: () => ({}) }));
  const writeBuffer = vi.fn();
  const device = {
    limits: { maxTextureDimension2D: 8192 },
    createTexture,
    createSampler: () => ({}),
    createShaderModule: () => ({}),
    createBuffer: (d: { size: number }) => ({ size: d.size, destroy: vi.fn() }),
    createBindGroup: () => ({}),
    createRenderPipeline,
    createCommandEncoder: () => ({
      beginRenderPass,
      copyTextureToTexture,
      finish: () => ({}),
    }),
    queue: { writeBuffer, writeTexture: vi.fn(), submit: vi.fn() },
  } as unknown as GpuDeviceLike;
  return {
    device,
    createTexture,
    beginRenderPass,
    copyTextureToTexture,
    createRenderPipeline,
    writeBuffer,
  };
}

describe('WebGPU ADR-0100 MSAA, depth resolve, alphaToCoverage & contact scale', () => {
  it('allocates and resolves multisampled HDR color, MRT surface, and depth attachments', () => {
    const { device, createTexture, beginRenderPass, copyTextureToTexture } = makeDevice();
    const store = new WebGpuResourceStore();
    const sceneHandle = store.createFramebuffer(device, {
      id: 'scene',
      width: 128,
      height: 128,
      colorAttachments: 2,
      depthAttachment: true,
      depthTexture: true,
      sampleCount: 4,
    });
    const copyHandle = store.createFramebuffer(device, {
      id: 'copy',
      width: 128,
      height: 128,
      colorAttachments: 1,
      depthAttachment: true,
      depthTexture: true,
    });
    const sceneRec = store.framebuffers.get(sceneHandle.id);
    if (!sceneRec) throw new Error('expected scene record');
    expect(sceneRec.sampleCount).toBe(4);
    expect(sceneRec.msaaColorView).not.toBeNull();
    expect(sceneRec.msaaSurfaceView).not.toBeNull();
    expect(sceneRec.msaaDepthView).not.toBeNull();
    expect(createTexture).toHaveBeenCalledWith(expect.objectContaining({ sampleCount: 4 }));

    const frame = new MainFrame(device, null, store);
    frame.begin(
      sceneRec.colorTexture,
      sceneRec.depthTexture,
      128,
      128,
      { clearColor: true, clearDepth: true },
      sceneRec,
    );
    expect(beginRenderPass).toHaveBeenCalledWith(
      expect.objectContaining({
        colorAttachments: [
          expect.objectContaining({
            view: sceneRec.msaaColorView,
            resolveTarget: sceneRec.colorView,
          }),
          expect.objectContaining({
            view: sceneRec.msaaSurfaceView,
            resolveTarget: sceneRec.surfaceView,
          }),
        ],
        depthStencilAttachment: expect.objectContaining({ view: sceneRec.msaaDepthView }),
      }),
    );

    frame.copy(sceneHandle, copyHandle, { color: false, depth: true });
    expect(beginRenderPass).toHaveBeenCalledWith(
      expect.objectContaining({
        colorAttachments: [],
        depthStencilAttachment: expect.objectContaining({ view: sceneRec.depthView }),
      }),
    );
    expect(copyTextureToTexture).toHaveBeenCalled();

    frame.finish();
    frame.dispose();
    store.destroyFramebuffer(sceneHandle);
    expect(sceneRec.msaaColorTexture?.destroy).toHaveBeenCalled();
    expect(sceneRec.msaaSurfaceTexture?.destroy).toHaveBeenCalled();
    expect(sceneRec.msaaDepthTexture?.destroy).toHaveBeenCalled();
    store.disposeAll();
  });

  it('configures multisample count and alphaToCoverageEnabled on MeshPipelines', () => {
    const { device, createRenderPipeline } = makeDevice();
    const layout = meshLayout({
      topology: 'triangles',
      vertexData: new Float32Array(24),
      vertexCount: 3,
      triangleCount: 1,
      strideBytes: 32,
      attributes: [
        {
          location: 0,
          components: 3,
          type: 'float32',
          normalized: false,
          strideBytes: 32,
          offsetBytes: 0,
        },
        {
          location: 1,
          components: 3,
          type: 'float32',
          normalized: false,
          strideBytes: 32,
          offsetBytes: 12,
        },
        {
          location: 2,
          components: 2,
          type: 'float32',
          normalized: false,
          strideBytes: 32,
          offsetBytes: 24,
        },
      ],
    });
    if (!layout) throw new Error('expected mesh layout');
    const pipes = new MeshPipelines(device, {} as GpuShaderModuleLike);
    pipes.resolve(
      layout.static,
      'rgba16float',
      true,
      {
        depthTest: true,
        depthWrite: true,
        depthCompare: 'less',
        cullMode: 'none',
        blend: false,
        alphaToCoverage: true,
      },
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      4,
    );
    expect(createRenderPipeline).toHaveBeenCalledWith(
      expect.objectContaining({ multisample: { count: 4, alphaToCoverageEnabled: true } }),
    );
  });

  it('uploads contactShadowMaxDistance and contactShadowThickness in FogPass', () => {
    const { device, writeBuffer } = makeDevice();
    const fog = new FogPass(device);
    const tex = device.createTexture({
      size: { width: 8, height: 8 },
      format: 'rgba16float',
      usage: 1,
    });
    const depth = tex.createView();
    const env = createDefaultEnvironment();
    env.volumetricFog.enabled = false;
    const mat = new Matrix4();
    fog.draw(device.createCommandEncoder(), tex, tex, depth, null, {
      config: env.volumetricFog,
      camera: {
        viewMatrix: mat,
        projectionMatrix: mat,
        viewProjectionMatrix: mat,
        frustum: new Frustum(),
        worldPosition: new Vector3(),
        near: 5,
        far: 6000,
      },
      environment: env,
      shadowMap: null,
      lightViewProjection: null,
      csm: null,
      contactShadowsEnabled: true,
      contactShadowLength: 28,
      contactShadowIntensity: 0.5,
      contactShadowMaxDistance: 4200,
      contactShadowThickness: 14,
    });
    const contactCall = writeBuffer.mock.calls.find((c) => c[1] === 204 * 4);
    expect(contactCall).toBeDefined();
    const buf = contactCall?.[2] as Float32Array | undefined;
    expect(buf?.[204]).toBeCloseTo(4200);
    expect(buf?.[205]).toBeCloseTo(14);
    fog.dispose();
  });
});
