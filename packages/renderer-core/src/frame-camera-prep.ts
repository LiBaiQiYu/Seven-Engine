import type { ViewportMetrics } from '@ure/core';
import { type ClipSpaceDepth, Matrix4 } from '@ure/math';
import { type CsmFrameData, computeCascadeShadowMatrices, createCsmFrameData } from './csm';
import { type RenderEnvironment, computeDirectionalShadowMatrix } from './lighting';
import { type LocalShadowFrameData, LocalShadowAtlasPrep } from './local-shadows';
import type { ShadowMapHandle } from './handles';
import type { RendererResourceTracker } from './resource-tracker';
import { hasShadowCastingLocalLights } from './local-shadows';

export function frameNowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}
import type { RenderCameraView } from './render-backend';
import { type JitterOffset, applyProjectionJitter, computeHaltonJitter } from './taa-config';

export interface ResolvedFrameCamera {
  readonly mainCamera: RenderCameraView;
  readonly jitterNdcX: number;
  readonly jitterNdcY: number;
  readonly frameIndex: number;
  /** Previous frame unjittered view-projection matrix (`undefined` before frame 1, ADR-0129). */
  readonly previousViewProjectionMatrix?: Matrix4 | undefined;
  readonly hasPreviousCamera: boolean;
}

export interface ResolvedFrameShadows {
  readonly shadowMap: ShadowMapHandle | null;
  readonly csm: CsmFrameData | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly localShadowMap: ShadowMapHandle | null;
  readonly localShadows: LocalShadowFrameData | null;
}

/**
 * Reusable zero-allocation per-frame helper computing Halton (2, 3) TAA projection jitter
 * and directional single-map / 2x2 CSM shadow matrices outside `ForwardRenderer`.
 */
export class FrameCameraShadowPrep {
  private readonly scratchLightVP = new Matrix4();
  private readonly scratchCsm: CsmFrameData = createCsmFrameData();
  private readonly localShadowPrep = new LocalShadowAtlasPrep();
  private readonly scratchJitter: JitterOffset = { pixelX: 0, pixelY: 0, ndcX: 0, ndcY: 0 };
  private readonly scratchJitterProj = new Matrix4();
  private readonly scratchJitterVP = new Matrix4();
  private readonly viewHistory = [new Matrix4(), new Matrix4()];
  private viewHistoryIndex = 0;
  private taaFrameIndex = 0;
  private hasPreviousCamera = false;

  public resolveShadows(
    camera: RenderCameraView,
    environment: RenderEnvironment,
    hasShadowMap: boolean,
    clipDepth: ClipSpaceDepth,
  ): { readonly csm: CsmFrameData | null; readonly lightViewProjection: Matrix4 | null } {
    if (!hasShadowMap) return { csm: null, lightViewProjection: null };
    const useCsm =
      environment.shadows.technique === 'csm' && (environment.shadows.cascadeCount ?? 3) > 1;
    const csm = useCsm
      ? computeCascadeShadowMatrices(
          camera,
          environment.sun.direction,
          environment.shadows,
          this.scratchCsm,
          clipDepth,
        )
      : null;
    const lightViewProjection =
      useCsm && csm
        ? csm.cascadeMatrices[0]
        : computeDirectionalShadowMatrix(
            environment.sun.direction,
            environment.shadows,
            this.scratchLightVP,
          );
    return { csm, lightViewProjection };
  }

  public resolveAllShadows(
    camera: RenderCameraView,
    environment: RenderEnvironment,
    shadowPassEnabled: boolean,
    clipDepth: ClipSpaceDepth,
    resources: RendererResourceTracker,
  ): ResolvedFrameShadows {
    const dirEnabled =
      environment.shadows.enabled && Boolean(environment.sun.castShadow) && shadowPassEnabled;
    const shadowMap = dirEnabled ? resources.ensureShadowMap(environment.shadows.resolution) : null;
    const { csm, lightViewProjection } = this.resolveShadows(
      camera,
      environment,
      shadowMap !== null,
      clipDepth,
    );
    const localRes = environment.shadows.localShadowResolution ?? 1024;
    const localShadowMap =
      shadowPassEnabled && hasShadowCastingLocalLights(environment)
        ? resources.ensureLocalShadowMap(localRes)
        : null;
    const localShadows = localShadowMap
      ? this.localShadowPrep.resolve(environment, localRes)
      : null;
    return { shadowMap, csm, lightViewProjection, localShadowMap, localShadows };
  }

  public resolveMainCamera(
    camera: RenderCameraView,
    viewport: ViewportMetrics,
    environment: RenderEnvironment,
    hasSceneTarget: boolean,
  ): ResolvedFrameCamera {
    const active = hasSceneTarget && environment.taa.enabled && environment.taa.jitterScale > 1e-4;
    const frameIndex = this.taaFrameIndex;
    const previousViewProjectionMatrix = this.hasPreviousCamera
      ? this.viewHistory[this.viewHistoryIndex]
      : undefined;
    const hasPreviousCamera = this.hasPreviousCamera;
    const writeIndex = 1 - this.viewHistoryIndex;
    const nextHistory = this.viewHistory[writeIndex];
    nextHistory?.copy(camera.viewProjectionMatrix);
    this.viewHistoryIndex = writeIndex;
    this.hasPreviousCamera = true;
    if (!active) {
      return {
        mainCamera: camera,
        jitterNdcX: 0,
        jitterNdcY: 0,
        frameIndex,
        previousViewProjectionMatrix,
        hasPreviousCamera,
      };
    }

    computeHaltonJitter(
      frameIndex,
      viewport.physicalWidth,
      viewport.physicalHeight,
      environment.taa.jitterPeriod,
      environment.taa.jitterScale,
      this.scratchJitter,
    );
    const { ndcX, ndcY } = this.scratchJitter;
    applyProjectionJitter(camera.projectionMatrix, ndcX, ndcY, this.scratchJitterProj);
    this.scratchJitterVP.multiplyMatrices(this.scratchJitterProj, camera.viewMatrix);
    this.taaFrameIndex++;

    return {
      mainCamera: {
        viewMatrix: camera.viewMatrix,
        projectionMatrix: this.scratchJitterProj,
        viewProjectionMatrix: this.scratchJitterVP,
        frustum: camera.frustum,
        worldPosition: camera.worldPosition,
        near: camera.near,
        far: camera.far,
      },
      jitterNdcX: ndcX,
      jitterNdcY: ndcY,
      frameIndex,
      previousViewProjectionMatrix,
      hasPreviousCamera,
    };
  }
}
