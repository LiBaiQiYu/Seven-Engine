import { ConfigurationError } from './errors';

/**
 * Multi-device / multi-viewport responsive display and quality contracts (ADR-0003, URE-TD-001 §19).
 *
 * Strictly DOM-free: all viewport metrics are computed deterministically from plain inputs
 * so mobile portrait/notched screens, foldables, tablets, high-DPI laptops, ultrawide desktops,
 * and headless test environments share one consistent scaling contract.
 */

export interface SafeAreaInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const ZERO_SAFE_AREA: Readonly<SafeAreaInsets> = Object.freeze({
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
});

export type ScreenOrientation = 'portrait' | 'landscape' | 'square';
export type QualityTier = 'performance' | 'balanced' | 'quality' | 'ultra';
export type QualityRefractionMode = 'fallback' | 'half' | 'full';

export interface QualityProfile {
  readonly tier: QualityTier;
  /** Upper clamp on devicePixelRatio to avoid mobile GPU fill-rate exhaustion. */
  readonly maxDpr: number;
  readonly minRenderScale: number;
  readonly maxRenderScale: number;
  readonly defaultRenderScale: number;
  /** Target frame budget in milliseconds (e.g. 16.67ms for 60fps, 33.33ms for 30fps). */
  readonly targetFrameTimeMs: number;
  readonly shadowMapSize: number;
  readonly maxParticles: number;
  readonly postProcessEnabled: boolean;
  /** Screen-space feature budget flags for mobile-first render graph adaptation (ADR-0019). */
  readonly ssrEnabled: boolean;
  readonly ssrHalfResolution: boolean;
  readonly ssrMaxSteps: number;
  readonly refractionQuality: QualityRefractionMode;
  readonly sceneColorPyramidEnabled: boolean;
  readonly maxRenderTargets: number;
  /** Half-res volumetric fog/sun-shaft raymarch steps (`0` = disabled on low-end mobile, ADR-0020). */
  readonly volumetricSteps: number;
  /** Temporal Anti-Aliasing eligibility (`false` on `performance` tier, ADR-0021). */
  readonly taaEnabled: boolean;
  /** Light Probe Spherical Harmonics GI eligibility (ADR-0021). */
  readonly giEnabled: boolean;
}

export const QUALITY_PRESETS: Readonly<Record<QualityTier, Readonly<QualityProfile>>> =
  Object.freeze({
    performance: Object.freeze({
      tier: 'performance',
      maxDpr: 1.5,
      minRenderScale: 0.6,
      maxRenderScale: 1.0,
      defaultRenderScale: 0.85,
      targetFrameTimeMs: 33.33,
      shadowMapSize: 512,
      maxParticles: 256,
      postProcessEnabled: false,
      ssrEnabled: false,
      ssrHalfResolution: true,
      ssrMaxSteps: 16,
      refractionQuality: 'fallback',
      sceneColorPyramidEnabled: false,
      maxRenderTargets: 2,
      volumetricSteps: 0,
      taaEnabled: false,
      giEnabled: true,
    }),
    balanced: Object.freeze({
      tier: 'balanced',
      maxDpr: 2.0,
      minRenderScale: 0.7,
      maxRenderScale: 1.0,
      defaultRenderScale: 1.0,
      targetFrameTimeMs: 16.67,
      shadowMapSize: 1024,
      maxParticles: 1024,
      postProcessEnabled: true,
      ssrEnabled: true,
      ssrHalfResolution: true,
      ssrMaxSteps: 32,
      refractionQuality: 'half',
      sceneColorPyramidEnabled: true,
      maxRenderTargets: 6,
      volumetricSteps: 16,
      taaEnabled: true,
      giEnabled: true,
    }),
    quality: Object.freeze({
      tier: 'quality',
      maxDpr: 3.0,
      minRenderScale: 0.8,
      maxRenderScale: 1.0,
      defaultRenderScale: 1.0,
      targetFrameTimeMs: 16.67,
      shadowMapSize: 2048,
      maxParticles: 4096,
      postProcessEnabled: true,
      ssrEnabled: true,
      ssrHalfResolution: false,
      ssrMaxSteps: 48,
      refractionQuality: 'full',
      sceneColorPyramidEnabled: true,
      maxRenderTargets: 10,
      volumetricSteps: 24,
      taaEnabled: true,
      giEnabled: true,
    }),
    ultra: Object.freeze({
      tier: 'ultra',
      maxDpr: 3.0,
      minRenderScale: 0.9,
      maxRenderScale: 1.0,
      defaultRenderScale: 1.0,
      targetFrameTimeMs: 16.67,
      shadowMapSize: 4096,
      maxParticles: 8192,
      postProcessEnabled: true,
      ssrEnabled: true,
      ssrHalfResolution: false,
      ssrMaxSteps: 64,
      refractionQuality: 'full',
      sceneColorPyramidEnabled: true,
      maxRenderTargets: 14,
      volumetricSteps: 36,
      taaEnabled: true,
      giEnabled: true,
    }),
  });

