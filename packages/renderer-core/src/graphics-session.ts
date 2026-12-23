import {
  type CapabilityRegistry,
  type Disposable,
  LifecycleStateError,
  type QualityProfile,
  type QualityTier,
  type ViewportInput,
  type ViewportMetrics,
} from '@ure/core';
import type { Mesh } from '@ure/geometry';
import type { ClipSpaceDepth, Ray } from '@ure/math';
import type { EnvironmentBakeOptions, EnvironmentBakeResult } from './environment-bake';
import type {
  AdaptiveResolutionOptions,
  GraphicsBakedEnvironment,
  GraphicsBackendAdapter,
  GraphicsBackendAttempt,
  GraphicsFrameInput,
  GraphicsSessionState,
  GraphicsStatusEvent,
} from './graphics-types';
import { bakeHdrEnvironment, type HdrEnvironmentSource } from './ibl-bake';
import type { ScenePickHit, ScenePickInput } from './picking';
import { SessionResolution, isViewportMetrics, resolveSessionQuality } from './session-resolution';
export { resolveSessionQuality };
import type {
  CubemapDesc,
  CubemapHandle,
  FramebufferDesc,
  FramebufferHandle,
  MeshHandle,
  TextureDesc,
  TextureHandle,
} from './handles';
import type { RenderEnvironment } from './lighting';
import type { FrameRenderStats, IRenderBackend } from './render-backend';
import type { FrameCaptureOptions, FrameCaptureResult } from './capture-types';
import type { RenderPass } from './render-pass';
import { type PrewarmResult, createEmptyPrewarmResult } from './prewarm-types';
import type { PrewarmSceneInput } from './prewarm';
import { ForwardRenderer } from './renderer';

export interface GraphicsSessionInitConfig {
  readonly adapter: GraphicsBackendAdapter;
  readonly capabilities: CapabilityRegistry;
  readonly viewportInput: ViewportInput;
  readonly viewport: ViewportMetrics;
  readonly qualityProfile: QualityProfile;
  readonly environment?: RenderEnvironment | undefined;
  readonly autoRecover: boolean;
  readonly fallbackUsed: boolean;
  readonly attempts: readonly GraphicsBackendAttempt[];
  readonly onStatusChange?: ((event: GraphicsStatusEvent) => void) | undefined;
}

/**
 * Standalone Seven Graphics session owning create, draw, resize, recovery, and disposal
 * without requiring the full `Engine` runtime lifecycle (ADR-0090).
 */
export class GraphicsSession implements Disposable {
  public readonly renderer: ForwardRenderer;
  public readonly backend: IRenderBackend;
  public readonly capabilities: CapabilityRegistry;
  public readonly backendId: string;
  public readonly clipDepth: ClipSpaceDepth;
  public readonly fallbackUsed: boolean;
  public readonly attempts: readonly GraphicsBackendAttempt[];

  private readonly adapter: GraphicsBackendAdapter;
  private readonly autoRecover: boolean;
  private readonly statusListeners = new Set<(event: GraphicsStatusEvent) => void>();
  private readonly unsubLost: () => void;
  private readonly unsubRestored: () => void;

  private _state: GraphicsSessionState = 'ready';
  private readonly resolution: SessionResolution;
  private pendingRecovery: Promise<boolean> | null = null;
  private disposed = false;

