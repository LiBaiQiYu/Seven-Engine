/**
 * Backend-agnostic Screen-Space Reflections (SSR) configuration (ADR-0018).
 * Supports Hi-Z depth-pyramid ray marching, roughness-controlled bilateral blur,
 * Schlick Fresnel weighting, screen-edge fading, and history-frame temporal stability.
 */

export type SsrDebugView = 'final' | 'ssr-only' | 'hiz-depth' | 'normals-roughness';

export interface SsrConfig {
  /** Master switch (default `false` so existing non-SSR scenes incur zero MRT/Hi-Z overhead). */
  enabled: boolean;
  /** Trace SSR at half screen resolution for mobile/balanced tiers (`false` = full resolution). */
  halfResolution: boolean;
  /** Enable conservative Hi-Z min-depth pyramid traversal (`false` = linear screen-space march). */
  hiZEnabled: boolean;
  /** Maximum ray-marching iterations per pixel (`16..96`, default `48`). */
  maxSteps: number;
  /** Maximum reflection ray travel distance in world meters (`4..120`, default `42`). */
  maxDistance: number;
  /** Depth intersection thickness tolerance in world meters (`0.05..2.0`, default `0.42`). */
  thickness: number;
  /** Upper roughness cutoff `[0.1, 1.0]` beyond which surfaces skip SSR tracing (default `0.68`). */
  maxRoughness: number;
  /** Reflection intensity multiplier `[0, 2.5]` (default `1.0`). */
  intensity: number;
  /** Normalized screen-edge fade band width `[0.02, 0.45]` (default `0.15`). */
  edgeFade: number;
  /** Maximum bilateral roughness blur radius in texels (`0..14`, default `6.5`). */
  blurRadius: number;
  /** History-frame temporal accumulation factor `[0, 0.96]` (`0` = current frame only, default `0.84`). */
  temporalBlend: number;
  /** Live diagnostic view mode (`'final' | 'ssr-only' | 'hiz-depth' | 'normals-roughness'`). */
  debugView: SsrDebugView;
}

export function createDefaultSsrConfig(): SsrConfig {
  return {
    enabled: false,
    halfResolution: false,
    hiZEnabled: true,
    maxSteps: 48,
    maxDistance: 42,
    thickness: 0.28,
    maxRoughness: 0.68,
    intensity: 1.0,
    edgeFade: 0.15,
    blurRadius: 6.5,
    temporalBlend: 0.84,
    debugView: 'final',
  };
}
