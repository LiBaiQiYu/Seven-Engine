import {
  LifecycleStateError,
  type QualityProfile,
  type ViewportMetrics,
  createModuleToken,
} from '@ure/core';
import type { Mesh } from '@ure/geometry';
import { Matrix3 } from '@ure/math';
import type {
  CubemapDesc,
  CubemapHandle,
  DebugLinesBatch,
  FramebufferDesc,
  FramebufferHandle,
  InstancedBillboardBatch,
  MeshHandle,
  RibbonBatch,
  TextureDesc,
  TextureHandle,
} from './handles';
import { type RenderEnvironment, createDefaultEnvironment } from './lighting';
import type { ClearOptions } from './pipeline-state';
import { createBevelNormalMapDesc, createCheckerTextureDesc } from './procedural-textures';
import {
  type FrameRenderStats,
  type IRenderBackend,
  type RenderCameraView,
  createEmptyFrameStats,
  resetPerFrameStats,
} from './render-backend';
import {
  OpaqueRenderPass,
  ParticleRenderPass,
  type RenderPass,
  ShadowRenderPass,
  SkyRenderPass,
  TransparentRenderPass,
} from './render-pass';
import { DebugRenderPass, PostProcessRenderPass } from './postprocess-pass';
import type { DecalDesc } from './decal';
import type { InstancedMeshBatch } from './instanced-mesh';
import type { GrassBatch } from './wind-grass';
import { DecalRenderPass } from './decal-pass';
import { DistortionRenderPass } from './distortion-pass';
import { FrameCameraShadowPrep } from './frame-camera-prep';
import { RefractionRenderPass } from './refraction-pass';
import { RenderGraph, type RenderGraphValidationResult } from './render-graph';
import { RenderQueue, type RenderSubmissionItem } from './render-queue';
import { RendererResourceTracker } from './resource-tracker';
import {
  ScreenSpaceDataPipeline,
  applyQualityProfileToEnvironment,
  computeColorPyramidMaxMip,
  planFrameScreenSpaceTargets,
} from './screen-space-data';
import type { TransientPoolStats, TransientTargetSpec } from './transient-target-pool';
import { WaterRenderPass } from './water-pass';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

/**
 * Forward Renderer supporting M2 PBR materials, directional shadow maps with PCF,
 * dynamic point lights, and extensible Post Process Pass (URE-TD-001 §9, ADR-0006).
 */
export class ForwardRenderer {
  public readonly backend: IRenderBackend;
  public environment: RenderEnvironment;

  private readonly queue = new RenderQueue();
  private readonly renderGraph = new RenderGraph();
  private readonly screenSpace = new ScreenSpaceDataPipeline();
  private readonly scratchNormalMatrix = new Matrix3();
  private readonly framePrep = new FrameCameraShadowPrep();
  private readonly _stats: FrameRenderStats = createEmptyFrameStats();
  private readonly resources: RendererResourceTracker;

  private readonly unsubLost: () => void;
  private readonly unsubRestored: () => void;
  private disposed = false;

  public constructor(backend: IRenderBackend, environment?: RenderEnvironment) {
    this.backend = backend;
    this.environment = environment ?? createDefaultEnvironment();
    this.resources = new RendererResourceTracker(backend, this._stats);
    this.renderGraph
      .registerPass(new ShadowRenderPass())
      .registerPass(new OpaqueRenderPass())
      .registerPass(new DecalRenderPass())
      .registerPass(new SkyRenderPass())
      .registerPass(new WaterRenderPass())
      .registerPass(new RefractionRenderPass())
      .registerPass(new TransparentRenderPass())
      .registerPass(new ParticleRenderPass())
      .registerPass(new DistortionRenderPass())
      .registerPass(new DebugRenderPass())
      .registerPass(new PostProcessRenderPass());
    this.renderGraph.validate();
    this._stats.passTimings = this.renderGraph.getProfileEntries();

    this.unsubLost = this.backend.onContextLost(() => {
      this.resources.handleContextLost();
    });
    this.unsubRestored = this.backend.onContextRestored(() => {
      if (!this.disposed) this.resources.rebuildAll();
    });
  }

