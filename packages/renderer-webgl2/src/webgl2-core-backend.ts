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
  type GlCubemapRecord,
  type GlMeshRecord,
  type GlTextureRecord,
  createFallbackGlCubemap,
  createGlCubemap,
  createGlMesh,
  createGlTexture,
  destroyGlCubemap,
  destroyGlMesh,
  destroyGlTexture,
  updateGlMeshVertices,
  updateGlTexture,
} from './gl-resources';
import {
  type GlFramebufferRecord,
  type GlShadowMapRecord,
  createGlFramebuffer,
  createGlShadowMap,
  destroyGlFramebuffer,
  destroyGlShadowMap,
} from './gl-targets';
import { type CompiledGlProgram, probeWebGL2Capabilities } from './gl-utils';
import type { WebGL2BackendOptions } from './webgl2-backend';
import {
  type CoreProgramKind,
  applyCoreGlPipelineState,
  beginCoreGlShadowPass,
  compileCoreGlProgram,
  drawCoreGlMeshPrimitive,
  drawCoreGlShadowCaster,
  renderCoreGlPostProcess,
} from './webgl2-core-draw';

/**
 * Lightweight WebGL2 backend implementing `ICoreRenderBackend` with lazy 1-4 program
 * compilation and zero optional terrain/water/sky/VFX shader dependencies (ADR-0091).
 */
export class WebGL2CoreBackend implements ICoreRenderBackend {
  public readonly backendId = 'webgl2';
  public readonly clipDepth = 'minus-one-to-one' as const;

  private readonly canvas: HTMLCanvasElement | null;
  private readonly contextAttributes: WebGLContextAttributes;
  private gl: WebGL2RenderingContext | null;
  private hasFloatColorBuffer = false;
  private readonly programs = new Map<CoreProgramKind, CompiledGlProgram>();
  private readonly meshes = new Map<string, GlMeshRecord>();
  private readonly textures = new Map<string, GlTextureRecord>();
  private readonly cubemaps = new Map<string, GlCubemapRecord>();
  private readonly framebuffers = new Map<string, GlFramebufferRecord>();
  private readonly shadowMaps = new Map<string, GlShadowMapRecord>();
  private fullscreenVao: WebGLVertexArrayObject | null = null;
  private fallbackTex: GlTextureRecord | null = null;
  private fallbackCube: GlCubemapRecord | null = null;

  private readonly lostListeners = new Set<() => void>();
  private readonly restoredListeners = new Set<() => void>();
  private _contextLost = false;
  private disposed = false;

  private readonly handleLost = (ev: Event): void => {
    ev.preventDefault();
    if (this._contextLost) return;
    this._contextLost = true;
    this.programs.clear();
    this.meshes.clear();
    this.textures.clear();
    this.cubemaps.clear();
    this.framebuffers.clear();
    this.shadowMaps.clear();
    this.fullscreenVao = null;
    this.fallbackTex = null;
    this.fallbackCube = null;
    for (const fn of this.lostListeners) fn();
  };

