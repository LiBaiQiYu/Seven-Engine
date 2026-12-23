import { describe, expect, it, vi } from 'vitest';
import { captureWebGpuFrame } from '../src/gpu-capture';
import type { GpuCanvasContextLike, GpuDeviceLike } from '../src/gpu-types';
import { WebGpuResourceStore } from '../src/webgpu-resources';

describe('WebGPU captureWebGpuFrame contract (ADR-0117)', () => {
  it('swizzles bgra8unorm backbuffer readback with 256-byte row alignment', async () => {
    const raw = new ArrayBuffer(256 * 2);
    const view = new Uint8Array(raw);
    // Row 0: pixel (0,0) BGRA = [10, 20, 200, 255] -> RGBA = [200, 20, 10, 255]
    view.set([10, 20, 200, 255, 30, 40, 210, 128], 0);
    // Row 1 at offset 256
    view.set([50, 60, 220, 255, 70, 80, 230, 255], 256);

    const unmap = vi.fn();
    const destroy = vi.fn();
    const copyTextureToBuffer = vi.fn();
    const device = {
      limits: {},
      queue: { writeBuffer: vi.fn(), writeTexture: vi.fn(), submit: vi.fn() },
      createBuffer: vi.fn(() => ({
        size: 512,
        mapAsync: vi.fn(async () => undefined),
        getMappedRange: vi.fn(() => raw),
        unmap,
        destroy,
      })),
      createCommandEncoder: vi.fn(() => ({
        copyTextureToBuffer,
        copyTextureToTexture: vi.fn(),
        beginRenderPass: vi.fn(),
        finish: vi.fn(() => ({})),
      })),
    } as unknown as GpuDeviceLike;

    const context = {
      configure: vi.fn(),
      getCurrentTexture: vi.fn(() => ({
        width: 2,
        height: 2,
        createView: vi.fn(),
        destroy: vi.fn(),
      })),
    } as unknown as GpuCanvasContextLike;

    const res = await captureWebGpuFrame(device, context, new WebGpuResourceStore(), 'bgra8unorm');
    expect(copyTextureToBuffer).toHaveBeenCalledWith(
      expect.objectContaining({ origin: { x: 0, y: 0, z: 0 } }),
      expect.objectContaining({ bytesPerRow: 256, rowsPerImage: 2 }),
      { width: 2, height: 2, depthOrArrayLayers: 1 },
    );
    expect([...(res?.data ?? [])]).toEqual([
      200, 20, 10, 255, 210, 40, 30, 128, 220, 60, 50, 255, 230, 80, 70, 255,
    ]);
    expect(unmap).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('unpacks rgba16float offscreen framebuffers into clamped RGBA8', async () => {
    const raw = new ArrayBuffer(256);
    new Uint16Array(raw).set([0x3c00, 0x3800, 0x0000, 0x4000]); // 1.0, 0.5, 0.0, 2.0
    const store = new WebGpuResourceStore();
    store.framebuffers.set('rt', {
      id: 'rt',
      width: 1,
      height: 1,
      colorTexture: { width: 1, height: 1, createView: vi.fn(), destroy: vi.fn() },
      surfaceTexture: null,
      surfaceView: null,
      colorView: {},
      depthView: null,
      levels: 1,
      depthTexture: null,
      sampleCount: 1,
      msaaColorTexture: null,
      msaaColorView: null,
      msaaSurfaceTexture: null,
      msaaSurfaceView: null,
      msaaDepthTexture: null,
      msaaDepthView: null,
    });
    const device = {
      limits: {},
      queue: { writeBuffer: vi.fn(), writeTexture: vi.fn(), submit: vi.fn() },
      createBuffer: vi.fn(() => ({
        size: 256,
        mapAsync: vi.fn(async () => undefined),
        getMappedRange: vi.fn(() => raw),
        unmap: vi.fn(),
        destroy: vi.fn(),
      })),
      createCommandEncoder: vi.fn(() => ({
        copyTextureToBuffer: vi.fn(),
        copyTextureToTexture: vi.fn(),
        beginRenderPass: vi.fn(),
        finish: vi.fn(() => ({})),
      })),
    } as unknown as GpuDeviceLike;

    const res = await captureWebGpuFrame(device, null, store, 'bgra8unorm', {
      target: { id: 'rt', width: 1, height: 1 },
    });
    expect([...(res?.data ?? [])]).toEqual([255, 128, 0, 255]);
  });
});