export interface ViewportInput {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly devicePixelRatio?: number | undefined;
  readonly safeArea?: Partial<SafeAreaInsets> | undefined;
}

export interface ViewportMetrics {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly devicePixelRatio: number;
  /** Clamped DPR (`min(devicePixelRatio, qualityProfile.maxDpr)`). */
  readonly effectiveDpr: number;
  /** Active dynamic or manual internal resolution multiplier. */
  readonly renderScale: number;
  /** Actual backing render buffer width in physical pixels (minimum 1). */
  readonly physicalWidth: number;
  /** Actual backing render buffer height in physical pixels (minimum 1). */
  readonly physicalHeight: number;
  readonly aspectRatio: number;
  readonly orientation: ScreenOrientation;
  readonly safeArea: SafeAreaInsets;
  /** Usable logical width after subtracting left/right safe area insets (minimum 1). */
  readonly safeWidth: number;
  /** Usable logical height after subtracting top/bottom safe area insets (minimum 1). */
  readonly safeHeight: number;
}

export function resolveQualityProfile(
  tier: QualityTier,
  overrides?: Partial<Omit<QualityProfile, 'tier'>>,
): QualityProfile {
  const base = QUALITY_PRESETS[tier];
  const merged: QualityProfile = {
    ...base,
    ...overrides,
    tier,
  };
  if (merged.maxDpr <= 0 || !Number.isFinite(merged.maxDpr)) {
    throw new ConfigurationError(`QualityProfile.maxDpr must be finite and > 0.`);
  }
  if (
    merged.minRenderScale <= 0 ||
    merged.maxRenderScale < merged.minRenderScale ||
    merged.defaultRenderScale < merged.minRenderScale ||
    merged.defaultRenderScale > merged.maxRenderScale
  ) {
    throw new ConfigurationError(`Invalid renderScale bounds in QualityProfile.`);
  }
  if (merged.targetFrameTimeMs <= 0 || !Number.isFinite(merged.targetFrameTimeMs)) {
    throw new ConfigurationError(`QualityProfile.targetFrameTimeMs must be finite and > 0.`);
  }
  return Object.freeze(merged);
}

/**
 * Pure deterministic calculation of multi-device `ViewportMetrics`.
 */
export function computeViewportMetrics(
  input: ViewportInput,
  profile: QualityProfile,
  renderScale: number = profile.defaultRenderScale,
): ViewportMetrics {
  const logicalWidth = Math.max(1, Number.isFinite(input.logicalWidth) ? input.logicalWidth : 1);
  const logicalHeight = Math.max(1, Number.isFinite(input.logicalHeight) ? input.logicalHeight : 1);
  const rawDpr =
    input.devicePixelRatio !== undefined &&
    Number.isFinite(input.devicePixelRatio) &&
    input.devicePixelRatio > 0
      ? input.devicePixelRatio
      : 1;

  const effectiveDpr = Math.min(rawDpr, profile.maxDpr);
  const clampedScale = Math.min(
    profile.maxRenderScale,
    Math.max(profile.minRenderScale, renderScale),
  );

  const physicalWidth = Math.max(1, Math.round(logicalWidth * effectiveDpr * clampedScale));
  const physicalHeight = Math.max(1, Math.round(logicalHeight * effectiveDpr * clampedScale));
  const aspectRatio = logicalWidth / logicalHeight;

  let orientation: ScreenOrientation;
  if (Math.abs(logicalWidth - logicalHeight) <= 1) {
    orientation = 'square';
  } else {
    orientation = logicalWidth > logicalHeight ? 'landscape' : 'portrait';
  }

  const safeArea: SafeAreaInsets = Object.freeze({
    top: Math.max(0, input.safeArea?.top ?? 0),
    right: Math.max(0, input.safeArea?.right ?? 0),
    bottom: Math.max(0, input.safeArea?.bottom ?? 0),
    left: Math.max(0, input.safeArea?.left ?? 0),
  });

  const safeWidth = Math.max(1, logicalWidth - safeArea.left - safeArea.right);
  const safeHeight = Math.max(1, logicalHeight - safeArea.top - safeArea.bottom);

  return Object.freeze({
    logicalWidth,
    logicalHeight,
    devicePixelRatio: rawDpr,
    effectiveDpr,
    renderScale: clampedScale,
    physicalWidth,
    physicalHeight,
    aspectRatio,
    orientation,
    safeArea,
    safeWidth,
    safeHeight,
  });
}

