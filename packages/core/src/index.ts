export {
  CircularDependencyError,
  ConfigurationError,
  EngineError,
  type EngineErrorCode,
  type EngineErrorOptions,
  LifecycleStateError,
  ModuleDependencyError,
  ModuleInitializationError,
  ModuleRegistrationError,
  ModuleServiceError,
  ResourceDisposedError,
  ResourceInUseError,
} from './errors';

export {
  ConsoleLogSink,
  type LogEntry,
  LogLevel,
  type LogSink,
  Logger,
  MemoryLogSink,
} from './logger';

export { EventBus, type EventHandler, type Unsubscribe } from './events';

export { ObjectPool, type ObjectPoolOptions, type ObjectPoolStats } from './pool';

export {
  type Serializable,
  type SimulationSnapshot,
  createSimulationSnapshot,
} from './serialization';

export { type ModuleToken, createModuleToken } from './module-token';

export {
  type FrameCallback,
  type FrameCanceller,
  type FrameDriver,
  type FrameScheduler,
  ManualFrameDriver,
  ScheduledFrameDriver,
} from './frame-driver';

export {
  type Disposable,
  DisposableRegistry,
  ManagedResource,
  type ResourceState,
} from './resource';

export {
  CapabilityRegistry,
  type CapabilitySnapshot,
  type CapabilityValue,
  type RuntimeCapabilities,
  detectRuntimeCapabilities,
} from './capabilities';

export {
  DynamicResolutionController,
  type DynamicResolutionOptions,
  QUALITY_PRESETS,
  type QualityProfile,
  type QualityRefractionMode,
  type QualityTier,
  type SafeAreaInsets,
  type ScreenOrientation,
  type ViewportInput,
  type ViewportMetrics,
  ZERO_SAFE_AREA,
  computeViewportMetrics,
  resolveQualityProfile,
} from './display';

export {
  DEFAULT_VIEWPORT_INPUT,
  type EngineConfigInput,
  type ResolvedEngineConfig,
  resolveEngineConfig,
} from './config';

export {
  type Clock,
  ManualClock,
  SystemClock,
  type TimeStepResult,
  TimeSystem,
  type TimeSystemOptions,
} from './time';

export type { CoreEventMap } from './core-events';
export type { EngineContext } from './engine-context';

export { type EngineModule, type ModuleLifecycleHooks, ModuleManager } from './module-manager';

export { DisplayController } from './display-controller';
export { Engine, type EngineOptions, type EngineState } from './engine';
export {
  BrowserWorkerTransport,
  type IWorkerTransport,
  type InlineTaskHandler,
  InlineWorkerTransport,
  WorkerComputePool,
  type WorkerLike,
  type WorkerMessageEnvelope,
  type WorkerPoolStats,
  type WorkerResultEnvelope,
  type WorkerTaskSubmission,
  type WorkerTransferable,
} from './worker-pool';
