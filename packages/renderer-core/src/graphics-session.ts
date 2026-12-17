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
import type {
  GraphicsBackendAdapter,
  GraphicsBackendAttempt,
  GraphicsFrameInput,
  GraphicsSessionState,
  GraphicsStatusEvent,
} from './graphics-types';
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
import { ForwardRenderer } from './renderer';

function isViewportMetrics(value: ViewportInput | ViewportMetrics): value is ViewportMetrics {
  return 'physicalWidth' in value && 'physicalHeight' in value;
}

export function resolveSessionQuality(quality?: QualityTier | QualityProfile): QualityProfile {
  if (!quality) return QUALITY_PRESETS.quality;
  return typeof quality === 'string' ? resolveQualityProfile(quality) : quality;
}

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
  private _qualityProfile: QualityProfile;
  private _viewportInput: ViewportInput;
  private _viewport: ViewportMetrics;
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
    this._qualityProfile = config.qualityProfile;
    this._viewportInput = { ...config.viewportInput };
    this._viewport = config.viewport;

    if (config.onStatusChange) {
      this.statusListeners.add(config.onStatusChange);
    }

    this.renderer = new ForwardRenderer(this.backend, config.environment);
    this.renderer.applyQualityProfile(this._qualityProfile);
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
    return this._viewport;
  }

  public get qualityProfile(): QualityProfile {
    return this._qualityProfile;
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
    if (!this.disposed && !this.backend.isContextLost) {
      this.syncSurfaceSize();
    }
    return this._viewport;
  }

  public setQuality(quality: QualityTier | QualityProfile): ViewportMetrics {
    this._qualityProfile = resolveSessionQuality(quality);
    if (!this.disposed) {
      this.renderer.applyQualityProfile(this._qualityProfile);
    }
    this._viewport = computeViewportMetrics(this._viewportInput, this._qualityProfile);
    if (!this.disposed && !this.backend.isContextLost) {
      this.syncSurfaceSize();
    }
    return this._viewport;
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
    if (this.disposed) return;
    this.renderer.destroyMesh(id);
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
    if (this.disposed) return;
    this.renderer.destroyCubemap(id);
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    this.assertActive();
    return this.renderer.createFramebuffer(desc);
  }

  public destroyFramebuffer(id: string): void {
    if (this.disposed) return;
    this.renderer.destroyFramebuffer(id);
  }

  public render(frame: GraphicsFrameInput): Readonly<FrameRenderStats> {
    if (this.disposed || this.backend.isContextLost || this._state !== 'ready') {
      return this.renderer.stats;
    }
    const vp = frame.viewport
      ? isViewportMetrics(frame.viewport)
        ? frame.viewport
        : this.resize(frame.viewport)
      : this._viewport;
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
    );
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

  private assertActive(): void {
    if (this.disposed) {
      throw new LifecycleStateError('GraphicsSession is disposed.');
    }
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
    for (const listener of this.statusListeners) {
      listener(event);
    }
  }
}
