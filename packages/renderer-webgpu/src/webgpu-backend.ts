import { type CapabilityRegistry, EngineError, type ViewportMetrics } from '@ure/core';
import type {
  BackendPrewarmPlan,
  ClearOptions,
  CubemapDesc,
  CubemapHandle,
  DrawDebugLinesCommand,
  DrawDecalsCommand,
  DrawRibbonsCommand,
  DrawInstancedBillboardsCommand,
  DrawInstancedGrassCommand,
  DrawInstancedMeshCommand,
  DrawInstancedShadowCommand,
  DrawPrimitiveCommand,
  DrawShadowCasterCommand,
  DrawSurfaceStrandsCommand,
  DrawSkyCommand,
  FramebufferDesc,
  FramebufferHandle,
  FrameCaptureOptions,
  FrameCaptureResult,
  GpuMeshDesc,
  IRenderBackend,
  MeshHandle,
  PrewarmResult,
  RenderPipelineState,
  ShadowMapHandle,
  ShadowViewportRect,
  Texture3DDesc,
  Texture3DHandle,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core';
import type {
  GpuCanvasContextLike,
  GpuDeviceLike,
  GpuRenderPassEncoderLike,
  WebGpuPostSceneHook,
} from './gpu-types';
import { PostPass } from './post-pass';
import type { SurfaceStrandPass } from './surface-strand-pass';
import { runWebGpuPrewarm } from './pipeline-prewarm';
import { captureWebGpuFrame } from './gpu-capture';
import {
  type WebGpuBackendSubsystems,
  disposeBackendBundle,
  ensureWebGpuSurfaceStrands,
  executeWebGpuPostProcess,
  initWebGpuBackendSubsystems,
  selectWebGpuTarget,
  submitWebGpuFrame,
} from './webgpu-passes';
import { WebGpuResourceStore } from './webgpu-resources';

export interface WebGPUBackendOptions {
  readonly device: GpuDeviceLike;
  readonly context?: GpuCanvasContextLike | undefined;
  readonly presentationFormat?: string | undefined;
}

/** WebGPU graphics backend implementing `IRenderBackend` (ADR-0011). */
export class WebGPUBackend implements IRenderBackend {
  public readonly backendId = 'webgpu';
  public readonly clipDepth = 'zero-to-one' as const;

  private capabilities?: CapabilityRegistry;
  private device: GpuDeviceLike | null;
  private readonly context: GpuCanvasContextLike | null;
  private readonly format: string;
  private readonly store = new WebGpuResourceStore();
  private post: PostPass | null = null;
  private strands: SurfaceStrandPass | null = null;
  private subs: WebGpuBackendSubsystems | null = null;
  private get activePass(): GpuRenderPassEncoderLike | null {
    return this.subs?.frame.pass ?? null;
  }
  private boundFramebufferId: string | null = null;

  private readonly lostListeners = new Set<() => void>();
  private readonly restoredListeners = new Set<() => void>();
  private postSceneHook: WebGpuPostSceneHook | null = null;
  private _contextLost = false;
  private disposed = false;

  public submittedDrawCalls = 0;
  public submittedShadowCalls = 0;
  public submittedInstancedCalls = 0;
  public submittedDebugLineVertices = 0;
  public submittedDecalCalls = 0;
  public submittedFramebufferCopies = 0;
  public renderTargetSwitches = 0;

  public constructor(options: WebGPUBackendOptions) {
    this.device = options.device;
    this.context = options.context ?? null;
    this.format = options.presentationFormat ?? 'bgra8unorm';
  }

  public get isContextLost(): boolean {
    return this._contextLost;
  }
  public initialize(capabilities: CapabilityRegistry): void {
    this.capabilities = capabilities;
    this.prepareDevice(this.requireDevice());
  }
  private prepareDevice(device: GpuDeviceLike): void {
    this.subs = initWebGpuBackendSubsystems(
      device,
      this.context,
      this.format,
      this.backendId,
      this.clipDepth,
      this.store,
      this.capabilities,
    );
    void device.lost?.then(() => {
      if (!this.disposed && device === this.device) this.simulateDeviceLost();
    });
  }
  public resize(physicalWidth: number, physicalHeight: number): void {
    if (!this.device || this._contextLost) return;
    const w = Math.max(1, Math.round(physicalWidth));
    const h = Math.max(1, Math.round(physicalHeight));
    this.store.ensureBackbufferDepth(this.device, w, h);
  }
  public createMesh(desc: GpuMeshDesc): MeshHandle {
    return this.store.createMesh(this.requireDevice(), desc);
  }
  public updateMeshVertices(
    handle: MeshHandle,
    primitiveIndex: number,
    vertexData: Float32Array,
  ): boolean {
    return (
      !!this.device &&
      !this._contextLost &&
      this.store.updateMeshVertices(this.device, handle, primitiveIndex, vertexData)
    );
  }
  public destroyMesh(handle: MeshHandle): void {
    if (!this._contextLost) this.store.destroyMesh(handle);
  }
  public createTexture(desc: TextureDesc): TextureHandle {
    return this.store.createTexture(this.requireDevice(), desc);
  }
  public updateTexture(handle: TextureHandle, data: Uint8Array): void {
    if (this.device && !this._contextLost) this.store.updateTexture(this.device, handle, data);
  }
  public destroyTexture(handle: TextureHandle): void {
    if (!this._contextLost) this.store.destroyTexture(handle);
  }
  public createCubemap(desc: CubemapDesc): CubemapHandle {
    return this.store.createCubemap(this.requireDevice(), desc);
  }
  public destroyCubemap(handle: CubemapHandle): void {
    if (!this._contextLost) this.store.destroyCubemap(handle);
  }
  public createTexture3D(d: Texture3DDesc): Texture3DHandle {
    return this.store.createTexture3D(this.requireDevice(), d);
  }
  public updateTexture3D(h: Texture3DHandle, data: Uint8Array): void {
    if (this.device && !this._contextLost) this.store.updateTexture3D(this.device, h, data);
  }
  public destroyTexture3D(h: Texture3DHandle): void {
    if (!this._contextLost) this.store.destroyTexture3D(h);
  }
  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    return this.store.createFramebuffer(this.requireDevice(), desc);
  }
  public copyFramebuffer(...args: Parameters<IRenderBackend['copyFramebuffer']>): void {
    if (!this._contextLost && this.subs?.frame.copy(...args)) this.submittedFramebufferCopies++;
  }
  public destroyFramebuffer(handle: FramebufferHandle): void {
    if (!this._contextLost) this.store.destroyFramebuffer(handle);
  }
  public createShadowMap(id: string, resolution: number): ShadowMapHandle {
    return this.store.createShadowMap(this.requireDevice(), id, resolution);
  }
  public destroyShadowMap(handle: ShadowMapHandle): void {
    if (!this._contextLost) this.store.destroyShadowMap(handle);
  }

  public beginShadowPass(shadowMap: ShadowMapHandle, viewportRect?: ShadowViewportRect): void {
    this.subs?.shadows.begin(shadowMap, viewportRect);
  }
  public drawShadowCaster(command: DrawShadowCasterCommand): void {
    if (this.subs?.shadows.draw(command)) this.submittedShadowCalls++;
  }
  public endShadowPass(): void {
    this.subs?.shadows.end();
  }

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    if (!this.device || this._contextLost || !this.subs) return;
    this.resize(viewport.physicalWidth, viewport.physicalHeight);
    const fbo = this.boundFramebufferId
      ? this.store.framebuffers.get(this.boundFramebufferId)
      : null;
    const colorTex = fbo ? fbo.colorTexture : (this.context?.getCurrentTexture() ?? null);
    const depthTex = fbo ? fbo.depthTexture : this.store.getBackbufferDepth();
    if (!colorTex) return;
    selectWebGpuTarget({ ...this.subs, strands: this.strands }, this.store, this.format, fbo, true);
    this.subs.frame.begin(
      colorTex,
      depthTex,
      viewport.physicalWidth,
      viewport.physicalHeight,
      clear,
      fbo,
    );
  }
  public bindFramebuffer(target: FramebufferHandle | null): void {
    const nextId = target ? target.id : null;
    if (nextId !== this.boundFramebufferId && this.subs) {
      this.subs.frame.bind(target);
      selectWebGpuTarget(
        { ...this.subs, strands: this.strands },
        this.store,
        this.format,
        target ? this.store.framebuffers.get(target.id) : null,
        false,
      );
      this.renderTargetSwitches++;
    }
    this.boundFramebufferId = nextId;
  }
  public clearTarget(clear: ClearOptions): void {
    this.subs?.frame.clear(clear);
  }
  public setPipelineState(state: RenderPipelineState): void {
    if (this.subs) this.subs.meshPass.state = state;
  }

  public drawMeshPrimitive(command: DrawPrimitiveCommand): void {
    if (this.activePass && !this._contextLost && this.subs?.meshPass.draw(this.activePass, command))
      this.submittedDrawCalls++;
  }
  public drawInstancedGrass(command: DrawInstancedGrassCommand): void {
    if (
      !this._contextLost &&
      this.activePass &&
      this.subs?.meshPass.drawGrass(this.activePass, command)
    )
      this.submittedInstancedCalls++;
  }
  public drawSurfaceStrands(command: DrawSurfaceStrandsCommand): void {
    if (this._contextLost || !this.activePass || !this.device) return;
    this.strands = ensureWebGpuSurfaceStrands(
      this.strands,
      this.device,
      this.store,
      this.boundFramebufferId,
      this.format,
    );
    if (this.strands.draw(this.activePass, command)) this.submittedInstancedCalls++;
  }
  public drawInstancedMesh(command: DrawInstancedMeshCommand): void {
    if (this.activePass && this.subs?.meshPass.draw(this.activePass, command))
      this.submittedInstancedCalls++;
  }
  public drawInstancedShadowCasters(command: DrawInstancedShadowCommand): void {
    if (this.subs?.shadows.draw(command)) this.submittedShadowCalls++;
  }
  public drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void {
    if (
      this.activePass &&
      !this._contextLost &&
      command.batch.instanceCount > 0 &&
      this.subs?.particles.draw(this.activePass, command)
    )
      this.submittedInstancedCalls++;
  }
  public drawRibbons(command: DrawRibbonsCommand): void {
    if (
      this.activePass &&
      !this._contextLost &&
      this.subs?.particles.draw(this.activePass, command)
    )
      this.submittedDrawCalls++;
  }

  public drawDebugLines(command: DrawDebugLinesCommand): void {
    if (this.device && this.activePass && !this._contextLost && command.batch.vertexCount >= 2) {
      if (this.subs?.lines.draw(this.activePass, command))
        this.submittedDebugLineVertices += command.batch.vertexCount;
    }
  }
  public drawDecals(command: DrawDecalsCommand): void {
    if (this._contextLost || this.boundFramebufferId === command.sceneDepthCopy.id) return;
    if (this.activePass && this.subs)
      this.submittedDecalCalls += this.subs.meshPass.drawDecals(this.activePass, command);
  }
  public renderSky(command: DrawSkyCommand): void {
    if (this.activePass && !this._contextLost) this.subs?.sky.draw(this.activePass, command);
  }

  public renderPostProcess(...args: Parameters<IRenderBackend['renderPostProcess']>): void {
    if (!this.device || this._contextLost || !this.context || !this.subs) return;
    const res = executeWebGpuPostProcess(
      this.post,
      this.device,
      this.context,
      this.format,
      this.store,
      this.subs,
      this.postSceneHook,
      args,
    );
    this.post = res.post;
    this.renderTargetSwitches += res.switches;
    if (res.hooked) this.submittedInstancedCalls++;
  }

  public prewarmPipelines(plan: BackendPrewarmPlan): Promise<PrewarmResult> {
    const dev = this.device;
    const s = this.subs;
    return runWebGpuPrewarm(
      {
        device: dev,
        format: this.format,
        store: this.store,
        meshPass: s?.meshPass ?? null,
        shadows: s?.shadows ?? null,
        particles: s?.particles ?? null,
        sky: s?.sky ?? null,
        lines: s?.lines ?? null,
        frame: s?.frame ?? null,
        ensurePostPass: () =>
          (this.post ??= new PostPass(
            this.requireDevice(),
            this.format,
            this.store,
            s?.timer ?? null,
          )),
        isStale: () => this.disposed || this._contextLost || this.device !== dev,
      },
      plan,
    );
  }
  public beginPassTimer(name: string) {
    if (!this.subs?.timer?.sampling) return;
    this.subs.frame.split();
    this.subs.timer.name = name;
  }
  public endPassTimer(name: string) {
    if (!this.subs?.timer?.sampling || this.subs.timer.name !== name) return;
    this.subs.frame.split();
    this.subs.timer.name = 'clear';
  }
  public getGpuPassTimings(): ReadonlyMap<string, number> | null {
    return this.subs?.timer?.timings ?? null;
  }
  public getLastGpuFrameTimeMs() {
    return this.subs?.timer?.frameMs ?? null;
  }
  public captureFrame(options?: FrameCaptureOptions): Promise<FrameCaptureResult | null> {
    if (this.disposed || this._contextLost || !this.device) return Promise.resolve(null);
    this.finishMainPass();
    return captureWebGpuFrame(this.device, this.context, this.store, this.format, options);
  }
  public endFrame(): void {
    this.finishMainPass();
    this.renderTargetSwitches = 0;
  }
  private finishMainPass() {
    const s = this.subs;
    if (s) submitWebGpuFrame(s.frame, s.frameEncoder, s.timer, s.streams, s.shadows, s.meshPass);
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
  public simulateDeviceLost(): void {
    if (this._contextLost) return;
    this._contextLost = true;
    this.store.disposeAll();
    this.resetInternalState();
    for (const fn of this.lostListeners) fn();
  }
  public restoreWithDevice(nextDevice: GpuDeviceLike): void {
    if (!this._contextLost || this.disposed) return;
    this.device = nextDevice;
    this._contextLost = false;
    try {
      this.prepareDevice(nextDevice);
      for (const fn of this.restoredListeners) fn();
    } catch (error) {
      this.simulateDeviceLost();
      throw error;
    }
  }
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this._contextLost) this.store.disposeAll();
    this.resetInternalState();
    this.lostListeners.clear();
    this.restoredListeners.clear();
    this.postSceneHook = null;
    this.device = null;
  }
  private resetInternalState(): void {
    disposeBackendBundle(this.subs, this.post, this.strands);
    this.subs = this.post = this.strands = this.boundFramebufferId = null;
  }

  public setPostSceneRenderHook(hook: WebGpuPostSceneHook | null): void {
    this.postSceneHook = hook;
  }
  public getDevice(): GpuDeviceLike | null {
    return this._contextLost ? null : this.device;
  }
  private requireDevice(): GpuDeviceLike {
    if (this.device && !this._contextLost) return this.device;
    throw new EngineError('WebGPU device is unavailable or lost.', {
      code: 'RESOURCE_DISPOSED',
      moduleName: 'renderer-webgpu',
    });
  }
}
