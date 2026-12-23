import {
  DynamicResolutionController,
  QUALITY_PRESETS,
  type QualityProfile,
  type QualityTier,
  type ViewportInput,
  type ViewportMetrics,
  computeViewportMetrics,
  resolveQualityProfile,
} from '@ure/core';
import type { AdaptiveResolutionOptions } from './graphics-types';

export function isViewportMetrics(
  value: ViewportInput | ViewportMetrics,
): value is ViewportMetrics {
  return 'physicalWidth' in value && 'physicalHeight' in value;
}

export function resolveSessionQuality(quality?: QualityTier | QualityProfile): QualityProfile {
  if (!quality) return QUALITY_PRESETS.quality;
  return typeof quality === 'string' ? resolveQualityProfile(quality) : quality;
}

/**
 * Owns a session's viewport input, quality profile, manual render scale, and optional
 * frame-time adaptive resolution controller (ADR-0106).
 */
export class SessionResolution {
  private input: ViewportInput;
  private quality: QualityProfile;
  private _viewport: ViewportMetrics;
  private renderScaleOverride: number | null = null;
  private adaptive: DynamicResolutionController | null = null;
  private adaptiveOptions: AdaptiveResolutionOptions | undefined;

  public constructor(input: ViewportInput, profile: QualityProfile) {
    this.input = { ...input };
    this.quality = profile;
    this._viewport = computeViewportMetrics(this.input, profile, profile.defaultRenderScale);
  }

  public get viewport(): ViewportMetrics {
    return this._viewport;
  }

  public get profile(): QualityProfile {
    return this.quality;
  }

  public get renderScale(): number {
    return this._viewport.renderScale;
  }

  public get adaptiveEnabled(): boolean {
    return this.adaptive !== null;
  }

  public setInput(input: ViewportInput): ViewportMetrics {
    this.input = { ...input };
    this.refresh();
    return this._viewport;
  }

  public setProfile(profile: QualityProfile): ViewportMetrics {
    this.quality = profile;
    if (this.adaptive) {
      this.adaptive = this.createController(this.adaptiveOptions);
      if (this.renderScaleOverride !== null) {
        this.adaptive.setManualScale(this.renderScaleOverride);
      }
    }
    this.refresh();
    return this._viewport;
  }

  public setRenderScale(scale: number | null): ViewportMetrics {
    if (scale !== null && (!Number.isFinite(scale) || scale <= 0)) {
      throw new RangeError(
        'GraphicsSession.setRenderScale requires a finite positive scale or null.',
      );
    }
    this.renderScaleOverride = scale;
    this.adaptive?.setManualScale(scale);
    this.refresh();
    return this._viewport;
  }

  public enableAdaptive(options?: AdaptiveResolutionOptions): void {
    this.adaptiveOptions = options ? { ...options } : undefined;
    this.adaptive = this.createController(this.adaptiveOptions);
    if (this.renderScaleOverride !== null) {
      this.adaptive.setManualScale(this.renderScaleOverride);
    }
    this.refresh();
  }

  public disableAdaptive(): boolean {
    if (!this.adaptive) return false;
    this.adaptive = null;
    this.adaptiveOptions = undefined;
    this.renderScaleOverride = null;
    this.refresh();
    return true;
  }

  public sampleFrameTime(frameTimeMs: number): boolean {
    if (!this.adaptive) return false;
    const update = this.adaptive.update(frameTimeMs);
    if (!update.changed) return false;
    this.renderScaleOverride = null;
    this.refresh();
    return true;
  }

  private refresh(): void {
    const scale =
      this.renderScaleOverride ?? this.adaptive?.scale ?? this.quality.defaultRenderScale;
    this._viewport = computeViewportMetrics(this.input, this.quality, scale);
  }

  private createController(
    options: AdaptiveResolutionOptions | undefined,
  ): DynamicResolutionController {
    const profile = this.quality;
    const requestedMin = options?.minScale ?? profile.minRenderScale;
    const clampedMin =
      Number.isFinite(requestedMin) && requestedMin > 0 ? requestedMin : profile.minRenderScale;
    const minScale = Math.min(profile.maxRenderScale, Math.max(profile.minRenderScale, clampedMin));
    const requestedMax = options?.maxScale ?? profile.maxRenderScale;
    const maxScale = Math.min(
      profile.maxRenderScale,
      Math.max(
        minScale,
        Number.isFinite(requestedMax) && requestedMax > 0 ? requestedMax : profile.maxRenderScale,
      ),
    );
    const requestedInitial = options?.initialScale ?? profile.defaultRenderScale;
    const initialScale = Math.min(maxScale, Math.max(minScale, requestedInitial));
    const requestedTarget = options?.targetFrameTimeMs ?? profile.targetFrameTimeMs;
    const targetFrameTimeMs =
      Number.isFinite(requestedTarget) && requestedTarget > 0
        ? requestedTarget
        : profile.targetFrameTimeMs;
    return new DynamicResolutionController({
      minScale,
      maxScale,
      initialScale,
      targetFrameTimeMs,
      smoothing: options?.smoothing,
      stepSize: options?.stepSize,
      cooldownFrames: options?.cooldownFrames,
    });
  }
}
