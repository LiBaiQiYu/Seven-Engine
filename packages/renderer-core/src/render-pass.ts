import type { ViewportMetrics } from '@ure/core';
import type { AABB, Matrix3, Matrix4 } from '@ure/math';
import type { CsmFrameData } from './csm';
import type { LocalShadowFrameData } from './local-shadows';
import type { DecalDesc } from './decal';
import type {
  DebugLinesBatch,
  FramebufferHandle,
  InstancedBillboardBatch,
  MeshHandle,
  PostProcessOverlayInput,
  RibbonBatch,
  ShadowMapHandle,
} from './handles';
import type { InstancedMeshBatch } from './instanced-mesh';
import { TransparentInstancedBatchSorter } from './instanced-transparent';
import type { RenderEnvironment } from './lighting';
import type {
  DrawInstancedGrassCommand,
  DrawInstancedMeshCommand,
  DrawPrimitiveCommand,
  FrameRenderStats,
  IRenderBackend,
  PostProcessDistortionInput,
  RenderCameraView,
} from './render-backend';
import { resolveTransformPipelineState } from './pipeline-state';
import type { QueuedRenderItem, RenderQueue } from './render-queue';
import { needsSoftDepth, type ScreenSpaceDataPipeline } from './screen-space-data';
import type { TransientTargetSpec } from './transient-target-pool';
import { submitSurfaceStrands, type SurfaceStrandBatch } from './surface-strands';
import type { GrassBatch } from './wind-grass';

/** Forward Render Pass pipeline: shadow -> opaque -> transparent -> postprocess. */
export interface RenderPassContext {
  readonly backend: IRenderBackend;
  readonly camera: RenderCameraView;
  readonly unjitteredCamera: RenderCameraView;
  readonly jitterNdcX: number;
  readonly jitterNdcY: number;
  readonly taaFrameIndex: number;
  /** Previous frame unjittered view-projection matrix for camera motion blur (ADR-0129). */
  readonly previousViewProjectionMatrix?: Matrix4 | undefined;
  readonly hasPreviousCamera?: boolean | undefined;
  readonly viewport: ViewportMetrics;
  readonly environment: RenderEnvironment;
  readonly queue: RenderQueue;
  readonly stats: FrameRenderStats;
  readonly scratchNormalMatrix: Matrix3;
  readonly shadowMap: ShadowMapHandle | null;
  readonly lightViewProjection: Matrix4 | null;
  readonly csm: CsmFrameData | null;
  readonly localShadowMap?: ShadowMapHandle | null | undefined;
  readonly localShadows?: LocalShadowFrameData | null | undefined;
  readonly sceneTarget: FramebufferHandle | null;
  readonly sceneCopyTarget: FramebufferHandle | null;
  readonly hasSceneDepthCopy: boolean;
  sceneDepthCopyValid: boolean;
  waterRendered: boolean;
  readonly distortionTarget: FramebufferHandle | null;
  activeDistortion: PostProcessDistortionInput | null;
  activeOverlay: PostProcessOverlayInput | null;
  /** Acquire a pooled offscreen transient target for custom render passes (ADR-0111). */
  readonly acquireTransientTarget: (spec: TransientTargetSpec) => FramebufferHandle;
  /** Lazily resolve a deduplicated edge-list wireframe handle when `material.wireframe` is set (ADR-0116). */
  readonly resolveWireframeMesh?: ((handle: MeshHandle) => MeshHandle) | undefined;
  /** Line-segment count for `meshId` (`0` for triangle-only meshes, ADR-0116). */
  readonly getMeshLineCount?: ((meshId: string) => number) | undefined;
  /** Unified screen-space data manager (lazy snapshots, color pyramid, depth invalidation, ADR-0019). */
  readonly screenSpace: ScreenSpaceDataPipeline;
  readonly applyOutputEncodingInMainPass: boolean;
  readonly decals: readonly DecalDesc[];
  readonly billboardBatches: readonly InstancedBillboardBatch[];
  readonly ribbonBatches: readonly RibbonBatch[];
  readonly grassBatches: readonly GrassBatch[];
  readonly surfaceStrandBatches?: readonly SurfaceStrandBatch[] | undefined;
  readonly instancedMeshBatches: readonly InstancedMeshBatch[];
  readonly instancedMeshBounds?: readonly (AABB | null)[] | undefined;
  readonly debugLines: DebugLinesBatch | null;
}