export interface DynamicResolutionOptions {
  readonly minScale: number;
  readonly maxScale: number;
  readonly initialScale: number;
  readonly targetFrameTimeMs: number;
  /** Exponential moving average smoothing factor in `(0, 1]`. Default `0.15`. */
  readonly smoothing?: number | undefined;
  /** Step increment/decrement per adjustment. Default `0.05`. */
  readonly stepSize?: number | undefined;
  /** Minimum frames between scale changes to prevent oscillation. Default `15`. */
  readonly cooldownFrames?: number | undefined;
}

/**
 * Smooth dynamic resolution scaler with hysteresis and manual override (URE-TD-001 §19.2).
 */
export class DynamicResolutionController {
  private minScale: number;
  private maxScale: number;
  private targetFrameTimeMs: number;
  private readonly smoothing: number;
  private readonly stepSize: number;
  private readonly cooldownFrames: number;

  private currentScale: number;
  private manualOverride: number | null = null;
  private smoothedFrameTimeMs: number;
  private framesSinceAdjustment = 0;

  public constructor(options: DynamicResolutionOptions) {
    this.minScale = options.minScale;
    this.maxScale = options.maxScale;
    this.targetFrameTimeMs = options.targetFrameTimeMs;
    this.smoothing = options.smoothing ?? 0.15;
    this.stepSize = options.stepSize ?? 0.05;
    this.cooldownFrames = options.cooldownFrames ?? 15;
    this.currentScale = Math.min(this.maxScale, Math.max(this.minScale, options.initialScale));
    this.smoothedFrameTimeMs = options.targetFrameTimeMs;
  }

  public get scale(): number {
    return this.manualOverride ?? this.currentScale;
  }

  public get averageFrameTimeMs(): number {
    return this.smoothedFrameTimeMs;
  }

  /** Lock render scale manually (`null` restores automatic dynamic adjustment). */
  public setManualScale(scale: number | null): void {
    if (scale === null) {
      this.manualOverride = null;
    } else {
      this.manualOverride = Math.min(this.maxScale, Math.max(this.minScale, scale));
    }
  }

  public applyQualityProfile(profile: QualityProfile): void {
    this.minScale = profile.minRenderScale;
    this.maxScale = profile.maxRenderScale;
    this.targetFrameTimeMs = profile.targetFrameTimeMs;
    this.currentScale = Math.min(
      this.maxScale,
      Math.max(this.minScale, profile.defaultRenderScale),
    );
    if (this.manualOverride !== null) {
      this.manualOverride = Math.min(this.maxScale, Math.max(this.minScale, this.manualOverride));
    }
    this.smoothedFrameTimeMs = profile.targetFrameTimeMs;
    this.framesSinceAdjustment = 0;
  }

  /**
   * Feed measured frame time in milliseconds; returns active render scale and whether it changed.
   */
  public update(frameTimeMs: number): { readonly scale: number; readonly changed: boolean } {
    if (!Number.isFinite(frameTimeMs) || frameTimeMs <= 0) {
      return { scale: this.scale, changed: false };
    }
    this.smoothedFrameTimeMs += (frameTimeMs - this.smoothedFrameTimeMs) * this.smoothing;
    if (this.manualOverride !== null) {
      return { scale: this.manualOverride, changed: false };
    }

    this.framesSinceAdjustment++;
    if (this.framesSinceAdjustment < this.cooldownFrames) {
      return { scale: this.currentScale, changed: false };
    }

    const highThreshold = this.targetFrameTimeMs * 1.15;
    const lowThreshold = this.targetFrameTimeMs * 0.8;
    const prev = this.currentScale;

    if (this.smoothedFrameTimeMs > highThreshold && this.currentScale > this.minScale) {
      this.currentScale = Math.max(
        this.minScale,
        Math.round((this.currentScale - this.stepSize) * 1000) / 1000,
      );
      this.framesSinceAdjustment = 0;
    } else if (this.smoothedFrameTimeMs < lowThreshold && this.currentScale < this.maxScale) {
      this.currentScale = Math.min(
        this.maxScale,
        Math.round((this.currentScale + this.stepSize) * 1000) / 1000,
      );
      this.framesSinceAdjustment = 0;
    }

    return { scale: this.currentScale, changed: this.currentScale !== prev };
  }
}
