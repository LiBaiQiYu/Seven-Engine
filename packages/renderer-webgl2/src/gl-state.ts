import {
  type ClearOptions,
  type CubemapDesc,
  type CubemapHandle,
  type FramebufferCopyOptions,
  type FramebufferDesc,
  type FramebufferHandle,
  type GpuMeshDesc,
  type MeshHandle,
  type RenderPipelineState,
  type ShadowMapHandle,
  type Texture3DDesc,
  type Texture3DHandle,
  type TextureDesc,
  type TextureHandle,
  pipelineStatesEqual,
} from '@ure/renderer-core';
import { GlFrameStateCache } from './gl-frame-cache';
import {
  type GlTexture3DRecord,
  createGlTexture3D,
  destroyGlTexture3D,
  updateGlTexture3D,
} from './gl-texture3d';
import {
  type GlCubemapRecord,
  type GlMeshRecord,
  type GlTextureRecord,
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
  copyGlFramebuffer,
  createGlFramebuffer,
  createGlShadowMap,
  destroyGlFramebuffer,
  destroyGlShadowMap,
} from './gl-targets';
import { toGlDepthFunc } from './gl-utils';

const SURFACE_CLEAR_VALUE = new Float32Array([0.5, 0.5, 1.0, 0.0]);
const ZERO_CLEAR_VALUE = new Float32Array([0.0, 0.0, 0.0, 0.0]);

/**
 * Encapsulates cached WebGL2 pipeline state and live GPU resource tables so
 * `WebGL2Backend` stays compact and focused on frame orchestration & context lifecycle.
 */
export class GlStateAndResources {
  public readonly meshes = new Map<string, GlMeshRecord>();
  public readonly textures = new Map<string, GlTextureRecord>();
  public readonly textures3d = new Map<string, GlTexture3DRecord>();
  public readonly cubemaps = new Map<string, GlCubemapRecord>();
  public readonly framebuffers = new Map<string, GlFramebufferRecord>();
  public readonly shadowMaps = new Map<string, GlShadowMapRecord>();

  public readonly frameCache = new GlFrameStateCache();
  public activePipelineState: RenderPipelineState | null = null;
  public activeProgramId: string | null = null;
  public boundFramebufferId: string | null = null;
  public colorWriteEnabled = true;
  public renderTargetSwitches = 0;

  public resetCache(): void {
    this.frameCache.resetAll();
    this.activePipelineState = null;
    this.activeProgramId = null;
    this.boundFramebufferId = null;
    this.colorWriteEnabled = true;
    this.renderTargetSwitches = 0;
  }

  public clearTables(): void {
    this.meshes.clear();
    this.textures.clear();
    this.textures3d.clear();
    this.cubemaps.clear();
    this.framebuffers.clear();
    this.shadowMaps.clear();
    this.resetCache();
  }

  public createMesh(gl: WebGL2RenderingContext, desc: GpuMeshDesc): MeshHandle {
    const prev = this.meshes.get(desc.id);
    if (prev) destroyGlMesh(gl, prev);
    const record = createGlMesh(gl, desc);
    this.meshes.set(desc.id, record);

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
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: MeshHandle,
    primitiveIndex: number,
    vertexData: Float32Array,
  ): boolean {
    if (!gl || contextLost) return false;
    const record = this.meshes.get(handle.id);
    if (!record) return false;
    return updateGlMeshVertices(gl, record, primitiveIndex, vertexData);
  }

  public destroyMesh(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: MeshHandle,
  ): void {
    const record = this.meshes.get(handle.id);
    if (!record) return;
    if (gl && !contextLost) destroyGlMesh(gl, record);
    this.meshes.delete(handle.id);
  }

