import type {
  CoreBackendAdapter,
  CoreBackendCandidate,
  GraphicsAbortSignal,
} from '@ure/renderer-core/session';
import { openWebGpuDevice } from './browser-device';
import type { OpenWebGPUGraphicsBackendOptions } from './standalone';
import { WebGPUCoreBackend } from './webgpu-core-backend';

/**
 * Open a lightweight WebGPU Core PBR backend adapter usable with `createCoreGraphicsSession`
 * without bundling full `WebGPUBackend` or optional terrain/water/sky/VFX shaders (ADR-0091).
 */
export async function openWebGPUCoreGraphicsBackend(
  options: OpenWebGPUGraphicsBackendOptions,
): Promise<CoreBackendAdapter> {
  const report = options.onError ?? (() => {});
  const handle = await openWebGpuDevice(
    options.canvas,
    report,
    Boolean(options.gpuTiming),
    options.signal,
  );
  const backend = new WebGPUCoreBackend({
    device: handle.device,
    context: handle.context,
    presentationFormat: handle.presentationFormat,
  });
  let closed = false;
  let pending: Promise<void> | undefined;

  async function replaceDevice(): Promise<void> {
    const next = await handle.acquireReplacement();
    if (closed || !backend.isContextLost) {
      next.device.destroy();
      return;
    }
    try {
      backend.restoreWithDevice(next.device);
    } catch (error) {
      next.device.destroy();
      throw error;
    }
    handle.commitReplacement(next.device, next.adapter);
  }

  return {
    backend,
    getDeviceInfo() {
      return handle.adapter;
    },
    resizeSurface(physicalWidth: number, physicalHeight: number) {
      const w = Math.max(1, Math.round(physicalWidth));
      const h = Math.max(1, Math.round(physicalHeight));
      if (typeof options.canvas.width === 'number' && options.canvas.width !== w) {
        options.canvas.width = w;
      }
      if (typeof options.canvas.height === 'number' && options.canvas.height !== h) {
        options.canvas.height = h;
      }
    },
    recover() {
      if (closed || !backend.isContextLost) return Promise.resolve();
      pending ??= replaceDevice().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    validate(draw: () => void) {
      return handle.validate(draw);
    },
    dispose() {
      if (closed) return;
      closed = true;
      backend.dispose();
      handle.dispose();
    },
  };
}

/** Ordered candidate helper for `createCoreGraphicsSession({ backends: [...] })`. */
export function webgpuCoreBackendCandidate(
  options: Omit<OpenWebGPUGraphicsBackendOptions, 'signal'>,
): CoreBackendCandidate {
  return {
    id: 'webgpu',
    create(signal?: GraphicsAbortSignal) {
      return openWebGPUCoreGraphicsBackend({ ...options, signal });
    },
  };
}
