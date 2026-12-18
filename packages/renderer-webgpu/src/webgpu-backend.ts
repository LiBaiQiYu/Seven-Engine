import { PassTimer } from './pass-timer';
import { type CapabilityRegistry, EngineError, type ViewportMetrics } from '@ure/core';
import type {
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
  DrawSkyCommand,
  FramebufferCopyOptions,
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  IRenderBackend,
  MeshHandle,
  PostProcessConfig,
  PostProcessDistortionInput,
  PostProcessSsrInput,
  PostProcessTaaInput,
  PostProcessUnderwaterInput,
  PostProcessVolumetricInput,
  RenderPipelineState,
  ShadowMapHandle,
  ShadowViewportRect,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core';
import {
  type GpuCanvasContextLike,
  GPU_TEXTURE_USAGE,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
} from './gpu-types';
import { MainFrame } from './main-frame';
import { BillboardPass } from './billboard-pass';
import { VertexStreams } from './vertex-streams';
import { PostPass } from './post-pass';
import { SkyPass } from './sky-pass';
import { ShadowPass } from './shadow-pass';
import { MeshPass } from './mesh-pass';
import { DebugLines } from './debug-lines';
import { WebGpuResourceStore, type WebGpuFramebufferRecord } from './webgpu-resources';
import { WGSL_DEBUG_LINE_SHADER, WGSL_PBR_SHADER, WGSL_SHADOW_DEPTH_SHADER } from './wgsl-shaders';

export interface WebGPUBackendOptions {
  readonly device: GpuDeviceLike;
  readonly context?: GpuCanvasContextLike | undefined;
  readonly presentationFormat?: string | undefined;
}

/**
 * WebGPU graphics backend prototype implementing `IRenderBackend` (URE-TD-001 §20.1, ADR-0011).
 * Proves zero-edit backend interchangeability with `@ure/renderer-webgl2` via `RENDER_BACKEND_TOKEN`.
 */
export class WebGPUBackend implements IRenderBackend {
  public readonly backendId = 'webgpu';
  public readonly clipDepth = 'zero-to-one' as const;

  private capabilities?: CapabilityRegistry;
  private device: GpuDeviceLike | null;
  private readonly context: GpuCanvasContextLike | null;
  private readonly format: string;
  private readonly store = new WebGpuResourceStore();
  private readonly shaderModules: GpuShaderModuleLike[] = [];
  private post: PostPass | null = null;
  private sky: SkyPass | null = null;
  private lines: DebugLines | null = null;
  private streams: VertexStreams | null = null;
  private shadows: ShadowPass | null = null;
  private meshPass: MeshPass | null = null;

  private timer: PassTimer | null = null;
  private frame: MainFrame | null = null;
  private particles: BillboardPass | null = null;
  private get activePass(): GpuRenderPassEncoderLike | null {
    return this.frame?.pass ?? null;
  }
  private boundFramebufferId: string | null = null;

  private readonly lostListeners = new Set<() => void>();
  private readonly restoredListeners = new Set<() => void>();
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
    this.context?.configure({
      device,
      format: this.format,
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      alphaMode: 'opaque',
    });
    this.timer = PassTimer.create(device);
    this.capabilities?.registerBackend(this.backendId, {
      instancing: true,
      gpuTiming: this.timer !== null,
      maxTextureSize: device.limits.maxTextureDimension2D ?? 8192,
      maxColorAttachments: device.limits.maxColorAttachments ?? 8,
      maxVertexAttribs: device.limits.maxVertexAttributes ?? 16,
      shadingLanguage: 'wgsl',
      clipDepth: this.clipDepth,
    });
    this.frame = new MainFrame(device, this.context, this.store, this.timer);
    this.particles = new BillboardPass(device, this.store, this.frame);
    this.shaderModules.length = 0;
    const shader = device.createShaderModule({
      label: 'ure.wgsl.debug-lines',
      code: WGSL_DEBUG_LINE_SHADER,
    });
    this.sky = new SkyPass(device);
    this.lines = new DebugLines(device, shader);
    const meshShader = device.createShaderModule({ label: 'ure.wgsl.pbr', code: WGSL_PBR_SHADER });
    this.streams = new VertexStreams(device);
    this.meshPass = new MeshPass(device, meshShader, this.store, this.streams);
    const shadow = device.createShaderModule({
      label: 'ure.wgsl.shadow',
      code: WGSL_SHADOW_DEPTH_SHADER,
    });
    this.shadows = new ShadowPass(device, shadow, this.store, this.streams, this.timer);
    this.shaderModules.push(meshShader, shadow, shader);
    if (device.lost) {
      void device.lost.then(() => {
        if (!this.disposed && device === this.device) this.simulateDeviceLost();
      });
    }
  }

  public resize(physicalWidth: number, physicalHeight: number): void {
    if (!this.device || this._contextLost) return;
    this.store.ensureBackbufferDepth(
      this.device,
      Math.max(1, Math.round(physicalWidth)),
      Math.max(1, Math.round(physicalHeight)),
    );
  }

  public createMesh(desc: GpuMeshDesc): MeshHandle {
    return this.store.createMesh(this.requireDevice(), desc);
  }
  public updateMeshVertices(
    handle: MeshHandle,
    primitiveIndex: number,
    vertexData: Float32Array,
  ): boolean {
    if (!this.device || this._contextLost) return false;
    return this.store.updateMeshVertices(this.device, handle, primitiveIndex, vertexData);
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
  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    return this.store.createFramebuffer(this.requireDevice(), desc);
  }
  public copyFramebuffer(
    src: FramebufferHandle | null,
    dst: FramebufferHandle,
    opt?: FramebufferCopyOptions,
  ): void {
    if (!this._contextLost && this.frame?.copy(src, dst, opt)) {
      this.submittedFramebufferCopies++;
    }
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
    this.shadows?.begin(shadowMap, viewportRect);
  }
  public drawShadowCaster(command: DrawShadowCasterCommand): void {
    if (this.shadows?.draw(command)) this.submittedShadowCalls++;
  }
  public endShadowPass(): void {
    this.shadows?.end();
  }

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    if (!this.device || this._contextLost) return;
    this.resize(viewport.physicalWidth, viewport.physicalHeight);
    const fbo = this.boundFramebufferId
      ? this.store.framebuffers.get(this.boundFramebufferId)
      : null;
    const colorTex = fbo ? fbo.colorTexture : (this.context?.getCurrentTexture() ?? null);
    const depthTex = fbo ? fbo.depthTexture : this.store.getBackbufferDepth();
    if (!colorTex) return;
    this.selectTarget(fbo, true);
    this.frame?.begin(
      colorTex,
      depthTex,
      viewport.physicalWidth,
      viewport.physicalHeight,
      clear,
      fbo?.surfaceView ?? null,
    );
  }
  private selectTarget(target: WebGpuFramebufferRecord | null | undefined, reset: boolean) {
    const format = target ? 'rgba16float' : this.format;
    const depth = target ? !!target.depthView : !!this.store.getBackbufferDepth();
    const mrt = !!target?.surfaceView;
    this.meshPass?.setTarget(format, depth, mrt, reset);
    this.sky?.begin(format, depth, mrt);
    this.lines?.begin(format, depth, mrt, reset);
    this.particles?.begin(format, depth, mrt, reset);
  }
  public bindFramebuffer(target: FramebufferHandle | null): void {
    const nextId = target ? target.id : null;
    if (nextId !== this.boundFramebufferId) {
      this.frame?.bind(target);
      const attachment = target ? this.store.framebuffers.get(target.id) : null;
      this.selectTarget(attachment, false);
      this.renderTargetSwitches++;
    }
    this.boundFramebufferId = nextId;
  }
  public clearTarget(clear: ClearOptions): void {
    this.frame?.clear(clear);
  }
  public setPipelineState(state: RenderPipelineState): void {
    if (this.meshPass) this.meshPass.state = state;
  }

  public drawMeshPrimitive(command: DrawPrimitiveCommand): void {
    if (this.activePass && !this._contextLost && this.meshPass?.draw(this.activePass, command))
      this.submittedDrawCalls++;
  }
  public drawInstancedGrass(command: DrawInstancedGrassCommand): void {
    if (!this._contextLost && this.activePass && this.meshPass?.drawGrass(this.activePass, command))
      this.submittedInstancedCalls++;
  }
  public drawInstancedMesh(command: DrawInstancedMeshCommand): void {
    if (this.activePass && this.meshPass?.draw(this.activePass, command))
      this.submittedInstancedCalls++;
  }
  public drawInstancedShadowCasters(command: DrawInstancedShadowCommand): void {
    if (this.shadows?.draw(command)) this.submittedShadowCalls++;
  }
  public drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void {
    if (
      this.activePass &&
      !this._contextLost &&
      command.batch.instanceCount > 0 &&
      this.particles?.draw(this.activePass, command)
    )
      this.submittedInstancedCalls++;
  }
  public drawRibbons(command: DrawRibbonsCommand): void {
    if (this.activePass && !this._contextLost && this.particles?.draw(this.activePass, command))
      this.submittedDrawCalls++;
  }

  public drawDebugLines(command: DrawDebugLinesCommand): void {
    if (this.device && this.activePass && !this._contextLost && command.batch.vertexCount >= 2) {
      if (this.lines?.draw(this.activePass, command))
        this.submittedDebugLineVertices += command.batch.vertexCount;
    }
  }
  public drawDecals(command: DrawDecalsCommand): void {
    if (this._contextLost || this.boundFramebufferId === command.sceneDepthCopy.id) return;
    if (this.activePass && this.meshPass)
      this.submittedDecalCalls += this.meshPass.drawDecals(this.activePass, command);
  }
  public renderSky(command: DrawSkyCommand): void {
    if (this.activePass && !this._contextLost) this.sky?.draw(this.activePass, command);
  }

  public renderPostProcess(
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: PostProcessConfig,
    distortion?: PostProcessDistortionInput | null,
    underwater?: PostProcessUnderwaterInput | null,
    ssr?: PostProcessSsrInput | null,
    volumetric?: PostProcessVolumetricInput | null,
    taa?: PostProcessTaaInput | null,
  ): void {
    if (!this.device || this._contextLost || !this.context) return;
    this.finishMainPass();
    const source = this.store.framebuffers.get(sourceTarget.id);
    if (!source) return;
    this.post ??= new PostPass(this.device, this.format, this.store, this.timer);
    this.renderTargetSwitches += this.post.draw(
      source.colorTexture,
      this.context.getCurrentTexture().createView(),
      viewport.physicalWidth,
      viewport.physicalHeight,
      config,
      distortion,
      underwater,
      source.depthView,
      source.surfaceTexture,
      ssr,
      volumetric,
      taa,
    );
  }

  public beginPassTimer(name: string) {
    if (!this.timer?.sampling) return;
    this.frame?.split();
    this.timer.name = name;
  }
  public endPassTimer(name: string) {
    if (!this.timer?.sampling || this.timer.name !== name) return;
    this.frame?.split();
    this.timer.name = 'clear';
  }
  public getGpuPassTimings(): ReadonlyMap<string, number> | null {
    return this.timer?.timings ?? null;
  }
  public getLastGpuFrameTimeMs() {
    return this.timer?.frameMs ?? null;
  }
  public endFrame(): void {
    this.finishMainPass();
    this.timer?.finish();
    this.renderTargetSwitches = 0;
  }
  private finishMainPass() {
    if (this.frame?.finish()) this.streams?.endFrame();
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
    this.device = null;
  }

  private resetInternalState(): void {
    for (const part of [
      this.timer,
      this.post,
      this.sky,
      this.lines,
      this.streams,
      this.shadows,
      this.meshPass,
      this.particles,
    ]) {
      part?.dispose();
    }
    this.timer =
      this.post =
      this.sky =
      this.lines =
      this.streams =
      this.shadows =
      this.meshPass =
      this.particles =
      this.frame =
        null;
    this.shaderModules.length = 0;
    this.boundFramebufferId = null;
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
