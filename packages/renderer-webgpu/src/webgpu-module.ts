import type { EngineContext, EngineModule } from '@ure/core';
import { RENDER_BACKEND_TOKEN } from '@ure/renderer-core';
import { WebGPUBackend, type WebGPUBackendOptions } from './webgpu-backend';

/**
 * Drop-in `EngineModule` exposing `WebGPUBackend` via `RENDER_BACKEND_TOKEN` (ADR-0011).
 * Interchanges seamlessly with `WebGL2BackendModule` without altering `RendererModule`.
 */
export class WebGPUBackendModule implements EngineModule {
  public readonly name = 'renderer-webgpu';
  public readonly provides = [RENDER_BACKEND_TOKEN] as const;

  private backend: WebGPUBackend | null = null;

  public constructor(private readonly options: WebGPUBackendOptions) {}

  public initialize(context: EngineContext): void {
    this.backend = new WebGPUBackend(this.options);
    this.backend.initialize(context.capabilities);
    context.registerService(RENDER_BACKEND_TOKEN, this.backend);
  }

  public dispose(): void {
    this.backend?.dispose();
    this.backend = null;
  }
}
