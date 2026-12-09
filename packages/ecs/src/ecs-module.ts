import { type EngineContext, type EngineModule, createModuleToken } from '@ure/core';
import { EcsWorld } from './world';

/** Strongly-typed DI token exposing the Engine-scoped `EcsWorld`. */
export const ECS_TOKEN = createModuleToken<EcsWorld>(
  'ure.ecs.world',
  'Active sparse-set Entity-Component-System world',
);

export class EcsModule implements EngineModule {
  public readonly name = 'ecs';
  public readonly provides = [ECS_TOKEN] as const;

  private world: EcsWorld | null = null;

  public constructor(private readonly existingWorld?: EcsWorld) {}

  public initialize(context: EngineContext): void {
    this.world = this.existingWorld ?? new EcsWorld();
    context.registerService(ECS_TOKEN, this.world);
  }

  public fixedUpdate(fixedDeltaTime: number): void {
    this.world?.fixedUpdate(fixedDeltaTime);
  }

  public update(deltaTime: number): void {
    this.world?.update(deltaTime);
  }

  public dispose(): void {
    this.world?.dispose();
    this.world = null;
  }
}
