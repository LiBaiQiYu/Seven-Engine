import type { GpuCanvasContextLike, GpuDeviceLike } from './gpu-types';
import { WebGPUBackend } from './webgpu-backend';

interface BrowserDevice extends GpuDeviceLike {
  pushErrorScope(filter: 'validation'): void;
  popErrorScope(): Promise<{ message: string } | null>;
  addEventListener(
    type: 'uncapturederror',
    listener: (event: { error: { message: string } }) => void,
  ): void;
}
interface BrowserGpu {
  requestAdapter(): Promise<{
    requestDevice(): Promise<BrowserDevice>;
    info?: { description?: string; vendor?: string };
  } | null>;
  getPreferredCanvasFormat(): string;
}

function isGpu(value: unknown): value is BrowserGpu {
  return (
    typeof value === 'object' &&
    value !== null &&
    'requestAdapter' in value &&
    typeof value.requestAdapter === 'function' &&
    'getPreferredCanvasFormat' in value &&
    typeof value.getPreferredCanvasFormat === 'function'
  );
}
function isContext(value: unknown): value is GpuCanvasContextLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'configure' in value &&
    typeof value.configure === 'function' &&
    'getCurrentTexture' in value &&
    typeof value.getCurrentTexture === 'function'
  );
}

/** Owns the device only for the lifetime of this browser diagnostic session. */
export async function openWebGpuSession(
  canvas: { getContext(kind: 'webgpu'): unknown },
  report: (message: string) => void,
) {
  const nav: unknown = Reflect.get(globalThis, 'navigator');
  if (!nav || typeof nav !== 'object' || !('gpu' in nav) || !isGpu(nav.gpu))
    throw new Error('当前浏览器未提供 WebGPU');
  const gpu = nav.gpu;
  const adapter = await gpu.requestAdapter();
  if (!adapter) throw new Error('没有可用的 WebGPU 适配器');
  const context = canvas.getContext('webgpu');
  if (!isContext(context)) throw new Error('无法创建 WebGPU 画布');
  const presentationFormat = gpu.getPreferredCanvasFormat();
  const device = await adapter.requestDevice();
  let closed = false;
  device.addEventListener('uncapturederror', (event) => {
    if (!closed) report(event.error.message);
  });
  const backend = new WebGPUBackend({ device, context, presentationFormat });
  return {
    backend,
    adapter: adapter.info?.description || adapter.info?.vendor || presentationFormat,
    async validate(draw: () => void): Promise<void> {
      device.pushErrorScope('validation');
      try {
        draw();
      } finally {
        const error = await device.popErrorScope();
        if (error) report(error.message);
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      backend.dispose();
      device.destroy();
    },
  };
}
