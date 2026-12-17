import { type WebGpuAbortSignalLike, openWebGpuDevice } from './browser-device';
import { WebGPUBackend } from './webgpu-backend';

/** Owns the device only for the lifetime of this browser diagnostic session. */
export async function openWebGpuSession(
  canvas: { getContext(kind: 'webgpu'): unknown },
  report: (message: string) => void,
  timing = false,
  signal?: WebGpuAbortSignalLike,
) {
  const handle = await openWebGpuDevice(canvas, report, timing, signal);
  const backend = new WebGPUBackend({
    device: handle.device,
    context: handle.context,
    presentationFormat: handle.presentationFormat,
  });
  let closed = false;
  let pending: Promise<void> | undefined;

  async function replaceDevice() {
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
    get adapter() {
      return handle.adapter;
    },
    /** Call after device loss. A fresh adapter is required for each replacement. */
    recover(): Promise<void> {
      if (closed || !backend.isContextLost) return Promise.resolve();
      pending ??= replaceDevice().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    validate(draw: () => void): Promise<void> {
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
