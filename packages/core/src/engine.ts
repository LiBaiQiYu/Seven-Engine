import { CapabilityRegistry } from './capabilities';
import { type EngineConfigInput, type ResolvedEngineConfig, resolveEngineConfig } from './config';
import type { CoreEventMap } from './core-events';
import type { QualityProfile, QualityTier, ViewportInput, ViewportMetrics } from './display';
import { DisplayController } from './display-controller';
import type { EngineContext } from './engine-context';
import { LifecycleStateError } from './errors';
import { EventBus } from './events';
import { type FrameDriver, ManualFrameDriver } from './frame-driver';
import { ConsoleLogSink, type LogSink, Logger } from './logger';
import { type EngineModule, type ModuleLifecycleHooks, ModuleManager } from './module-manager';
import type { ModuleToken } from './module-token';
import { DisposableRegistry } from './resource';
import { type Clock, SystemClock, type TimeStepResult, TimeSystem } from './time';

export type EngineState =
  | 'uninitialized'
  | 'initializing'
  | 'initialized'
  | 'running'
  | 'paused'
  | 'disposing'
  | 'disposed'
  | 'failed';

export interface EngineOptions {
  readonly config?: EngineConfigInput | undefined;
  readonly clock?: Clock | undefined;
  readonly frameDriver?: FrameDriver | undefined;
  readonly logSink?: LogSink | undefined;
}

/**
 * Universal Realtime Engine core coordinator (URE-TD-001 §5.1, ADR-0003).
 *
 * Zero mutable global state: multiple isolated `Engine` instances can run simultaneously
 * in the same process for concurrent tests or multi-viewport applications.
 */
export class Engine {
  public readonly config: ResolvedEngineConfig;
  public readonly events: EventBus<CoreEventMap>;
  public readonly logger: Logger;
  public readonly time: TimeSystem;
  public readonly capabilities: CapabilityRegistry;
  public readonly resources: DisposableRegistry;

  private readonly clock: Clock;
  private readonly frameDriver: FrameDriver;
  private readonly modules: ModuleManager;
  private readonly display: DisplayController;

  private _state: EngineState = 'uninitialized';
  private lastFrameTimestampMs: number | null = null;

  public constructor(options: EngineOptions = {}) {
    this.config = resolveEngineConfig(options.config);
    this.clock = options.clock ?? new SystemClock();
    this.frameDriver = options.frameDriver ?? new ManualFrameDriver(this.clock.now());
    this.events = new EventBus<CoreEventMap>();
    this.logger = new Logger(
      'Engine',
      this.config.logLevel,
      options.logSink ?? new ConsoleLogSink(),
      () => this.clock.now(),
    );
    this.time = new TimeSystem({
      fixedDeltaTime: this.config.fixedDeltaTime,
      maxFrameDelta: this.config.maxFrameDelta,
      maxFixedStepsPerFrame: this.config.maxFixedStepsPerFrame,
      timeScale: this.config.timeScale,
    });
    this.capabilities = new CapabilityRegistry();
    this.resources = new DisposableRegistry();
    this.modules = new ModuleManager();
    this.display = new DisplayController(
      this.config.initialViewport,
      this.config.qualityProfile,
      this.config.dynamicResolutionEnabled,
    );
  }

  public get state(): EngineState {
    return this._state;
  }

  public getViewport(): ViewportMetrics {
    return this.display.getViewport();
  }

  public getQualityProfile(): QualityProfile {
    return this.display.getQualityProfile();
  }

  public getModuleInitializationOrder(): readonly string[] {
    return this.modules.getInitializationOrder();
  }

  /** Register a subsystem module before `initialize()`. */
  public registerModule(module: EngineModule): this {
    if (this._state !== 'uninitialized') {
      throw new LifecycleStateError(
        `Cannot register module "${module.name}" while engine state is "${this._state}".`,
      );
    }
    this.modules.register(module);
    return this;
  }

