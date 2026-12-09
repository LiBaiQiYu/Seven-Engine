/**
 * Structured error hierarchy for `@ure/core` (URE-TD-001 §3.1, §5.1–§5.2).
 */

export type EngineErrorCode =
  | 'CONFIGURATION_INVALID'
  | 'LIFECYCLE_INVALID_STATE'
  | 'MODULE_REGISTRATION_ERROR'
  | 'MODULE_DEPENDENCY_MISSING'
  | 'MODULE_CIRCULAR_DEPENDENCY'
  | 'MODULE_INITIALIZATION_FAILED'
  | 'MODULE_SERVICE_ERROR'
  | 'MODULE_DISPOSAL_FAILED'
  | 'RESOURCE_DISPOSED'
  | 'RESOURCE_IN_USE';

export interface EngineErrorOptions {
  readonly code: EngineErrorCode;
  readonly moduleName?: string | undefined;
  readonly recoverable?: boolean | undefined;
  readonly cause?: unknown;
}

export class EngineError extends Error {
  public readonly code: EngineErrorCode;
  public readonly moduleName: string | undefined;
  public readonly recoverable: boolean;

  public constructor(message: string, options: EngineErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code;
    this.moduleName = options.moduleName;
    this.recoverable = options.recoverable ?? false;
  }
}

export class ConfigurationError extends EngineError {
  public constructor(message: string, cause?: unknown) {
    super(message, { code: 'CONFIGURATION_INVALID', recoverable: false, cause });
  }
}

export class LifecycleStateError extends EngineError {
  public constructor(message: string) {
    super(message, { code: 'LIFECYCLE_INVALID_STATE', recoverable: true });
  }
}

export class ModuleRegistrationError extends EngineError {
  public constructor(message: string, moduleName?: string) {
    super(message, { code: 'MODULE_REGISTRATION_ERROR', moduleName, recoverable: false });
  }
}

export class ModuleDependencyError extends EngineError {
  public constructor(message: string, moduleName?: string) {
    super(message, { code: 'MODULE_DEPENDENCY_MISSING', moduleName, recoverable: false });
  }
}

export class CircularDependencyError extends EngineError {
  public readonly cycle: readonly string[];

  public constructor(cycle: readonly string[]) {
    super(`Circular module dependency detected: ${cycle.join(' -> ')}`, {
      code: 'MODULE_CIRCULAR_DEPENDENCY',
      recoverable: false,
    });
    this.cycle = cycle;
  }
}

export class ModuleInitializationError extends EngineError {
  public constructor(moduleName: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`Failed to initialize module "${moduleName}": ${detail}`, {
      code: 'MODULE_INITIALIZATION_FAILED',
      moduleName,
      recoverable: false,
      cause,
    });
  }
}

export class ModuleServiceError extends EngineError {
  public constructor(message: string, moduleName?: string) {
    super(message, { code: 'MODULE_SERVICE_ERROR', moduleName, recoverable: false });
  }
}

export class ResourceDisposedError extends EngineError {
  public constructor(resourceId: string) {
    super(`Resource "${resourceId}" has already been disposed.`, {
      code: 'RESOURCE_DISPOSED',
      recoverable: false,
    });
  }
}

export class ResourceInUseError extends EngineError {
  public constructor(resourceId: string, refCount: number) {
    super(`Cannot dispose resource "${resourceId}" while refCount is ${refCount}.`, {
      code: 'RESOURCE_IN_USE',
      recoverable: true,
    });
  }
}
