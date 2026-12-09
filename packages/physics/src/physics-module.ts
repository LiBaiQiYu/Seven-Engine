import type { EngineContext, EngineModule } from '@ure/core';
import { type IPhysicsWorld, PHYSICS_TOKEN } from './contracts';
import { PhysicsWorld, type PhysicsWorldOptions } from './physics-world';

/**
 * Engine module driving `IPhysicsWorld` inside deterministic `fixedUpdate(fixedDeltaTime)`
 * and publishing it via `PHYSICS_TOKEN` (URE-TD-001 §12, ADR-0005).
 */
export class PhysicsModule implements EngineModule {
  public readonly name = 'physics';
  public readonly provides = [PHYSICS_TOKEN] as const;

  private readonly world: IPhysicsWorld;

  public constructor(worldOrOptions?: IPhysicsWorld | PhysicsWorldOptions) {
    if (worldOrOptions && 'step' in worldOrOptions) {
      this.world = worldOrOptions;
    } else {
      this.world = new PhysicsWorld(worldOrOptions);
    }
  }

  public initialize(context: EngineContext): void {
    context.registerService(PHYSICS_TOKEN, this.world);
    context.logger.info('PhysicsWorld initialized (fixed-timestep simulation ready).');
  }

  public fixedUpdate(fixedDeltaTime: number): void {
    this.world.step(fixedDeltaTime);
  }

  public dispose(): void {
    this.world.clear();
  }
}
