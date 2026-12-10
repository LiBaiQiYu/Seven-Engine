import type { ViewportMetrics } from '@ure/core';
import type { Matrix3, Matrix4 } from '@ure/math';
import { type CsmFrameData, getCascadeAtlasViewport } from './csm';
import type { DecalDesc } from './decal';
import type {
  DebugLinesBatch,
  FramebufferHandle,
  InstancedBillboardBatch,
  RibbonBatch,
  ShadowMapHandle,
} from './handles';
import type { RenderEnvironment } from './lighting';
import type {
  FrameRenderStats,
  IRenderBackend,
  PostProcessDistortionInput,
  RenderCameraView,
} from './render-backend';
import type { QueuedRenderItem, RenderQueue } from './render-queue';
import type { ScreenSpaceDataPipeline } from './screen-space-data';
import type { GrassBatch } from './wind-grass';

/**
 * Extensible Forward Render Pass pipeline:
 * 1. `ShadowRenderPass`      (outputs `shadow-map`)
 * 2. `OpaqueRenderPass`      (inputs `shadow-map`, outputs `scene-color`, `scene-depth`)
 * 3. `TransparentRenderPass` (inputs `scene-color`, `scene-depth`, outputs `scene-color`)
 * 4. `PostProcessRenderPass` (inputs `scene-color`, outputs `backbuffer`)
 */

export interface RenderPassContext {
  readonly backend: IRenderBackend;
  readonly camera: RenderCameraView;
  readonly unjitteredCamera: RenderCameraView;
  readonly jitterNdcX: number;
  readonly jitterNdcY: number;
  readonly taaFrameIndex: number;
  readonly viewport: ViewportMetrics;
  readonly environment: RenderEnvironment;
  readonly queue: RenderQueue;
  readonly stats: FrameRenderStats;
  readonly scratchNormalMatrix: Matrix3;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly csm: CsmFrameData | null;
  readonly sceneTarget: FramebufferHandle | null;
  readonly sceneCopyTarget: FramebufferHandle | null;
  readonly hasSceneDepthCopy: boolean;
  sceneDepthCopyValid: boolean;
  waterRendered: boolean;
  readonly distortionTarget: FramebufferHandle | null;
  activeDistortion: PostProcessDistortionInput | null;
  /** Unified screen-space data manager (lazy snapshots, color pyramid, depth invalidation, ADR-0019). */
  readonly screenSpace: ScreenSpaceDataPipeline;
  readonly applyOutputEncodingInMainPass: boolean;
  readonly decals: readonly DecalDesc[];
  readonly billboardBatches: readonly InstancedBillboardBatch[];
  readonly ribbonBatches: readonly RibbonBatch[];
  readonly grassBatches: readonly GrassBatch[];
  readonly debugLines: DebugLinesBatch | null;
}

export interface RenderPass {
  readonly name: string;
  readonly inputs?: readonly string[] | undefined;
  readonly outputs?: readonly string[] | undefined;
  enabled: boolean;
  execute(ctx: RenderPassContext): void;
}

/** Directional light depth shadow pass rendering shadow-casting opaque geometry. */
export class ShadowRenderPass implements RenderPass {
  public readonly name = 'shadow';
  public readonly outputs = ['shadow-map'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    const { backend, environment, queue, shadowMap, lightViewProjection, csm, stats } = ctx;
    if (!environment.shadows.enabled || !environment.sun.castShadow) return;
    if (!shadowMap || (!lightViewProjection && !csm)) return;

    const cascadeCount = csm && csm.cascadeCount > 1 ? csm.cascadeCount : 1;
    const items = queue.opaqueItems;
    for (let c = 0; c < cascadeCount; c++) {
      const vpMat = csm && cascadeCount > 1 ? csm.cascadeMatrices[c] : lightViewProjection;
      if (!vpMat) continue;
      const rect =
        cascadeCount > 1
          ? getCascadeAtlasViewport(c, shadowMap.resolution, cascadeCount)
          : undefined;
      backend.beginShadowPass(shadowMap, rect);
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item || !item.castShadow) continue;
        for (let p = 0; p < item.mesh.primitiveCount; p++) {
          backend.drawShadowCaster({
            mesh: item.mesh,
            primitiveIndex: p,
            modelMatrix: item.worldMatrix,
            lightViewProjection: vpMat,
            jointMatrices: item.jointMatrices,
            material: item.material,
            environment,
          });
          stats.shadowDrawCalls++;
          stats.drawCalls++;
        }
      }
      backend.endShadowPass();
    }
    stats.shadowResolution = shadowMap.resolution;
    stats.shadowCascades = cascadeCount;
  }
}

