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
    features?: { has(name: string): boolean };
    requestDevice(options?: { requiredFeatures: string[] }): Promise<BrowserDevice>;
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
  timing = false,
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
  const request = (source: NonNullable<Awaited<ReturnType<BrowserGpu['requestAdapter']>>>) =>
    timing && source.features?.has('timestamp-query')
      ? source.requestDevice({ requiredFeatures: ['timestamp-query'] })
      : source.requestDevice();
  let device = await request(adapter);
  let adapterName = adapter.info?.description || adapter.info?.vendor || presentationFormat;
  let closed = false;
  const watch = (current: BrowserDevice) => {
    current.addEventListener('uncapturederror', (event) => {
      if (!closed && current === device) report(event.error.message);
    });
  };
  watch(device);
  const backend = new WebGPUBackend({ device, context, presentationFormat });
  let pending: Promise<void> | undefined;
  async function replaceDevice() {
    const next = await gpu.requestAdapter();
    if (closed) return;
    if (!next) throw new Error('没有可用的 WebGPU 适配器');
    const replacement = await request(next);
    if (closed || !backend.isContextLost) {
      replacement.destroy();
      return;
    }
    watch(replacement);
    try {
      backend.restoreWithDevice(replacement);
    } catch (error) {
      replacement.destroy();
      throw error;
    }
    device.destroy();
    device = replacement;
    adapterName = next.info?.description || next.info?.vendor || presentationFormat;
  }
  return {
    backend,
    get adapter() {
      return adapterName;
    },
    /** Call after device loss. A fresh adapter is required for each replacement. */
    recover(): Promise<void> {
      if (closed || !backend.isContextLost) return Promise.resolve();
      pending ??= replaceDevice().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    async validate(draw: () => void): Promise<void> {
      const current = device;
      current.pushErrorScope('validation');
      try {
        draw();
      } finally {
        const error = await current.popErrorScope();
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
