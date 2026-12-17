import type { CapabilityRegistry, ViewportMetrics } from '@ure/core';
import type { ClipSpaceDepth } from '@ure/math';
import type {
  CubemapDesc,
  CubemapHandle,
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
  DrawDecalsCommand,
  DrawInstancedBillboardsCommand,
  DrawInstancedGrassCommand,
  DrawInstancedMeshCommand,
  DrawInstancedShadowCommand,
  DrawPrimitiveCommand,
  DrawRibbonsCommand,
  DrawShadowCasterCommand,
  DrawSkyCommand,
  FramebufferCopyOptions,
  IRenderBackend,
  PostProcessDistortionInput,
  PostProcessSsrInput,
  PostProcessTaaInput,
  PostProcessUnderwaterInput,
  PostProcessVolumetricInput,
} from './render-backend';

export interface RecordedDrawCall {
  readonly meshId: string;
  readonly primitiveIndex: number;
  readonly materialId: string;
  readonly shadingModel: string;
  readonly blend: boolean;
  readonly blendMode: string;
  readonly hadShadowMap: boolean;
  readonly applyOutputEncoding: boolean;
  readonly hadSkinning: boolean;
  readonly sceneColorPyramidMaxMip: number;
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
  public readonly liveCubemaps = new Set<string>();
  public readonly liveFramebuffers = new Set<string>();
  public readonly liveShadowMaps = new Set<string>();
  public readonly recordedDraws: RecordedDrawCall[] = [];
  public recordedShadowDraws = 0;
  public recordedShadowCascades = 0;
  public recordedSkinnedShadowDraws = 0;
  public recordedBillboardInstances = 0;
  public recordedDebugLineVertices = 0;
  public recordedDecalCount = 0;
  public recordedGrassBlades = 0;
  public recordedInstancedMeshes = 0;
  public recordedInstancedShadows = 0;
  public recordedRibbonVertices = 0;
  public meshVertexUpdates = 0;
  public skyPassesExecuted = 0;
  public postProcessPassesExecuted = 0;
  public textureUpdates = 0;
  public framebufferCopies = 0;
  public pyramidCopies = 0;
  public renderTargetSwitches = 0;
  public recordedRefractionDraws = 0;
  public recordedWaterDraws = 0;
  public recordedDistortionDraws = 0;
  public recordedDepthPrePassDraws = 0;
  public recordedSoftBillboardBatches = 0;
  public postProcessHadDistortion = false;
  public postProcessHadUnderwater = false;
  public postProcessHadSsr = false;
  public postProcessHadVolumetric = false;
  public postProcessHadContactShadows = false;
  public postProcessHadGtao = false;
  public postProcessHadLut = false;
  public postProcessHadTaa = false;
  public postProcessHadDof = false;
  public lastSceneTargetColorAttachments = 1;
  public lastPostProcessDistortion: PostProcessDistortionInput | null = null;
  public readonly simulatedGpuTimings = new Map<string, number>();
  public simulateGpuTimingEnabled = false;
  public readonly timedPassHistory: string[] = [];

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

  public updateMeshVertices(
    handle: MeshHandle,
    _primitiveIndex: number,
    _vertexData: Float32Array,
  ): boolean {
    if (this._contextLost || !this.liveMeshes.has(handle.id)) return false;
    this.meshVertexUpdates++;
    return true;
  }

  public destroyMesh(handle: MeshHandle): void {
    this.liveMeshes.delete(handle.id);
  }

