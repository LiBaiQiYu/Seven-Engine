import type { BakeHdrEnvironmentOptions, BakedHdrEnvironment } from './ibl-bake';

/** Backend-agnostic environment bake options. */
export interface EnvironmentBakeOptions extends BakeHdrEnvironmentOptions {
  /** Optional human-readable device name used for capability selection diagnostics. */
  readonly deviceName?: string | undefined;
  /** Optional deterministic seed for capability selection records. */
  readonly seed?: number | undefined;
}

/** Backend-agnostic environment bake result returned by `GraphicsBackendAdapter.bakeEnvironment`. */
export interface EnvironmentBakeResult {
  readonly baked: BakedHdrEnvironment;
  /** Implementation identifier, e.g. `'webgpu-compute'` or `'cpu-lkg'`. */
  readonly backendUsed: string;
  readonly bakeMs: number;
}
