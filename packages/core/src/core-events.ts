import type { QualityProfile, ViewportMetrics } from './display';

/**
 * Built-in low-frequency core engine event map.
 */
export type CoreEventMap = {
  'engine:initialized': { readonly moduleCount: number };
  'engine:started': Record<string, never>;
  'engine:paused': Record<string, never>;
  'engine:resumed': Record<string, never>;
  'engine:disposing': Record<string, never>;
  'engine:disposed': Record<string, never>;
  'module:initialized': { readonly name: string };
  'module:failed': { readonly name: string; readonly error: unknown };
  'module:enabled': { readonly name: string };
  'module:disabled': { readonly name: string };
  'module:disposed': { readonly name: string };
  'time:clamped': { readonly rawDelta: number; readonly clampedDelta: number };
  'time:spiral-guard': { readonly stepsExecuted: number };
  'display:resized': { readonly viewport: ViewportMetrics };
  'display:quality-changed': {
    readonly qualityProfile: QualityProfile;
    readonly viewport: ViewportMetrics;
  };
  'engine:error': { readonly error: unknown; readonly phase: string };
};
