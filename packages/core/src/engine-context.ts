import type { CapabilityRegistry } from './capabilities';
import type { ResolvedEngineConfig } from './config';
import type { CoreEventMap } from './core-events';
import type { QualityProfile, ViewportMetrics } from './display';
import type { EventBus } from './events';
import type { Logger } from './logger';
import type { ModuleToken } from './module-token';
import type { DisposableRegistry } from './resource';
import type { TimeSystem } from './time';

/**
 * Controlled dependency-injection context provided to every `EngineModule` (ADR-0003).
 *
 * Modules interact with sibling subsystems ONLY through typed `ModuleToken<T>` contracts
 * or read-only core facades — never via global singletons or mutating peer internals.
 */
export interface EngineContext {
  readonly config: ResolvedEngineConfig;
  readonly events: EventBus<CoreEventMap>;
  readonly logger: Logger;
  readonly time: TimeSystem;
  readonly capabilities: CapabilityRegistry;
  readonly resources: DisposableRegistry;

  /** Current multi-device viewport snapshot (always up to date after resize/scale changes). */
  getViewport(): ViewportMetrics;

  /** Current active quality tier & profile. */
  getQualityProfile(): QualityProfile;

  /** Read-only per-module config bag from `EngineConfig.modules[moduleName]`. */
  getModuleConfig<T extends Readonly<Record<string, unknown>>>(moduleName: string): T | undefined;

  /**
   * Publish a contract implementation for a `ModuleToken<T>` declared in this module's `provides`.
   * Valid only during `module.initialize(context)`.
   */
  registerService<TContract>(token: ModuleToken<TContract>, implementation: TContract): void;

  /** Resolve a required contract service by token. Throws `ModuleServiceError` if unavailable. */
  resolve<TContract>(token: ModuleToken<TContract>): TContract;

  /** Resolve an optional contract service by token, or `undefined` if not registered. */
  tryResolve<TContract>(token: ModuleToken<TContract>): TContract | undefined;

  /** Check whether a module with `name` is currently registered and initialized. */
  hasModule(name: string): boolean;
}
