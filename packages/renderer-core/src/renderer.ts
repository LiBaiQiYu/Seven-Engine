import { type QualityProfile, type ViewportMetrics, createModuleToken } from '@ure/core';
import type { Mesh } from '@ure/geometry';
import { Matrix3, Matrix4 } from '@ure/math';
import type {
  DebugLinesBatch,
  FramebufferDesc,
  FramebufferHandle,
  InstancedBillboardBatch,
  MeshHandle,
  TextureDesc,
  TextureHandle,
} from './handles';
import {
  type RenderEnvironment,
  computeDirectionalShadowMatrix,
  createDefaultEnvironment,
} from './lighting';
import type { ClearOptions } from './pipeline-state';
import { createBevelNormalMapDesc, createCheckerTextureDesc } from './procedural-textures';
import {
  type FrameRenderStats,
  type IRenderBackend,
  type RenderCameraView,
  createEmptyFrameStats,
} from './render-backend';
import {
  DebugRenderPass,
  OpaqueRenderPass,
  ParticleRenderPass,
  PostProcessRenderPass,
  type RenderPass,
  ShadowRenderPass,
  SkyRenderPass,
  TransparentRenderPass,
} from './render-pass';
import { RenderQueue, type RenderSubmissionItem } from './render-queue';
import { RendererResourceTracker } from './resource-tracker';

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
  private readonly passes: RenderPass[] = [];
  private readonly scratchNormalMatrix = new Matrix3();
  private readonly scratchLightVP = new Matrix4();
  private readonly _stats: FrameRenderStats = createEmptyFrameStats();
  private readonly resources: RendererResourceTracker;

  private readonly unsubLost: () => void;
  private readonly unsubRestored: () => void;
  private disposed = false;

  public constructor(backend: IRenderBackend, environment?: RenderEnvironment) {
    this.backend = backend;
    this.environment = environment ?? createDefaultEnvironment();
    this.resources = new RendererResourceTracker(backend, this._stats);
    this.passes.push(
      new ShadowRenderPass(),
      new OpaqueRenderPass(),
      new SkyRenderPass(),
      new TransparentRenderPass(),
      new ParticleRenderPass(),
      new DebugRenderPass(),
      new PostProcessRenderPass(),
    );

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

  /** Adapt shadow resolution, PCF quality, and post-processing (Bloom/FXAA) to active `QualityProfile`. */
  public applyQualityProfile(profile: QualityProfile): void {
    this.environment.shadows.resolution = profile.shadowMapSize;
    this.environment.shadows.pcfEnabled = profile.tier !== 'performance';
    this.environment.postProcess.enabled = profile.postProcessEnabled;
    this.environment.postProcess.bloomEnabled = profile.postProcessEnabled;
    this.environment.postProcess.fxaaEnabled = profile.postProcessEnabled;
  }

  public addPass(pass: RenderPass): this {
    this.passes.push(pass);
    return this;
  }

  public getPass(name: string): RenderPass | undefined {
    return this.passes.find((p) => p.name === name);
  }

  public getPasses(): readonly RenderPass[] {
    return this.passes;
  }

  public uploadMesh(mesh: Mesh): MeshHandle {
    return this.resources.uploadMesh(mesh);
  }

  public getMeshHandle(id: string): MeshHandle | undefined {
    return this.resources.getMeshHandle(id);
  }

  public destroyMesh(id: string): void {
    this.resources.destroyMesh(id);
  }

  public uploadTexture(desc: TextureDesc): TextureHandle {
    return this.resources.uploadTexture(desc);
  }

  public getTextureHandle(id: string): TextureHandle | undefined {
    return this.resources.getTextureHandle(id);
  }

  public destroyTexture(id: string): void {
    this.resources.destroyTexture(id);
  }

  public createCheckerTexture(
    id: string,
    size: number = 64,
    squares: number = 8,
    colorA?: readonly [number, number, number, number],
    colorB?: readonly [number, number, number, number],
  ): TextureHandle {
    return this.resources.uploadTexture(
      createCheckerTextureDesc(id, size, squares, colorA, colorB),
    );
  }

  public createNormalMapTexture(
    id: string,
    size: number = 128,
    tiles: number = 4,
    strength: number = 2.0,
  ): TextureHandle {
    return this.resources.uploadTexture(createBevelNormalMapDesc(id, size, tiles, strength));
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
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
  ): Readonly<FrameRenderStats> {
    const startMs = nowMs();

    this._stats.drawCalls = 0;
    this._stats.shadowDrawCalls = 0;
    this._stats.triangles = 0;
    this._stats.vertices = 0;
    this._stats.opaqueCalls = 0;
    this._stats.transparentCalls = 0;
    this._stats.instancedBillboardCalls = 0;
    this._stats.instancedBillboards = 0;
    this._stats.submittedObjects = 0;
    this._stats.culledObjects = 0;
    this._stats.shadowResolution = 0;
    this._stats.skyRendered = false;
    this._stats.postProcessActive = false;

    if (this.disposed || this.backend.isContextLost) {
      this._stats.renderSubmitTimeMs = nowMs() - startMs;
      return this._stats;
    }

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
    const activeLightVP = activeShadowMap
      ? computeDirectionalShadowMatrix(
          this.environment.sun.direction,
          this.environment.shadows,
          this.scratchLightVP,
        )
      : null;

    const postPass = this.getPass('postprocess');
    const postEnabled = this.environment.postProcess.enabled && (postPass?.enabled ?? false);
    const activeSceneTarget = postEnabled
      ? this.resources.ensureSceneTarget(viewport.physicalWidth, viewport.physicalHeight)
      : null;

    const passCtx = {
      backend: this.backend,
      camera,
      viewport,
      environment: this.environment,
      queue: this.queue,
      stats: this._stats,
      scratchNormalMatrix: this.scratchNormalMatrix,
      shadowMap: activeShadowMap,
      lightViewProjection: activeLightVP,
      sceneTarget: activeSceneTarget,
      applyOutputEncodingInMainPass: activeSceneTarget === null,
      billboardBatches,
      debugLines,
    };

    if (shadowPass && shadowPass.enabled && activeShadowMap) {
      shadowPass.execute(passCtx);
    }

    const clear: ClearOptions = clearOverride ?? {
      clearColor: true,
      clearDepth: true,
      color: this.environment.clearColor,
      depth: 1,
    };

    this.backend.bindFramebuffer(activeSceneTarget);
    this.backend.beginFrame(viewport, clear);

    for (let i = 0; i < this.passes.length; i++) {
      const pass = this.passes[i];
      if (!pass || !pass.enabled || pass.name === 'shadow' || pass.name === 'postprocess') continue;
      pass.execute(passCtx);
    }

    if (postPass && postPass.enabled && activeSceneTarget) {
      postPass.execute(passCtx);
    }

    this.backend.endFrame();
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
