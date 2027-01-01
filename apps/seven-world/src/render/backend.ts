import { CapabilityRegistry } from '@ure/core';
import type { IRenderBackend } from '@ure/renderer-core';
import { WebGL2Backend } from '@ure/renderer-webgl2';
import type { GpuDeviceLike } from '@ure/renderer-webgpu';

export interface BackendHandle {
  readonly backend: IRenderBackend;
  readonly canvas: HTMLCanvasElement;
  readonly id: 'webgpu' | 'webgl2';
  readonly label: string;
  readonly gpuDevice: GpuDeviceLike | null;
  readonly gpuRendererInfo: string;
  dispose(): void;
}

function readWebGlRendererInfo(canvas: HTMLCanvasElement): string {
  try {
    const gl = canvas.getContext('webgl2');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const val: unknown = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    }
    const fallback: unknown = gl.getParameter(gl.RENDERER);
    return typeof fallback === 'string' ? fallback.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Self-contained WebGPU-first renderer backend initializer with seamless WebGL2 fallback.
 * Lives entirely in `apps/seven-world/src/render/` (zero legacy example coupling).
 */
export async function createArenaBackend(
  initialCanvas: HTMLCanvasElement,
  physicalWidth: number,
  physicalHeight: number,
  forceWebGL2: boolean,
): Promise<BackendHandle> {
  const caps = new CapabilityRegistry();
  if (!forceWebGL2 && typeof navigator !== 'undefined' && 'gpu' in navigator) {
    const candidate = document.createElement('canvas');
    candidate.id = initialCanvas.id;
    const aria = initialCanvas.getAttribute('aria-label');
    if (aria) candidate.setAttribute('aria-label', aria);
    candidate.width = Math.max(1, physicalWidth);
    candidate.height = Math.max(1, physicalHeight);
    let sessionDispose: (() => void) | null = null;
    try {
      const { openWebGpuSession } = await import('@ure/renderer-webgpu');
      const session = await openWebGpuSession(candidate, (msg) => {
        console.error('[SevenWorld WebGPU]', msg);
      });
      sessionDispose = () => session.dispose();
      session.backend.initialize(caps);
      session.backend.resize(candidate.width, candidate.height);
      initialCanvas.replaceWith(candidate);
      return {
        backend: session.backend,
        canvas: candidate,
        id: 'webgpu',
        label: 'WebGPU',
        gpuDevice: session.backend.getDevice(),
        gpuRendererInfo: session.adapter,
        dispose() {
          session.dispose();
        },
      };
    } catch (err) {
      sessionDispose?.();
      console.warn('[SevenWorld] WebGPU unavailable, falling back to WebGL2.', err);
    }
  }

  initialCanvas.width = Math.max(1, physicalWidth);
  initialCanvas.height = Math.max(1, physicalHeight);
  const backend = new WebGL2Backend({
    canvas: initialCanvas,
    contextAttributes: {
      antialias: true,
      alpha: false,
      depth: true,
      powerPreference: 'high-performance',
    },
  });
  backend.initialize(caps);
  backend.resize(initialCanvas.width, initialCanvas.height);
  return {
    backend,
    canvas: initialCanvas,
    id: 'webgl2',
    label: forceWebGL2 ? 'WebGL2' : 'WebGL2（回退）',
    gpuDevice: null,
    gpuRendererInfo: readWebGlRendererInfo(initialCanvas),
    dispose() {
      backend.dispose();
    },
  };
}
