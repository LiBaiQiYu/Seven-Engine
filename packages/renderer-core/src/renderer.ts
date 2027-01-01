import {
  LifecycleStateError,
  type QualityProfile,
  type ViewportMetrics,
  createModuleToken,
} from '@ure/core';
import type { Mesh } from '@ure/geometry';
import { Matrix3, type Ray } from '@ure/math';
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
import type { FrameCaptureOptions, FrameCaptureResult } from './capture-types';
import type { PrewarmResult } from './prewarm-types';
import { type PrewarmSceneInput, runRendererPrewarm } from './prewarm';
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
  SkyRenderPass,
  TransparentRenderPass,
} from './render-pass';
import { ShadowRenderPass } from './shadow-pass';
import { DebugRenderPass, PostProcessRenderPass } from './postprocess-pass';
import type { DecalDesc } from './decal';
import type { InstancedMeshBatch } from './instanced-mesh';
import type { SurfaceStrandBatch } from './surface-strands';
import type { GrassBatch } from './wind-grass';
import { SceneCuller } from './bounds-culling';
import { ScenePicker, type ScenePickHit, type ScenePickInput } from './picking';
import { DecalRenderPass } from './decal-pass';
import { DistortionRenderPass } from './distortion-pass';
import { FrameCameraShadowPrep, frameNowMs as nowMs } from './frame-camera-prep';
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
import type { Texture3DDesc, Texture3DHandle } from './texture3d-types';
import type { TransientPoolStats, TransientTargetSpec } from './transient-target-pool';
import { WaterRenderPass } from './water-pass';

