import type { ViewportMetrics } from '@ure/core';
import { type ClipSpaceDepth, Matrix4 } from '@ure/math';
import { type CsmFrameData, computeCascadeShadowMatrices, createCsmFrameData } from './csm';
import { type RenderEnvironment, computeDirectionalShadowMatrix } from './lighting';
import type { RenderCameraView } from './render-backend';
import { type JitterOffset, applyProjectionJitter, computeHaltonJitter } from './taa-config';

export interface ResolvedFrameCamera {
  readonly mainCamera: RenderCameraView;
  readonly jitterNdcX: number;
  readonly jitterNdcY: number;
  readonly frameIndex: number;
}

export interface ResolvedFrameShadows {
  readonly csm: CsmFrameData | null;
  readonly lightViewProjection: Matrix4 | null;
}

/**
 * Reusable zero-allocation per-frame helper computing Halton (2, 3) TAA projection jitter
 * and directional single-map / 2x2 CSM shadow matrices outside `ForwardRenderer`.
 */
export class FrameCameraShadowPrep {
  private readonly scratchLightVP = new Matrix4();
  private readonly scratchCsm: CsmFrameData = createCsmFrameData();
  private readonly scratchJitter: JitterOffset = { pixelX: 0, pixelY: 0, ndcX: 0, ndcY: 0 };
  private readonly scratchJitterProj = new Matrix4();
  private readonly scratchJitterVP = new Matrix4();
  private taaFrameIndex = 0;

  public resolveShadows(
    camera: RenderCameraView,
    environment: RenderEnvironment,
    hasShadowMap: boolean,
    clipDepth: ClipSpaceDepth,
  ): ResolvedFrameShadows {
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

  public resolveMainCamera(
    camera: RenderCameraView,
    viewport: ViewportMetrics,
    environment: RenderEnvironment,
    hasSceneTarget: boolean,
  ): ResolvedFrameCamera {
    const active = hasSceneTarget && environment.taa.enabled && environment.taa.jitterScale > 1e-4;
    const frameIndex = this.taaFrameIndex;
    if (!active) {
      return { mainCamera: camera, jitterNdcX: 0, jitterNdcY: 0, frameIndex };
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
    };
  }
}
