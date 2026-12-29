import type {
  EnvironmentBakeOptions,
  EnvironmentBakeResult,
  HdrEnvironmentSource,
} from '@ure/renderer-core/pipeline';
import type {
  GraphicsAbortSignal,
  GraphicsBackendAdapter,
  GraphicsBackendCandidate,
} from '@ure/renderer-core/session';
import { openWebGpuSession } from './browser-session';
import { bakeHdrEnvironmentAuto } from './compute-ibl-baker';

export interface WebGPUGraphicsCanvasLike {
  width?: number;
  height?: number;
  getContext(kind: 'webgpu'): unknown;
}

export interface OpenWebGPUGraphicsBackendOptions {
  readonly canvas: WebGPUGraphicsCanvasLike;
  readonly gpuTiming?: boolean | undefined;
  readonly onError?: ((message: string) => void) | undefined;
  readonly signal?: GraphicsAbortSignal | undefined;
}

/**
 * Open a standalone WebGPU backend adapter usable directly with `createGraphicsSession`
 * without instantiating `Engine` (ADR-0090).
 */
export async function openWebGPUGraphicsBackend(
  options: OpenWebGPUGraphicsBackendOptions,
): Promise<GraphicsBackendAdapter> {
  const report =
    options.onError ??
    (() => {
      // Uncaptured GPU errors are ignored when caller does not supply `onError`.
    });
  const session = await openWebGpuSession(
    options.canvas,
    report,
    Boolean(options.gpuTiming),
    options.signal,
  );
  return {
    backend: session.backend,
    getDeviceInfo() {
      return session.adapter;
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
      return session.recover();
    },
    validate(draw: () => void) {
      return session.validate(draw);
    },
    async bakeEnvironment(
      source: HdrEnvironmentSource,
      options: EnvironmentBakeOptions = {},
    ): Promise<EnvironmentBakeResult> {
      const result = await bakeHdrEnvironmentAuto(source, {
        ...options,
        device: session.backend.getDevice(),
        deviceName: options.deviceName ?? session.adapter,
      });
      return {
        baked: result.baked,
        backendUsed: result.backendUsed,
        bakeMs: result.bakeMs,
      };
    },
    dispose() {
      session.dispose();
    },
  };
}

/** Ordered candidate helper for `createGraphicsSession({ backends: [...] })`. */
export function webgpuBackendCandidate(
  options: Omit<OpenWebGPUGraphicsBackendOptions, 'signal'>,
): GraphicsBackendCandidate {
  return {
    id: 'webgpu',
    create(signal?: GraphicsAbortSignal) {
      return openWebGPUGraphicsBackend({ ...options, signal });
    },
  };
}
