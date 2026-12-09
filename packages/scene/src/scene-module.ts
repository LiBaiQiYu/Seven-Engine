import { type EngineContext, type EngineModule, createModuleToken } from '@ure/core';
import { Scene } from './scene';

export const SCENE_TOKEN = createModuleToken<Scene>('ure.scene.default', 'Primary 3D scene graph');

export class SceneModule implements EngineModule {
  public readonly name = 'scene';
  public readonly provides = [SCENE_TOKEN] as const;

  private readonly scene: Scene;

  public constructor(sceneName: string = 'MainScene') {
    this.scene = new Scene(sceneName);
  }

  public initialize(context: EngineContext): void {
    context.registerService(SCENE_TOKEN, this.scene);
    context.logger.info(`Scene "${this.scene.name}" initialized.`);
  }

  public update(): void {
    this.scene.updateWorldMatrices();
  }

  public dispose(): void {
    this.scene.clear();
  }
}