  /** Initialize all registered modules in topological dependency order. */
  public async initialize(): Promise<void> {
    if (this._state !== 'uninitialized') {
      throw new LifecycleStateError(
        `Cannot initialize engine from state "${this._state}". Expected "uninitialized".`,
      );
    }

    this._state = 'initializing';
    try {
      await this.modules.initializeAll(
        (moduleName) => this.createModuleContext(moduleName),
        this.getLifecycleHooks(),
      );
      if (this.state === 'disposed')
        throw new LifecycleStateError('Engine disposed during initialization.');
      this._state = 'initialized';
      const moduleCount = this.modules.getInitializationOrder().length;
      this.logger.info(`Initialized ${moduleCount} module(s).`);
      this.events.emit('engine:initialized', { moduleCount });
    } catch (err: unknown) {
      if (this.state === 'disposed') throw err;
      this._state = 'failed';
      this.logger.error('Engine initialization failed.', { error: err });
      this.events.emit('engine:error', { error: err, phase: 'initialize' });
      throw err;
    }
  }

  /** Start the engine main loop via the configured `FrameDriver`. */
  public start(): void {
    if (this._state !== 'initialized') {
      throw new LifecycleStateError(
        `Cannot start engine from state "${this._state}". Call initialize() first.`,
      );
    }
    this._state = 'running';
    this.time.setPaused(false);
    this.lastFrameTimestampMs = this.clock.now();
    this.frameDriver.start((timestampMs) => this.onDriverFrame(timestampMs));
    this.logger.info('Engine started.');
    this.events.emit('engine:started', {});
  }

  /** Pause simulation updates (e.g., tab backgrounded or explicit user pause). */
  public pause(): void {
    if (this._state !== 'running') {
      throw new LifecycleStateError(`Cannot pause engine from state "${this._state}".`);
    }
    this._state = 'paused';
    this.time.setPaused(true);
    this.logger.info('Engine paused.');
    this.events.emit('engine:paused', {});
  }

  /** Resume simulation without introducing a time spike from the paused duration. */
  public resume(): void {
    if (this._state !== 'paused') {
      throw new LifecycleStateError(`Cannot resume engine from state "${this._state}".`);
    }
    this._state = 'running';
    this.time.setPaused(false);
    this.time.resetAccumulator();
    this.lastFrameTimestampMs = this.clock.now();
    this.logger.info('Engine resumed.');
    this.events.emit('engine:resumed', {});
  }

  /**
   * Execute one full engine frame (`fixedUpdate` * N -> `update` -> `render`).
   * Callable directly for headless/deterministic stepping or driven by `FrameDriver`.
   */
  public tick(rawDeltaSeconds?: number): TimeStepResult {
    if (this._state !== 'running' && this._state !== 'paused') {
      throw new LifecycleStateError(
        `Cannot tick engine in state "${this._state}". Engine must be running or paused.`,
      );
    }

    let deltaSec: number;
    if (rawDeltaSeconds !== undefined) {
      deltaSec = rawDeltaSeconds;
    } else {
      const nowMs = this.clock.now();
      deltaSec =
        this.lastFrameTimestampMs !== null ? (nowMs - this.lastFrameTimestampMs) / 1000 : 0;
      this.lastFrameTimestampMs = nowMs;
    }

    const stepResult = this.time.step(deltaSec, (fixedDt) => {
      this.modules.fixedUpdateAll(fixedDt);
    });

    if (stepResult.wasClamped) {
      this.events.emit('time:clamped', {
        rawDelta: stepResult.rawDeltaTime,
        clampedDelta: stepResult.unscaledDeltaTime,
      });
    }
    if (stepResult.droppedAccumulator) {
      this.events.emit('time:spiral-guard', { stepsExecuted: stepResult.fixedStepsExecuted });
    }
    if (this._state === 'running') this.update(stepResult.deltaTime);
    this.render(stepResult.alpha);
    if (stepResult.rawDeltaTime > 0) {
      const updated = this.display.evaluateFrameTime(stepResult.rawDeltaTime * 1000);
      if (updated) this.events.emit('display:resized', { viewport: updated });
    }
    return stepResult;
  }

  /** Invoke per-frame variable `update` across all enabled modules. */
  public update(deltaTime: number): void {
    if (this._state !== 'running' && this._state !== 'initialized') return;
    this.modules.updateAll(deltaTime);
  }

  /** Invoke `render(alpha)` across all enabled modules. */
  public render(alpha: number = this.time.alpha): void {
    if (this._state !== 'running' && this._state !== 'paused' && this._state !== 'initialized')
      return;
    this.modules.renderAll(alpha);
  }