  public get stats(): Readonly<FrameRenderStats> {
    return this._stats;
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  /** Adapt shadows, post-process, refraction pyramid, SSR, and volumetric steps to `QualityProfile`. */
  public applyQualityProfile(profile: QualityProfile): void {
    applyQualityProfileToEnvironment(this.environment, profile);
  }

  public addPass(pass: RenderPass): this {
    this.renderGraph.registerPass(pass);
    this._stats.passTimings = this.renderGraph.getProfileEntries();
    return this;
  }

  public getPass(name: string): RenderPass | undefined {
    return this.renderGraph.getPass(name);
  }

  public getPasses(): readonly RenderPass[] {
    return this.renderGraph.getPasses();
  }

  public getRenderGraphValidation(): RenderGraphValidationResult {
    return this.renderGraph.getValidation();
  }

  public acquireTransientTarget(spec: TransientTargetSpec): FramebufferHandle {
    return this.resources.acquireTransientTarget(spec);
  }

  public releaseTransientTarget(handle: FramebufferHandle): void {
    this.resources.releaseTransientTarget(handle);
  }

  public getTransientPoolStats(): TransientPoolStats {
    return this.resources.getTransientPoolStats();
  }

  public uploadMesh(mesh: Mesh, dynamic: boolean = false): MeshHandle {
    if (this.disposed) throw new LifecycleStateError('Renderer is disposed.');
    return this.resources.uploadMesh(mesh, dynamic);
  }

  /** Upload a nonempty prefix and retain it for recovery. Input may be reused on return.
   * Use dynamic upload for mutable geometry. Static source arrays must stay immutable.
   */
  public updateMeshVertices(id: string, primitiveIndex: number, vertexData: Float32Array): boolean {
    return this.resources.updateMeshVertices(id, primitiveIndex, vertexData);
  }

  public getMeshHandle(id: string): MeshHandle | undefined {
    return this.resources.getMeshHandle(id);
  }

  public destroyMesh(id: string): void {
    this.resources.destroyMesh(id);
  }

  public uploadTexture(desc: TextureDesc): TextureHandle {
    if (this.disposed) throw new LifecycleStateError('Renderer is disposed.');
    return this.resources.uploadTexture(desc);
  }

  public getTextureHandle(id: string): TextureHandle | undefined {
    return this.resources.getTextureHandle(id);
  }

  public updateTexture(id: string, data: Uint8Array): boolean {
    return this.resources.updateTexture(id, data);
  }

  public destroyTexture(id: string): void {
    this.resources.destroyTexture(id);
  }

  public uploadCubemap(desc: CubemapDesc): CubemapHandle {
    if (this.disposed) throw new LifecycleStateError('Renderer is disposed.');
    return this.resources.uploadCubemap(desc);
  }

  public getCubemapHandle(id: string): CubemapHandle | undefined {
    return this.resources.getCubemapHandle(id);
  }

  public destroyCubemap(id: string): void {
    this.resources.destroyCubemap(id);
  }

  public createCheckerTexture(
    id: string,
    size: number = 64,
    squares: number = 8,
    colorA?: readonly [number, number, number, number],
    colorB?: readonly [number, number, number, number],
  ): TextureHandle {
    return this.uploadTexture(createCheckerTextureDesc(id, size, squares, colorA, colorB));
  }

  public createNormalMapTexture(
    id: string,
    size: number = 128,
    tiles: number = 4,
    strength: number = 2.0,
  ): TextureHandle {
    return this.uploadTexture(createBevelNormalMapDesc(id, size, tiles, strength));
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    if (this.disposed) throw new LifecycleStateError('Renderer is disposed.');
    return this.resources.createFramebuffer(desc);
  }

  public destroyFramebuffer(id: string): void {
    this.resources.destroyFramebuffer(id);
  }

  public renderFrame(
    camera: RenderCameraView,
    viewport: ViewportMetrics,
    items: readonly RenderSubmissionItem[],
    clearOverride?: ClearOptions,
    layerMask: number = 0xffffffff,
    billboardBatches: readonly InstancedBillboardBatch[] = [],
    debugLines: DebugLinesBatch | null = null,
    decals: readonly DecalDesc[] = [],
    grassBatches: readonly GrassBatch[] = [],
    ribbonBatches: readonly RibbonBatch[] = [],
    instancedMeshBatches: readonly InstancedMeshBatch[] = [],
  ): Readonly<FrameRenderStats> {
    const startMs = nowMs();
    resetPerFrameStats(this._stats);

    if (this.disposed || this.backend.isContextLost) {
      this._stats.renderSubmitTimeMs = nowMs() - startMs;
      return this._stats;
    }

    this.resources.beginFramePool();
    this.queue.clear();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item) this.queue.submit(item, camera, layerMask);
    }
    this.queue.sort();
    this._stats.submittedObjects = this.queue.submittedCount;
    this._stats.culledObjects = this.queue.culledCount;