  public createTexture(desc: TextureDesc): TextureHandle {
    this.liveTextures.add(desc.id);
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public updateTexture(handle: TextureHandle, _data: Uint8Array): void {
    if (this._contextLost || !this.liveTextures.has(handle.id)) return;
    this.textureUpdates++;
  }

  public destroyTexture(handle: TextureHandle): void {
    this.liveTextures.delete(handle.id);
  }
  public createCubemap(desc: CubemapDesc): CubemapHandle {
    this.liveCubemaps.add(desc.id);
    return { id: desc.id, size: desc.size, mipLevels: desc.mips.length };
  }
  public destroyCubemap(handle: CubemapHandle): void {
    this.liveCubemaps.delete(handle.id);
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    this.liveFramebuffers.add(desc.id);
    if (desc.id === '__ure_scene_target__') {
      this.lastSceneTargetColorAttachments = desc.colorAttachments ?? 1;
    }
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public copyFramebuffer(
    _source: FramebufferHandle | null,
    destination: FramebufferHandle,
    options?: FramebufferCopyOptions,
  ): void {
    if (this._contextLost || !this.liveFramebuffers.has(destination.id)) return;
    this.framebufferCopies++;
    if (options?.generateMipmaps) {
      this.pyramidCopies++;
    }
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

  public beginShadowPass(
    _shadowMap: ShadowMapHandle,
    viewportRect?: { readonly clear: boolean },
  ): void {
    if (!viewportRect || viewportRect.clear) {
      this.recordedShadowDraws = 0;
      this.recordedShadowCascades = 0;
      this.recordedSkinnedShadowDraws = 0;
    }
    this.recordedShadowCascades++;
  }

  public drawShadowCaster(command: DrawShadowCasterCommand): void {
    if (this._contextLost) return;
    this.recordedShadowDraws++;
    if (command.jointMatrices && command.jointMatrices.length >= 16) {
      this.recordedSkinnedShadowDraws++;
    }
  }

  public endShadowPass(): void {}

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    this._lastViewport = viewport;
    this._lastClear = clear;
    this.recordedDraws.length = 0;
    this.recordedBillboardInstances = 0;
    this.recordedDebugLineVertices = 0;
    this.recordedDecalCount = 0;
    this.recordedRefractionDraws = 0;
    this.recordedWaterDraws = 0;
    this.recordedDistortionDraws = 0;
    this.recordedDepthPrePassDraws = 0;
    this.recordedSoftBillboardBatches = 0;
    this.postProcessHadDistortion = false;
    this.postProcessHadUnderwater = false;
    this.postProcessHadSsr = false;
    this.postProcessHadVolumetric = false;
    this.postProcessHadContactShadows = false;
    this.lastPostProcessDistortion = null;
    this.framebufferCopies = 0;
    this.pyramidCopies = 0;
    this.timedPassHistory.length = 0;
    this.skyPassesExecuted = 0;
    this.postProcessPassesExecuted = 0;
  }

  public bindFramebuffer(target: FramebufferHandle | null): void {
    if ((this._activeFramebuffer?.id ?? null) !== (target?.id ?? null)) {
      this.renderTargetSwitches++;
    }
    this._activeFramebuffer = target;
  }

  public clearTarget(_clear: ClearOptions): void {}

  public setPipelineState(state: RenderPipelineState): void {
    this._activePipelineState = state;
  }

  public drawMeshPrimitive(command: DrawPrimitiveCommand): void {
    if (this._contextLost) return;
    if (command.depthOnly) {
      this.recordedDepthPrePassDraws++;
      return;
    }
    if (command.material.isDistortion) this.recordedDistortionDraws++;
    else if (command.material.isWater) this.recordedWaterDraws++;
    else if (command.material.isRefractive) this.recordedRefractionDraws++;
    this.recordedDraws.push({
      meshId: command.mesh.id,
      primitiveIndex: command.primitiveIndex,
      materialId: command.material.id,
      shadingModel: command.material.shadingModel,
      blend: this._activePipelineState?.blend ?? command.material.isTransparent,
      blendMode: this._activePipelineState?.blendMode ?? command.material.blendMode,
      hadShadowMap: command.shadowMap !== null,
      applyOutputEncoding: command.applyOutputEncoding,
      hadSkinning: Boolean(command.jointMatrices && command.jointMatrices.length >= 16),
      sceneColorPyramidMaxMip: command.sceneColorPyramidMaxMip ?? 0,
    });
  }

  public drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void {
    if (this._contextLost) return;
    this.recordedBillboardInstances += command.batch.instanceCount;
    if (command.sceneDepthCopy && (command.batch.softFadeDistance ?? 0) > 0.001) {
      this.recordedSoftBillboardBatches++;
    }
  }

  public drawDebugLines(command: DrawDebugLinesCommand): void {
    if (this._contextLost) return;
    this.recordedDebugLineVertices += command.batch.vertexCount;
  }

  public drawDecals(command: DrawDecalsCommand): void {
    if (this._contextLost) return;
    this.recordedDecalCount += command.decals.length;
  }

  public drawInstancedShadowCasters(command: DrawInstancedShadowCommand): void {
    if (this._contextLost) return;
    this.recordedInstancedShadows += command.batch.instanceCount;
  }

  public drawInstancedMesh(command: DrawInstancedMeshCommand): void {
    if (this._contextLost) return;
    this.recordedInstancedMeshes += command.batch.instanceCount;
  }

  public drawInstancedGrass(command: DrawInstancedGrassCommand): void {
    if (this._contextLost) return;
    this.recordedGrassBlades += command.batch.instanceCount;
  }

  public drawRibbons(command: DrawRibbonsCommand): void {
    if (this._contextLost) return;
    this.recordedRibbonVertices += command.batch.vertexCount;
  }

  public renderSky(_command: DrawSkyCommand): void {
    if (this._contextLost) return;
    this.skyPassesExecuted++;
  }

  public renderPostProcess(
    _sourceTarget: FramebufferHandle,
    _viewport: ViewportMetrics,
    config: PostProcessConfig,
    distortion?: PostProcessDistortionInput | null,
    underwater?: PostProcessUnderwaterInput | null,
    ssr?: PostProcessSsrInput | null,
    volumetric?: PostProcessVolumetricInput | null,
    taa?: PostProcessTaaInput | null,
  ): void {
    if (this._contextLost) return;
    this.postProcessPassesExecuted++;
    this.postProcessHadDistortion = Boolean(distortion);
    this.postProcessHadUnderwater = Boolean(underwater);
    this.postProcessHadSsr = Boolean(ssr);
    this.postProcessHadVolumetric = Boolean(volumetric && volumetric.config.enabled);
    this.postProcessHadContactShadows = Boolean(volumetric && volumetric.contactShadowsEnabled);
    this.postProcessHadGtao = Boolean(volumetric && volumetric.environment.gtao.enabled);
    this.postProcessHadLut = Boolean(config.lutTextureA && (config.lutIntensity ?? 1) > 0.001);
    this.postProcessHadTaa = Boolean(taa && taa.config.enabled);
    this.postProcessHadDof = Boolean(config.dofEnabled);
    this.lastPostProcessDistortion = distortion ?? null;
  }

  public endFrame(): void {
    this._frameCount++;
    this.renderTargetSwitches = 0;
  }
  public beginPassTimer(passName: string): void {
    this.timedPassHistory.push(passName);
  }
  public endPassTimer(_passName: string): void {}
  public getGpuPassTimings(): ReadonlyMap<string, number> | null {
    return this.simulateGpuTimingEnabled ? this.simulatedGpuTimings : null;
  }
  public getLastGpuFrameTimeMs(): number | null {
    if (!this.simulateGpuTimingEnabled) return null;
    let total = 0;
    for (const ms of this.simulatedGpuTimings.values()) total += ms;
    return total;
  }
  public getRenderTargetSwitchCount(): number {
    return this.renderTargetSwitches;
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
    this.liveCubemaps.clear();
    this.liveFramebuffers.clear();
    this.liveShadowMaps.clear();
    for (const fn of this.lostListeners) fn();
  }

  public simulateContextRestored(): void {
    if (!this._contextLost) return;
    this._contextLost = false;
    for (const fn of this.restoredListeners) fn();
  }

  public dispose(): void {
    this._disposed = true;
    this.liveMeshes.clear();
    this.liveTextures.clear();
    this.liveCubemaps.clear();
    this.liveFramebuffers.clear();
    this.liveShadowMaps.clear();
    this.lostListeners.clear();
    this.restoredListeners.clear();
  }
}
