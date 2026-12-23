import type { RenderPass, RenderPassContext } from './render-pass';

/** 3D debug wireframe overlay pass (colliders, AABBs, contacts, rays, frustums). */
export class DebugRenderPass implements RenderPass {
  public readonly name = 'debug';
  public readonly inputs = ['scene-depth'] as const;
  public readonly outputs = ['scene-color'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    const { backend, camera, environment, applyOutputEncodingInMainPass, debugLines, stats } = ctx;
    if (!debugLines || debugLines.vertexCount < 2) return;
    backend.drawDebugLines({
      batch: debugLines,
      camera,
      environment,
      applyOutputEncoding: applyOutputEncodingInMainPass,
    });
    stats.drawCalls++;
    stats.lines += Math.floor(debugLines.vertexCount / 2);
    stats.vertices += debugLines.vertexCount;
  }
}

/** Fullscreen post-processing pass (GTAO, SSR, Volumetric, TAA, DOF, HDR Bloom, 3D LUT, ACES & FXAA). */
export class PostProcessRenderPass implements RenderPass {
  public readonly name = 'postprocess';
  public readonly inputs = ['scene-color'] as const;
  public readonly outputs = ['backbuffer'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    const {
      backend,
      unjitteredCamera,
      jitterNdcX,
      jitterNdcY,
      taaFrameIndex,
      previousViewProjectionMatrix,
      hasPreviousCamera,
      sceneTarget,
      viewport,
      environment,
      activeDistortion,
      shadowMap,
      lightViewProjection,
      csm,
      stats,
    } = ctx;
    if (!sceneTarget || !environment.postProcess.enabled) return;
    const underwater =
      environment.underwater.enabled && environment.underwater.submersion > 0.001
        ? {
            config: environment.underwater,
            camera: unjitteredCamera,
            sun: environment.sun,
            sky: environment.sky,
          }
        : null;
    const ssr = environment.ssr.enabled
      ? {
          config: environment.ssr,
          camera: unjitteredCamera,
          environment,
        }
      : null;
    const contactEnabled = Boolean(environment.shadows.contactShadowsEnabled);
    const volumetric =
      environment.volumetricFog.enabled || contactEnabled || environment.gtao.enabled
        ? {
            config: environment.volumetricFog,
            camera: unjitteredCamera,
            environment,
            shadowMap,
            lightViewProjection,
            csm,
            contactShadowsEnabled: contactEnabled,
            contactShadowLength: environment.shadows.contactShadowLength ?? 0.42,
            contactShadowIntensity: environment.shadows.contactShadowIntensity ?? 0.55,
            contactShadowMaxDistance: environment.shadows.contactShadowMaxDistance ?? 42,
            contactShadowThickness: environment.shadows.contactShadowThickness ?? 0.14,
          }
        : null;
    const motionBlurActive =
      typeof environment.postProcess.motionBlur === 'number' &&
      environment.postProcess.motionBlur > 0.001;
    const needTaaInput =
      environment.taa.enabled || Boolean(environment.postProcess.dofEnabled) || motionBlurActive;
    const taa = needTaaInput
      ? {
          config: environment.taa,
          unjitteredCamera,
          jitterNdcX,
          jitterNdcY,
          frameIndex: taaFrameIndex,
          previousViewProjectionMatrix,
          hasPreviousCamera,
        }
      : null;
    if (ctx.activeOverlay) {
      backend.renderPostProcess(
        sceneTarget,
        viewport,
        environment.postProcess,
        activeDistortion,
        underwater,
        ssr,
        volumetric,
        taa,
        ctx.activeOverlay,
      );
    } else {
      backend.renderPostProcess(
        sceneTarget,
        viewport,
        environment.postProcess,
        activeDistortion,
        underwater,
        ssr,
        volumetric,
        taa,
      );
    }
    stats.drawCalls++;
    stats.postProcessActive = true;
    stats.taaActive = environment.taa.enabled;
  }
}
