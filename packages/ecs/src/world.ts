import { EngineError, type Serializable } from '@ure/core';
import { CommandBuffer, type EcsCommandTarget } from './command-buffer';
import { type ComponentDef, type ComponentDefRef, ComponentStore } from './component';
import { EntityAllocator, type EntityId } from './entity';
import { type EcsWorldSnapshot, deserializeEcsState, serializeEcsState } from './snapshot';

export type EcsSystemPhase = 'fixedUpdate' | 'update';

export interface EcsSystem {
  readonly name: string;
  readonly phase: EcsSystemPhase;
  /** Lower priority executes earlier within the same phase. Default `0`. */
  readonly priority?: number | undefined;
  enabled?: boolean | undefined;
  execute(world: EcsWorld, deltaTime: number, commands: CommandBuffer): void;
}

export interface EcsWorldStats {
  readonly entityCount: number;
  readonly componentTypeCount: number;
  readonly systemCount: number;
}

/**
 * Isolated, zero-global-state Entity-Component-System World (URE-TD-001 §7.1, ADR-0012).
 * Uses sparse-set component pools for O(1) lookup, zero-GC smallest-pool-driven queries,
 * deferred `CommandBuffer` mutations, dual-phase scheduling, and snapshot serialization.
 */
export class EcsWorld implements EcsCommandTarget, Serializable<EcsWorldSnapshot> {
  private readonly allocator = new EntityAllocator();
  private readonly storesByDef = new Map<ComponentDefRef, ComponentStore<unknown>>();
  private readonly storesByName = new Map<string, ComponentStore<unknown>>();
  private readonly systems: EcsSystem[] = [];
  private readonly commands = new CommandBuffer();
  private systemsDirty = false;

  public get entityCount(): number {
    return this.allocator.activeCount;
  }

  public getStats(): EcsWorldStats {
    return {
      entityCount: this.allocator.activeCount,
      componentTypeCount: this.storesByDef.size,
      systemCount: this.systems.length,
    };
  }

  public createEntity(): EntityId {
    return this.allocator.allocate();
  }

  public isAlive(entity: EntityId): boolean {
    return this.allocator.isAlive(entity);
  }

  public destroyEntity(entity: EntityId): boolean {
    if (!this.allocator.free(entity)) return false;
    for (const store of this.storesByDef.values()) {
      store.remove(entity);
    }
    return true;
  }

  public getAliveEntities(out: EntityId[] = []): EntityId[] {
    return this.allocator.collectAlive(out);
  }

  public registerComponent<T>(def: ComponentDef<T>): ComponentStore<T> {
    const existing = this.storesByDef.get(def as ComponentDef<unknown>);
    if (existing) return existing as ComponentStore<T>;
    if (this.storesByName.has(def.name)) {
      throw new EngineError(`Duplicate ECS component registration for name "${def.name}".`, {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'ecs',
      });
    }
    const store = new ComponentStore<T>(def);
    this.storesByDef.set(def as ComponentDef<unknown>, store as ComponentStore<unknown>);
    this.storesByName.set(def.name, store as ComponentStore<unknown>);
    return store;
  }

  public setComponent<T>(entity: EntityId, def: ComponentDef<T>, value: T): this {
    if (!this.allocator.isAlive(entity)) {
      throw new EngineError(`Cannot attach component "${def.name}" to dead/invalid entity.`, {
        code: 'RESOURCE_DISPOSED',
        moduleName: 'ecs',
      });
    }
    this.registerComponent(def).set(entity, value);
    return this;
  }

  public getComponent<T>(entity: EntityId, def: ComponentDef<T>): T | undefined {
    if (!this.allocator.isAlive(entity)) return undefined;
    return (
      this.storesByDef.get(def as ComponentDef<unknown>) as ComponentStore<T> | undefined
    )?.get(entity);
  }

  public hasComponent<T>(entity: EntityId, def: ComponentDef<T>): boolean {
    if (!this.allocator.isAlive(entity)) return false;
    return this.storesByDef.get(def as ComponentDef<unknown>)?.has(entity) ?? false;
  }

  public removeComponent<T>(entity: EntityId, def: ComponentDef<T>): boolean {
    if (!this.allocator.isAlive(entity)) return false;
    return this.storesByDef.get(def as ComponentDef<unknown>)?.remove(entity) ?? false;
  }

  public getStore<T>(def: ComponentDef<T>): ComponentStore<T> | undefined {
    return this.storesByDef.get(def as ComponentDef<unknown>) as ComponentStore<T> | undefined;
  }

  /** Zero-GC 1-component dense iteration. */
  public forEach1<A>(cA: ComponentDef<A>, fn: (entity: EntityId, a: A) => void): void {
    const sA = this.getStore(cA);
    if (!sA) return;
    for (let i = 0, n = sA.size; i < n; i++) {
      const e = sA.getEntityAt(i);
      const a = sA.getValueAt(i);
      if (e !== undefined && a !== undefined) fn(e, a);
    }
  }

  /** Zero-GC 2-component query iterating over the smaller store first. */
  public forEach2<A, B>(
    cA: ComponentDef<A>,
    cB: ComponentDef<B>,
    fn: (entity: EntityId, a: A, b: B) => void,
  ): void {
    const sA = this.getStore(cA);
    const sB = this.getStore(cB);
    if (!sA || !sB || sA.size === 0 || sB.size === 0) return;

    if (sA.size <= sB.size) {
      for (let i = 0, n = sA.size; i < n; i++) {
        const e = sA.getEntityAt(i);
        const a = sA.getValueAt(i);
        if (e === undefined || a === undefined) continue;
        const b = sB.get(e);
        if (b !== undefined) fn(e, a, b);
      }
    } else {
      for (let i = 0, n = sB.size; i < n; i++) {
        const e = sB.getEntityAt(i);
        const b = sB.getValueAt(i);
        if (e === undefined || b === undefined) continue;
        const a = sA.get(e);
        if (a !== undefined) fn(e, a, b);
      }
    }
  }

