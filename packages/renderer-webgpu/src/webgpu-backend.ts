import { type CapabilityRegistry, EngineError, type ViewportMetrics } from '@ure/core';
import type {
  ClearOptions,
  DrawDebugLinesCommand,
  DrawDecalsCommand,
  DrawInstancedBillboardsCommand,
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
  GPU_BUFFER_USAGE,
  type GpuBufferLike,
  type GpuCanvasContextLike,
  type GpuCommandEncoderLike,
  type GpuDeviceLike,
  type GpuRenderPassEncoderLike,
  type GpuShaderModuleLike,
} from './gpu-types';
import { WebGpuResourceStore } from './webgpu-resources';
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

  private device: GpuDeviceLike | null;
  private readonly context: GpuCanvasContextLike | null;
  private readonly format: string;
  private readonly store = new WebGpuResourceStore();
  private readonly shaderModules: GpuShaderModuleLike[] = [];
  private frameUniformBuffer: GpuBufferLike | null = null;

  private activeEncoder: GpuCommandEncoderLike | null = null;
  private activePass: GpuRenderPassEncoderLike | null = null;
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
    const device = this.requireDevice();
    this.context?.configure({ device, format: this.format, alphaMode: 'opaque' });

    capabilities.registerBackend(this.backendId, {
      instancing: true,
      maxTextureSize: device.limits.maxTextureDimension2D ?? 8192,
      maxColorAttachments: device.limits.maxColorAttachments ?? 8,
      maxVertexAttribs: device.limits.maxVertexBuffers ?? 8,
      shadingLanguage: 'wgsl',
      clipDepth: this.clipDepth,
    });

    this.shaderModules.length = 0;
    this.shaderModules.push(
      device.createShaderModule({ label: 'ure.wgsl.pbr', code: WGSL_PBR_SHADER }),
      device.createShaderModule({ label: 'ure.wgsl.shadow', code: WGSL_SHADOW_DEPTH_SHADER }),
      device.createShaderModule({ label: 'ure.wgsl.debug-lines', code: WGSL_DEBUG_LINE_SHADER }),
    );
    this.frameUniformBuffer = device.createBuffer({
      label: 'ure.frame-uniforms',
      size: 256,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });

    if (device.lost) {
      void device.lost.then(() => {
        if (!this.disposed) this.simulateDeviceLost();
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
  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    return this.store.createFramebuffer(this.requireDevice(), desc);
  }
  public copyFramebuffer(
    src: FramebufferHandle | null,
    dst: FramebufferHandle,
    opt?: FramebufferCopyOptions,
  ): void {
    if (!this._contextLost && this.store.copyFramebuffer(src, dst, opt)) {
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
    if (!this.device || this._contextLost) return;
    const tex = this.store.shadowMaps.get(shadowMap.id);
    if (!tex) return;
    this.activeEncoder = this.device.createCommandEncoder({ label: 'ure.shadow-pass' });
    this.activePass = this.activeEncoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: tex.createView(),
        depthClearValue: 1,
        depthLoadOp: viewportRect?.clear === false ? 'load' : 'clear',
        depthStoreOp: 'store',
      },
    });
    if (viewportRect) {
      this.activePass.setViewport?.(
        viewportRect.x,
        viewportRect.y,
        viewportRect.width,
        viewportRect.height,
        0,
        1,
      );
    }
  }

  public drawShadowCaster(command: DrawShadowCasterCommand): void {
    if (!this.activePass || this._contextLost) return;
    if (this.store.drawPrimitive(this.activePass, command.mesh.id, command.primitiveIndex)) {
      this.submittedShadowCalls++;
    }
  }

  public endShadowPass(): void {
    if (!this.device || !this.activeEncoder || !this.activePass) return;
    this.activePass.end();
    this.device.queue.submit([this.activeEncoder.finish()]);
    this.activePass = null;
    this.activeEncoder = null;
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

    this.activeEncoder = this.device.createCommandEncoder({ label: 'ure.main-frame' });
    const c = clear.color ?? { r: 0, g: 0, b: 0, a: 1 };
    this.activePass = this.activeEncoder.beginRenderPass({
      colorAttachments: [
        {
          view: colorTex.createView(),
          clearValue: { r: c.r, g: c.g, b: c.b, a: c.a },
          loadOp: clear.clearColor ? 'clear' : 'load',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: depthTex
        ? {
            view: depthTex.createView(),
            depthClearValue: clear.depth ?? 1,
            depthLoadOp: clear.clearDepth ? 'clear' : 'load',
            depthStoreOp: 'store',
          }
        : undefined,
    });
    this.activePass.setViewport?.(0, 0, viewport.physicalWidth, viewport.physicalHeight, 0, 1);
  }

  public bindFramebuffer(target: FramebufferHandle | null): void {
    const nextId = target ? target.id : null;
    if (nextId !== this.boundFramebufferId) {
      this.renderTargetSwitches++;
    }
    this.boundFramebufferId = nextId;
  }
  public clearTarget(_clear: ClearOptions): void {}
  public setPipelineState(_state: RenderPipelineState): void {}

  public drawMeshPrimitive(command: DrawPrimitiveCommand): void {
    if (!this.activePass || this._contextLost) return;
    if (this.store.drawPrimitive(this.activePass, command.mesh.id, command.primitiveIndex)) {
      this.submittedDrawCalls++;
    }
  }

  public drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void {
    if (!this.activePass || this._contextLost || command.batch.instanceCount <= 0) return;
    this.activePass.draw(6, command.batch.instanceCount);
    this.submittedInstancedCalls++;
  }

  public drawDebugLines(command: DrawDebugLinesCommand): void {
    if (!this.device || !this.activePass || this._contextLost || command.batch.vertexCount < 2) {
      return;
    }
    this.store.drawDebugLines(
      this.device,
      this.activePass,
      command.batch.vertices,
      command.batch.vertexCount,
    );
    this.submittedDebugLineVertices += command.batch.vertexCount;
  }

  public drawDecals(command: DrawDecalsCommand): void {
    if (!this.activePass || this._contextLost || command.decals.length === 0) return;
    for (let i = 0; i < command.decals.length; i++) {
      this.activePass.draw(36, 1);
      this.submittedDecalCalls++;
    }
  }

  public renderSky(_command: DrawSkyCommand): void {
    if (!this.activePass || this._contextLost) return;
    this.activePass.draw(3, 1);
  }

  public renderPostProcess(
    _sourceTarget: FramebufferHandle,
    _viewport: ViewportMetrics,
    _config: PostProcessConfig,
    _distortion?: PostProcessDistortionInput | null,
    _underwater?: PostProcessUnderwaterInput | null,
    _ssr?: PostProcessSsrInput | null,
    _volumetric?: PostProcessVolumetricInput | null,
    _taa?: PostProcessTaaInput | null,
  ): void {
    if (!this.device || this._contextLost || !this.context) return;
    this.endFrame();
    const enc = this.device.createCommandEncoder({ label: 'ure.postprocess' });
    const pass = enc.beginRenderPass({
      colorAttachments: [
        { view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' },
      ],
    });
    pass.draw(3, 1);
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  public endFrame(): void {
    this.renderTargetSwitches = 0;
    if (!this.device || !this.activeEncoder || !this.activePass) return;
    this.activePass.end();
    this.device.queue.submit([this.activeEncoder.finish()]);
    this.activePass = null;
    this.activeEncoder = null;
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
    this.resetInternalState();
    for (const fn of this.lostListeners) fn();
  }

  public restoreWithDevice(nextDevice: GpuDeviceLike): void {
    if (!this._contextLost || this.disposed) return;
    this.device = nextDevice;
    this._contextLost = false;
    this.context?.configure({ device: nextDevice, format: this.format, alphaMode: 'opaque' });
    this.frameUniformBuffer = nextDevice.createBuffer({
      label: 'ure.frame-uniforms',
      size: 256,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    for (const fn of this.restoredListeners) fn();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this._contextLost) {
      this.store.disposeAll();
      this.frameUniformBuffer?.destroy();
    }
    this.resetInternalState();
    this.lostListeners.clear();
    this.restoredListeners.clear();
    this.device = null;
  }

  private resetInternalState(): void {
    this.store.clearTables();
    this.frameUniformBuffer = null;
    this.activePass = null;
    this.activeEncoder = null;
  }

  private requireDevice(): GpuDeviceLike {
    if (!this.device || this._contextLost) {
      throw new EngineError('WebGPU device is unavailable or lost.', {
        code: 'RESOURCE_DISPOSED',
        moduleName: 'renderer-webgpu',
      });
    }
    return this.device;
  }
}