    const shadowPass = this.getPass('shadow');
    const shadowsEnabled =
      this.environment.shadows.enabled &&
      Boolean(this.environment.sun.castShadow) &&
      (shadowPass?.enabled ?? false);
    const activeShadowMap = shadowsEnabled
      ? this.resources.ensureShadowMap(this.environment.shadows.resolution)
      : null;
    const { csm: activeCsm, lightViewProjection: activeLightVP } = this.framePrep.resolveShadows(
      camera,
      this.environment,
      activeShadowMap !== null,
      this.backend.clipDepth,
    );

    const postPass = this.getPass('postprocess');
    const postEnabled = this.environment.postProcess.enabled && (postPass?.enabled ?? false);
    const needSurfaceMrt =
      this.environment.ssr.enabled ||
      this.environment.gtao.enabled ||
      Boolean(this.environment.shadows.contactShadowsEnabled) ||
      decals.length > 0;
    const sceneColorAttachments = needSurfaceMrt ? 2 : 1;
    const sceneSampleCount: 1 | 4 = (this.environment.postProcess.msaaSamples ?? 1) >= 4 ? 4 : 1;
    const activeSceneTarget = postEnabled
      ? this.resources.ensureSceneTarget(
          viewport.physicalWidth,
          viewport.physicalHeight,
          sceneColorAttachments,
          sceneSampleCount,
        )
      : null;

    const req = planFrameScreenSpaceTargets(
      viewport.physicalWidth,
      viewport.physicalHeight,
      this.environment,
      this.queue,
      billboardBatches,
      this.backend.drawRibbons ? ribbonBatches : undefined,
      activeSceneTarget !== null,
      this.getPass('water')?.enabled ?? false,
      this.getPass('refraction')?.enabled ?? false,
      this.getPass('particles')?.enabled ?? false,
      this.getPass('distortion')?.enabled ?? false,
      decals.length > 0,
      this.getPass('decals')?.enabled ?? false,
    );
    const activeSceneCopy = req.needSceneCopy
      ? this.resources.ensureSceneCopyTarget(
          req.copyWidth,
          req.copyHeight,
          req.copyFullRes,
          req.needPyramid,
        )
      : null;
    const activeDistortionTarget = req.needDistortion
      ? this.resources.ensureDistortionTarget(req.distortionWidth, req.distortionHeight)
      : null;

    const pyramidMaxMip =
      activeSceneCopy && req.needPyramid
        ? computeColorPyramidMaxMip(req.copyWidth, req.copyHeight)
        : 0;
    this.screenSpace.beginFrame(this.backend, this._stats, {
      sceneTarget: activeSceneTarget,
      sceneCopyTarget: activeSceneCopy,
      distortionTarget: activeDistortionTarget,
      hasSceneSurfaceAttachment: activeSceneTarget !== null && sceneColorAttachments >= 2,
      hasSceneDepthCopy: Boolean(activeSceneCopy && req.copyFullRes),
      sceneColorPyramidEnabled: req.needPyramid,
      sceneColorPyramidMips: pyramidMaxMip,
    });

