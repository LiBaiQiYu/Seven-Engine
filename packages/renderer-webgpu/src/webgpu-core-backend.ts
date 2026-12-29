import { type CapabilityRegistry, EngineError, type ViewportMetrics } from '@ure/core';
import type {
  ClearOptions,
  CubemapDesc,
  CubemapHandle,
  FramebufferDesc,
  FramebufferHandle,
  GpuMeshDesc,
  MeshHandle,
  RenderPipelineState,
  ShadowMapHandle,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core/contract';
import type {
  CoreDrawPrimitiveCommand,
  CoreDrawShadowCommand,
  CorePostProcessConfig,
  ICoreRenderBackend,
} from '@ure/renderer-core/session';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuCanvasContextLike,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
} from './gpu-types';
import {
  CORE_UNIFORM_FLOATS,
  type CoreGpuFallbackResources,
  SHADOW_UNIFORM_FLOATS,
  WebGpuCorePipelineCache,
  createCoreGpuFallbacks,
} from './webgpu-core-pipelines';
import { drawCoreWebGpuPost, drawCoreWebGpuPrimitive } from './webgpu-core-draw';
import { WebGpuResourceStore } from './webgpu-resources';

export interface WebGPUCoreBackendOptions {
  readonly device: GpuDeviceLike;
  readonly context?: GpuCanvasContextLike | undefined;
  readonly presentationFormat?: string | undefined;
}

/**
 * Lightweight WebGPU backend implementing `ICoreRenderBackend` with lazy 1-3 WGSL module
 * compilation and zero optional terrain/water/sky/VFX shader dependencies (ADR-0091).
 */
export class WebGPUCoreBackend implements ICoreRenderBackend {
  public readonly backendId = 'webgpu';
  public readonly clipDepth = 'zero-to-one' as const;

  private capabilities?: CapabilityRegistry;
  private device: GpuDeviceLike | null;
  private readonly context: GpuCanvasContextLike | null;
  private readonly format: string;
  private readonly store = new WebGpuResourceStore();
  private readonly pipelines = new WebGpuCorePipelineCache();
  private fallbacks: CoreGpuFallbackResources | null = null;

  private encoder: GpuCommandEncoderLike | null = null;
  private pass: GpuRenderPassEncoderLike | null = null;
  private boundTargetId: string | null = null;
  private activeState: RenderPipelineState = {
    cullMode: 'back',
    depthTest: true,
    depthWrite: true,
    depthCompare: 'less',
    blend: false,
    blendMode: 'alpha',
  };

  private readonly uniformData = new Float32Array(CORE_UNIFORM_FLOATS);
  private readonly shadowData = new Float32Array(SHADOW_UNIFORM_FLOATS);
  private readonly postData = new Float32Array(4);
  private readonly drawUniformPool: GpuBufferLike[] = [];
  private readonly shadowUniformPool: GpuBufferLike[] = [];
  private postUniformBuf: GpuBufferLike | null = null;
  private drawUniformCursor = 0;
  private shadowUniformCursor = 0;

  private readonly lostListeners = new Set<() => void>();
  private readonly restoredListeners = new Set<() => void>();
  private _contextLost = false;
  private disposed = false;

  public constructor(options: WebGPUCoreBackendOptions) {
    this.device = options.device;
    this.context = options.context ?? null;
    this.format = options.presentationFormat ?? 'bgra8unorm';
  }

