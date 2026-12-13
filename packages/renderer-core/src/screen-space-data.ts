import type { QualityProfile } from '@ure/core';
import type { FramebufferHandle, InstancedBillboardBatch, RibbonBatch } from './handles';
import type { RenderEnvironment } from './lighting';
import type { FrameRenderStats, IRenderBackend } from './render-backend';
import type { RenderQueue } from './render-queue';

/** Adapt shadows, post-process, refraction pyramid, SSR, and volumetric raymarch steps to 4-tier QualityProfile. */
export function applyQualityProfileToEnvironment(
  environment: RenderEnvironment,
  profile: QualityProfile,
): void {
  environment.shadows.resolution = profile.shadowMapSize;
  environment.shadows.pcfEnabled = profile.tier !== 'performance';
  environment.postProcess.enabled = profile.postProcessEnabled;
  environment.postProcess.bloomEnabled = profile.postProcessEnabled;
  environment.postProcess.fxaaEnabled = profile.postProcessEnabled;
  environment.refraction.quality = profile.refractionQuality;
  environment.refraction.sceneColorPyramidEnabled = profile.sceneColorPyramidEnabled;
  environment.volumetricFog.steps = profile.volumetricSteps;
  if (!profile.taaEnabled) {
    environment.taa.enabled = false;
  }
  if (!profile.giEnabled) {
    environment.gi.enabled = false;
  }
  if (!profile.ssrEnabled) {
    environment.ssr.enabled = false;
  } else {
    environment.ssr.halfResolution = profile.ssrHalfResolution;
    environment.ssr.maxSteps = profile.ssrMaxSteps;
  }
}

export interface FrameTargetRequirements {
  readonly needSceneCopy: boolean;
  readonly copyFullRes: boolean;
  readonly copyWidth: number;
  readonly copyHeight: number;
  readonly needPyramid: boolean;
  readonly needDistortion: boolean;
  readonly distortionWidth: number;
  readonly distortionHeight: number;
}

export function needsSoftDepth(
  billboards: readonly InstancedBillboardBatch[],
  ribbons: readonly RibbonBatch[] | undefined,
): boolean {
  for (let i = 0; i < billboards.length; i++) {
    const b = billboards[i];
    if (b && b.instanceCount > 0 && (b.softFadeDistance ?? 0) > 0.001) return true;
  }
  if (ribbons)
    for (let i = 0; i < ribbons.length; i++) {
      const r = ribbons[i];
      if (r && r.vertexCount >= 3 && (r.softFadeDistance ?? 0) > 0.001) return true;
    }
  return false;
}

/** Pure per-frame planner computing exact screen-space copy, pyramid, and distortion resolutions. */
export function planFrameScreenSpaceTargets(
  physicalWidth: number,
  physicalHeight: number,
  environment: RenderEnvironment,
  queue: RenderQueue,
  billboardBatches: readonly InstancedBillboardBatch[],
  ribbonBatches: readonly RibbonBatch[] | undefined,
  hasSceneTarget: boolean,
  waterPassEnabled: boolean,
  refractionPassEnabled: boolean,
  particlesPassEnabled: boolean,
  distortionPassEnabled: boolean,
  hasDecals: boolean = false,
  decalPassEnabled: boolean = false,
): FrameTargetRequirements {
  const notFallback = environment.refraction.quality !== 'fallback' && hasSceneTarget;
  const needDecalDepth = hasSceneTarget && hasDecals && decalPassEnabled;
  const needWaterCopy = notFallback && queue.waterItems.length > 0 && waterPassEnabled;
  const needRefractionCopy =
    notFallback &&
    queue.refractionItems.length > 0 &&
    environment.refraction.enabled &&
    refractionPassEnabled;

  let needPyramid = false;
  if (needWaterCopy && environment.refraction.sceneColorPyramidEnabled !== false) {
    needPyramid = true;
  } else if (needRefractionCopy && environment.refraction.sceneColorPyramidEnabled !== false) {
    const refItems = queue.refractionItems;
    for (let i = 0; i < refItems.length; i++) {
      const it = refItems[i];
      if (it && it.material.roughness > 0.12) {
        needPyramid = true;
        break;
      }
    }
  }

  const needSoftDepth =
    notFallback && particlesPassEnabled && needsSoftDepth(billboardBatches, ribbonBatches);

  const copyFullRes =
    environment.refraction.quality === 'full' || needWaterCopy || needSoftDepth || needDecalDepth;
  const fullDistRes = environment.refraction.quality === 'full';
  return {
    needSceneCopy: needWaterCopy || needRefractionCopy || needSoftDepth || needDecalDepth,
    copyFullRes,
    copyWidth: copyFullRes ? physicalWidth : Math.max(1, physicalWidth >> 1),
    copyHeight: copyFullRes ? physicalHeight : Math.max(1, physicalHeight >> 1),
    needPyramid,
    needDistortion:
      notFallback &&
      queue.distortionItems.length > 0 &&
      environment.refraction.enabled &&
      distortionPassEnabled,
    distortionWidth: fullDistRes ? physicalWidth : Math.max(2, physicalWidth >> 1),
    distortionHeight: fullDistRes ? physicalHeight : Math.max(2, physicalHeight >> 1),
  };
}

