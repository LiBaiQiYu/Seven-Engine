import {
  type CapabilityRegistry,
  type Disposable,
  LifecycleStateError,
  QUALITY_PRESETS,
  type QualityProfile,
  type QualityTier,
  type ViewportInput,
  type ViewportMetrics,
  computeViewportMetrics,
  resolveQualityProfile,
} from '@ure/core';
import type { Mesh } from '@ure/geometry';
import type { ClipSpaceDepth } from '@ure/math';
import { CoreRenderer } from './core-renderer';
import type {
  CoreBackendAdapter,
  CoreBackendAttempt,
  CoreEnvironment,
  CoreFrameInput,
  CoreFrameStats,
  ICoreRenderBackend,
} from './core-types';
import type { GraphicsSessionState, GraphicsStatusEvent } from './graphics-types';
import type { CubemapDesc, CubemapHandle, MeshHandle, TextureDesc, TextureHandle } from './handles';

function isViewportMetrics(value: ViewportInput | ViewportMetrics): value is ViewportMetrics {
  return 'physicalWidth' in value && 'physicalHeight' in value;
}

export function resolveCoreQuality(quality?: QualityTier | QualityProfile): QualityProfile {
  if (!quality) return QUALITY_PRESETS.quality;
  return typeof quality === 'string' ? resolveQualityProfile(quality) : quality;
}

/** Lightweight standalone Seven Graphics session backed by `CoreRenderer` (ADR-0091). */
export class CoreGraphicsSession implements Disposable {
  public readonly renderer: CoreRenderer;
  public readonly backend: ICoreRenderBackend;
  public readonly capabilities: CapabilityRegistry;
  public readonly backendId: string;
  public readonly clipDepth: ClipSpaceDepth;
  public readonly fallbackUsed: boolean;
  public readonly attempts: readonly CoreBackendAttempt[];

  private readonly adapter: CoreBackendAdapter;
  private readonly autoRecover: boolean;
  private readonly statusListeners = new Set<(event: GraphicsStatusEvent) => void>();
  private readonly unsubLost: () => void;
  private readonly unsubRestored: () => void;

  private _state: GraphicsSessionState = 'ready';
  private _qualityProfile: QualityProfile;
  private _viewportInput: ViewportInput;
  private _viewport: ViewportMetrics;
  private pendingRecovery: Promise<boolean> | null = null;
  private disposed = false;

  public constructor(config: {
    adapter: CoreBackendAdapter;
    capabilities: CapabilityRegistry;
    viewportInput: ViewportInput;
    viewport: ViewportMetrics;
    qualityProfile: QualityProfile;
    environment?: CoreEnvironment | undefined;
    autoRecover: boolean;
    fallbackUsed: boolean;
    attempts: readonly CoreBackendAttempt[];
    onStatusChange?: ((event: GraphicsStatusEvent) => void) | undefined;
  }) {
    this.adapter = config.adapter;
    this.backend = config.adapter.backend;
    this.capabilities = config.capabilities;
    this.backendId = this.backend.backendId;
    this.clipDepth = this.backend.clipDepth;
    this.fallbackUsed = config.fallbackUsed;
    this.attempts = config.attempts;
    this.autoRecover = config.autoRecover;
    this._qualityProfile = config.qualityProfile;
    this._viewportInput = { ...config.viewportInput };
    this._viewport = config.viewport;

    if (config.onStatusChange) this.statusListeners.add(config.onStatusChange);

    this.renderer = new CoreRenderer(this.backend, config.environment);
    // Explicit environments stay authoritative; quality only fills default environment when omitted.
    if (!config.environment) this.renderer.applyQualityProfile(this._qualityProfile);
    void this.deviceInfo;

    this.unsubLost = this.backend.onContextLost(() => {
      if (this.disposed) return;
      this.setState('lost');
      if (this.autoRecover && this.adapter.recover) void this.recover();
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
    return this._viewport;
  }
  public get qualityProfile(): QualityProfile {
    return this._qualityProfile;
  }
  public get environment(): CoreEnvironment {
    return this.renderer.environment;
  }
  public get deviceInfo(): string {
    return this.adapter.getDeviceInfo?.() ?? this.adapter.deviceInfo ?? this.backendId;
  }
  public get stats(): Readonly<CoreFrameStats> {
    return this.renderer.stats;
  }

  public onStatusChange(listener: (event: GraphicsStatusEvent) => void): () => void {
    if (this.disposed) return () => {};
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public resize(viewport: ViewportInput): ViewportMetrics {
    this._viewportInput = { ...viewport };
    this._viewport = computeViewportMetrics(this._viewportInput, this._qualityProfile);
    if (!this.disposed && !this.backend.isContextLost) this.syncSurfaceSize();
    return this._viewport;
  }

  public setQuality(quality: QualityTier | QualityProfile): ViewportMetrics {
    this._qualityProfile = resolveCoreQuality(quality);
    if (!this.disposed) this.renderer.applyQualityProfile(this._qualityProfile);
    this._viewport = computeViewportMetrics(this._viewportInput, this._qualityProfile);
    if (!this.disposed && !this.backend.isContextLost) this.syncSurfaceSize();
    return this._viewport;
  }

  public uploadMesh(mesh: Mesh, dynamic: boolean = false): MeshHandle {
    if (this.disposed) throw new LifecycleStateError('CoreGraphicsSession is disposed.');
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
    if (this.disposed) throw new LifecycleStateError('CoreGraphicsSession is disposed.');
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
    if (!this.disposed) this.renderer.destroyTexture(id);
  }

  public uploadCubemap(desc: CubemapDesc): CubemapHandle {
    if (this.disposed) throw new LifecycleStateError('CoreGraphicsSession is disposed.');
    return this.renderer.uploadCubemap(desc);
  }

  public getCubemapHandle(id: string): CubemapHandle | undefined {
    return this.renderer.getCubemapHandle(id);
  }

  public destroyCubemap(id: string): void {
    if (!this.disposed) this.renderer.destroyCubemap(id);
  }

  public render(frame: CoreFrameInput): Readonly<CoreFrameStats> {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') {
      return this.renderer.stats;
    }
    const vp = frame.viewport
      ? isViewportMetrics(frame.viewport)
        ? frame.viewport
        : this.resize(frame.viewport)
      : this._viewport;
    return this.renderer.renderFrame(frame.camera, vp, frame.items, frame.clear);
  }

  public async renderValidated(frame: CoreFrameInput): Promise<Readonly<CoreFrameStats>> {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') {
      return this.renderer.stats;
    }
    if (!this.adapter.validate) return this.render(frame);
    let result: Readonly<CoreFrameStats> = this.renderer.stats;
    await this.adapter.validate(() => {
      result = this.render(frame);
    });
    return result;
  }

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

  private syncSurfaceSize(): void {
    this.adapter.resizeSurface?.(this._viewport.physicalWidth, this._viewport.physicalHeight);
    this.backend.resize(this._viewport.physicalWidth, this._viewport.physicalHeight);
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
