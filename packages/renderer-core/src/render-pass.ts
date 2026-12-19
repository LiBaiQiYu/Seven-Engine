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
import type { InstancedMeshBatch } from './instanced-mesh';
import { TransparentInstancedBatchSorter } from './instanced-transparent';
import type { RenderEnvironment } from './lighting';
import type {
  FrameRenderStats,
  IRenderBackend,
  PostProcessDistortionInput,
  RenderCameraView,
} from './render-backend';
import { resolveTransformPipelineState } from './pipeline-state';
import type { QueuedRenderItem, RenderQueue } from './render-queue';
import { needsSoftDepth, type ScreenSpaceDataPipeline } from './screen-space-data';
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
  readonly instancedMeshBatches: readonly InstancedMeshBatch[];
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
    const instanced = ctx.instancedMeshBatches;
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
      if (backend.drawInstancedShadowCasters && instanced.length > 0) {
        for (let i = 0; i < instanced.length; i++) {
          const batch = instanced[i];
          if (!batch || batch.instanceCount <= 0) continue;
          const casts =
            batch.castShadow ?? (!batch.material.isTransparent && batch.material.castShadow);
          if (!casts) continue;
          backend.drawInstancedShadowCasters({
            batch,
            lightViewProjection: vpMat,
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

    backend.setPipelineState(
      resolveTransformPipelineState(item.material.getPipelineState(), item.worldMatrix.elements),
    );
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
      instancedMeshBatches,
      stats,
    } = ctx;
    if (backend.drawInstancedMesh && instancedMeshBatches.length > 0) {
      for (let i = 0; i < instancedMeshBatches.length; i++) {
        const batch = instancedMeshBatches[i];
        if (!batch || batch.instanceCount <= 0 || batch.material.isTransparent) continue;
        backend.setPipelineState(batch.material.getPipelineState());
        backend.drawInstancedMesh({
          batch,
          camera,
          environment,
          shadowMap: batch.material.receiveShadow ? shadowMap : null,
          lightViewProjection: batch.material.receiveShadow ? lightViewProjection : null,
          csm: batch.material.receiveShadow ? csm : null,
          applyOutputEncoding: applyOutputEncodingInMainPass,
        });
        stats.instancedMeshCalls++;
        stats.instancedMeshInstances += batch.instanceCount;
        stats.opaqueCalls++;
        stats.drawCalls++;
        stats.triangles += batch.mesh.triangleCount * batch.instanceCount;
        stats.vertices += batch.mesh.vertexCount * batch.instanceCount;
      }
    }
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
  private readonly instancedSorter = new TransparentInstancedBatchSorter();

  public execute(ctx: RenderPassContext): void {
    submitBucket(ctx, ctx.queue.transparentItems, true);
    this.instancedSorter.execute(
      ctx.backend,
      ctx.camera,
      ctx.environment,
      ctx.shadowMap,
      ctx.lightViewProjection,
      ctx.csm,
      ctx.applyOutputEncodingInMainPass,
      ctx.instancedMeshBatches,
      ctx.stats,
    );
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

    const depthSnap = needsSoftDepth(
      billboardBatches,
      backend.drawRibbons ? ribbonBatches : undefined,
    )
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
