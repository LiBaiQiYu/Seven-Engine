import {
  type FramebufferDesc,
  type FramebufferHandle,
  type GpuMeshDesc,
  type MeshHandle,
  type RenderPipelineState,
  type ShadowMapHandle,
  type TextureDesc,
  type TextureHandle,
  pipelineStatesEqual,
} from '@ure/renderer-core';
import {
  type GlMeshRecord,
  type GlTextureRecord,
  createGlMesh,
  createGlTexture,
  destroyGlMesh,
  destroyGlTexture,
} from './gl-resources';
import {
  type GlFramebufferRecord,
  type GlShadowMapRecord,
  createGlFramebuffer,
  createGlShadowMap,
  destroyGlFramebuffer,
  destroyGlShadowMap,
} from './gl-targets';
import { toGlDepthFunc } from './gl-utils';

/**
 * Encapsulates cached WebGL2 pipeline state and live GPU resource tables so
 * `WebGL2Backend` stays compact and focused on frame orchestration & context lifecycle.
 */
export class GlStateAndResources {
  public readonly meshes = new Map<string, GlMeshRecord>();
  public readonly textures = new Map<string, GlTextureRecord>();
  public readonly framebuffers = new Map<string, GlFramebufferRecord>();
  public readonly shadowMaps = new Map<string, GlShadowMapRecord>();

  public activePipelineState: RenderPipelineState | null = null;
  public activeProgramId: string | null = null;
  public boundFramebufferId: string | null = null;

  public resetCache(): void {
    this.activePipelineState = null;
    this.activeProgramId = null;
    this.boundFramebufferId = null;
  }

  public clearTables(): void {
    this.meshes.clear();
    this.textures.clear();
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
    return { id: desc.id, width: desc.width, height: desc.height };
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

  public destroyFramebuffer(
    gl: WebGL2RenderingContext | null,
    contextLost: boolean,
    handle: FramebufferHandle,
  ): void {
    const record = this.framebuffers.get(handle.id);
    if (!record) return;
    if (gl && !contextLost) destroyGlFramebuffer(gl, record);
    this.framebuffers.delete(handle.id);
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
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.disable(gl.BLEND);
    }
    this.activePipelineState = state;
  }

  public disposeAll(gl: WebGL2RenderingContext): void {
    for (const m of this.meshes.values()) destroyGlMesh(gl, m);
    for (const t of this.textures.values()) destroyGlTexture(gl, t);
    for (const f of this.framebuffers.values()) destroyGlFramebuffer(gl, f);
    for (const s of this.shadowMaps.values()) destroyGlShadowMap(gl, s);
    this.clearTables();
  }
}
