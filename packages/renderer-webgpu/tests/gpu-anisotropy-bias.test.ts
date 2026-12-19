import { describe, expect, it, vi } from 'vitest';
import type { GpuDeviceLike } from '../src/gpu-types';
import { MeshPipelines } from '../src/mesh-pipeline';
import { MeshTexture } from '../src/mesh-texture';

describe('ADR-0098 WebGPU anisotropy & depthBias wiring', () => {
  it('passes WebGPU maxAnisotropy only when trilinear mip filtering is active', () => {
    const createSampler = vi.fn((_desc: Record<string, unknown>) => ({}));
    const device = {
      limits: { maxTextureDimension2D: 4096 },
      createTexture: () => ({ width: 4, height: 4, createView: () => ({}), destroy: vi.fn() }),
      createSampler,
      queue: { writeTexture: vi.fn() },
    } as unknown as GpuDeviceLike;

    new MeshTexture(device, {
      id: 'gpu_nomip',
      width: 4,
      height: 4,
      maxAnisotropy: 16,
      data: new Uint8Array(4 * 4 * 4),
    });
    expect(createSampler.mock.calls[0]?.[0]).not.toHaveProperty('maxAnisotropy');

    const fakeMipGen = { bind: () => () => {} };
    new MeshTexture(
      device,
      {
        id: 'gpu_mip',
        width: 4,
        height: 4,
        generateMipmaps: true,
        minFilter: 'linear-mipmap-linear',
        magFilter: 'linear',
        maxAnisotropy: 16,
        data: new Uint8Array(4 * 4 * 4),
      },
      fakeMipGen as never,
    );
    expect(createSampler.mock.calls[1]?.[0]).toMatchObject({ maxAnisotropy: 16 });
  });

  it('maps polygonOffset to WebGPU depthBias / depthBiasSlopeScale on triangle pipelines', () => {
    const createRenderPipeline = vi.fn((_desc: Record<string, unknown>) => ({
      getBindGroupLayout: () => ({}),
    }));
    const device = { createRenderPipeline } as unknown as GpuDeviceLike;
    const pipelines = new MeshPipelines(device, { label: 'test' });
    const layout = {
      key: 'k',
      raster: { topology: 'triangle-list' as const },
      buffers: [],
      entry: 'vs_main',
      shadow: 'vs_shadow',
    };
    const baseState = {
      depthTest: true,
      depthWrite: true,
      depthCompare: 'less' as const,
      cullMode: 'back' as const,
      blend: false,
    };
    const p1 = pipelines.resolve(
      layout,
      'rgba16float',
      true,
      baseState,
      false,
      false,
      false,
      false,
      false,
      false,
    );
    const p2 = pipelines.resolve(
      layout,
      'rgba16float',
      true,
      { ...baseState, polygonOffsetFactor: -1.5, polygonOffsetUnits: -2 },
      false,
      false,
      false,
      false,
      false,
      false,
    );
    expect(p1).not.toBe(p2);
    expect(createRenderPipeline.mock.calls[0]?.[0]).toMatchObject({
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
    expect(createRenderPipeline.mock.calls[1]?.[0]).toMatchObject({
      depthStencil: {
        format: 'depth24plus',
        depthBias: -2,
        depthBiasSlopeScale: -1.5,
      },
    });
  });
});
