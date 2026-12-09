import type { EngineContext, EngineModule } from '@ure/core';
import { RENDER_BACKEND_TOKEN } from '@ure/renderer-core';
import { WebGL2Backend, type WebGL2BackendOptions } from './webgl2-backend';

/**
 * Engine module providing the WebGL2 `IRenderBackend` behind `RENDER_BACKEND_TOKEN`.
 */
export class WebGL2BackendModule implements EngineModule {
  public readonly name = 'renderer-webgl2';
  public readonly provides = [RENDER_BACKEND_TOKEN] as const;

  private readonly backend: WebGL2Backend;

  public constructor(options: WebGL2BackendOptions) {
    this.backend = new WebGL2Backend(options);
  }

  public initialize(context: EngineContext): void {
    this.backend.initialize(context.capabilities);
    const vp = context.getViewport();
    this.backend.resize(vp.physicalWidth, vp.physicalHeight);
    context.registerService(RENDER_BACKEND_TOKEN, this.backend);
    context.logger.info(
      `WebGL2 backend initialized (maxTextureSize=${context.capabilities.getLimit('webgl2', 'maxTextureSize')}).`,
    );
  }

  public dispose(): void {
    this.backend.dispose();
  }
}