/**
 * Unified per-frame Screen-Space Data Pipeline (ADR-0019).
 *
 * Centralizes scene color/surface/depth targets, lazy deduplicated background snapshots,
 * hardware mipmap `SceneColorPyramid` generation for rough/frosted refraction, and
 * distortion buffer state so water, refraction, soft particles, distortion, and SSR
 * share one consistent resource contract with zero redundant framebuffer blits.
 */

export interface SnapshotAcquireOptions {
  /** Whether the consumer requires an up-to-date color copy (default `true`). */
  readonly needColor?: boolean | undefined;
  /** Whether the consumer requires an up-to-date depth copy (default `false`). */
  readonly needDepth?: boolean | undefined;
  /** Whether the consumer requires a mipmapped `SceneColorPyramid` for rough/frosted blur (default `false`). */
  readonly needColorPyramid?: boolean | undefined;
}

export interface ScreenSpaceSnapshotResult {
  readonly target: FramebufferHandle | null;
  readonly hasDepthCopy: boolean;
  readonly hasColorPyramid: boolean;
  readonly pyramidMaxMip: number;
}

export interface ScreenSpaceFrameDescriptor {
  readonly sceneTarget: FramebufferHandle | null;
  readonly sceneCopyTarget: FramebufferHandle | null;
  readonly distortionTarget: FramebufferHandle | null;
  readonly hasSceneSurfaceAttachment: boolean;
  readonly hasSceneDepthCopy: boolean;
  readonly sceneColorPyramidEnabled: boolean;
  readonly sceneColorPyramidMips: number;
}

const EMPTY_SNAPSHOT: ScreenSpaceSnapshotResult = Object.freeze({
  target: null,
  hasDepthCopy: false,
  hasColorPyramid: false,
  pyramidMaxMip: 0,
});

/** Compute practical mip count (`0..5`) for `SceneColorPyramid` blur sampling. */
export function computeColorPyramidMaxMip(width: number, height: number): number {
  const minDim = Math.max(1, Math.min(width, height));
  const rawMips = Math.floor(Math.log2(minDim));
  return Math.max(0, Math.min(5, rawMips));
}

export class ScreenSpaceDataPipeline {
  private backend: IRenderBackend | null = null;
  private stats: FrameRenderStats | null = null;

  private _sceneTarget: FramebufferHandle | null = null;
  private _sceneCopyTarget: FramebufferHandle | null = null;
  private _distortionTarget: FramebufferHandle | null = null;
  private _hasSceneSurfaceAttachment = false;
  private _hasSceneDepthCopy = false;
  private _pyramidEnabled = false;
  private _pyramidMaxMip = 0;

  private colorCopyValid = false;
  private depthCopyValid = false;
  private pyramidValid = false;