  public get isContextLost(): boolean {
    return this._contextLost;
  }
  public getCompiledProgramCount(): number {
    return this.pipelines.compiledModuleCount;
  }
  public initialize(capabilities: CapabilityRegistry): void {
    this.capabilities = capabilities;
    this.prepareDevice(this.requireDevice());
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
    if (!this.device || this._contextLost) return;
    this.store.updateTexture(this.device, handle, data);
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
  public destroyFramebuffer(handle: FramebufferHandle): void {
    if (!this._contextLost) this.store.destroyFramebuffer(handle);
  }
  public createShadowMap(id: string, resolution: number): ShadowMapHandle {
    return this.store.createShadowMap(this.requireDevice(), id, resolution);
  }
  public destroyShadowMap(handle: ShadowMapHandle): void {
    if (!this._contextLost) this.store.destroyShadowMap(handle);
  }

  public beginShadowPass(shadowMap: ShadowMapHandle): void {
    if (!this.device || this._contextLost) return;
    const rec = this.store.shadowMaps.get(shadowMap.id);
    if (!rec) return;
    this.shadowUniformCursor = 0;
    this.encoder ??= this.device.createCommandEncoder();
    this.pass = this.encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: rec.view,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
  }

  public drawShadowCaster(cmd: CoreDrawShadowCommand): void {
    if (!this.device || !this.pass || this._contextLost) return;
    const prim = this.store.meshes.get(cmd.mesh.id)?.primitives[cmd.primitiveIndex];
    if (!prim?.layout) return;
    const pipeline = this.pipelines.getShadow(this.device, prim.layout);
    this.shadowData.set(cmd.lightViewProjection.elements, 0);
    this.shadowData.set(cmd.modelMatrix.elements, 16);
    const uBuf = this.nextUniformBuffer(
      this.shadowUniformPool,
      this.shadowUniformCursor++,
      SHADOW_UNIFORM_FLOATS * 4,
    );
    this.device.queue.writeBuffer(uBuf, 0, this.shadowData);
    const bg = this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uBuf } }],
    });
    this.pass.setPipeline(pipeline);
    this.pass.setBindGroup(0, bg);
    this.store.drawPrimitive(this.pass, cmd.mesh.id, cmd.primitiveIndex);
  }

  public endShadowPass(): void {
    this.pass?.end();
    this.pass = null;
  }

  public bindFramebuffer(target: FramebufferHandle | null): void {
    this.boundTargetId = target?.id ?? null;
  }

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    if (!this.device || this._contextLost) return;
    this.drawUniformCursor = 0;
    this.encoder ??= this.device.createCommandEncoder();
    const fb = this.boundTargetId ? this.store.framebuffers.get(this.boundTargetId) : undefined;
    const colorView = fb
      ? (fb.msaaColorView ?? fb.colorView)
      : this.context?.getCurrentTexture().createView();
    if (!colorView) return;
    const resolveTarget = fb?.msaaColorView ? fb.colorView : undefined;
    const depthView = fb
      ? (fb.msaaDepthView ?? fb.depthView)
      : this.store
          .ensureBackbufferDepth(this.device, viewport.physicalWidth, viewport.physicalHeight)
          .createView();
    const c = clear.color ?? { r: 0, g: 0, b: 0, a: 1 };
    this.pass = this.encoder.beginRenderPass({
      colorAttachments: [
        {
          view: colorView,
          ...(resolveTarget ? { resolveTarget } : {}),
          clearValue: c,
          loadOp: clear.clearColor ? 'clear' : 'load',
          storeOp: 'store',
        },
      ],
      ...(depthView
        ? {
            depthStencilAttachment: {
              view: depthView,
              depthClearValue: clear.depth ?? 1,
              depthLoadOp: clear.clearDepth ? 'clear' : 'load',
              depthStoreOp: 'store',
            },
          }
        : {}),
    });
  }

  public setPipelineState(state: RenderPipelineState): void {
    this.activeState = state;
  }

  public drawMeshPrimitive(cmd: CoreDrawPrimitiveCommand): void {
    if (!this.device || !this.pass || this._contextLost || !this.fallbacks) return;
    const fbRec = this.boundTargetId ? this.store.framebuffers.get(this.boundTargetId) : undefined;
    const targetFmt = this.boundTargetId ? 'rgba16float' : this.format;
    const uBuf = this.nextUniformBuffer(
      this.drawUniformPool,
      this.drawUniformCursor++,
      CORE_UNIFORM_FLOATS * 4,
    );
    drawCoreWebGpuPrimitive(
      this.device,
      this.pass,
      this.store,
      this.pipelines,
      this.fallbacks,
      cmd,
      targetFmt,
      fbRec?.sampleCount ?? 1,
      this.activeState,
      this.uniformData,
      uBuf,
    );
  }

  public renderPostProcess(
    sourceTarget: FramebufferHandle,
    _viewport: ViewportMetrics,
    config: CorePostProcessConfig,
  ): void {
    if (!this.device || !this.encoder || this._contextLost || !this.fallbacks) return;
    this.pass?.end();
    this.pass = null;
    const src = this.store.framebuffers.get(sourceTarget.id);
    const outView = this.context?.getCurrentTexture().createView();
    if (!src || !outView) return;
    this.postUniformBuf = drawCoreWebGpuPost(
      this.device,
      this.encoder,
      this.pipelines,
      this.fallbacks,
      src,
      outView,
      this.format,
      config,
      this.postData,
      this.postUniformBuf,
    );
  }

  public endFrame(): void {
    this.pass?.end();
    this.pass = null;
    if (this.encoder && this.device && !this._contextLost) {
      this.device.queue.submit([this.encoder.finish()]);
    }
    this.encoder = null;
  }

  public simulateDeviceLost(): void {
    if (this._contextLost || this.disposed) return;
    this._contextLost = true;
    this.clearDeviceState();
    for (const fn of this.lostListeners) fn();
  }

  public restoreWithDevice(device: GpuDeviceLike): void {
    if (this.disposed) return;
    this.device = device;
    this._contextLost = false;
    try {
      this.prepareDevice(device);
      for (const fn of this.restoredListeners) fn();
    } catch (error) {
      this._contextLost = true;
      this.clearDeviceState();
      throw error;
    }
  }

  public onContextLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }
  public onContextRestored(listener: () => void): () => void {
    this.restoredListeners.add(listener);
    return () => this.restoredListeners.delete(listener);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearDeviceState();
    this.lostListeners.clear();
    this.restoredListeners.clear();
    this.device = null;
  }

  private prepareDevice(device: GpuDeviceLike): void {
    this.context?.configure({
      device,
      format: this.format,
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      alphaMode: 'opaque',
    });
    this.capabilities?.registerBackend(this.backendId, {
      profile: 'core',
      maxTextureSize: device.limits.maxTextureDimension2D ?? 8192,
      shadingLanguage: 'wgsl',
      clipDepth: this.clipDepth,
    });
    this.fallbacks = createCoreGpuFallbacks(device);
    if (device.lost) {
      void device.lost.then(() => {
        if (!this.disposed && device === this.device) this.simulateDeviceLost();
      });
    }
  }

  private clearDeviceState(): void {
    this.pass = null;
    this.encoder = null;
    if (this._contextLost) this.store.clearTables();
    else this.store.disposeAll();
    for (const b of this.drawUniformPool) b.destroy();
    for (const b of this.shadowUniformPool) b.destroy();
    this.drawUniformPool.length = 0;
    this.shadowUniformPool.length = 0;
    this.postUniformBuf?.destroy();
    this.postUniformBuf = null;
    this.fallbacks?.colorTex.destroy();
    this.fallbacks?.depthTex.destroy();
    this.fallbacks?.cube.texture.destroy();
    this.fallbacks = null;
    this.pipelines.clear();
  }

  private nextUniformBuffer(pool: GpuBufferLike[], index: number, size: number): GpuBufferLike {
    const existing = pool[index];
    if (existing) return existing;
    const buf = this.requireDevice().createBuffer({
      size,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    pool[index] = buf;
    return buf;
  }

  private requireDevice(): GpuDeviceLike {
    if (this.device) return this.device;
    throw new EngineError('WebGPUCoreBackend has no active GPUDevice.', {
      code: 'LIFECYCLE_INVALID_STATE',
      moduleName: 'renderer-webgpu',
    });
  }
}
