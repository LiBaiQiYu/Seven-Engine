import type { CoreBackendAdapter, CoreBackendCandidate } from '@ure/renderer-core/session';
import type { WebGL2BackendOptions } from './webgl2-backend';
import { WebGL2CoreBackend } from './webgl2-core-backend';

function queryCoreDeviceInfo(options: WebGL2BackendOptions): string | null {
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
 * Create a lightweight WebGL2 Core PBR backend adapter usable with `createCoreGraphicsSession`
 * without bundling optional terrain/water/sky/VFX shaders (ADR-0091).
 */
export function createWebGL2CoreGraphicsBackend(options: WebGL2BackendOptions): CoreBackendAdapter {
  const backend = new WebGL2CoreBackend(options);
  let cachedDeviceInfo: string | null = null;
  return {
    backend,
    getDeviceInfo() {
      if (!cachedDeviceInfo) cachedDeviceInfo = queryCoreDeviceInfo(options);
      return cachedDeviceInfo ?? 'webgl2';
    },
    resizeSurface(physicalWidth: number, physicalHeight: number) {
      if (!options.canvas) return;
      const w = Math.max(1, Math.round(physicalWidth));
      const h = Math.max(1, Math.round(physicalHeight));
      if (options.canvas.width !== w) options.canvas.width = w;
      if (options.canvas.height !== h) options.canvas.height = h;
    },
    dispose() {
      backend.dispose();
    },
  };
}

/** Ordered candidate helper for `createCoreGraphicsSession({ backends: [...] })`. */
export function webgl2CoreBackendCandidate(options: WebGL2BackendOptions): CoreBackendCandidate {
  return {
    id: 'webgl2',
    create() {
      return createWebGL2CoreGraphicsBackend(options);
    },
  };
}
