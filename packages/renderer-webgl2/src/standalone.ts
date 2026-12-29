import {
  type EnvironmentBakeOptions,
  type EnvironmentBakeResult,
  type HdrEnvironmentSource,
  bakeHdrEnvironment,
} from '@ure/renderer-core/pipeline';
import type { GraphicsBackendAdapter, GraphicsBackendCandidate } from '@ure/renderer-core/session';
import { WebGL2Backend, type WebGL2BackendOptions } from './webgl2-backend';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

function queryWebGL2DeviceInfo(options: WebGL2BackendOptions): string | null {
  const gl = options.gl ?? options.canvas?.getContext('webgl2') ?? null;
  if (!gl || (typeof gl.isContextLost === 'function' && gl.isContextLost())) return null;
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  if (debug) {
    const renderer = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    if (typeof renderer === 'string' && renderer.length > 0) return renderer;
  }
  const fallback = gl.getParameter(gl.RENDERER);
  return typeof fallback === 'string' && fallback.length > 0 ? fallback : null;
}

/**
 * Create a standalone WebGL2 backend adapter usable directly with `createGraphicsSession`
 * without instantiating `Engine` (ADR-0090).
 */
export function createWebGL2GraphicsBackend(options: WebGL2BackendOptions): GraphicsBackendAdapter {
  const backend = new WebGL2Backend(options);
  let cachedDeviceInfo: string | null = null;
  return {
    backend,
    getDeviceInfo() {
      if (!cachedDeviceInfo) {
        cachedDeviceInfo = queryWebGL2DeviceInfo(options);
      }
      return cachedDeviceInfo ?? 'webgl2';
    },
    resizeSurface(physicalWidth: number, physicalHeight: number) {
      if (!options.canvas) return;
      const w = Math.max(1, Math.round(physicalWidth));
      const h = Math.max(1, Math.round(physicalHeight));
      if (options.canvas.width !== w) options.canvas.width = w;
      if (options.canvas.height !== h) options.canvas.height = h;
    },
    async bakeEnvironment(
      source: HdrEnvironmentSource,
      options: EnvironmentBakeOptions = {},
    ): Promise<EnvironmentBakeResult> {
      const started = nowMs();
      const baked = bakeHdrEnvironment(source, options);
      return { baked, backendUsed: 'cpu-lkg', bakeMs: nowMs() - started };
    },
    dispose() {
      backend.dispose();
    },
  };
}

/** Ordered candidate helper for `createGraphicsSession({ backends: [...] })`. */
export function webgl2BackendCandidate(options: WebGL2BackendOptions): GraphicsBackendCandidate {
  return {
    id: 'webgl2',
    create() {
      return createWebGL2GraphicsBackend(options);
    },
  };
}
