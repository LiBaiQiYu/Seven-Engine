import type { EngineContext, EngineModule } from '@ure/core';
import {
  ANIMATION_TOKEN,
  type AnimationSystemStats,
  type IAnimatableInstance,
  type IAnimationSystem,
} from './contracts';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

/**
 * Central manager updating registered skeletal `AnimationPlayer` instances each frame
 * with telemetry reporting (zero global singletons, Engine-scoped).
 */
export class AnimationSystem implements IAnimationSystem {
  private readonly instances = new Map<string, IAnimatableInstance>();
  private readonly stats: AnimationSystemStats = {
    activeInstances: 0,
    totalBonesEvaluated: 0,
    updateTimeMs: 0,
  };

  public register(instance: IAnimatableInstance): void {
    this.instances.set(instance.id, instance);
  }

  public unregister(id: string): boolean {
    return this.instances.delete(id);
  }

  public get(id: string): IAnimatableInstance | undefined {
    return this.instances.get(id);
  }

  public update(deltaTime: number): void {
    const start = nowMs();
    let active = 0;
    let bones = 0;
    for (const inst of this.instances.values()) {
      if (!inst.enabled) continue;
      inst.update(deltaTime);
      active++;
      bones += inst.skeletonInstance.boneCount;
    }
    this.stats.activeInstances = active;
    this.stats.totalBonesEvaluated = bones;
    this.stats.updateTimeMs = nowMs() - start;
  }

  public getStats(): Readonly<AnimationSystemStats> {
    return this.stats;
  }

  public dispose(): void {
    this.instances.clear();
    this.stats.activeInstances = 0;
    this.stats.totalBonesEvaluated = 0;
    this.stats.updateTimeMs = 0;
  }
}

export interface AnimationModuleOptions {
  /** Update during `fixedUpdate` (deterministic simulation) or `update` (variable render frame). Default `'update'`. */
  readonly updatePhase?: 'update' | 'fixedUpdate' | undefined;
}

/**
 * Engine lifecycle module providing `ANIMATION_TOKEN` (URE-TD-001 §5.2, §13).
 */
export class AnimationModule implements EngineModule {
  public readonly name = 'animation';
  public readonly provides = [ANIMATION_TOKEN] as const;

  private readonly updatePhase: 'update' | 'fixedUpdate';
  private system: AnimationSystem | null = null;

  public constructor(options: AnimationModuleOptions = {}) {
    this.updatePhase = options.updatePhase ?? 'update';
  }

  public initialize(context: EngineContext): void {
    this.system = new AnimationSystem();
    context.registerService(ANIMATION_TOKEN, this.system);
  }

  public fixedUpdate(fixedDeltaTime: number): void {
    if (this.updatePhase === 'fixedUpdate') {
      this.system?.update(fixedDeltaTime);
    }
  }

  public update(deltaTime: number): void {
    if (this.updatePhase === 'update') {
      this.system?.update(deltaTime);
    }
  }

  public dispose(): void {
    this.system?.dispose();
    this.system = null;
  }
}