  public beginFrame(
    backend: IRenderBackend,
    stats: FrameRenderStats,
    desc: ScreenSpaceFrameDescriptor,
  ): void {
    this.backend = backend;
    this.stats = stats;
    this._sceneTarget = desc.sceneTarget;
    this._sceneCopyTarget = desc.sceneCopyTarget;
    this._distortionTarget = desc.distortionTarget;
    this._hasSceneSurfaceAttachment = desc.hasSceneSurfaceAttachment;
    this._hasSceneDepthCopy = desc.hasSceneDepthCopy;
    this._pyramidEnabled = desc.sceneColorPyramidEnabled;
    this._pyramidMaxMip = desc.sceneColorPyramidEnabled ? desc.sceneColorPyramidMips : 0;

    this.colorCopyValid = false;
    this.depthCopyValid = false;
    this.pyramidValid = false;
    stats.sceneColorPyramidMips = 0;
  }

  public get sceneTarget(): FramebufferHandle | null {
    return this._sceneTarget;
  }

  public get sceneCopyTarget(): FramebufferHandle | null {
    return this._sceneCopyTarget;
  }

  public get distortionTarget(): FramebufferHandle | null {
    return this._distortionTarget;
  }

  public get hasSceneSurfaceAttachment(): boolean {
    return this._hasSceneSurfaceAttachment;
  }

  public get hasSceneDepthCopy(): boolean {
    return this._hasSceneDepthCopy;
  }

  public get isColorSnapshotValid(): boolean {
    return this.colorCopyValid;
  }

  public get isDepthSnapshotValid(): boolean {
    return this.depthCopyValid;
  }

  public get isPyramidValid(): boolean {
    return this.pyramidValid;
  }

  public get pyramidMaxMip(): number {
    return this.pyramidValid ? this._pyramidMaxMip : 0;
  }

  /**
   * Call after a pass writes new visible color (e.g. water, refraction) so subsequent passes
   * needing an updated background capture refresh the snapshot instead of reading stale pixels.
   */
  public markSceneColorDirty(): void {
    this.colorCopyValid = false;
    this.pyramidValid = false;
  }

  /**
   * Call after a pass mutates `scene-depth` (e.g. water surface depth write) so subsequent
   * depth-dependent passes capture updated depth.
   */
  public markSceneDepthDirty(): void {
    this.depthCopyValid = false;
  }

  /**
   * Lazily captures `sceneTarget` into `sceneCopyTarget` only for attachments that are missing
   * or dirty, optionally generating a hardware mipmap pyramid for blurred rough-surface refraction.
   */
  public acquireColorSnapshot(options: SnapshotAcquireOptions = {}): ScreenSpaceSnapshotResult {
    const backend = this.backend;
    const dst = this._sceneCopyTarget;
    if (!backend || !dst) return EMPTY_SNAPSHOT;

    const wantColor = options.needColor !== false;
    const wantDepth = Boolean(options.needDepth) && this._hasSceneDepthCopy;
    const wantPyramid =
      Boolean(options.needColorPyramid) && this._pyramidEnabled && this._pyramidMaxMip > 0;

    const copyColorNow = (wantColor || wantPyramid) && !this.colorCopyValid;
    const copyDepthNow = wantDepth && !this.depthCopyValid;
    const buildPyramidNow = wantPyramid && (!this.pyramidValid || copyColorNow);

    if (copyColorNow || copyDepthNow || buildPyramidNow) {
      backend.copyFramebuffer(this._sceneTarget, dst, {
        color: copyColorNow || (buildPyramidNow && !this.colorCopyValid),
        depth: copyDepthNow,
        generateMipmaps: buildPyramidNow,
      });
      if (this.stats) {
        this.stats.framebufferCopies++;
      }
      if (copyColorNow) this.colorCopyValid = true;
      if (copyDepthNow) this.depthCopyValid = true;
      if (buildPyramidNow) {
        this.pyramidValid = true;
        if (this.stats) {
          this.stats.sceneColorPyramidMips = this._pyramidMaxMip;
        }
      }
    }

    return {
      target: dst,
      hasDepthCopy: this.depthCopyValid && this._hasSceneDepthCopy,
      hasColorPyramid: this.pyramidValid,
      pyramidMaxMip: this.pyramidValid ? this._pyramidMaxMip : 0,
    };
  }
}