/** Forward Renderer supporting PBR, shadows, lights, and post-processing (ADR-0006). */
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
  private readonly culler = new SceneCuller();
  private readonly picker = new ScenePicker((meshId, primitiveIndex) =>
    this.resources.getMeshPrimitiveBVH(meshId, primitiveIndex),
  );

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
  public applyQualityProfile(profile: QualityProfile): void {
    applyQualityProfileToEnvironment(this.environment, profile);
  }
  public addPass(pass: RenderPass): this {
    this.renderGraph.registerPass(pass);
    this._stats.passTimings = this.renderGraph.getProfileEntries();
    return this;
  }
  public insertPassBefore(targetName: string, pass: RenderPass): this {
    this.renderGraph.insertPassBefore(targetName, pass);
    this._stats.passTimings = this.renderGraph.getProfileEntries();
    return this;
  }
  public insertPassAfter(targetName: string, pass: RenderPass): this {
    this.renderGraph.insertPassAfter(targetName, pass);
    this._stats.passTimings = this.renderGraph.getProfileEntries();
    return this;
  }
  public removePass(name: string): boolean {
    const r = this.renderGraph.removePass(name);
    if (r) this._stats.passTimings = this.renderGraph.getProfileEntries();
    return r;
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

  /** Upload a nonempty prefix and retain it for recovery (use dynamic upload for mutable geometry). */
  public updateMeshVertices(id: string, primitiveIndex: number, vertexData: Float32Array): boolean {
    return this.resources.updateMeshVertices(id, primitiveIndex, vertexData);
  }

  public getMeshHandle(id: string): MeshHandle | undefined {
    return this.resources.getMeshHandle(id);
  }
  public pick(input: ScenePickInput, worldRay: Ray, out?: ScenePickHit): ScenePickHit | null {
    return this.disposed || this.backend.isContextLost
      ? null
      : this.picker.pick(input, worldRay, out);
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
  public uploadTexture3D(desc: Texture3DDesc): Texture3DHandle {
    if (this.disposed) throw new LifecycleStateError('Renderer is disposed.');
    return this.resources.uploadTexture3D(desc);
  }
  public getTexture3DHandle(id: string): Texture3DHandle | undefined {
    return this.resources.getTexture3DHandle(id);
  }
  public updateTexture3D(id: string, data: Uint8Array): boolean {
    return this.resources.updateTexture3D(id, data);
  }
  public destroyTexture3D(id: string): void {
    this.resources.destroyTexture3D(id);
  }

  public createCheckerTexture(
    id: string,
    size = 64,
    squares = 8,
    colorA?: readonly [number, number, number, number],
    colorB?: readonly [number, number, number, number],
  ): TextureHandle {
    return this.uploadTexture(createCheckerTextureDesc(id, size, squares, colorA, colorB));
  }
  public createNormalMapTexture(id: string, size = 128, tiles = 4, strength = 2.0): TextureHandle {
    return this.uploadTexture(createBevelNormalMapDesc(id, size, tiles, strength));
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    if (this.disposed) throw new LifecycleStateError('Renderer is disposed.');
    return this.resources.createFramebuffer(desc);
  }

  public destroyFramebuffer(id: string): void {
    this.resources.destroyFramebuffer(id);
  }

  /** Precompile pipelines ahead of first draw (async on WebGPU, ADR-0110). */
  public prewarm(input?: PrewarmSceneInput): Promise<PrewarmResult> {
    const passes = {
      shadowEnabled: this.getPass('shadow')?.enabled ?? false,
      postEnabled: this.getPass('postprocess')?.enabled ?? false,
      skyEnabled: this.getPass('sky')?.enabled ?? false,
    };
    return runRendererPrewarm(this.backend, this.environment, passes, this.disposed, input);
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
    surfaceStrandBatches: readonly SurfaceStrandBatch[] = [],
  ): Readonly<FrameRenderStats> {
    const startMs = nowMs();
    resetPerFrameStats(this._stats);

    if (this.disposed || this.backend.isContextLost) {
      this._stats.renderSubmitTimeMs = nowMs() - startMs;
      return this._stats;
    }

    this.resources.beginFramePool();
    this.queue.clear();
    this.culler.submitSubmissions(this.queue, items, camera, layerMask, this.resources);
    this.queue.sort();
    this._stats.submittedObjects = this.queue.submittedCount;
    this._stats.lodSelections = this.culler.lodSelections;
    this._stats.culledObjects =
      this.queue.culledCount + this.culler.cull(camera, instancedMeshBatches, this.resources);

    const sh = this.framePrep.resolveAllShadows(
      camera,
      this.environment,
      this.getPass('shadow')?.enabled ?? false,
      this.backend.clipDepth,
      this.resources,
    );
    const postEnabled =
      this.environment.postProcess.enabled && (this.getPass('postprocess')?.enabled ?? false);
    const needSurfaceMrt =
      this.environment.ssr.enabled ||
      this.environment.gtao.enabled ||
      Boolean(this.environment.shadows.contactShadowsEnabled) ||
      decals.length > 0;
    const sceneColorAttachments = needSurfaceMrt ? 2 : 1;
    const activeSceneTarget = postEnabled
      ? this.resources.ensureSceneTarget(
          viewport.physicalWidth,
          viewport.physicalHeight,
          sceneColorAttachments,
          (this.environment.postProcess.msaaSamples ?? 1) >= 4 ? 4 : 1,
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
      previousViewProjectionMatrix: resolvedCam.previousViewProjectionMatrix,
      hasPreviousCamera: resolvedCam.hasPreviousCamera,
      viewport,
      environment: this.environment,
      queue: this.queue,
      stats: this._stats,
      scratchNormalMatrix: this.scratchNormalMatrix,
      shadowMap: sh.shadowMap,
      lightViewProjection: sh.lightViewProjection,
      csm: sh.csm,
      localShadowMap: sh.localShadowMap,
      localShadows: sh.localShadows,
      sceneTarget: activeSceneTarget,
      sceneCopyTarget: activeSceneCopy,
      hasSceneDepthCopy: Boolean(activeSceneCopy && req.copyFullRes),
      sceneDepthCopyValid: false,
      waterRendered: false,
      distortionTarget: activeDistortionTarget,
      activeDistortion: null,
      activeOverlay: null,
      acquireTransientTarget: (spec: TransientTargetSpec) =>
        this.resources.acquireTransientTarget(spec),
      resolveWireframeMesh: (handle: MeshHandle) => this.resources.getWireframeMesh(handle),
      getMeshLineCount: (id: string) => this.resources.getMeshLineCount(id),
      screenSpace: this.screenSpace,
      applyOutputEncodingInMainPass: activeSceneTarget === null,
      decals,
      billboardBatches,
      ribbonBatches,
      grassBatches,
      surfaceStrandBatches,
      instancedMeshBatches: this.culler.visible,
      instancedMeshBounds: this.culler.visibleBounds,
      debugLines,
    };

    this.renderGraph.executeShadowPasses(
      passCtx,
      sh.shadowMap !== null || sh.localShadows !== null,
    );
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
    this.renderGraph.executeMainAndPostPasses(passCtx, activeSceneTarget !== null);

    this._stats.renderTargetSwitches = this.backend.getRenderTargetSwitchCount?.() ?? 0;
    this.backend.endFrame();
    this._stats.passTimings = this.renderGraph.getProfileEntries();
    this.resources.endFramePool();
    this._stats.renderSubmitTimeMs = nowMs() - startMs;
    return this._stats;
  }

  public captureFrame(options?: FrameCaptureOptions): Promise<FrameCaptureResult | null> {
    if (this.disposed || this.backend.isContextLost || !this.backend.captureFrame) {
      return Promise.resolve(null);
    }
    return this.backend.captureFrame(options);
  }
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubLost();
    this.unsubRestored();
    this.culler.clear();
    this.resources.disposeAll();
  }
}

export const RENDERER_TOKEN = createModuleToken<ForwardRenderer>(
  'ure.renderer.forward',
  'Primary backend-agnostic forward renderer',
);