  public constructor(config: GraphicsSessionInitConfig) {
    this.adapter = config.adapter;
    this.backend = config.adapter.backend;
    this.capabilities = config.capabilities;
    this.backendId = this.backend.backendId;
    this.clipDepth = this.backend.clipDepth;
    this.fallbackUsed = config.fallbackUsed;
    this.attempts = config.attempts;
    this.autoRecover = config.autoRecover;
    this.resolution = new SessionResolution(config.viewportInput, config.qualityProfile);

    if (config.onStatusChange) {
      this.statusListeners.add(config.onStatusChange);
    }

    this.renderer = new ForwardRenderer(this.backend, config.environment);
    // An explicit environment is authoritative; quality adaptation only fills defaults when no
    // environment was supplied by the caller (ADR-0106).
    if (!config.environment) {
      this.renderer.applyQualityProfile(config.qualityProfile);
    }
    // Warm device info while the freshly initialized context is active.
    void this.deviceInfo;

    this.unsubLost = this.backend.onContextLost(() => {
      if (this.disposed) return;
      this.setState('lost');
      if (this.autoRecover && this.adapter.recover) {
        void this.recover();
      }
    });

    this.unsubRestored = this.backend.onContextRestored(() => {
      if (this.disposed) return;
      this.syncSurfaceSize();
      this.setState('ready');
    });
  }

  public get state(): GraphicsSessionState {
    return this._state;
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  public get isContextLost(): boolean {
    return this.backend.isContextLost;
  }

  public get viewport(): ViewportMetrics {
    return this.resolution.viewport;
  }

  public get qualityProfile(): QualityProfile {
    return this.resolution.profile;
  }

  public get environment(): RenderEnvironment {
    return this.renderer.environment;
  }

  public get deviceInfo(): string {
    return this.adapter.getDeviceInfo?.() ?? this.adapter.deviceInfo ?? this.backendId;
  }

  public get stats(): Readonly<FrameRenderStats> {
    return this.renderer.stats;
  }

  /** Effective internal resolution multiplier (manual, adaptive, or quality default). */
  public get renderScale(): number {
    return this.resolution.renderScale;
  }

  public get adaptiveResolutionEnabled(): boolean {
    return this.resolution.adaptiveEnabled;
  }

  public onStatusChange(listener: (event: GraphicsStatusEvent) => void): () => void {
    if (this.disposed) return () => {};
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }
  public resize(viewport: ViewportInput): ViewportMetrics {
    const next = this.resolution.setInput(viewport);
    this.syncSurfaceIfActive();
    return next;
  }
  public setQuality(quality: QualityTier | QualityProfile): ViewportMetrics {
    const profile = resolveSessionQuality(quality);
    const next = this.resolution.setProfile(profile);
    if (!this.disposed) this.renderer.applyQualityProfile(profile);
    this.syncSurfaceIfActive();
    return next;
  }
  /** Set a manual render-scale multiplier (`null` restores quality default / adaptive control). */
  public setRenderScale(scale: number | null): ViewportMetrics {
    const next = this.resolution.setRenderScale(scale);
    this.syncSurfaceIfActive();
    return next;
  }
  /** Enable frame-time driven dynamic resolution (feed `sampleFrameTime(ms)` from the frame loop). */
  public enableAdaptiveResolution(options?: AdaptiveResolutionOptions): void {
    if (this.disposed) throw new LifecycleStateError('GraphicsSession is disposed.');
    this.resolution.enableAdaptive(options);
    if (!this.backend.isContextLost) this.syncSurfaceSize();
  }
  public disableAdaptiveResolution(): void {
    if (!this.resolution.disableAdaptive()) return;
    this.syncSurfaceIfActive();
  }
  public sampleFrameTime(frameTimeMs: number): boolean {
    if (this.disposed || this.backend.isContextLost) return false;
    if (!this.resolution.sampleFrameTime(frameTimeMs)) return false;
    this.syncSurfaceSize();
    return true;
  }
  public uploadMesh(mesh: Mesh, dynamic: boolean = false): MeshHandle {
    this.assertActive();
    return this.renderer.uploadMesh(mesh, dynamic);
  }
  public updateMeshVertices(id: string, primitiveIndex: number, vertexData: Float32Array): boolean {
    if (this.disposed || this.backend.isContextLost) return false;
    return this.renderer.updateMeshVertices(id, primitiveIndex, vertexData);
  }
  public getMeshHandle(id: string): MeshHandle | undefined {
    return this.renderer.getMeshHandle(id);
  }
  public destroyMesh(id: string): void {
    if (!this.disposed) this.renderer.destroyMesh(id);
  }
  public uploadTexture(desc: TextureDesc): TextureHandle {
    this.assertActive();
    return this.renderer.uploadTexture(desc);
  }

  public updateTexture(id: string, data: Uint8Array): boolean {
    if (this.disposed || this.backend.isContextLost) return false;
    return this.renderer.updateTexture(id, data);
  }

  public getTextureHandle(id: string): TextureHandle | undefined {
    return this.renderer.getTextureHandle(id);
  }

  public destroyTexture(id: string): void {
    if (this.disposed) return;
    this.renderer.destroyTexture(id);
  }

  public uploadCubemap(desc: CubemapDesc): CubemapHandle {
    this.assertActive();
    return this.renderer.uploadCubemap(desc);
  }

  public getCubemapHandle(id: string): CubemapHandle | undefined {
    return this.renderer.getCubemapHandle(id);
  }

  public destroyCubemap(id: string): void {
    if (!this.disposed) this.renderer.destroyCubemap(id);
  }
  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    this.assertActive();
    return this.renderer.createFramebuffer(desc);
  }
  public destroyFramebuffer(id: string): void {
    if (!this.disposed) this.renderer.destroyFramebuffer(id);
  }
  /** Bake an HDR environment and bind the resulting IBL resources to this session. */
  public async bakeEnvironment(
    source: HdrEnvironmentSource,
    options: EnvironmentBakeOptions = {},
  ): Promise<GraphicsBakedEnvironment> {
    if (this.disposed) throw new LifecycleStateError('GraphicsSession is disposed.');
    if (this.backend.isContextLost) {
      throw new LifecycleStateError('Cannot bake environment while the graphics context is lost.');
    }
    const output: EnvironmentBakeResult = this.adapter.bakeEnvironment
      ? await this.adapter.bakeEnvironment(source, options)
      : { baked: bakeHdrEnvironment(source, options), backendUsed: 'cpu-lkg', bakeMs: 0 };
    if (this.disposed) {
      throw new LifecycleStateError('GraphicsSession was disposed during environment bake.');
    }
    if (this.backend.isContextLost) {
      throw new LifecycleStateError('Graphics backend was lost during environment bake.');
    }
    const envMap = this.uploadCubemap(output.baked.prefilteredCubemap);
    const brdfLut = this.uploadTexture(output.baked.brdfLut);
    const irradianceSh = new Float32Array(output.baked.irradianceSh);
    this.environment.ambient.envMap = envMap;
    this.environment.ambient.brdfLut = brdfLut;
    this.environment.ambient.irradianceSh = irradianceSh;
    this.environment.ambient.multiScatterEnabled = true;
    return {
      id: output.baked.id,
      envMap,
      brdfLut,
      irradianceSh,
      backendUsed: output.backendUsed,
      bakeMs: output.bakeMs,
    };
  }