function submitBucket(
  ctx: RenderPassContext,
  items: readonly QueuedRenderItem[],
  isTransparent: boolean,
): void {
  const {
    backend,
    camera,
    environment,
    stats,
    scratchNormalMatrix,
    shadowMap,
    lightViewProjection,
    csm,
    applyOutputEncodingInMainPass,
  } = ctx;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;

    backend.setPipelineState(item.material.getPipelineState());
    if (!scratchNormalMatrix.normalFromMatrix4(item.worldMatrix)) {
      scratchNormalMatrix.identity();
    }

    for (let p = 0; p < item.mesh.primitiveCount; p++) {
      backend.drawMeshPrimitive({
        mesh: item.mesh,
        primitiveIndex: p,
        material: item.material,
        modelMatrix: item.worldMatrix,
        normalMatrix: scratchNormalMatrix,
        camera,
        environment,
        shadowMap: item.material.receiveShadow ? shadowMap : null,
        lightViewProjection: item.material.receiveShadow ? lightViewProjection : null,
        csm: item.material.receiveShadow ? csm : null,
        applyOutputEncoding: applyOutputEncodingInMainPass,
        jointMatrices: item.jointMatrices,
      });
      stats.drawCalls++;
      if (isTransparent) {
        stats.transparentCalls++;
      } else {
        stats.opaqueCalls++;
      }
    }

    stats.triangles += item.mesh.triangleCount;
    stats.vertices += item.mesh.vertexCount;
  }
}

/** Standard Forward Opaque + Alpha-Mask pass (front-to-back sorted, depth write enabled). */
export class OpaqueRenderPass implements RenderPass {
  public readonly name = 'opaque';
  public readonly inputs = ['shadow-map'] as const;
  public readonly outputs = ['scene-color', 'scene-depth'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    submitBucket(ctx, ctx.queue.opaqueItems, false);
    const {
      backend,
      camera,
      environment,
      shadowMap,
      lightViewProjection,
      csm,
      applyOutputEncodingInMainPass,
      grassBatches,
      stats,
    } = ctx;
    if (!backend.drawInstancedGrass || grassBatches.length === 0) return;
    for (let i = 0; i < grassBatches.length; i++) {
      const batch = grassBatches[i];
      if (!batch || batch.instanceCount <= 0) continue;
      backend.drawInstancedGrass({
        batch,
        camera,
        environment,
        shadowMap,
        lightViewProjection,
        csm,
        applyOutputEncoding: applyOutputEncodingInMainPass,
      });
      stats.grassCalls++;
      stats.grassBlades += batch.instanceCount;
      stats.drawCalls++;
      stats.triangles += batch.bladeMesh.triangleCount * batch.instanceCount;
    }
  }
}

/** Procedural atmospheric sky dome pass rendered at far depth (`z = 1.0`, `LEQUAL`, zero overdraw). */
export class SkyRenderPass implements RenderPass {
  public readonly name = 'sky';
  public readonly inputs = ['scene-depth'] as const;
  public readonly outputs = ['scene-color'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    const { backend, camera, environment, applyOutputEncodingInMainPass, stats } = ctx;
    if (!environment.sky.enabled) return;
    backend.renderSky({
      camera,
      environment,
      applyOutputEncoding: applyOutputEncodingInMainPass,
    });
    stats.drawCalls++;
    stats.skyRendered = true;
  }
}

/** Standard Forward Transparent pass (back-to-front sorted, alpha blend enabled). */
export class TransparentRenderPass implements RenderPass {
  public readonly name = 'transparent';
  public readonly inputs = ['scene-color', 'scene-depth'] as const;
  public readonly outputs = ['scene-color'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    submitBucket(ctx, ctx.queue.transparentItems, true);
  }
}

