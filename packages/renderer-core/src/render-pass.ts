import type { ViewportMetrics } from '@ure/core';
import type { Matrix3, Matrix4 } from '@ure/math';
import type {
  DebugLinesBatch,
  FramebufferHandle,
  InstancedBillboardBatch,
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
  readonly viewport: ViewportMetrics;
  readonly environment: RenderEnvironment;
  readonly queue: RenderQueue;
  readonly stats: FrameRenderStats;
  readonly scratchNormalMatrix: Matrix3;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly sceneTarget: FramebufferHandle | null;
  readonly sceneCopyTarget: FramebufferHandle | null;
  readonly hasSceneDepthCopy: boolean;
  sceneDepthCopyValid: boolean;
  waterRendered: boolean;
  readonly distortionTarget: FramebufferHandle | null;
  activeDistortion: PostProcessDistortionInput | null;
  readonly applyOutputEncodingInMainPass: boolean;
  readonly billboardBatches: readonly InstancedBillboardBatch[];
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
    const { backend, environment, queue, shadowMap, lightViewProjection, stats } = ctx;
    if (!environment.shadows.enabled || !environment.sun.castShadow) return;
    if (!shadowMap || !lightViewProjection) return;

    backend.beginShadowPass(shadowMap);
    const items = queue.opaqueItems;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.castShadow) continue;
      for (let p = 0; p < item.mesh.primitiveCount; p++) {
        backend.drawShadowCaster({
          mesh: item.mesh,
          primitiveIndex: p,
          modelMatrix: item.worldMatrix,
          lightViewProjection,
          jointMatrices: item.jointMatrices,
        });
        stats.shadowDrawCalls++;
        stats.drawCalls++;
      }
    }
    backend.endShadowPass();
    stats.shadowResolution = shadowMap.resolution;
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
      sceneTarget,
      sceneCopyTarget,
      hasSceneDepthCopy,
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

    if (anySoftBatch && sceneCopyTarget && hasSceneDepthCopy && !ctx.sceneDepthCopyValid) {
      backend.copyFramebuffer(sceneTarget, sceneCopyTarget, { color: false, depth: true });
      ctx.sceneDepthCopyValid = true;
    }

    for (let i = 0; i < billboardBatches.length; i++) {
      const batch = billboardBatches[i];
      if (!batch || batch.instanceCount <= 0) continue;
      const useSoftDepth =
        (batch.softFadeDistance ?? 0) > 0.001 &&
        sceneCopyTarget !== null &&
        hasSceneDepthCopy &&
        ctx.sceneDepthCopyValid;
      backend.drawInstancedBillboards({
        batch,
        camera,
        environment,
        applyOutputEncoding: applyOutputEncodingInMainPass,
        sceneDepthCopy: useSoftDepth ? sceneCopyTarget : null,
        viewportPhysicalWidth: viewport.physicalWidth,
        viewportPhysicalHeight: viewport.physicalHeight,
      });
      stats.drawCalls++;
      stats.instancedBillboardCalls++;
      stats.instancedBillboards += batch.instanceCount;
      stats.triangles += batch.instanceCount * 2;
      stats.vertices += batch.instanceCount * 4;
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
    const { backend, camera, sceneTarget, viewport, environment, activeDistortion, stats } = ctx;
    if (!sceneTarget || !environment.postProcess.enabled) return;
    const underwater =
      environment.underwater.enabled && environment.underwater.submersion > 0.001
        ? {
            config: environment.underwater,
            camera,
            sun: environment.sun,
            sky: environment.sky,
          }
        : null;
    const ssr = environment.ssr.enabled
      ? {
          config: environment.ssr,
          camera,
          environment,
        }
      : null;
    backend.renderPostProcess(
      sceneTarget,
      viewport,
      environment.postProcess,
      activeDistortion,
      underwater,
      ssr,
    );
    stats.drawCalls++;
    stats.postProcessActive = true;
  }
}