    const gpuTimings = this.backend.getGpuPassTimings?.() ?? null;
    this.renderGraph.resetFrameTimings(gpuTimings);
    this._stats.gpuTimingSupported = gpuTimings !== null;
    this._stats.gpuFrameTimeMs = this.backend.getLastGpuFrameTimeMs?.() ?? null;
    this._stats.giActive = this.environment.gi.enabled && this.environment.gi.volume !== null;

    const resolvedCam = this.framePrep.resolveMainCamera(
      camera,
      viewport,
      this.environment,
      activeSceneTarget !== null,
    );

    const passCtx = {
      backend: this.backend,
      camera: resolvedCam.mainCamera,
      unjitteredCamera: camera,
      jitterNdcX: resolvedCam.jitterNdcX,
      jitterNdcY: resolvedCam.jitterNdcY,
      taaFrameIndex: resolvedCam.frameIndex,
      viewport,
      environment: this.environment,
      queue: this.queue,
      stats: this._stats,
      scratchNormalMatrix: this.scratchNormalMatrix,
      shadowMap: activeShadowMap,
      lightViewProjection: activeLightVP,
      csm: activeCsm,
      sceneTarget: activeSceneTarget,
      sceneCopyTarget: activeSceneCopy,
      hasSceneDepthCopy: Boolean(activeSceneCopy && req.copyFullRes),
      sceneDepthCopyValid: false,
      waterRendered: false,
      distortionTarget: activeDistortionTarget,
      activeDistortion: null,
      screenSpace: this.screenSpace,
      applyOutputEncodingInMainPass: activeSceneTarget === null,
      decals,
      billboardBatches,
      ribbonBatches,
      grassBatches,
      instancedMeshBatches,
      debugLines,
    };

    const registeredPasses = this.renderGraph.getPasses();
    for (let i = 0; i < registeredPasses.length; i++) {
      const p = registeredPasses[i];
      if (p && p.name === 'shadow') {
        this.renderGraph.executePassAt(i, passCtx, activeShadowMap !== null);
      }
    }

    const clear: ClearOptions = clearOverride ?? {
      clearColor: true,
      clearDepth: true,
      color: this.environment.clearColor,
      depth: 1,
    };

    this.backend.bindFramebuffer(activeSceneTarget);
    this.backend.beginFrame(viewport, clear);

    const resolvedGpuTimings = this.backend.getGpuPassTimings?.() ?? null;
    this.renderGraph.applyGpuTimings(resolvedGpuTimings);
    this._stats.gpuTimingSupported = resolvedGpuTimings !== null;
    this._stats.gpuFrameTimeMs = this.backend.getLastGpuFrameTimeMs?.() ?? null;

    for (let i = 0; i < registeredPasses.length; i++) {
      const pass = registeredPasses[i];
      if (!pass || pass.name === 'shadow' || pass.name === 'postprocess') continue;
      this.renderGraph.executePassAt(i, passCtx, true);
    }

    for (let i = 0; i < registeredPasses.length; i++) {
      const p = registeredPasses[i];
      if (p && p.name === 'postprocess') {
        this.renderGraph.executePassAt(i, passCtx, activeSceneTarget !== null);
      }
    }

    this._stats.renderTargetSwitches = this.backend.getRenderTargetSwitchCount?.() ?? 0;
    this.backend.endFrame();
    this._stats.passTimings = this.renderGraph.getProfileEntries();
    this.resources.endFramePool();
    this._stats.renderSubmitTimeMs = nowMs() - startMs;
    return this._stats;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubLost();
    this.unsubRestored();
    this.resources.disposeAll();
  }
}

export const RENDERER_TOKEN = createModuleToken<ForwardRenderer>(
  'ure.renderer.forward',
  'Primary backend-agnostic forward renderer',
);
