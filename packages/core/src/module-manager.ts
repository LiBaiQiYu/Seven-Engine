import type { EngineContext } from './engine-context';
import {
  LifecycleStateError,
  ModuleDependencyError,
  ModuleInitializationError,
  ModuleRegistrationError,
  ModuleServiceError,
} from './errors';
import { resolveModuleOrder } from './module-graph';
import type { ModuleToken } from './module-token';

/**
 * Standard lifecycle and low-coupling contract for all URE subsystems (URE-TD-001 §5.2, ADR-0003).
 */
export interface EngineModule {
  readonly name: string;
  /** Optional explicit module-name dependencies. */
  readonly dependencies?: readonly string[] | undefined;
  /** Contract tokens this module publishes during `initialize(context)`. */
  readonly provides?: readonly ModuleToken<unknown>[] | undefined;
  /** Contract tokens this module requires (resolved automatically to provider modules). */
  readonly requires?: readonly ModuleToken<unknown>[] | undefined;

  initialize(context: EngineContext): Promise<void> | void;
  fixedUpdate?(fixedDeltaTime: number): void;
  update?(deltaTime: number): void;
  render?(alpha: number): void;
  dispose(): void;
}

interface ModuleRecord {
  readonly module: EngineModule;
  enabled: boolean;
  initialized: boolean;
}

export interface ModuleLifecycleHooks {
  readonly onInitialized?: ((name: string) => void) | undefined;
  readonly onFailed?: ((name: string, error: unknown) => void) | undefined;
  readonly onEnabled?: ((name: string) => void) | undefined;
  readonly onDisabled?: ((name: string) => void) | undefined;
  readonly onDisposed?: ((name: string) => void) | undefined;
}

/**
 * Manages module registration, token-based dependency inversion, topological initialization,
 * rollback on failure, enable/disable state, and strict reverse-order disposal.
 */
export class ModuleManager {
  private readonly records = new Map<string, ModuleRecord>();
  private readonly registrationOrder: string[] = [];
  private readonly tokenProviders = new Map<string, string>();
  private readonly services = new Map<string, unknown>();
  private initializedOrder: ModuleRecord[] = [];
  private activeInitializingModule: EngineModule | null = null;

  public register(module: EngineModule): void {
    if (!module.name || module.name.trim().length === 0) {
      throw new ModuleRegistrationError('Module name must be a non-empty string.');
    }
    if (this.records.has(module.name)) {
      throw new ModuleRegistrationError(
        `Module "${module.name}" is already registered.`,
        module.name,
      );
    }

    if (module.provides) {
      for (const token of module.provides) {
        const existingOwner = this.tokenProviders.get(token.id);
        if (existingOwner !== undefined) {
          throw new ModuleRegistrationError(
            `Service token "${token.id}" is already provided by module "${existingOwner}".`,
            module.name,
          );
        }
      }
      for (const token of module.provides) {
        this.tokenProviders.set(token.id, module.name);
      }
    }

    this.records.set(module.name, { module, enabled: true, initialized: false });
    this.registrationOrder.push(module.name);
  }

  public has(name: string): boolean {
    return this.records.has(name);
  }

  public isInitialized(name: string): boolean {
    return this.records.get(name)?.initialized ?? false;
  }

  public getModuleNames(): readonly string[] {
    return [...this.registrationOrder];
  }

  public getInitializationOrder(): readonly string[] {
    return this.initializedOrder.map((r) => r.module.name);
  }

  public setEnabled(name: string, enabled: boolean, hooks?: ModuleLifecycleHooks): void {
    const record = this.records.get(name);
    if (!record) {
      throw new ModuleDependencyError(`Module "${name}" is not registered.`, name);
    }
    if (record.enabled === enabled) return;
    record.enabled = enabled;
    if (enabled) {
      hooks?.onEnabled?.(name);
    } else {
      hooks?.onDisabled?.(name);
    }
  }

  public isEnabled(name: string): boolean {
    return this.records.get(name)?.enabled ?? false;
  }

  /** Register a contract implementation during active `module.initialize`. */
  public registerService<TContract>(
    token: ModuleToken<TContract>,
    implementation: TContract,
  ): void {
    const active = this.activeInitializingModule;
    if (!active) {
      throw new ModuleServiceError(
        `Cannot register service "${token.id}" outside of module.initialize().`,
      );
    }
    const declared = active.provides?.some((t) => t.id === token.id) ?? false;
    if (!declared) {
      throw new ModuleServiceError(
        `Module "${active.name}" tried to register undeclared token "${token.id}". Add it to module.provides.`,
        active.name,
      );
    }
    this.services.set(token.id, implementation);
  }

