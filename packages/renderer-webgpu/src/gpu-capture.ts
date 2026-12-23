import {
  type FrameCaptureOptions,
  type FrameCaptureResult,
  halfFloatToUnorm8,
  normalizeCaptureRegion,
} from '@ure/renderer-core';
import { GPU_BUFFER_USAGE, type GpuCanvasContextLike, type GpuDeviceLike } from './gpu-types';
import type { WebGpuResourceStore } from './webgpu-resources';

/**
 * WebGPU async pixel readback via `copyTextureToBuffer` staging buffer (ADR-0117).
 * Normalizes `rgba16float`, `bgra8unorm`, and `rgba8unorm` into tightly packed top-down RGBA8.
 */
export async function captureWebGpuFrame(
  device: GpuDeviceLike,
  context: GpuCanvasContextLike | null,
  store: WebGpuResourceStore,
  presentationFormat: string,
  options?: FrameCaptureOptions,
): Promise<FrameCaptureResult | null> {
  const target = options?.target ?? null;
  const rec = target ? (store.framebuffers.get(target.id) ?? null) : null;
  if (target && !rec) return null;

  const texture = rec ? rec.colorTexture : (context?.getCurrentTexture() ?? null);
  if (!texture) return null;

  const fullW = rec ? rec.width : texture.width;
  const fullH = rec ? rec.height : texture.height;
  const reg = normalizeCaptureRegion(fullW, fullH, options?.region);
  if (!reg) return null;

  const encoder = device.createCommandEncoder({ label: 'ure.capture' });
  if (typeof encoder.copyTextureToBuffer !== 'function') return null;

  const format = rec ? 'rgba16float' : presentationFormat.toLowerCase();
  const isHalf = format === 'rgba16float';
  const isBgra = format.startsWith('bgra8');
  const bpp = isHalf ? 8 : 4;
  const bytesPerRow = Math.ceil((reg.width * bpp) / 256) * 256;
  const staging = device.createBuffer({
    label: 'ure.capture.staging',
    size: bytesPerRow * reg.height,
    usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.MAP_READ,
  });

  if (typeof staging.mapAsync !== 'function' || typeof staging.getMappedRange !== 'function') {
    staging.destroy();
    return null;
  }

  let mapped = false;
  try {
    encoder.copyTextureToBuffer(
      { texture, origin: { x: reg.x, y: reg.y, z: 0 } },
      { buffer: staging, offset: 0, bytesPerRow, rowsPerImage: reg.height },
      { width: reg.width, height: reg.height, depthOrArrayLayers: 1 },
    );
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(1);
    mapped = true;

    const range = staging.getMappedRange();
    const out = new Uint8Array(reg.width * reg.height * 4);
    if (isHalf) {
      const src16 = new Uint16Array(range);
      const strideU16 = bytesPerRow >> 1;
      for (let y = 0; y < reg.height; y++) {
        const srcRow = y * strideU16;
        const dstRow = y * reg.width * 4;
        for (let x = 0; x < reg.width; x++) {
          const s = srcRow + x * 4;
          const d = dstRow + x * 4;
          out[d] = halfFloatToUnorm8(src16[s] ?? 0);
          out[d + 1] = halfFloatToUnorm8(src16[s + 1] ?? 0);
          out[d + 2] = halfFloatToUnorm8(src16[s + 2] ?? 0);
          out[d + 3] = halfFloatToUnorm8(src16[s + 3] ?? 0);
        }
      }
    } else {
      const src = new Uint8Array(range);
      for (let y = 0; y < reg.height; y++) {
        const srcRow = y * bytesPerRow;
        const dstRow = y * reg.width * 4;
        if (isBgra) {
          for (let x = 0; x < reg.width; x++) {
            const s = srcRow + x * 4;
            const d = dstRow + x * 4;
            out[d] = src[s + 2] ?? 0;
            out[d + 1] = src[s + 1] ?? 0;
            out[d + 2] = src[s] ?? 0;
            out[d + 3] = src[s + 3] ?? 0;
          }
        } else {
          out.set(src.subarray(srcRow, srcRow + reg.width * 4), dstRow);
        }
      }
    }

    return { width: reg.width, height: reg.height, data: out, format: 'rgba8' };
  } finally {
    if (mapped) staging.unmap?.();
    staging.destroy();
  }
}