  /** Exact CPU triangle pick against visible submissions and instanced mesh batches. */
  public pick(input: ScenePickInput, worldRay: Ray, out?: ScenePickHit): ScenePickHit | null {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') return null;
    return this.renderer.pick(input, worldRay, out);
  }

  public render(frame: GraphicsFrameInput): Readonly<FrameRenderStats> {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') {
      return this.renderer.stats;
    }
    const vp = frame.viewport
      ? isViewportMetrics(frame.viewport)
        ? frame.viewport
        : this.resize(frame.viewport)
      : this.resolution.viewport;
    return this.renderer.renderFrame(
      frame.camera,
      vp,
      frame.items,
      frame.clear,
      frame.layerMask ?? 0xffffffff,
      frame.billboardBatches ?? [],
      frame.debugLines ?? null,
      frame.decals ?? [],
      frame.grassBatches ?? [],
      frame.ribbonBatches ?? [],
      frame.instancedMeshBatches ?? [],
      frame.surfaceStrandBatches ?? [],
    );
  }

  /** Register or inspect custom `RenderPass` instances on the underlying `ForwardRenderer`. */
  public addPass(pass: RenderPass): this {
    this.renderer.addPass(pass);
    return this;
  }
  public insertPassBefore(targetName: string, pass: RenderPass): this {
    this.renderer.insertPassBefore(targetName, pass);
    return this;
  }
  public insertPassAfter(targetName: string, pass: RenderPass): this {
    this.renderer.insertPassAfter(targetName, pass);
    return this;
  }
  public removePass(name: string): boolean {
    return this.renderer.removePass(name);
  }
  public getPass(name: string): RenderPass | undefined {
    return this.renderer.getPass(name);
  }
  public getPasses(): readonly RenderPass[] {
    return this.renderer.getPasses();
  }
  /** Precompile scene pipelines ahead of first draw (ADR-0110). */
  public prewarm(input?: PrewarmSceneInput): Promise<PrewarmResult> {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') {
      return Promise.resolve(createEmptyPrewarmResult({ cancelled: true }));
    }
    return this.renderer.prewarm(input);
  }

  public async renderValidated(frame: GraphicsFrameInput): Promise<Readonly<FrameRenderStats>> {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') {
      return this.renderer.stats;
    }
    if (!this.adapter.validate) {
      return this.render(frame);
    }
    let result: Readonly<FrameRenderStats> = this.renderer.stats;
    await this.adapter.validate(() => {
      result = this.render(frame);
    });
    return result;
  }

  /** Attempt in-place recovery on the same backend after context/device loss. */
  public recover(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (!this.backend.isContextLost) {
      this.setState('ready');
      return Promise.resolve(true);
    }
    if (!this.adapter.recover) return Promise.resolve(false);
    if (!this.pendingRecovery) {
      this.pendingRecovery = this.runRecovery().finally(() => {
        this.pendingRecovery = null;
      });
    }
    return this.pendingRecovery;
  }

  public captureFrame(options?: FrameCaptureOptions): Promise<FrameCaptureResult | null> {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') {
      return Promise.resolve(null);
    }
    return this.renderer.captureFrame(options);
  }
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubLost();
    this.unsubRestored();
    this.renderer.dispose();
    this.adapter.dispose();
    this.setState('disposed');
    this.statusListeners.clear();
  }

  private async runRecovery(): Promise<boolean> {
    this.setState('recovering');
    try {
      await this.adapter.recover?.();
    } catch (error) {
      if (this.disposed) return false;
      this.setState('failed', error);
      return false;
    }
    if (this.disposed) return false;
    if (this.backend.isContextLost) {
      this.setState(
        'failed',
        new Error(`Backend "${this.backendId}" remained lost after recover().`),
      );
      return false;
    }
    this.syncSurfaceSize();
    this.setState('ready');
    return true;
  }

  private syncSurfaceIfActive(): void {
    if (!this.disposed && !this.backend.isContextLost) this.syncSurfaceSize();
  }

  private syncSurfaceSize(): void {
    const viewport = this.resolution.viewport;
    this.adapter.resizeSurface?.(viewport.physicalWidth, viewport.physicalHeight);
    this.backend.resize(viewport.physicalWidth, viewport.physicalHeight);
  }
  private assertActive(): void {
    if (this.disposed) throw new LifecycleStateError('GraphicsSession is disposed.');
  }
  private setState(next: GraphicsSessionState, error?: unknown): void {
    if (this._state === next && error === undefined) return;
    this._state = next;
    const event: GraphicsStatusEvent = {
      state: next,
      backendId: this.backendId,
      deviceInfo: this.deviceInfo,
      ...(error !== undefined ? { error } : {}),
    };
    for (const listener of this.statusListeners) listener(event);
  }
}
