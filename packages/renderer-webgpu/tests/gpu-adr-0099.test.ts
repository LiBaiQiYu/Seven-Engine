import { describe, expect, it, vi } from 'vitest';
import { Material } from '@ure/renderer-core';
import { MeshTexture } from '../src/mesh-texture';
import { ShadowPass } from '../src/shadow-pass';
import { meshLayout } from '../src/mesh-pipeline';
import { Matrix4 } from '@ure/math';
import type { GpuDeviceLike, GpuShaderModuleLike } from '../src/gpu-types';
import type { WebGpuResourceStore } from '../src/webgpu-resources';
import type { VertexStreams } from '../src/vertex-streams';

describe('WebGPU ADR-0099 sRGB & shadow alpha-mask', () => {
  it('creates rgba8unorm-srgb texture when colorSpace is srgb', () => {
    const createTexture = vi.fn(() => ({
      width: 1,
      height: 1,
      createView: () => ({}),
      destroy: vi.fn(),
    }));
    const device = {
      limits: { maxTextureDimension2D: 8192 },
      createTexture,
      createSampler: () => ({}),
      queue: { writeTexture: vi.fn() },
    } as unknown as GpuDeviceLike;

    const tex = new MeshTexture(device, {
      id: 'srgb_albedo',
      width: 1,
      height: 1,
      colorSpace: 'srgb',
      data: new Uint8Array([255, 128, 0, 255]),
    });
    expect(tex.isSrgb).toBe(true);
    expect(createTexture).toHaveBeenCalledWith(
      expect.objectContaining({ format: 'rgba8unorm-srgb' }),
    );
  });

  it('builds vs_shadow_mask + fs_shadow_mask pipeline and binds base texture for masked casters', () => {
    const createRenderPipeline = vi.fn(() => ({
      getBindGroupLayout: () => ({}),
    }));
    const createBindGroup = vi.fn(() => ({}));
    const writeBuffer = vi.fn();
    const device = {
      limits: { maxTextureDimension2D: 8192 },
      createRenderPipeline,
      createBindGroup,
      createBuffer: () => ({ size: 272, destroy: vi.fn() }),
      createTexture: () => ({
        width: 1,
        height: 1,
        createView: () => ({ id: 'fb' }),
        destroy: vi.fn(),
      }),
      createSampler: () => ({ id: 'smp' }),
      createCommandEncoder: () => ({
        beginRenderPass: () => ({
          setPipeline: vi.fn(),
          setBindGroup: vi.fn(),
          end: vi.fn(),
        }),
        finish: () => ({}),
      }),
      queue: { writeBuffer, submit: vi.fn(), writeTexture: vi.fn() },
    } as unknown as GpuDeviceLike;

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
    const baseView = { id: 'perf_view' };
    const baseSampler = { id: 'perf_smp' };
    const store = {
      shadowMaps: new Map([['sm', { view: {} }]]),
      meshes: new Map([['m', { primitives: [{ layout, skinBuffer: null }] }]]),
      textures: new Map([['perf', { view: baseView, sampler: baseSampler }]]),
      drawPrimitive: vi.fn(() => true),
    } as unknown as WebGpuResourceStore;

    const shadowPass = new ShadowPass(
      device,
      {} as GpuShaderModuleLike,
      store,
      {} as VertexStreams,
    );
    shadowPass.begin({ id: 'sm', resolution: 512 });
    const drew = shadowPass.draw({
      mesh: { id: 'm', primitiveCount: 1, triangleCount: 1, vertexCount: 3 },
      primitiveIndex: 0,
      modelMatrix: new Matrix4(),
      lightViewProjection: new Matrix4(),
      material: new Material({
        id: 'perf_mat',
        alphaMode: 'mask',
        alphaCutoff: 0.42,
        baseColorTexture: { id: 'perf', width: 1, height: 1 },
      }),
    });
    shadowPass.end();

    expect(drew).toBe(true);
    expect(createRenderPipeline).toHaveBeenCalledWith(
      expect.objectContaining({
        vertex: expect.objectContaining({ entryPoint: 'vs_shadow_mask' }),
        fragment: expect.objectContaining({ entryPoint: 'fs_shadow_mask' }),
      }),
    );
    expect(createBindGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        entries: expect.arrayContaining([
          { binding: 1, resource: baseView },
          { binding: 2, resource: baseSampler },
          { binding: 3, resource: expect.objectContaining({ buffer: expect.anything() }) },
        ]),
      }),
    );
  });
});
