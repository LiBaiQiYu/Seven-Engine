import type { EngineModule, ViewportMetrics } from '@ure/core';
import { RENDER_BACKEND_TOKEN } from '@ure/renderer-core';
import { WebGL2BackendModule } from '@ure/renderer-webgl2';

export function exampleBackend(
  canvas: HTMLCanvasElement,
  label: HTMLElement,
  preferGpu: boolean,
  {
    recoverOnLoss = true,
    signal,
    singleSample = false,
  }: { recoverOnLoss?: boolean; signal?: AbortSignal; singleSample?: boolean } = {},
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
        const labelText = canvas.getAttribute('aria-label');
        if (labelText) candidate.setAttribute('aria-label', labelText);
        const resize = (vp: ViewportMetrics) => {
          if (candidate.width !== vp.physicalWidth) candidate.width = vp.physicalWidth;
          if (candidate.height !== vp.physicalHeight) candidate.height = vp.physicalHeight;
        };
        resize(ctx.getViewport());
        try {
          const { openWebGpuSession } = await import('@ure/renderer-webgpu');
          signal?.throwIfAborted();
          const session = await openWebGpuSession(
            candidate,
            (message) => {
              if (signal?.aborted) return;
              label.textContent = 'WebGPU 渲染错误';
              label.title = message;
              console.error(message);
            },
            new URLSearchParams(location.search).get('gpuTiming') === '1',
          );
          close = () => session.dispose();
          signal?.throwIfAborted();
          session.backend.initialize(ctx.capabilities);
          const off = ctx.events.on('display:resized', ({ viewport }) => resize(viewport));
          const offQuality = ctx.events.on('display:quality-changed', ({ viewport }) =>
            resize(viewport),
          );
          let active = true;
          let recovering = false;
          const offLost = recoverOnLoss
            ? session.backend.onContextLost(() => {
                if (!active) return;
                if (recovering) {
                  label.textContent = '恢复失败，请刷新';
                  return;
                }
                recovering = true;
                label.textContent = 'WebGPU 设备恢复中';
                void session
                  .recover()
                  .then(() => {
                    if (!active || session.backend.isContextLost) return;
                    const vp = ctx.getViewport();
                    session.backend.resize(vp.physicalWidth, vp.physicalHeight);
                    label.title = session.adapter;
                    label.textContent = 'WebGPU';
                  })
                  .catch((error: unknown) => {
                    if (!active) return;
                    label.textContent = '恢复失败，请刷新';
                    label.title = String(error);
                  })
                  .finally(() => {
                    recovering = false;
                  });
              })
            : undefined;
          close = () => {
            active = false;
            offLost?.();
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
          signal?.throwIfAborted();
          label.title = String(error);
          ctx.logger.warn('WebGPU unavailable, starting WebGL2.', { error });
        }
      }
      const gl = new WebGL2BackendModule({
        canvas,
        contextAttributes: singleSample
          ? { antialias: false, alpha: false, depth: true, powerPreference: 'high-performance' }
          : undefined,
      });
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
