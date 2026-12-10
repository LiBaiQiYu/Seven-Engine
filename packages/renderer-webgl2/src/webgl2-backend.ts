import { type CapabilityRegistry, EngineError, type ViewportMetrics } from '@ure/core';
import type {
  ClearOptions,
  DrawDebugLinesCommand,
  DrawDecalsCommand,
  DrawInstancedBillboardsCommand,
  DrawInstancedGrassCommand,
  DrawPrimitiveCommand,
  DrawRibbonsCommand,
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
import { GlBillboardInstancedRenderer } from './gl-billboards';
import { GlDebugLineRenderer } from './gl-debug-lines';
import { GlDecalRenderer } from './gl-decals';
import { GlGpuTimer } from './gl-gpu-timer';
import { GlGrassPass } from './gl-grass-pass';
import { GlLightProbeAtlas } from './gl-probe-atlas';
import { GlRibbonRenderer } from './gl-ribbon';
import {
  executeBeginShadowPass,
  executeDrawMeshPrimitive,
  executeDrawShadowCaster,
  executeEndShadowPass,
} from './gl-passes';
import { executeSkyPass } from './gl-sky-pass';
import { GlPostProcessPipeline } from './gl-postprocess';
import {
  type GlBuiltInResources,
  createBuiltInResources,
  disposeBuiltInResources,
} from './gl-programs';
import { GlStateAndResources } from './gl-state';
import { UniformUploadScratch } from './gl-uniforms';
import { probeWebGL2Capabilities } from './gl-utils';

export interface WebGL2BackendOptions {
  readonly canvas?: HTMLCanvasElement | undefined;
  readonly gl?: WebGL2RenderingContext | undefined;
  readonly contextAttributes?: WebGLContextAttributes | undefined;
}

/**
 * WebGL2 graphics backend implementing `IRenderBackend` (URE-TD-001 §9.2, ADR-0004, ADR-0006).
 * Supports PBR shading, directional shadow maps with PCF, dynamic point lights, and HDR post-processing.
 */
export class WebGL2Backend implements IRenderBackend {
  public readonly backendId = 'webgl2';
  public readonly clipDepth = 'minus-one-to-one' as const;

  private readonly canvas: HTMLCanvasElement | null;
  private readonly contextAttributes: WebGLContextAttributes;
  private readonly store = new GlStateAndResources();
  private readonly scratch = new UniformUploadScratch();
  private readonly billboards = new GlBillboardInstancedRenderer();
  private readonly ribbons = new GlRibbonRenderer();
  private readonly debugLines = new GlDebugLineRenderer();
  private readonly decals = new GlDecalRenderer();
  private readonly grass = new GlGrassPass();
  private readonly probeAtlas = new GlLightProbeAtlas();
  private readonly postProcess = new GlPostProcessPipeline();
  private readonly gpuTimer = new GlGpuTimer();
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
    this.billboards.dispose(null);
    this.ribbons.dispose(null);
    this.debugLines.dispose(null);
    this.decals.dispose(null);
    this.grass.dispose(null);
    this.probeAtlas.clearWithoutDelete();
    this.postProcess.clearWithoutDelete();
    this.gpuTimer.clearWithoutDelete();
    this.builtIn = null;
    for (const listener of this.lostListeners) listener();
  };

  private readonly handleContextRestored = (): void => {
    if (!this._contextLost || this.disposed) return;
    this._contextLost = false;
    const gl = this.requireGl();
    this.builtIn = createBuiltInResources(gl);
    this.billboards.initialize(gl);
    this.ribbons.initialize(gl);
    this.debugLines.initialize(gl);
    this.decals.initialize(gl);
    this.gpuTimer.initialize(gl);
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
    this.billboards.initialize(this.gl);
    this.ribbons.initialize(this.gl);
    this.debugLines.initialize(this.gl);
    this.decals.initialize(this.gl);
    this.gpuTimer.initialize(this.gl);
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
  ): void {
    this.store.updateMeshVertices(this.gl, this._contextLost, handle, primitiveIndex, vertexData);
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
    if (this.gl && !this._contextLost && this.builtIn)
      executeDrawShadowCaster(this.gl, this.store, this.builtIn, command);
  }
  public endShadowPass(): void {
    if (this.gl && !this._contextLost) executeEndShadowPass(this.gl, this.store);
  }

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    if (!this.gl || this._contextLost) return;
    const gl = this.gl;
    this.gpuTimer.beginFrame(gl);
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
    executeDrawMeshPrimitive(
      this.gl,
      this.store,
      this.builtIn,
      command,
      this.scratch,
      this.hasFloatColorBuffer,
      this.probeAtlas,
    );
  }

  public drawInstancedBillboards(command: DrawInstancedBillboardsCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.billboards.draw(
      this.gl,
      this.store,
      this.builtIn.billboardProgram,
      command,
      this.builtIn.fallbackWhiteTex,
    );
  }

  public drawRibbons(command: DrawRibbonsCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.ribbons.draw(
      this.gl,
      this.store,
      this.builtIn.ribbonProgram,
      command,
      this.builtIn.fallbackWhiteTex,
    );
  }

  public drawDebugLines(command: DrawDebugLinesCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.debugLines.draw(this.gl, this.store, this.builtIn.debugLineProgram, command);
  }

  public drawDecals(command: DrawDecalsCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.decals.draw(
      this.gl,
      this.store,
      this.builtIn.decalProgram,
      command,
      this.builtIn.fallbackWhiteTex,
    );
  }

  public drawInstancedGrass(command: DrawInstancedGrassCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.grass.draw(
      this.gl,
      this.store,
      this.builtIn.grassProgram,
      command,
      this.builtIn.fallbackWhiteTex,
      this.probeAtlas,
    );
  }

  public renderSky(command: DrawSkyCommand): void {
    if (!this.gl || this._contextLost || !this.builtIn) return;
    executeSkyPass(this.gl, this.store, this.builtIn, command, this.scratch);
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
    if (!this.gl || this._contextLost || !this.builtIn) return;
    this.postProcess.execute(
      this.gl,
      this.store,
      this.builtIn,
      sourceTarget,
      viewport,
      config,
      this.hasFloatColorBuffer,
      distortion,
      underwater,
      ssr,
      volumetric,
      taa,
    );
  }

  public endFrame(): void {
    this.store.renderTargetSwitches = 0;
  }
  public beginPassTimer(passName: string): void {
    if (this.gl && !this._contextLost) this.gpuTimer.beginPass(this.gl, passName);
  }
  public endPassTimer(_passName: string): void {
    if (this.gl && !this._contextLost) this.gpuTimer.endPass(this.gl);
  }
  public getGpuPassTimings(): ReadonlyMap<string, number> | null {
    return this.gpuTimer.getPassTimings();
  }
  public getLastGpuFrameTimeMs(): number | null {
    return this.gpuTimer.getLastFrameTimeMs();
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
      this.billboards.dispose(this.gl);
      this.ribbons.dispose(this.gl);
      this.debugLines.dispose(this.gl);
      this.decals.dispose(this.gl);
      this.grass.dispose(this.gl);
      this.probeAtlas.dispose(this.gl);
      this.postProcess.dispose(this.gl);
      this.gpuTimer.dispose(this.gl);
      this.store.disposeAll(this.gl);
      if (this.builtIn) disposeBuiltInResources(this.gl, this.builtIn);
    } else {
      this.billboards.dispose(null);
      this.ribbons.dispose(null);
      this.debugLines.dispose(null);
      this.decals.dispose(null);
      this.grass.dispose(null);
      this.probeAtlas.clearWithoutDelete();
      this.postProcess.clearWithoutDelete();
      this.gpuTimer.clearWithoutDelete();
    }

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
