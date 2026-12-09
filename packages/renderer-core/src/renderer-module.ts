import type { EngineContext, EngineModule } from '@ure/core';
import type { RenderEnvironment } from './lighting';
import { RENDER_BACKEND_TOKEN } from './render-backend';
import { ForwardRenderer, RENDERER_TOKEN } from './renderer';

/**
 * Engine module wiring backend-agnostic `ForwardRenderer` to whatever `IRenderBackend`
 * is provided via `RENDER_BACKEND_TOKEN` (WebGL2, Mock, or future WebGPU).
 */
export class RendererModule implements EngineModule {
  public readonly name = 'renderer';
  public readonly requires = [RENDER_BACKEND_TOKEN] as const;
  public readonly provides = [RENDERER_TOKEN] as const;

  private readonly initialEnvironment: RenderEnvironment | undefined;
  private renderer: ForwardRenderer | null = null;
  private unsubResize: (() => void) | null = null;
  private unsubQuality: (() => void) | null = null;

  public constructor(environment?: RenderEnvironment) {
    this.initialEnvironment = environment;
  }

  public initialize(context: EngineContext): void {
    const backend = context.resolve(RENDER_BACKEND_TOKEN);
    const vp = context.getViewport();
    backend.resize(vp.physicalWidth, vp.physicalHeight);

    this.renderer = new ForwardRenderer(backend, this.initialEnvironment);
    this.renderer.applyQualityProfile(context.getQualityProfile());
    context.registerService(RENDERER_TOKEN, this.renderer);

    this.unsubResize = context.events.on('display:resized', ({ viewport }) => {
      backend.resize(viewport.physicalWidth, viewport.physicalHeight);
    });
    this.unsubQuality = context.events.on(
      'display:quality-changed',
      ({ qualityProfile, viewport }) => {
        this.renderer?.applyQualityProfile(qualityProfile);
        backend.resize(viewport.physicalWidth, viewport.physicalHeight);
      },
    );

    context.logger.info(`ForwardRenderer attached to "${backend.backendId}" backend.`);
  }

  public dispose(): void {
    this.unsubResize?.();
    this.unsubQuality?.();
    this.unsubResize = null;
    this.unsubQuality = null;
    this.renderer?.dispose();
    this.renderer = null;
  }
}