export interface RenderPass {
  readonly name: string;
  readonly inputs?: readonly string[] | undefined;
  readonly outputs?: readonly string[] | undefined;
  enabled: boolean;
  execute(ctx: RenderPassContext): void;
}

interface MutableDrawPrimitiveCommand {
  mesh: DrawPrimitiveCommand['mesh'];
  primitiveIndex: number;
  material: DrawPrimitiveCommand['material'];
  modelMatrix: DrawPrimitiveCommand['modelMatrix'];
  normalMatrix: DrawPrimitiveCommand['normalMatrix'];
  camera: DrawPrimitiveCommand['camera'];
  environment: DrawPrimitiveCommand['environment'];
  shadowMap: DrawPrimitiveCommand['shadowMap'];
  lightViewProjection: DrawPrimitiveCommand['lightViewProjection'];
  csm: DrawPrimitiveCommand['csm'];
  localShadowMap: DrawPrimitiveCommand['localShadowMap'];
  localShadows: DrawPrimitiveCommand['localShadows'];
  applyOutputEncoding: boolean;
  jointMatrices: DrawPrimitiveCommand['jointMatrices'];
}

function createScratchDrawCmd(): MutableDrawPrimitiveCommand {
  return {
    mesh: null as unknown as DrawPrimitiveCommand['mesh'],
    primitiveIndex: 0,
    material: null as unknown as DrawPrimitiveCommand['material'],
    modelMatrix: null as unknown as DrawPrimitiveCommand['modelMatrix'],
    normalMatrix: null as unknown as DrawPrimitiveCommand['normalMatrix'],
    camera: null as unknown as DrawPrimitiveCommand['camera'],
    environment: null as unknown as DrawPrimitiveCommand['environment'],
    shadowMap: null,
    lightViewProjection: null,
    csm: null,
    localShadowMap: null,
    localShadows: null,
    applyOutputEncoding: false,
    jointMatrices: null,
  };
}

function submitBucket(
  ctx: RenderPassContext,
  items: readonly QueuedRenderItem[],
  isTransparent: boolean,
  cmd: MutableDrawPrimitiveCommand,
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

  cmd.normalMatrix = scratchNormalMatrix;
  cmd.camera = camera;
  cmd.environment = environment;
  cmd.applyOutputEncoding = applyOutputEncodingInMainPass;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;

    backend.setPipelineState(
      resolveTransformPipelineState(item.material.getPipelineState(), item.worldMatrix.elements),
    );
    if (!scratchNormalMatrix.normalFromMatrix4(item.worldMatrix)) {
      scratchNormalMatrix.identity();
    }

    const drawMesh =
      item.material.wireframe && ctx.resolveWireframeMesh
        ? ctx.resolveWireframeMesh(item.mesh)
        : item.mesh;
    const recv = item.material.receiveShadow;
    cmd.mesh = drawMesh;
    cmd.material = item.material;
    cmd.modelMatrix = item.worldMatrix;
    cmd.shadowMap = recv ? shadowMap : null;
    cmd.lightViewProjection = recv ? lightViewProjection : null;
    cmd.csm = recv ? csm : null;
    cmd.localShadowMap = recv ? ctx.localShadowMap : null;
    cmd.localShadows = recv ? ctx.localShadows : null;
    cmd.jointMatrices = item.jointMatrices;
    for (let p = 0; p < drawMesh.primitiveCount; p++) {
      cmd.primitiveIndex = p;
      backend.drawMeshPrimitive(cmd);
      stats.drawCalls++;
      if (isTransparent) {
        stats.transparentCalls++;
      } else {
        stats.opaqueCalls++;
      }
    }

    const lineCount = ctx.getMeshLineCount?.(drawMesh.id) ?? 0;
    stats.triangles += drawMesh.triangleCount;
    stats.lines += lineCount;
    stats.vertices += drawMesh.vertexCount;
  }
}