  /** Zero-GC 3-component query driven by the smallest component store. */
  public forEach3<A, B, C>(
    cA: ComponentDef<A>,
    cB: ComponentDef<B>,
    cC: ComponentDef<C>,
    fn: (entity: EntityId, a: A, b: B, c: C) => void,
  ): void {
    const sA = this.getStore(cA);
    const sB = this.getStore(cB);
    const sC = this.getStore(cC);
    if (!sA || !sB || !sC || sA.size === 0 || sB.size === 0 || sC.size === 0) return;

    const driver = sA.size <= sB.size && sA.size <= sC.size ? sA : sB.size <= sC.size ? sB : sC;
    for (let i = 0, n = driver.size; i < n; i++) {
      const e = driver.getEntityAt(i);
      if (e === undefined) continue;
      const a = sA.get(e);
      if (a === undefined) continue;
      const b = sB.get(e);
      if (b === undefined) continue;
      const c = sC.get(e);
      if (c !== undefined) fn(e, a, b, c);
    }
  }

  /** Zero-GC 4-component query driven by the smallest component store. */
  public forEach4<A, B, C, D>(
    cA: ComponentDef<A>,
    cB: ComponentDef<B>,
    cC: ComponentDef<C>,
    cD: ComponentDef<D>,
    fn: (entity: EntityId, a: A, b: B, c: C, d: D) => void,
  ): void {
    const sA = this.getStore(cA);
    const sB = this.getStore(cB);
    const sC = this.getStore(cC);
    const sD = this.getStore(cD);
    if (!sA || !sB || !sC || !sD) return;
    if (sA.size === 0 || sB.size === 0 || sC.size === 0 || sD.size === 0) return;

    let driver: ComponentStore<unknown> = sA as ComponentStore<unknown>;
    if (sB.size < driver.size) driver = sB as ComponentStore<unknown>;
    if (sC.size < driver.size) driver = sC as ComponentStore<unknown>;
    if (sD.size < driver.size) driver = sD as ComponentStore<unknown>;

    for (let i = 0, n = driver.size; i < n; i++) {
      const e = driver.getEntityAt(i);
      if (e === undefined) continue;
      const a = sA.get(e);
      const b = sB.get(e);
      const c = sC.get(e);
      const d = sD.get(e);
      if (a !== undefined && b !== undefined && c !== undefined && d !== undefined) {
        fn(e, a, b, c, d);
      }
    }
  }

  /** Populate `out` with all alive entities matching every required component definition. */
  public queryEntities(required: readonly ComponentDefRef[], out: EntityId[] = []): EntityId[] {
    out.length = 0;
    if (required.length === 0) return this.allocator.collectAlive(out);

    let smallest: ComponentStore<unknown> | null = null;
    const stores: ComponentStore<unknown>[] = [];
    for (let i = 0; i < required.length; i++) {
      const def = required[i];
      if (!def) continue;
      const store = this.storesByDef.get(def);
      if (!store || store.size === 0) return out;
      stores.push(store);
      if (!smallest || store.size < smallest.size) smallest = store;
    }
    if (!smallest) return out;

    for (let i = 0, n = smallest.size; i < n; i++) {
      const e = smallest.getEntityAt(i);
      if (e === undefined) continue;
      let match = true;
      for (let s = 0; s < stores.length; s++) {
        const st = stores[s];
        if (st && st !== smallest && !st.has(e)) {
          match = false;
          break;
        }
      }
      if (match) out.push(e);
    }
    return out;
  }

  public addSystem(system: EcsSystem): this {
    if (this.systems.some((s) => s.name === system.name)) {
      throw new EngineError(`ECS system "${system.name}" is already registered.`, {
        code: 'CONFIGURATION_INVALID',
        moduleName: 'ecs',
      });
    }
    this.systems.push(system);
    this.systemsDirty = true;
    return this;
  }

  public removeSystem(name: string): boolean {
    const idx = this.systems.findIndex((s) => s.name === name);
    if (idx === -1) return false;
    this.systems.splice(idx, 1);
    return true;
  }

  public setSystemEnabled(name: string, enabled: boolean): boolean {
    const sys = this.systems.find((s) => s.name === name);
    if (!sys) return false;
    sys.enabled = enabled;
    return true;
  }

  public fixedUpdate(fixedDeltaTime: number): void {
    this.runPhase('fixedUpdate', fixedDeltaTime);
  }

  public update(deltaTime: number): void {
    this.runPhase('update', deltaTime);
  }

  public serialize(): EcsWorldSnapshot {
    return serializeEcsState(this.allocator, this.storesByDef);
  }

  public deserialize(snapshot: EcsWorldSnapshot): void {
    this.commands.clear();
    deserializeEcsState(snapshot, this.allocator, this.storesByDef, this.storesByName);
  }

  public clear(): void {
    this.commands.clear();
    for (const store of this.storesByDef.values()) store.clear();
    this.allocator.clear();
  }

  public dispose(): void {
    this.clear();
    this.systems.length = 0;
    this.storesByDef.clear();
    this.storesByName.clear();
  }

  private runPhase(phase: EcsSystemPhase, deltaTime: number): void {
    if (this.systemsDirty) {
      this.systems.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
      this.systemsDirty = false;
    }
    for (let i = 0; i < this.systems.length; i++) {
      const sys = this.systems[i];
      if (!sys || sys.phase !== phase || sys.enabled === false) continue;
      sys.execute(this, deltaTime, this.commands);
      this.commands.flush(this);
    }
  }
}