  private readonly handleRestored = (): void => {
    if (!this._contextLost || this.disposed) return;
    this._contextLost = false;
    const gl = this.requireGl();
    this.hasFloatColorBuffer = probeWebGL2Capabilities(gl)['floatColorBuffer'] === true;
    this.initAux(gl);
    for (const fn of this.restoredListeners) fn();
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

  public getCompiledProgramCount(): number {
    return this.programs.size;
  }

  public initialize(capabilities: CapabilityRegistry): void {
    if (!this.gl) {
      if (!this.canvas) {
        throw new EngineError('WebGL2CoreBackend requires a canvas or WebGL2 context.', {
          code: 'MODULE_INITIALIZATION_FAILED',
          moduleName: 'renderer-webgl2',
        });
      }
      const ctx = this.canvas.getContext('webgl2', this.contextAttributes);
      if (!ctx) {
        throw new EngineError('WebGL2 context creation failed.', {
          code: 'MODULE_INITIALIZATION_FAILED',
          moduleName: 'renderer-webgl2',
        });
      }
      this.gl = ctx;
    }
    if (this.canvas) {
      this.canvas.addEventListener('webglcontextlost', this.handleLost, false);
      this.canvas.addEventListener('webglcontextrestored', this.handleRestored, false);
    }
    const caps = probeWebGL2Capabilities(this.gl);
    this.hasFloatColorBuffer = caps['floatColorBuffer'] === true;
    capabilities.registerBackend(this.backendId, { ...caps, profile: 'core' });
    this.initAux(this.gl);
  }

  public resize(physicalWidth: number, physicalHeight: number): void {
    const w = Math.max(1, Math.round(physicalWidth));
    const h = Math.max(1, Math.round(physicalHeight));
    if (this.canvas && (this.canvas.width !== w || this.canvas.height !== h)) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (this.gl && !this._contextLost) this.gl.viewport(0, 0, w, h);
  }

  public createMesh(desc: GpuMeshDesc): MeshHandle {
    const gl = this.requireGl();
    const prev = this.meshes.get(desc.id);
    if (prev) destroyGlMesh(gl, prev);
    const record = createGlMesh(gl, desc);
    this.meshes.set(desc.id, record);
    let triangles = 0;
    let vertices = 0;
    for (const p of desc.primitives) {
      vertices += p.vertexCount;
      triangles += Math.floor((p.indices ? p.indices.length : p.vertexCount) / 3);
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
    primitiveIndex: number,
    vertexData: Float32Array,
  ): boolean {
    if (this._contextLost || !this.gl) return false;
    const record = this.meshes.get(handle.id);
    return record ? updateGlMeshVertices(this.gl, record, primitiveIndex, vertexData) : false;
  }

  public destroyMesh(handle: MeshHandle): void {
    const record = this.meshes.get(handle.id);
    if (record && this.gl && !this._contextLost) destroyGlMesh(this.gl, record);
    this.meshes.delete(handle.id);
  }

  public createTexture(desc: TextureDesc): TextureHandle {
    const gl = this.requireGl();
    const prev = this.textures.get(desc.id);
    if (prev) destroyGlTexture(gl, prev);
    const record = createGlTexture(gl, desc);
    this.textures.set(desc.id, record);
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public updateTexture(handle: TextureHandle, data: Uint8Array): void {
    if (this._contextLost || !this.gl) return;
    const record = this.textures.get(handle.id);
    if (record) updateGlTexture(this.gl, record, data);
  }

  public destroyTexture(handle: TextureHandle): void {
    const record = this.textures.get(handle.id);
    if (record && this.gl && !this._contextLost) destroyGlTexture(this.gl, record);
    this.textures.delete(handle.id);
  }

  public createCubemap(desc: CubemapDesc): CubemapHandle {
    const gl = this.requireGl();
    const prev = this.cubemaps.get(desc.id);
    if (prev) destroyGlCubemap(gl, prev);
    const record = createGlCubemap(gl, desc);
    this.cubemaps.set(desc.id, record);
    return { id: desc.id, size: record.size, mipLevels: record.mipLevels };
  }

  public destroyCubemap(handle: CubemapHandle): void {
    const record = this.cubemaps.get(handle.id);
    if (record && this.gl && !this._contextLost) destroyGlCubemap(this.gl, record);
    this.cubemaps.delete(handle.id);
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    const gl = this.requireGl();
    const prev = this.framebuffers.get(desc.id);
    if (prev) destroyGlFramebuffer(gl, prev);
    const record = createGlFramebuffer(gl, desc, this.hasFloatColorBuffer);
    this.framebuffers.set(desc.id, record);
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public destroyFramebuffer(handle: FramebufferHandle): void {
    const record = this.framebuffers.get(handle.id);
    if (record && this.gl && !this._contextLost) destroyGlFramebuffer(this.gl, record);
    this.framebuffers.delete(handle.id);
  }

  public createShadowMap(id: string, resolution: number): ShadowMapHandle {
    const gl = this.requireGl();
    const prev = this.shadowMaps.get(id);
    if (prev) destroyGlShadowMap(gl, prev);
    const record = createGlShadowMap(gl, id, resolution);
    this.shadowMaps.set(id, record);
    return { id, resolution: record.resolution };
  }

  public destroyShadowMap(handle: ShadowMapHandle): void {
    const record = this.shadowMaps.get(handle.id);
    if (record && this.gl && !this._contextLost) destroyGlShadowMap(this.gl, record);
    this.shadowMaps.delete(handle.id);
  }

  public beginShadowPass(shadowMap: ShadowMapHandle): void {
    if (this._contextLost || !this.gl) return;
    const rec = this.shadowMaps.get(shadowMap.id);
    if (rec) beginCoreGlShadowPass(this.gl, rec);
  }

  public drawShadowCaster(cmd: CoreDrawShadowCommand): void {
    if (this._contextLost || !this.gl) return;
    const prim = this.meshes.get(cmd.mesh.id)?.primitives[cmd.primitiveIndex];
    if (prim) drawCoreGlShadowCaster(this.gl, this.getProgram('shadow'), prim, cmd);
  }

  public endShadowPass(): void {
    if (this._contextLost || !this.gl) return;
    if (this.gl.POLYGON_OFFSET_FILL !== undefined) this.gl.disable(this.gl.POLYGON_OFFSET_FILL);
    this.gl.colorMask(true, true, true, true);
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
  }

  public bindFramebuffer(target: FramebufferHandle | null): void {
    if (this._contextLost || !this.gl) return;
    if (!target) {
      this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
      return;
    }
    const rec = this.framebuffers.get(target.id);
    if (rec) {
      this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, rec.msaaFramebuffer ?? rec.framebuffer);
      this.gl.viewport(0, 0, rec.width, rec.height);
    }
  }

  public beginFrame(viewport: ViewportMetrics, clear: ClearOptions): void {
    if (this._contextLost || !this.gl) return;
    const gl = this.gl;
    gl.viewport(0, 0, viewport.physicalWidth, viewport.physicalHeight);
    let mask = 0;
    if (clear.clearColor) {
      const c = clear.color ?? { r: 0, g: 0, b: 0, a: 1 };
      gl.clearColor(c.r, c.g, c.b, c.a);
      mask |= gl.COLOR_BUFFER_BIT;
    }
    if (clear.clearDepth) {
      gl.depthMask(true);
      gl.clearDepth(clear.depth ?? 1);
      mask |= gl.DEPTH_BUFFER_BIT;
    }
    if (mask !== 0) gl.clear(mask);
  }

  public setPipelineState(state: RenderPipelineState): void {
    if (this._contextLost || !this.gl) return;
    applyCoreGlPipelineState(this.gl, state);
  }

  public drawMeshPrimitive(cmd: CoreDrawPrimitiveCommand): void {
    if (this._contextLost || !this.gl) return;
    const prim = this.meshes.get(cmd.mesh.id)?.primitives[cmd.primitiveIndex];
    if (!prim) return;
    const prog = this.getProgram(cmd.material.shadingModel === 'unlit' ? 'unlit' : 'pbr');
    drawCoreGlMeshPrimitive(
      this.gl,
      prog,
      prim,
      cmd,
      this.textures,
      this.cubemaps,
      this.shadowMaps,
      this.fallbackTex,
      this.fallbackCube,
    );
  }

  public renderPostProcess(
    sourceTarget: FramebufferHandle,
    viewport: ViewportMetrics,
    config: CorePostProcessConfig,
  ): void {
    if (this._contextLost || !this.gl) return;
    const src = this.framebuffers.get(sourceTarget.id);
    if (!src) return;
    renderCoreGlPostProcess(
      this.gl,
      this.getProgram('post'),
      src,
      viewport,
      config,
      this.fullscreenVao,
    );
  }

  public endFrame(): void {
    if (this._contextLost || !this.gl) return;
    this.gl.bindVertexArray(null);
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
      this.canvas.removeEventListener('webglcontextlost', this.handleLost, false);
      this.canvas.removeEventListener('webglcontextrestored', this.handleRestored, false);
    }
    if (this.gl && !this._contextLost) {
      for (const m of this.meshes.values()) destroyGlMesh(this.gl, m);
      for (const t of this.textures.values()) destroyGlTexture(this.gl, t);
      for (const c of this.cubemaps.values()) destroyGlCubemap(this.gl, c);
      for (const f of this.framebuffers.values()) destroyGlFramebuffer(this.gl, f);
      for (const s of this.shadowMaps.values()) destroyGlShadowMap(this.gl, s);
      for (const p of this.programs.values()) this.gl.deleteProgram(p.program);
      if (this.fullscreenVao) this.gl.deleteVertexArray(this.fullscreenVao);
      if (this.fallbackTex) destroyGlTexture(this.gl, this.fallbackTex);
      if (this.fallbackCube) destroyGlCubemap(this.gl, this.fallbackCube);
    }
    this.meshes.clear();
    this.textures.clear();
    this.cubemaps.clear();
    this.framebuffers.clear();
    this.shadowMaps.clear();
    this.programs.clear();
    this.fullscreenVao = null;
    this.fallbackTex = null;
    this.fallbackCube = null;
    this.lostListeners.clear();
    this.restoredListeners.clear();
    this.gl = null;
  }

  private initAux(gl: WebGL2RenderingContext): void {
    this.fullscreenVao = gl.createVertexArray();
    this.fallbackTex = createGlTexture(gl, {
      id: '__ure_core_white__',
      width: 1,
      height: 1,
      format: 'rgba8',
      data: new Uint8Array([255, 255, 255, 255]),
      generateMipmaps: false,
    });
    this.fallbackCube = createFallbackGlCubemap(gl);
  }

  private getProgram(kind: CoreProgramKind): CompiledGlProgram {
    const existing = this.programs.get(kind);
    if (existing) return existing;
    const prog = compileCoreGlProgram(this.requireGl(), kind);
    this.programs.set(kind, prog);
    return prog;
  }

  private requireGl(): WebGL2RenderingContext {
    if (!this.gl) {
      throw new EngineError('WebGL2CoreBackend is not initialized or has been disposed.', {
        code: 'LIFECYCLE_INVALID_STATE',
        moduleName: 'renderer-webgl2',
      });
    }
    return this.gl;
  }
}