/** GPU-instanced billboard / particle pass rendered with depth test ON and depth write OFF. */
export class ParticleRenderPass implements RenderPass {
  public readonly name = 'particles';
  public readonly inputs = ['scene-depth'] as const;
  public readonly outputs = ['scene-color'] as const;
  public enabled = true;

  public execute(ctx: RenderPassContext): void {
    const {
      backend,
      camera,
      viewport,
      environment,
      applyOutputEncodingInMainPass,
      billboardBatches,
      ribbonBatches,
      screenSpace,
      stats,
    } = ctx;

    let anySoftBatch = false;
    for (let i = 0; i < billboardBatches.length; i++) {
      const b = billboardBatches[i];
      if (b && b.instanceCount > 0 && (b.softFadeDistance ?? 0) > 0.001) {
        anySoftBatch = true;
        break;
      }
    }
    if (!anySoftBatch) {
      for (let i = 0; i < ribbonBatches.length; i++) {
        const r = ribbonBatches[i];
        if (r && r.vertexCount >= 3 && (r.softFadeDistance ?? 0) > 0.001) {
          anySoftBatch = true;
          break;
        }
      }
    }

    const depthSnap = anySoftBatch
      ? screenSpace.acquireColorSnapshot({ needColor: false, needDepth: true })
      : null;
    if (depthSnap?.hasDepthCopy) {
      ctx.sceneDepthCopyValid = true;
    }

    for (let i = 0; i < billboardBatches.length; i++) {
      const batch = billboardBatches[i];
      if (!batch || batch.instanceCount <= 0) continue;
      const useSoftDepth =
        (batch.softFadeDistance ?? 0) > 0.001 &&
        depthSnap !== null &&
        depthSnap.target !== null &&
        depthSnap.hasDepthCopy;
      backend.drawInstancedBillboards({
        batch,
        camera,
        environment,
        applyOutputEncoding: applyOutputEncodingInMainPass,
        sceneDepthCopy: useSoftDepth ? depthSnap.target : null,
        viewportPhysicalWidth: viewport.physicalWidth,
        viewportPhysicalHeight: viewport.physicalHeight,
      });
      stats.drawCalls++;
      stats.instancedBillboardCalls++;
      stats.instancedBillboards += batch.instanceCount;
      stats.triangles += batch.instanceCount * 2;
      stats.vertices += batch.instanceCount * 4;
    }

    if (backend.drawRibbons) {
      for (let i = 0; i < ribbonBatches.length; i++) {
        const batch = ribbonBatches[i];
        if (!batch || batch.vertexCount < 3) continue;
        const useSoftDepth =
          (batch.softFadeDistance ?? 0) > 0.001 &&
          depthSnap !== null &&
          depthSnap.target !== null &&
          depthSnap.hasDepthCopy;
        backend.drawRibbons({
          batch,
          camera,
          environment,
          applyOutputEncoding: applyOutputEncodingInMainPass,
          sceneDepthCopy: useSoftDepth ? depthSnap.target : null,
          viewportPhysicalWidth: viewport.physicalWidth,
          viewportPhysicalHeight: viewport.physicalHeight,
        });
        stats.drawCalls++;
        stats.triangles += Math.floor(batch.vertexCount / 3);
        stats.vertices += batch.vertexCount;
      }
    }
  }
}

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
    stats.vertices += debugLines.vertexCount;
  }
}

/** Fullscreen post-processing pass (HDR Bloom, Tone Mapping, FXAA, Color Grading, Vignette & Gamma). */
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
      environment.volumetricFog.enabled || contactEnabled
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
          }
        : null;
    const needTaaInput = environment.taa.enabled || Boolean(environment.postProcess.dofEnabled);
    const taa = needTaaInput
      ? {
          config: environment.taa,
          unjitteredCamera,
          jitterNdcX,
          jitterNdcY,
          frameIndex: taaFrameIndex,
        }
      : null;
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
    stats.drawCalls++;
    stats.postProcessActive = true;
    stats.taaActive = environment.taa.enabled;
  }
}