  public resolve<TContract>(token: ModuleToken<TContract>): TContract {
    if (!this.services.has(token.id)) {
      throw new ModuleServiceError(`Service token "${token.id}" is not available.`);
    }
    return this.services.get(token.id) as TContract;
  }

  public tryResolve<TContract>(token: ModuleToken<TContract>): TContract | undefined {
    if (!this.services.has(token.id)) {
      return undefined;
    }
    return this.services.get(token.id) as TContract;
  }

  /**
   * Compute topological initialization order via explicit `dependencies` and `requires`/`provides`.
   * Throws `ModuleDependencyError` on missing dependencies or `CircularDependencyError` on cycles.
   */
  public resolveOrder(): EngineModule[] {
    const modulesByName = new Map<string, EngineModule>();
    for (const [name, record] of this.records.entries()) {
      modulesByName.set(name, record.module);
    }
    return resolveModuleOrder(this.registrationOrder, modulesByName, this.tokenProviders);
  }

  /**
   * Initialize all modules in topological order. Rolls back already-initialized modules
   * in reverse order if any module fails.
   */
  public async initializeAll(
    createContext: (moduleName: string) => EngineContext,
    hooks?: ModuleLifecycleHooks,
  ): Promise<void> {
    const ordered = this.resolveOrder();
    this.initializedOrder = [];

    for (const mod of ordered) {
      const record = this.records.get(mod.name);
      if (!record) continue;

      this.activeInitializingModule = mod;
      try {
        await mod.initialize(createContext(mod.name));
        if (this.activeInitializingModule !== mod) {
          mod.dispose();
          throw new LifecycleStateError('Module disposed during initialization.');
        }
        if (mod.provides) {
          for (const token of mod.provides) {
            if (!this.services.has(token.id)) {
              throw new ModuleServiceError(
                `Module "${mod.name}" declared provides token "${token.id}" but never called context.registerService().`,
                mod.name,
              );
            }
          }
        }
        record.initialized = true;
        this.initializedOrder.push(record);
        hooks?.onInitialized?.(mod.name);
        if (!record.initialized)
          throw new LifecycleStateError('Disposed during module notification.');
      } catch (err: unknown) {
        this.activeInitializingModule = null;
        hooks?.onFailed?.(mod.name, err);
        this.disposeAll(hooks);
        throw new ModuleInitializationError(mod.name, err);
      } finally {
        this.activeInitializingModule = null;
      }
    }
  }

  /** Execute `fixedUpdate` across all enabled initialized modules in dependency order. */
  public fixedUpdateAll(fixedDeltaTime: number): void {
    const list = this.initializedOrder;
    for (let i = 0; i < list.length; i++) {
      const record = list[i];
      if (record && record.enabled && record.module.fixedUpdate) {
        record.module.fixedUpdate(fixedDeltaTime);
      }
    }
  }

  /** Execute `update` across all enabled initialized modules in dependency order. */
  public updateAll(deltaTime: number): void {
    const list = this.initializedOrder;
    for (let i = 0; i < list.length; i++) {
      const record = list[i];
      if (record && record.enabled && record.module.update) {
        record.module.update(deltaTime);
      }
    }
  }

  /** Execute `render` across all enabled initialized modules in dependency order. */
  public renderAll(alpha: number): void {
    const list = this.initializedOrder;
    for (let i = 0; i < list.length; i++) {
      const record = list[i];
      if (record && record.enabled && record.module.render) {
        record.module.render(alpha);
      }
    }
  }

  /**
   * Dispose initialized modules in strict reverse dependency order.
   * Collects and returns any errors without aborting remaining cleanups.
   */
  public disposeAll(
    hooks?: ModuleLifecycleHooks,
  ): Array<{ readonly name: string; readonly error: unknown }> {
    this.activeInitializingModule = null;
    const disposalErrors: Array<{ readonly name: string; readonly error: unknown }> = [];

    for (let i = this.initializedOrder.length - 1; i >= 0; i--) {
      const record = this.initializedOrder[i];
      if (!record || !record.initialized) continue;
      record.initialized = false;
      try {
        record.module.dispose();
        hooks?.onDisposed?.(record.module.name);
      } catch (err: unknown) {
        disposalErrors.push({ name: record.module.name, error: err });
      }
    }

    this.initializedOrder = [];
    this.services.clear();
    return disposalErrors;
  }
}
