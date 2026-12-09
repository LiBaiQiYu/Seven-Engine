import type { ComponentDef } from './component';
import type { EntityId } from './entity';

/**
 * Structural deferred command queue executed safely at ECS phase boundaries (ADR-0012).
 * Prevents iterator invalidation when systems spawn/despawn entities or mutate components mid-query.
 */

export interface EcsCommandTarget {
  createEntity(): EntityId;
  destroyEntity(entity: EntityId): boolean;
  setComponent<T>(entity: EntityId, def: ComponentDef<T>, value: T): void;
  removeComponent<T>(entity: EntityId, def: ComponentDef<T>): boolean;
}

type QueuedCommand =
  | {
      readonly kind: 'spawn';
      readonly setup?: ((entity: EntityId, world: EcsCommandTarget) => void) | undefined;
    }
  | { readonly kind: 'despawn'; readonly entity: EntityId }
  | {
      readonly kind: 'set';
      readonly entity: EntityId;
      readonly def: ComponentDef<unknown>;
      readonly value: unknown;
    }
  | { readonly kind: 'remove'; readonly entity: EntityId; readonly def: ComponentDef<unknown> };

export class CommandBuffer {
  private readonly queue: QueuedCommand[] = [];

  public get pendingCount(): number {
    return this.queue.length;
  }

  public spawn(setup?: (entity: EntityId, world: EcsCommandTarget) => void): this {
    this.queue.push({ kind: 'spawn', setup });
    return this;
  }

  public despawn(entity: EntityId): this {
    this.queue.push({ kind: 'despawn', entity });
    return this;
  }

  public setComponent<T>(entity: EntityId, def: ComponentDef<T>, value: T): this {
    this.queue.push({
      kind: 'set',
      entity,
      def: def as ComponentDef<unknown>,
      value,
    });
    return this;
  }

  public removeComponent<T>(entity: EntityId, def: ComponentDef<T>): this {
    this.queue.push({
      kind: 'remove',
      entity,
      def: def as ComponentDef<unknown>,
    });
    return this;
  }

  public flush(target: EcsCommandTarget): number {
    const count = this.queue.length;
    if (count === 0) return 0;

    // Drain iteratively in case a spawn callback enqueues follow-up commands
    let processed = 0;
    while (processed < this.queue.length) {
      const cmd = this.queue[processed++];
      if (!cmd) continue;
      switch (cmd.kind) {
        case 'spawn': {
          const e = target.createEntity();
          cmd.setup?.(e, target);
          break;
        }
        case 'despawn':
          target.destroyEntity(cmd.entity);
          break;
        case 'set':
          target.setComponent(cmd.entity, cmd.def, cmd.value);
          break;
        case 'remove':
          target.removeComponent(cmd.entity, cmd.def);
          break;
      }
    }
    this.queue.length = 0;
    return processed;
  }

  public clear(): void {
    this.queue.length = 0;
  }
}
