import { type CapabilityRegistry, EngineError, type ViewportMetrics } from '@ure/core';
import { createEmptyPrewarmResult } from '@ure/renderer-core';
import type {
  BackendPrewarmPlan,
  PrewarmResult,
  ClearOptions,
  CubemapDesc,
  CubemapHandle,
  DrawDebugLinesCommand,
  DrawDecalsCommand,
  DrawInstancedBillboardsCommand,
  DrawInstancedGrassCommand,
  DrawInstancedMeshCommand,
  DrawInstancedShadowCommand,
  DrawPrimitiveCommand,
  DrawSurfaceStrandsCommand,
  DrawRibbonsCommand,
  DrawShadowCasterCommand,
  DrawSkyCommand,
  FramebufferCopyOptions,
  FramebufferDesc,
  FramebufferHandle,
  FrameCaptureOptions,
  FrameCaptureResult,
  GpuMeshDesc,
  IRenderBackend,
  MeshHandle,
  RenderPipelineState,
  ShadowMapHandle,
  ShadowViewportRect,
  Texture3DDesc,
  Texture3DHandle,
  TextureDesc,
  TextureHandle,
} from '@ure/renderer-core';
import { executeBeginShadowPass, executeEndShadowPass } from './gl-passes';
import { captureGlFrame } from './gl-capture';
import { runWebGl2Prewarm } from './gl-prewarm';
import { type GlBuiltInResources, createBuiltInResources } from './gl-programs';
import { disposeBuiltInResources } from './gl-programs-dispose';
import { disposeSkinningUbo, invalidateSkinningUbo } from './gl-skinning-ubo';
import { executeSkyPass } from './gl-sky-pass';
import { GlStateAndResources } from './gl-state';
import { GlSubRenderers } from './gl-sub-renderers';
import { UniformUploadScratch } from './gl-uniforms';
import { probeWebGL2Capabilities } from './gl-utils';

export interface WebGL2BackendOptions {
  readonly canvas?: HTMLCanvasElement | undefined;
  readonly gl?: WebGL2RenderingContext | undefined;
  readonly contextAttributes?: WebGLContextAttributes | undefined;
}

/** WebGL2 graphics backend implementing `IRenderBackend` (ADR-0004, ADR-0006). */
export class WebGL2Backend implements IRenderBackend {
  public readonly backendId = 'webgl2';
  public readonly clipDepth = 'minus-one-to-one' as const;

  private readonly canvas: HTMLCanvasElement | null;
  private readonly contextAttributes: WebGLContextAttributes;
  private readonly store = new GlStateAndResources();
  private readonly scratch = new UniformUploadScratch();
  private readonly subs = new GlSubRenderers();
  private gl: WebGL2RenderingContext | null;
  private builtIn: GlBuiltInResources | null = null;
  private hasFloatColorBuffer = false;

  private readonly lostListeners = new Set<() => void>();
  private readonly restoredListeners = new Set<() => void>();

