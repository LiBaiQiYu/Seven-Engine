import {
  DynamicResolutionController,
  type QualityProfile,
  type QualityTier,
  type ViewportInput,
  type ViewportMetrics,
  computeViewportMetrics,
  resolveQualityProfile,
} from './display';

/**
 * Stateful coordinator for active `ViewportMetrics`, `QualityProfile`, and optional
 * `DynamicResolutionController`, kept separate from `Engine` lifecycle orchestration.
 */
export class DisplayController {
  private readonly dynamicResolution: DynamicResolutionController;
  private qualityProfile: QualityProfile;
  private lastViewportInput: ViewportInput;
  private viewportMetrics: ViewportMetrics;
  private dynamicResolutionEnabled: boolean;

  public constructor(
    initialViewport: ViewportInput,
    initialProfile: QualityProfile,
    dynamicResolutionEnabled: boolean = false,
  ) {
    this.qualityProfile = initialProfile;
    this.lastViewportInput = initialViewport;
    this.dynamicResolutionEnabled = dynamicResolutionEnabled;
    this.dynamicResolution = new DynamicResolutionController({
      minScale: initialProfile.minRenderScale,
      maxScale: initialProfile.maxRenderScale,
      initialScale: initialProfile.defaultRenderScale,
      targetFrameTimeMs: initialProfile.targetFrameTimeMs,
    });
    this.viewportMetrics = computeViewportMetrics(
      initialViewport,
      initialProfile,
      this.dynamicResolution.scale,
    );
  }

  public getViewport(): ViewportMetrics {
    return this.viewportMetrics;
  }

  public getQualityProfile(): QualityProfile {
    return this.qualityProfile;
  }

  public resizeViewport(input: ViewportInput): ViewportMetrics {
    this.lastViewportInput = input;
    this.viewportMetrics = computeViewportMetrics(
      input,
      this.qualityProfile,
      this.dynamicResolution.scale,
    );
    return this.viewportMetrics;
  }

  public setQualityTier(
    tier: QualityTier,
    overrides?: Partial<Omit<QualityProfile, 'tier'>>,
  ): { readonly qualityProfile: QualityProfile; readonly viewport: ViewportMetrics } {
    this.qualityProfile = resolveQualityProfile(tier, overrides);
    this.dynamicResolution.applyQualityProfile(this.qualityProfile);
    this.viewportMetrics = computeViewportMetrics(
      this.lastViewportInput,
      this.qualityProfile,
      this.dynamicResolution.scale,
    );
    return { qualityProfile: this.qualityProfile, viewport: this.viewportMetrics };
  }

  public setManualRenderScale(scale: number | null): ViewportMetrics {
    this.dynamicResolution.setManualScale(scale);
    this.viewportMetrics = computeViewportMetrics(
      this.lastViewportInput,
      this.qualityProfile,
      this.dynamicResolution.scale,
    );
    return this.viewportMetrics;
  }

  public isDynamicResolutionEnabled(): boolean {
    return this.dynamicResolutionEnabled;
  }

  public setDynamicResolutionEnabled(enabled: boolean): ViewportMetrics | null {
    this.dynamicResolutionEnabled = enabled;
    if (!enabled) {
      return this.setManualRenderScale(null);
    }
    return null;
  }

  /** Evaluate dynamic resolution for a measured frame time; returns updated viewport if changed. */
  public evaluateFrameTime(frameTimeMs: number): ViewportMetrics | null {
    if (!this.dynamicResolutionEnabled) {
      return null;
    }
    const result = this.dynamicResolution.update(frameTimeMs);
    if (!result.changed) {
      return null;
    }
    this.viewportMetrics = computeViewportMetrics(
      this.lastViewportInput,
      this.qualityProfile,
      result.scale,
    );
    return this.viewportMetrics;
  }
}