/** Standard Forward Opaque + Alpha-Mask pass (front-to-back sorted, depth write enabled). */
export class OpaqueRenderPass implements RenderPass {
  public readonly name = 'opaque';
  public readonly inputs = ['shadow-map'] as const;
  public readonly outputs = ['scene-color', 'scene-depth'] as const;
  public enabled = true;
  private readonly scratchDrawCmd = createScratchDrawCmd();
  private readonly scratchInstCmd: {
    batch: DrawInstancedMeshCommand['batch'];
    camera: DrawInstancedMeshCommand['camera'];
    environment: DrawInstancedMeshCommand['environment'];
    shadowMap: DrawInstancedMeshCommand['shadowMap'];
    lightViewProjection: DrawInstancedMeshCommand['lightViewProjection'];
    csm: DrawInstancedMeshCommand['csm'];
    applyOutputEncoding: boolean;
  } = {
    batch: null as unknown as DrawInstancedMeshCommand['batch'],
    camera: null as unknown as DrawInstancedMeshCommand['camera'],
    environment: null as unknown as DrawInstancedMeshCommand['environment'],
    shadowMap: null,
    lightViewProjection: null,
    csm: null,
    applyOutputEncoding: false,
  };
  private readonly scratchGrassCmd: {
    batch: DrawInstancedGrassCommand['batch'];
    camera: DrawInstancedGrassCommand['camera'];
    environment: DrawInstancedGrassCommand['environment'];
    shadowMap: DrawInstancedGrassCommand['shadowMap'];
    lightViewProjection: DrawInstancedGrassCommand['lightViewProjection'];
    csm: DrawInstancedGrassCommand['csm'];
    applyOutputEncoding: boolean;
  } = {
    batch: null as unknown as DrawInstancedGrassCommand['batch'],
    camera: null as unknown as DrawInstancedGrassCommand['camera'],
    environment: null as unknown as DrawInstancedGrassCommand['environment'],
    shadowMap: null,
    lightViewProjection: null,
    csm: null,
    applyOutputEncoding: false,
  };

  public execute(ctx: RenderPassContext): void {
    submitBucket(ctx, ctx.queue.opaqueItems, false, this.scratchDrawCmd);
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
      const cmd = this.scratchInstCmd;
      cmd.camera = camera;
      cmd.environment = environment;
      cmd.applyOutputEncoding = applyOutputEncodingInMainPass;
      for (let i = 0; i < instancedMeshBatches.length; i++) {
        const batch = instancedMeshBatches[i];
        if (!batch || batch.instanceCount <= 0 || batch.material.isTransparent) continue;
        backend.setPipelineState(batch.material.getPipelineState());
        const recv = batch.material.receiveShadow;
        cmd.batch = batch;
        cmd.shadowMap = recv ? shadowMap : null;
        cmd.lightViewProjection = recv ? lightViewProjection : null;
        cmd.csm = recv ? csm : null;
        backend.drawInstancedMesh(cmd);
        stats.instancedMeshCalls++;
        stats.instancedMeshInstances += batch.instanceCount;
        stats.opaqueCalls++;
        stats.drawCalls++;
        stats.triangles += batch.mesh.triangleCount * batch.instanceCount;
        stats.vertices += batch.mesh.vertexCount * batch.instanceCount;
      }
    }
    if (backend.drawSurfaceStrands) {
      const drawStrands = backend.drawSurfaceStrands.bind(backend);
      submitSurfaceStrands(
        ctx.surfaceStrandBatches,
        camera.worldPosition,
        stats,
        (batch, activeCount, r) =>
          drawStrands({
            batch,
            activeCount,
            camera,
            environment,
            viewportPhysicalHeight: ctx.viewport.physicalHeight,
            shadowMap: r ? shadowMap : null,
            lightViewProjection: r ? lightViewProjection : null,
            csm: r ? csm : null,
            applyOutputEncoding: applyOutputEncodingInMainPass,
          }),
      );
    }
    if (!backend.drawInstancedGrass || grassBatches.length === 0) return;
    const gCmd = this.scratchGrassCmd;
    gCmd.camera = camera;
    gCmd.environment = environment;
    gCmd.shadowMap = shadowMap;
    gCmd.lightViewProjection = lightViewProjection;
    gCmd.csm = csm;
    gCmd.applyOutputEncoding = applyOutputEncodingInMainPass;
    for (let i = 0; i < grassBatches.length; i++) {
      const batch = grassBatches[i];
      if (!batch || batch.instanceCount <= 0) continue;
      gCmd.batch = batch;
      backend.drawInstancedGrass(gCmd);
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
  private readonly scratchDrawCmd = createScratchDrawCmd();

  public execute(ctx: RenderPassContext): void {
    submitBucket(ctx, ctx.queue.transparentItems, true, this.scratchDrawCmd);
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