  private _contextLost = false;
  private disposed = false;

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (this._contextLost) return;
    this._contextLost = true;
    this.store.clearTables();
    this.subs.clearOnContextLost();
    invalidateSkinningUbo(this.gl);
    this.builtIn = null;
    for (const listener of this.lostListeners) listener();
  };

  private readonly handleContextRestored = (): void => {
    if (!this._contextLost || this.disposed) return;
    this._contextLost = false;
    const gl = this.requireGl();
    // Re-enable float attachments before listeners rebuild HDR targets and bloom buffers.
    this.hasFloatColorBuffer = probeWebGL2Capabilities(gl)['floatColorBuffer'] === true;
    this.builtIn = createBuiltInResources(gl);
    this.subs.initialize(gl);
    this.store.resetCache();
    for (const listener of this.restoredListeners) listener();
  };

  public constructor(options: WebGL2BackendOptions) {
    this.canvas = options.canvas ?? null;
    this.gl = options.gl ?? null;
    this.contextAttributes = options.contextAttributes ?? {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    };
  }

  public get isContextLost(): boolean {
    return this._contextLost;
  }

  public initialize(capabilities: CapabilityRegistry): void {
    if (!this.gl) {
      if (!this.canvas) {
        throw new EngineError(
          'WebGL2Backend requires either a canvas or an existing WebGL2 context.',
          { code: 'MODULE_INITIALIZATION_FAILED', moduleName: 'renderer-webgl2' },
        );
      }
      const ctx = this.canvas.getContext('webgl2', this.contextAttributes);
      if (!ctx) {
        throw new EngineError(
          'WebGL2 context creation failed (device/browser may not support WebGL2).',
          { code: 'MODULE_INITIALIZATION_FAILED', moduleName: 'renderer-webgl2' },
        );
      }
      this.gl = ctx;
    }

    if (this.canvas) {
      this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
      this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    }

    const caps = probeWebGL2Capabilities(this.gl);
    this.hasFloatColorBuffer = caps['floatColorBuffer'] === true;
    capabilities.registerBackend(this.backendId, caps);
    this.builtIn = createBuiltInResources(this.gl);
    this.subs.initialize(this.gl);
    this.store.resetCache();
  }

  public resize(physicalWidth: number, physicalHeight: number): void {
    const w = Math.max(1, Math.round(physicalWidth));
    const h = Math.max(1, Math.round(physicalHeight));
    if (this.canvas && (this.canvas.width !== w || this.canvas.height !== h)) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (this.gl && !this._contextLost && this.store.boundFramebufferId === null) {
      this.gl.viewport(0, 0, w, h);
    }
  }

  public createMesh(desc: GpuMeshDesc): MeshHandle {
    return this.store.createMesh(this.requireGl(), desc);
  }
  public updateMeshVertices(
    handle: MeshHandle,
    primitiveIndex: number,
    vertexData: Float32Array,
  ): boolean {
    return this.store.updateMeshVertices(
      this.gl,
      this._contextLost,
      handle,
      primitiveIndex,
      vertexData,
    );
  }
  public destroyMesh(handle: MeshHandle): void {
    this.store.destroyMesh(this.gl, this._contextLost, handle);
  }
  public createTexture(desc: TextureDesc): TextureHandle {
    return this.store.createTexture(this.requireGl(), desc);
  }
  public updateTexture(handle: TextureHandle, data: Uint8Array): void {
    this.store.updateTexture(this.gl, this._contextLost, handle, data);
  }
  public destroyTexture(handle: TextureHandle): void {
    this.store.destroyTexture(this.gl, this._contextLost, handle);
  }
  public createCubemap(desc: CubemapDesc): CubemapHandle {
    return this.store.createCubemap(this.requireGl(), desc);
  }
  public destroyCubemap(handle: CubemapHandle): void {
    this.store.destroyCubemap(this.gl, this._contextLost, handle);
  }
  public createTexture3D(desc: Texture3DDesc): Texture3DHandle {
    return this.store.createTexture3D(this.requireGl(), desc);
  }
  public updateTexture3D(h: Texture3DHandle, data: Uint8Array): void {
    this.store.updateTexture3D(this.gl, this._contextLost, h, data);
  }
  public destroyTexture3D(h: Texture3DHandle): void {
    this.store.destroyTexture3D(this.gl, this._contextLost, h);
  }
  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    return this.store.createFramebuffer(this.requireGl(), desc, this.hasFloatColorBuffer);
  }
  public copyFramebuffer(
    source: FramebufferHandle | null,
    destination: FramebufferHandle,
    options?: FramebufferCopyOptions,
  ): void {
    this.store.copyFramebuffer(this.gl, this._contextLost, source, destination, options);
  }
  public destroyFramebuffer(handle: FramebufferHandle): void {
    this.store.destroyFramebuffer(this.gl, this._contextLost, handle);
  }
  public createShadowMap(id: string, resolution: number): ShadowMapHandle {
    return this.store.createShadowMap(this.requireGl(), id, resolution);
  }
  public destroyShadowMap(handle: ShadowMapHandle): void {
    this.store.destroyShadowMap(this.gl, this._contextLost, handle);
  }

  public beginShadowPass(shadowMap: ShadowMapHandle, viewportRect?: ShadowViewportRect): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.store.renderTargetSwitches++;
    executeBeginShadowPass(this.gl, this.store, this.builtIn, shadowMap, viewportRect);
  }
  public drawShadowCaster(command: DrawShadowCasterCommand): void {
    if (this.gl && !this._contextLost && this.builtIn) {
      this.subs.drawShadowCaster(this.gl, this.store, this.builtIn, command, this.scratch);
    }
  }
  public drawInstancedShadowCasters(command: DrawInstancedShadowCommand): void {
    if (this.gl && !this._contextLost && this.builtIn) {
      this.subs.instancedMeshes.drawShadow(this.gl, this.store, this.builtIn, command);
    }
  }
  public endShadowPass(): void {
    if (this.gl && !this._contextLost) executeEndShadowPass(this.gl, this.store);
  }

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    if (!this.gl || this._contextLost) return;
    const gl = this.gl;
    this.subs.gpuTimer.beginFrame(gl);
    this.subs.lightsUbo.beginFrame();
    const bound = this.store.boundFramebufferId
      ? this.store.framebuffers.get(this.store.boundFramebufferId)
      : null;

    if (!bound) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, viewport.physicalWidth, viewport.physicalHeight);
    } else {
      gl.viewport(0, 0, bound.width, bound.height);
    }
    this.clearTarget(clear);
  }

  public clearTarget(clear: ClearOptions): void {
    this.store.clearTarget(this.gl, this._contextLost, clear, this.hasFloatColorBuffer);
  }

  public bindFramebuffer(target: FramebufferHandle | null): void {
    this.store.bindFramebuffer(this.gl, this._contextLost, target);
  }

  public setPipelineState(state: RenderPipelineState): void {
    if (!this.gl || this._contextLost) return;
    this.store.applyPipelineState(this.gl, state);
  }

  public drawMeshPrimitive(command: DrawPrimitiveCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.drawMeshPrimitive(
      this.gl,
      this.store,
      this.builtIn,
      command,
      this.scratch,
      this.hasFloatColorBuffer,
    );
  }

  public drawInstancedMesh(command: DrawInstancedMeshCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.instancedMeshes.drawMain(
      this.gl,
      this.store,
      this.builtIn,
      command,
      this.scratch,
      this.subs.lightsUbo,
      this.subs.probeAtlas,
    );
  }

  public drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.billboards.draw(
      this.gl,
      this.store,
      this.builtIn.billboardProgram,
      command,
      this.builtIn.fallbackWhiteTex,
    );
  }

  public drawRibbons(command: DrawRibbonsCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.ribbons.draw(
      this.gl,
      this.store,
      this.builtIn.ribbonProgram,
      command,
      this.builtIn.fallbackWhiteTex,
    );
  }

  public drawDebugLines(command: DrawDebugLinesCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.debugLines.draw(this.gl, this.store, this.builtIn.debugLineProgram, command);
  }

  public drawDecals(command: DrawDecalsCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.decals.draw(
      this.gl,
      this.store,
      this.builtIn.decalProgram,
      command,
      this.builtIn.fallbackWhiteTex,
    );
  }

  public drawInstancedGrass(command: DrawInstancedGrassCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.grass.draw(
      this.gl,
      this.store,
      this.builtIn.grassProgram,
      command,
      this.builtIn.fallbackWhiteTex,
      this.subs.probeAtlas,
    );
  }
  public drawSurfaceStrands(command: DrawSurfaceStrandsCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.surfaceStrands.draw(this.gl, this.store, command, this.builtIn.fallbackWhiteTex);
  }

  public renderSky(command: DrawSkyCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    executeSkyPass(this.gl, this.store, this.builtIn, command, this.scratch);
  }

  public renderPostProcess(...args: Parameters<IRenderBackend['renderPostProcess']>): void {
    const [src, viewport, config, distortion, underwater, ssr, volumetric, taa, overlay] = args;
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.subs.executePostProcess(
      this.gl,
      this.store,
      this.builtIn,
      src,
      viewport,
      config,
      this.hasFloatColorBuffer,
      [distortion, underwater, ssr, volumetric, taa, overlay],
    );
  }

  public endFrame(): void {
    this.store.renderTargetSwitches = 0;
  }
  public beginPassTimer(passName: string): void {
    if (this.gl && !this._contextLost) this.subs.gpuTimer.beginPass(this.gl, passName);
  }
  public prewarmPipelines(plan: BackendPrewarmPlan): Promise<PrewarmResult> {
    if (this.disposed || this._contextLost || !this.gl || !this.builtIn || plan.signal?.aborted) {
      return Promise.resolve(createEmptyPrewarmResult({ cancelled: true }));
    }
    const gl = this.gl;
    const builtIn = this.builtIn;
    return runWebGl2Prewarm(
      gl,
      builtIn,
      this.subs.extCache,
      plan,
      () => this.disposed || this._contextLost || this.builtIn !== builtIn,
    );
  }
  public captureFrame(options?: FrameCaptureOptions): Promise<FrameCaptureResult | null> {
    if (this.disposed || this._contextLost || !this.gl) return Promise.resolve(null);
    return captureGlFrame(this.gl, this.store, options);
  }
  public endPassTimer(_passName: string): void {
    if (this.gl && !this._contextLost) this.subs.gpuTimer.endPass(this.gl);
  }
  public getGpuPassTimings(): ReadonlyMap<string, number> | null {
    return this.subs.gpuTimer.getPassTimings();
  }
  public getLastGpuFrameTimeMs(): number | null {
    return this.subs.gpuTimer.getLastFrameTimeMs();
  }
  public getRenderTargetSwitchCount(): number {
    return this.store.renderTargetSwitches;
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

    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
      this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
    }

    if (this.gl && !this._contextLost) {
      this.subs.dispose(this.gl);
      this.store.disposeAll(this.gl);
      if (this.builtIn) disposeBuiltInResources(this.gl, this.builtIn);
    } else {
      this.subs.dispose(null);
    }
    if (this.gl) disposeSkinningUbo(this.gl);

    this.store.clearTables();
    this.builtIn = null;
    this.lostListeners.clear();
    this.restoredListeners.clear();
    this.gl = null;
  }

  private requireGl(): WebGL2RenderingContext {
    if (!this.gl || this._contextLost) {
      throw new EngineError('WebGL2 context is unavailable or lost.', {
        code: 'RESOURCE_DISPOSED',
        moduleName: 'renderer-webgl2',
      });
    }
    return this.gl;
  }
}
