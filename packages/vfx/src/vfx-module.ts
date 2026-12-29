import { type EngineContext, type EngineModule, createModuleToken } from '@ure/core';
import { RENDERER_TOKEN } from '@ure/renderer-core/pipeline';
import { VfxManager } from './vfx-manager';

export const VFX_TOKEN = createModuleToken<VfxManager>(
  'ure.vfx.manager',
  'Composable real-time Visual Effects orchestrator (@ure/vfx)',
);

/**
 * Engine lifecycle module registering `VfxManager` under `VFX_TOKEN` and auto-binding
 * shared proxy meshes when `RENDERER_TOKEN` is available.
 */
export class VfxModule implements EngineModule {
  public readonly name = 'vfx';
  public readonly requires = [RENDERER_TOKEN] as const;
  public readonly provides = [VFX_TOKEN] as const;

  private manager: VfxManager | null = null;

  public initialize(context: EngineContext): void {
    this.manager = new VfxManager();
    const renderer = context.resolve(RENDERER_TOKEN);
    this.manager.bindRenderer(renderer);
    context.registerService(VFX_TOKEN, this.manager);
  }

  public update(deltaTime: number): void {
    this.manager?.update(deltaTime);
  }

  public dispose(): void {
    this.manager?.clear();
    this.manager = null;
  }
}
