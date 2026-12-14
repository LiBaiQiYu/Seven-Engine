import type { EngineModule, ViewportMetrics } from '@ure/core';
import { RENDER_BACKEND_TOKEN } from '@ure/renderer-core';
import { WebGL2BackendModule } from '@ure/renderer-webgl2';

export function exampleBackend(
  canvas: HTMLCanvasElement,
  label: HTMLElement,
  preferGpu: boolean,
): EngineModule {
  let close: (() => void) | undefined;
  return {
    name: 'example-backend',
    provides: [RENDER_BACKEND_TOKEN],
    async initialize(ctx) {
      if (preferGpu) {
        // getContext fixes the canvas API permanently. Keep the original available for fallback.
        const candidate = document.createElement('canvas');
        candidate.id = canvas.id;
        const resize = (vp: ViewportMetrics) => {
          if (candidate.width !== vp.physicalWidth) candidate.width = vp.physicalWidth;
          if (candidate.height !== vp.physicalHeight) candidate.height = vp.physicalHeight;
        };
        resize(ctx.getViewport());
        try {
          const { openWebGpuSession } = await import('@ure/renderer-webgpu');
          const session = await openWebGpuSession(candidate, (message) => {
            label.textContent = 'WebGPU 渲染错误';
            label.title = message;
            console.error(message);
          });
          close = () => session.dispose();
          session.backend.initialize(ctx.capabilities);
          const off = ctx.events.on('display:resized', ({ viewport }) => resize(viewport));
          const offQuality = ctx.events.on('display:quality-changed', ({ viewport }) =>
            resize(viewport),
          );
          close = () => {
            offQuality();
            off();
            session.dispose();
          };
          ctx.registerService(RENDER_BACKEND_TOKEN, session.backend);
          canvas.replaceWith(candidate);
          label.textContent = 'WebGPU';
          label.title = session.adapter;
          return;
        } catch (error) {
          close?.();
          close = undefined;
          label.title = String(error);
          ctx.logger.warn('WebGPU unavailable, starting WebGL2.', { error });
        }
      }
      const gl = new WebGL2BackendModule({ canvas });
      gl.initialize(ctx);
      close = () => gl.dispose();
      label.textContent = preferGpu ? 'WebGL2（回退）' : 'WebGL2';
    },
    dispose() {
      close?.();
      close = undefined;
    },
  };
}
