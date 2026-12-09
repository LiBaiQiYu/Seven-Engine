import type { CapabilityRegistry, ViewportMetrics } from '@ure/core';
import type { ClipSpaceDepth } from '@ure/math';
import type {
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  MeshHandle,
  PostProcessConfig,
  ShadowMapHandle,
  TextureDesc,
  TextureHandle,
} from './handles';
import type { ClearOptions, RenderPipelineState } from './pipeline-state';
import type {
  DrawDebugLinesCommand,
  DrawInstancedBillboardsCommand,
  DrawPrimitiveCommand,
  DrawShadowCasterCommand,
  DrawSkyCommand,
  IRenderBackend,
} from './render-backend';

export interface RecordedDrawCall {
  readonly meshId: string;
  readonly primitiveIndex: number;
  readonly materialId: string;
  readonly shadingModel: string;
  readonly blend: boolean;
  readonly hadShadowMap: boolean;
  readonly applyOutputEncoding: boolean;
  readonly hadSkinning: boolean;
}

/**
 * Deterministic headless in-memory `IRenderBackend` for unit/contract/integration testing
 * without requiring a browser or WebGL2 context.
 */
export class MockRenderBackend implements IRenderBackend {
  public readonly backendId = 'mock';
  public readonly clipDepth: ClipSpaceDepth;

  private _contextLost = false;
  private _lastResize = { width: 0, height: 0 };
  private _lastViewport: ViewportMetrics | null = null;
  private _lastClear: ClearOptions | null = null;
  private _activePipelineState: RenderPipelineState | null = null;
  private _activeFramebuffer: FramebufferHandle | null = null;
  private _frameCount = 0;
  private _disposed = false;

  public readonly liveMeshes = new Set<string>();
  public readonly liveTextures = new Set<string>();
  public readonly liveFramebuffers = new Set<string>();
  public readonly liveShadowMaps = new Set<string>();
  public readonly recordedDraws: RecordedDrawCall[] = [];
  public recordedShadowDraws = 0;
  public recordedSkinnedShadowDraws = 0;
  public recordedBillboardInstances = 0;
  public recordedDebugLineVertices = 0;
  public skyPassesExecuted = 0;
  public postProcessPassesExecuted = 0;

  private readonly lostListeners = new Set<() => void>();
  private readonly restoredListeners = new Set<() => void>();

  public constructor(clipDepth: ClipSpaceDepth = 'minus-one-to-one') {
    this.clipDepth = clipDepth;
  }

  public get isContextLost(): boolean {
    return this._contextLost;
  }

  public get lastResize(): Readonly<{ width: number; height: number }> {
    return this._lastResize;
  }

  public get lastViewport(): ViewportMetrics | null {
    return this._lastViewport;
  }

  public get lastClear(): ClearOptions | null {
    return this._lastClear;
  }

  public get activeFramebuffer(): FramebufferHandle | null {
    return this._activeFramebuffer;
  }

  public get frameCount(): number {
    return this._frameCount;
  }

  public get isDisposed(): boolean {
    return this._disposed;
  }

  public initialize(capabilities: CapabilityRegistry): void {
    capabilities.registerBackend(this.backendId, {
      instancing: true,
      maxTextureSize: 4096,
      maxColorAttachments: 4,
      shadingLanguage: 'mock',
    });
  }

  public resize(physicalWidth: number, physicalHeight: number): void {
    this._lastResize = { width: physicalWidth, height: physicalHeight };
  }

  public createMesh(desc: GpuMeshDesc): MeshHandle {
    this.liveMeshes.add(desc.id);
    let triangles = 0;
    let vertices = 0;
    for (const p of desc.primitives) {
      triangles += p.triangleCount;
      vertices += p.vertexCount;
    }
    return {
      id: desc.id,
      primitiveCount: desc.primitives.length,
      triangleCount: triangles,
      vertexCount: vertices,
    };
  }

  public destroyMesh(handle: MeshHandle): void {
    this.liveMeshes.delete(handle.id);
  }

