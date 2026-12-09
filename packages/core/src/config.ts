import {
  type QualityProfile,
  type QualityTier,
  type ViewportInput,
  resolveQualityProfile,
} from './display';
import { ConfigurationError } from './errors';
import { LogLevel } from './logger';

/**
 * Typed engine configuration with defaults and strict runtime validation.
 */

export interface EngineConfigInput {
  /** Fixed simulation timestep in seconds. Default `1 / 60`. */
  readonly fixedDeltaTime?: number | undefined;
  /** Maximum accepted raw frame delta in seconds before clamping. Default `0.1`. */
  readonly maxFrameDelta?: number | undefined;
  /** Maximum fixed simulation ticks executed within a single frame. Default `5`. */
  readonly maxFixedStepsPerFrame?: number | undefined;
  /** Multiplier applied to simulation time (>= 0). Default `1`. */
  readonly timeScale?: number | undefined;
  readonly logLevel?: LogLevel | undefined;
  readonly qualityTier?: QualityTier | undefined;
  readonly qualityProfileOverrides?: Partial<Omit<QualityProfile, 'tier'>> | undefined;
  readonly initialViewport?: ViewportInput | undefined;
  readonly dynamicResolutionEnabled?: boolean | undefined;
  /** Module-specific read-only configuration bags keyed by module name. */
  readonly modules?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
}

export interface ResolvedEngineConfig {
  readonly fixedDeltaTime: number;
  readonly maxFrameDelta: number;
  readonly maxFixedStepsPerFrame: number;
  readonly timeScale: number;
  readonly logLevel: LogLevel;
  readonly qualityProfile: QualityProfile;
  readonly initialViewport: ViewportInput;
  readonly dynamicResolutionEnabled: boolean;
  readonly modules: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

export const DEFAULT_VIEWPORT_INPUT: Readonly<ViewportInput> = Object.freeze({
  logicalWidth: 1280,
  logicalHeight: 720,
  devicePixelRatio: 1,
});

export function resolveEngineConfig(input: EngineConfigInput = {}): ResolvedEngineConfig {
  const fixedDeltaTime = input.fixedDeltaTime ?? 1 / 60;
  const maxFrameDelta = input.maxFrameDelta ?? 0.1;
  const maxFixedStepsPerFrame = input.maxFixedStepsPerFrame ?? 5;
  const timeScale = input.timeScale ?? 1;
  const logLevel = input.logLevel ?? LogLevel.Info;
  const qualityTier = input.qualityTier ?? 'balanced';
  const dynamicResolutionEnabled = input.dynamicResolutionEnabled ?? false;

  if (!Number.isFinite(fixedDeltaTime) || fixedDeltaTime <= 0) {
    throw new ConfigurationError(`fixedDeltaTime must be finite and > 0, got ${fixedDeltaTime}.`);
  }
  if (!Number.isFinite(maxFrameDelta) || maxFrameDelta <= 0) {
    throw new ConfigurationError(`maxFrameDelta must be finite and > 0, got ${maxFrameDelta}.`);
  }
  if (!Number.isInteger(maxFixedStepsPerFrame) || maxFixedStepsPerFrame < 1) {
    throw new ConfigurationError(
      `maxFixedStepsPerFrame must be an integer >= 1, got ${maxFixedStepsPerFrame}.`,
    );
  }
  if (!Number.isFinite(timeScale) || timeScale < 0) {
    throw new ConfigurationError(`timeScale must be finite and >= 0, got ${timeScale}.`);
  }

  const qualityProfile = resolveQualityProfile(qualityTier, input.qualityProfileOverrides);
  const initialViewport = input.initialViewport ?? DEFAULT_VIEWPORT_INPUT;

  const frozenModules: Record<string, Readonly<Record<string, unknown>>> = {};
  if (input.modules) {
    for (const [key, val] of Object.entries(input.modules)) {
      frozenModules[key] = Object.freeze({ ...val });
    }
  }

  return Object.freeze({
    fixedDeltaTime,
    maxFrameDelta,
    maxFixedStepsPerFrame,
    timeScale,
    logLevel,
    qualityProfile,
    initialViewport,
    dynamicResolutionEnabled,
    modules: Object.freeze(frozenModules),
  });
}