  /** Update logical/DPR/safe-area viewport metrics for any device size or orientation change. */
  public resizeViewport(input: ViewportInput): ViewportMetrics {
    const viewport = this.display.resizeViewport(input);
    this.events.emit('display:resized', { viewport });
    return viewport;
  }

  /** Switch runtime quality tier (`performance` | `balanced` | `quality`) and recompute viewport. */
  public setQualityTier(
    tier: QualityTier,
    overrides?: Partial<Omit<QualityProfile, 'tier'>>,
  ): QualityProfile {
    const { qualityProfile, viewport } = this.display.setQualityTier(tier, overrides);
    this.events.emit('display:quality-changed', { qualityProfile, viewport });
    return qualityProfile;
  }

  /** Override dynamic resolution manually (`null` re-enables automatic scaling). */
  public setManualRenderScale(scale: number | null): ViewportMetrics {
    const viewport = this.display.setManualRenderScale(scale);
    this.events.emit('display:resized', { viewport });
    return viewport;
  }

  /** Toggle adaptive dynamic resolution at runtime without recreating the engine. */
  public setDynamicResolutionEnabled(enabled: boolean): void {
    const updated = this.display.setDynamicResolutionEnabled(enabled);
    if (updated) this.events.emit('display:resized', { viewport: updated });
  }

  public setModuleEnabled(name: string, enabled: boolean): void {
    this.modules.setEnabled(name, enabled, this.getLifecycleHooks());
  }

  public isModuleEnabled(name: string): boolean {
    return this.modules.isEnabled(name);
  }

  public resolve<TContract>(token: ModuleToken<TContract>): TContract {
    return this.modules.resolve(token);
  }

  public tryResolve<TContract>(token: ModuleToken<TContract>): TContract | undefined {
    return this.modules.tryResolve(token);
  }

  /**
   * Stop frame driver, dispose modules in reverse dependency order, and release engine resources.
   * Idempotent once disposed.
   */
  public dispose(): void {
    if (this._state === 'disposed' || this._state === 'disposing') {
      return;
    }
    this._state = 'disposing';
    this.events.emit('engine:disposing', {});
    this.frameDriver.stop();

    const moduleErrors = this.modules.disposeAll(this.getLifecycleHooks());
    for (const item of moduleErrors) {
      this.logger.error(`Error disposing module "${item.name}".`, { error: item.error });
      this.events.emit('engine:error', { error: item.error, phase: `dispose:${item.name}` });
    }

    const resourceErrors = this.resources.close();
    for (const err of resourceErrors) {
      this.logger.error('Error disposing managed resource.', { error: err });
      this.events.emit('engine:error', { error: err, phase: 'dispose:resource' });
    }

    this._state = 'disposed';
    this.logger.info('Engine disposed.');
    this.events.emit('engine:disposed', {});
    this.events.clear();
  }

  private onDriverFrame(timestampMs: number): void {
    if (this._state !== 'running' && this._state !== 'paused') {
      return;
    }
    const deltaSec =
      this.lastFrameTimestampMs !== null ? (timestampMs - this.lastFrameTimestampMs) / 1000 : 0;
    this.lastFrameTimestampMs = timestampMs;
    this.tick(deltaSec);
  }

  private createModuleContext(moduleName: string): EngineContext {
    return {
      config: this.config,
      events: this.events,
      logger: this.logger.child(moduleName),
      time: this.time,
      capabilities: this.capabilities,
      resources: this.resources,
      getViewport: () => this.display.getViewport(),
      getQualityProfile: () => this.display.getQualityProfile(),
      getModuleConfig: <T extends Readonly<Record<string, unknown>>>(name: string) =>
        this.config.modules[name] as T | undefined,
      registerService: (token, impl) => this.modules.registerService(token, impl),
      resolve: (token) => this.modules.resolve(token),
      tryResolve: (token) => this.modules.tryResolve(token),
      hasModule: (name) => this.modules.isInitialized(name),
    };
  }

  private getLifecycleHooks(): ModuleLifecycleHooks {
    return {
      onInitialized: (name) => this.events.emit('module:initialized', { name }),
      onFailed: (name, error) => this.events.emit('module:failed', { name, error }),
      onEnabled: (name) => this.events.emit('module:enabled', { name }),
      onDisabled: (name) => this.events.emit('module:disabled', { name }),
      onDisposed: (name) => this.events.emit('module:disposed', { name }),
    };
  }
}