  public createTexture(gl: WebGL2RenderingContext, desc: TextureDesc): TextureHandle {
    const prev = this.textures.get(desc.id);
    if (prev) destroyGlTexture(gl, prev);
    const record = createGlTexture(gl, desc);
    this.textures.set(desc.id, record);
    this.frameCache.invalidateTextures();
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public updateTexture(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: TextureHandle,
    data: Uint8Array,
  ): void {
    if (!gl || contextLost) return;
    const record = this.textures.get(handle.id);
    if (!record) return;
    updateGlTexture(gl, record, data);
    this.frameCache.invalidateTextures();
  }

  public destroyTexture(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: TextureHandle,
  ): void {
    const record = this.textures.get(handle.id);
    if (!record) return;
    if (gl && !contextLost) destroyGlTexture(gl, record);
    this.textures.delete(handle.id);
    this.frameCache.invalidateTextures();
  }

  public createCubemap(gl: WebGL2RenderingContext, desc: CubemapDesc): CubemapHandle {
    const prev = this.cubemaps.get(desc.id);
    if (prev) destroyGlCubemap(gl, prev);
    const record = createGlCubemap(gl, desc);
    this.cubemaps.set(desc.id, record);
    this.frameCache.invalidateTextures();
    return { id: desc.id, size: record.size, mipLevels: record.mipLevels };
  }

  public destroyCubemap(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: CubemapHandle,
  ): void {
    const record = this.cubemaps.get(handle.id);
    if (!record) return;
    if (gl && !contextLost) destroyGlCubemap(gl, record);
    this.cubemaps.delete(handle.id);
    this.frameCache.invalidateTextures();
  }

  public createTexture3D(gl: WebGL2RenderingContext, desc: Texture3DDesc): Texture3DHandle {
    const prev = this.textures3d.get(desc.id);
    if (prev) destroyGlTexture3D(gl, prev);
    const rec = createGlTexture3D(gl, desc);
    this.textures3d.set(desc.id, rec);
    this.frameCache.invalidateTextures();
    return {
      id: desc.id,
      width: rec.width,
      height: rec.height,
      depth: rec.depth,
      format: rec.format,
    };
  }
  public updateTexture3D(
    gl: WebGL2RenderingContext | null,
    lost: boolean,
    h: Texture3DHandle,
    data: Uint8Array,
  ): void {
    const rec = this.textures3d.get(h.id);
    if (gl && !lost && rec) {
      updateGlTexture3D(gl, rec, data);
      this.frameCache.invalidateTextures();
    }
  }
  public destroyTexture3D(
    gl: WebGL2RenderingContext | null,
    lost: boolean,
    h: Texture3DHandle,
  ): void {
    const rec = this.textures3d.get(h.id);
    if (!rec) return;
    if (gl && !lost) destroyGlTexture3D(gl, rec);
    this.textures3d.delete(h.id);
    this.frameCache.invalidateTextures();
  }

  public createFramebuffer(
    gl: WebGL2RenderingContext,
    desc: FramebufferDesc,
    useHdrColor: boolean,
  ): FramebufferHandle {
    const prev = this.framebuffers.get(desc.id);
    if (prev) destroyGlFramebuffer(gl, prev);
    const record = createGlFramebuffer(gl, desc, useHdrColor);
    this.framebuffers.set(desc.id, record);
    return { id: desc.id, width: desc.width, height: desc.height };
  }

  public copyFramebuffer(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    source: FramebufferHandle | null,
    destination: FramebufferHandle,
    options?: FramebufferCopyOptions,
  ): void {
    if (!gl || contextLost) return;
    const dst = this.framebuffers.get(destination.id);
    if (!dst) return;
    const src = source ? (this.framebuffers.get(source.id) ?? null) : null;
    copyGlFramebuffer(gl, src, dst, options);
    this.frameCache.invalidateTextures();
    this.boundFramebufferId = src ? src.id : null;
  }

  public destroyFramebuffer(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: FramebufferHandle,
  ): void {
    const record = this.framebuffers.get(handle.id);
    if (!record) return;
    if (gl && !contextLost) destroyGlFramebuffer(gl, record);
    this.framebuffers.delete(handle.id);
    this.frameCache.invalidateTextures();
    if (this.boundFramebufferId === handle.id) {
      this.boundFramebufferId = null;
    }
  }

  public createShadowMap(
    gl: WebGL2RenderingContext,
    id: string,
    resolution: number,
  ): ShadowMapHandle {
    const prev = this.shadowMaps.get(id);
    if (prev) destroyGlShadowMap(gl, prev);
    const record = createGlShadowMap(gl, id, resolution);
    this.shadowMaps.set(id, record);
    this.frameCache.invalidateTextures();
    return { id, resolution };
  }

  public destroyShadowMap(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: ShadowMapHandle,
  ): void {
    const record = this.shadowMaps.get(handle.id);
    if (!record) return;
    if (gl && !contextLost) destroyGlShadowMap(gl, record);
    this.shadowMaps.delete(handle.id);
    this.frameCache.invalidateTextures();
  }

  public applyPipelineState(gl: WebGL2RenderingContext, state: RenderPipelineState): void {
    if (this.activePipelineState && pipelineStatesEqual(this.activePipelineState, state)) {
      return;
    }
    if (state.depthTest) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(toGlDepthFunc(gl, state.depthCompare));
    } else {
      gl.disable(gl.DEPTH_TEST);
    }
    gl.depthMask(state.depthWrite);

    if (state.cullMode === 'none') {
      gl.disable(gl.CULL_FACE);
    } else {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(state.cullMode === 'front' ? gl.FRONT : gl.BACK);
      gl.frontFace(gl.CCW);
    }

    if (state.blend) {
      gl.enable(gl.BLEND);
      if (state.blendMode === 'additive') {
        gl.blendFunc(gl.ONE, gl.ONE);
      } else if (state.blendMode === 'premultiplied') {
        if (typeof gl.blendFuncSeparate === 'function') {
          gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        } else {
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
    } else {
      gl.disable(gl.BLEND);
    }
    const cw = state.colorWrite !== false;
    if (cw !== this.colorWriteEnabled) {
      gl.colorMask(cw, cw, cw, cw);
      this.colorWriteEnabled = cw;
    }
    const poFactor = state.polygonOffsetFactor ?? 0;
    const poUnits = state.polygonOffsetUnits ?? 0;
    if (gl.POLYGON_OFFSET_FILL !== undefined && typeof gl.polygonOffset === 'function') {
      if (poFactor !== 0 || poUnits !== 0) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(poFactor, poUnits);
      } else {
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }
    }
    if (gl.SAMPLE_ALPHA_TO_COVERAGE !== undefined) {
      if (state.alphaToCoverage) {
        gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      } else {
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      }
    }
    this.activePipelineState = state;
  }

  public bindFramebuffer(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    target: FramebufferHandle | null,
  ): void {
    if (!gl || contextLost) return;
    const nextId = target?.id ?? null;
    if (nextId !== this.boundFramebufferId) {
      this.renderTargetSwitches++;
    }
    if (!target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.boundFramebufferId = null;
      return;
    }
    const rec = this.framebuffers.get(target.id);
    if (rec) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, rec.msaaFramebuffer ?? rec.framebuffer);
      gl.viewport(0, 0, rec.width, rec.height);
      this.boundFramebufferId = target.id;
    }
  }

  /** Restrict MRT draw buffers to color0 during alpha-blended particles/debug lines so surface normals stay intact. */
  public setColorOnlyDrawBuffer(gl: WebGL2RenderingContext, onlyColor0: boolean): void {
    if (!this.boundFramebufferId || typeof gl.drawBuffers !== 'function') return;
    const rec = this.framebuffers.get(this.boundFramebufferId);
    if (!rec || rec.colorTextures.length <= 1) return;
    if (onlyColor0) {
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    } else {
      const bufs: number[] = [];
      for (let i = 0; i < rec.colorTextures.length; i++) bufs.push(gl.COLOR_ATTACHMENT0 + i);
      gl.drawBuffers(bufs);
    }
  }

  public clearTarget(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    clear: ClearOptions,
    hasFloatColorBuffer: boolean,
  ): void {
    if (!gl || contextLost) return;
    let clearMask = 0;
    if (clear.clearColor) {
      const c = clear.color ?? { r: 0, g: 0, b: 0, a: 1 };
      const isLdrDist =
        !hasFloatColorBuffer && this.boundFramebufferId === '__ure_distortion_target__';
      gl.clearColor(isLdrDist ? 0.5 : c.r, isLdrDist ? 0.5 : c.g, c.b, c.a);
      clearMask |= gl.COLOR_BUFFER_BIT;
    }
    if (clear.clearDepth) {
      gl.depthMask(true);
      gl.clearDepth(clear.depth ?? 1);
      clearMask |= gl.DEPTH_BUFFER_BIT;
      this.activePipelineState = null;
    }
    if (clearMask !== 0) gl.clear(clearMask);
    if (clear.clearColor && this.boundFramebufferId && typeof gl.clearBufferfv === 'function') {
      const rec = this.framebuffers.get(this.boundFramebufferId);
      if (rec && rec.colorTextures.length > 1) {
        gl.clearBufferfv(
          gl.COLOR,
          1,
          this.boundFramebufferId === '__ure_distortion_target__'
            ? ZERO_CLEAR_VALUE
            : SURFACE_CLEAR_VALUE,
        );
      }
    }
  }

  public disposeAll(gl: WebGL2RenderingContext): void {
    for (const m of this.meshes.values()) destroyGlMesh(gl, m);
    for (const t of this.textures.values()) destroyGlTexture(gl, t);
    for (const t3 of this.textures3d.values()) destroyGlTexture3D(gl, t3);
    for (const c of this.cubemaps.values()) destroyGlCubemap(gl, c);
    for (const f of this.framebuffers.values()) destroyGlFramebuffer(gl, f);
    for (const s of this.shadowMaps.values()) destroyGlShadowMap(gl, s);
    this.clearTables();
  }
}
