/**
 * Backend-agnostic capability detection and registry (URE-TD-001 §3.1, §20.1).
 *
 * Does NOT import or expose WebGL2/WebGPU/DOM types; concrete backends register their
 * feature flags and numeric limits under named namespaces at initialization time.
 */

export type CapabilityValue = boolean | number | string;

export interface RuntimeCapabilities {
  readonly highResolutionTime: boolean;
  readonly worker: boolean;
  readonly sharedArrayBuffer: boolean;
  readonly webAssembly: boolean;
  readonly offscreenCanvas: boolean;
}

export interface CapabilitySnapshot {
  readonly runtime: RuntimeCapabilities;
  readonly backends: Readonly<Record<string, Readonly<Record<string, CapabilityValue>>>>;
}

function hasGlobalFunction(name: string): boolean {
  const g = globalThis as Record<string, unknown>;
  return typeof g[name] === 'function';
}

function hasHighResPerformance(): boolean {
  const perf = (globalThis as { performance?: unknown }).performance;
  return (
    typeof perf === 'object' &&
    perf !== null &&
    typeof (perf as { now?: unknown }).now === 'function'
  );
}

/** Probe basic host JavaScript runtime capabilities without referencing DOM types. */
export function detectRuntimeCapabilities(): RuntimeCapabilities {
  return Object.freeze({
    highResolutionTime: hasHighResPerformance(),
    worker: hasGlobalFunction('Worker'),
    sharedArrayBuffer: hasGlobalFunction('SharedArrayBuffer'),
    webAssembly: typeof (globalThis as { WebAssembly?: unknown }).WebAssembly === 'object',
    offscreenCanvas: hasGlobalFunction('OffscreenCanvas'),
  });
}

export class CapabilityRegistry {
  public readonly runtime: RuntimeCapabilities;
  private readonly backends = new Map<string, Map<string, CapabilityValue>>();

  public constructor(runtime: RuntimeCapabilities = detectRuntimeCapabilities()) {
    this.runtime = runtime;
  }

  /** Register or merge capabilities published by a backend (e.g., `webgl2`, `webgpu`, `audio`). */
  public registerBackend(
    backendId: string,
    capabilities: Readonly<Record<string, CapabilityValue>>,
  ): void {
    let store = this.backends.get(backendId);
    if (!store) {
      store = new Map<string, CapabilityValue>();
      this.backends.set(backendId, store);
    }
    for (const [key, value] of Object.entries(capabilities)) {
      store.set(key, value);
    }
  }

  public hasBackend(backendId: string): boolean {
    return this.backends.has(backendId);
  }

  public getValue(backendId: string, key: string): CapabilityValue | undefined {
    return this.backends.get(backendId)?.get(key);
  }

  public hasFeature(backendId: string, featureKey: string): boolean {
    return this.backends.get(backendId)?.get(featureKey) === true;
  }

  public getLimit(backendId: string, limitKey: string, fallback: number = 0): number {
    const val = this.backends.get(backendId)?.get(limitKey);
    return typeof val === 'number' ? val : fallback;
  }

  public snapshot(): CapabilitySnapshot {
    const backendsObj: Record<string, Record<string, CapabilityValue>> = {};
    for (const [id, map] of this.backends.entries()) {
      backendsObj[id] = Object.fromEntries(map.entries());
    }
    return {
      runtime: this.runtime,
      backends: backendsObj,
    };
  }
}