  public createTexture(desc: TextureDesc): TextureHandle {
    this.liveTextures.add(desc.id);
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public destroyTexture(handle: TextureHandle): void {
    this.liveTextures.delete(handle.id);
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    this.liveFramebuffers.add(desc.id);
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public destroyFramebuffer(handle: FramebufferHandle): void {
    this.liveFramebuffers.delete(handle.id);
  }

  public createShadowMap(id: string, resolution: number): ShadowMapHandle {
    this.liveShadowMaps.add(id);
    return { id, resolution };
  }

  public destroyShadowMap(handle: ShadowMapHandle): void {
    this.liveShadowMaps.delete(handle.id);
  }

  public beginShadowPass(_shadowMap: ShadowMapHandle): void {
    this.recordedShadowDraws = 0;
    this.recordedSkinnedShadowDraws = 0;
  }

  public drawShadowCaster(command: DrawShadowCasterCommand): void {
    if (this._contextLost) return;
    this.recordedShadowDraws++;
    if (command.jointMatrices && command.jointMatrices.length >= 16) {
      this.recordedSkinnedShadowDraws++;
    }
  }

  public endShadowPass(): void {
    // No-op in headless mock
  }

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    this._lastViewport = viewport;
    this._lastClear = clear;
    this.recordedDraws.length = 0;
    this.recordedBillboardInstances = 0;
    this.recordedDebugLineVertices = 0;
    this.skyPassesExecuted = 0;
    this.postProcessPassesExecuted = 0;
  }

  public bindFramebuffer(target: FramebufferHandle | null): void {
    this._activeFramebuffer = target;
  }

  public setPipelineState(state: RenderPipelineState): void {
    this._activePipelineState = state;
  }

  public drawMeshPrimitive(command: DrawPrimitiveCommand): void {
    if (this._contextLost) return;
    this.recordedDraws.push({
      meshId: command.mesh.id,
      primitiveIndex: command.primitiveIndex,
      materialId: command.material.id,
      shadingModel: command.material.shadingModel,
      blend: this._activePipelineState?.blend ?? command.material.isTransparent,
      hadShadowMap: command.shadowMap !== null,
      applyOutputEncoding: command.applyOutputEncoding,
      hadSkinning: Boolean(command.jointMatrices && command.jointMatrices.length >= 16),
    });
  }

  public drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void {
    if (this._contextLost) return;
    this.recordedBillboardInstances += command.batch.instanceCount;
  }

  public drawDebugLines(command: DrawDebugLinesCommand): void {
    if (this._contextLost) return;
    this.recordedDebugLineVertices += command.batch.vertexCount;
  }

  public renderSky(_command: DrawSkyCommand): void {
    if (this._contextLost) return;
    this.skyPassesExecuted++;
  }

  public renderPostProcess(
    _sourceTarget: FramebufferHandle,
    _viewport: ViewportMetrics,
    _config: PostProcessConfig,
  ): void {
    if (this._contextLost) return;
    this.postProcessPassesExecuted++;
  }

  public endFrame(): void {
    this._frameCount++;
  }

  public onContextLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }

  public onContextRestored(listener: () => void): () => void {
    this.restoredListeners.add(listener);
    return () => this.restoredListeners.delete(listener);
  }

  public simulateContextLost(): void {
    if (this._contextLost) return;
    this._contextLost = true;
    this.liveMeshes.clear();
    this.liveTextures.clear();
    this.liveFramebuffers.clear();
    this.liveShadowMaps.clear();
    for (const fn of this.lostListeners) {
      fn();
    }
  }

  public simulateContextRestored(): void {
    if (!this._contextLost) return;
    this._contextLost = false;
    for (const fn of this.restoredListeners) {
      fn();
    }
  }

  public dispose(): void {
    this._disposed = true;
    this.liveMeshes.clear();
    this.liveTextures.clear();
    this.liveFramebuffers.clear();
    this.liveShadowMaps.clear();
    this.lostListeners.clear();
    this.restoredListeners.clear();
  }
}
