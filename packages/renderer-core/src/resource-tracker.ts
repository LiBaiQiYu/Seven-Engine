import { type Mesh } from '@ure/geometry';
import {
  type FramebufferDesc,
  type FramebufferHandle,
  type GpuMeshDesc,
  type MeshHandle,
  type ShadowMapHandle,
  type TextureDesc,
  type TextureHandle,
  meshToGpuMeshDesc,
} from './handles';
import type { FrameRenderStats, IRenderBackend } from './render-backend';

const SCENE_TARGET_ID = '__ure_scene_target__';
const SCENE_COPY_TARGET_ID = '__ure_scene_copy__';
const DISTORTION_TARGET_ID = '__ure_distortion_target__';
const SHADOW_MAP_ID = '__ure_dir_shadow__';

/**
 * Tracks uploaded GPU meshes, textures, framebuffers, and managed internal targets
 * (directional shadow map + offscreen post-process scene target) with automatic
 * `webglcontextrestored` recovery.
 */
export class RendererResourceTracker {
  private readonly meshDescriptors = new Map<string, GpuMeshDesc>();
  private readonly meshHandles = new Map<string, MeshHandle>();
  private readonly textureDescriptors = new Map<string, TextureDesc>();
  private readonly textureHandles = new Map<string, TextureHandle>();
  private readonly framebufferDescriptors = new Map<string, FramebufferDesc>();
  private readonly framebufferHandles = new Map<string, FramebufferHandle>();

  private shadowMapHandle: ShadowMapHandle | null = null;
  private sceneTargetHandle: FramebufferHandle | null = null;
  private sceneTargetColorAttachments = 1;
  private sceneCopyTargetHandle: FramebufferHandle | null = null;
  private sceneCopyHasDepthTexture = false;
  private distortionTargetHandle: FramebufferHandle | null = null;

  public constructor(
    private readonly backend: IRenderBackend,
    private readonly stats: FrameRenderStats,
  ) {}

  public uploadMesh(mesh: Mesh): MeshHandle {
    const existing = this.meshHandles.get(mesh.id);
    if (existing) return existing;
    const desc = meshToGpuMeshDesc(mesh);
    const handle = this.backend.createMesh(desc);
    this.meshDescriptors.set(mesh.id, desc);
    this.meshHandles.set(mesh.id, handle);
    this.stats.gpuMeshes = this.meshHandles.size;
    this.recomputeMemoryStats();
    return handle;
  }

  public getMeshHandle(id: string): MeshHandle | undefined {
    return this.meshHandles.get(id);
  }

  public destroyMesh(id: string): void {
    const handle = this.meshHandles.get(id);
    if (!handle) return;
    this.backend.destroyMesh(handle);
    this.meshHandles.delete(id);
    this.meshDescriptors.delete(id);
    this.stats.gpuMeshes = this.meshHandles.size;
    this.recomputeMemoryStats();
  }

  public uploadTexture(desc: TextureDesc): TextureHandle {
    const existing = this.textureHandles.get(desc.id);
    if (existing) return existing;
    const handle = this.backend.createTexture(desc);
    this.textureDescriptors.set(desc.id, desc);
    this.textureHandles.set(desc.id, handle);
    this.stats.gpuTextures = this.textureHandles.size;
    this.recomputeMemoryStats();
    return handle;
  }

  public getTextureHandle(id: string): TextureHandle | undefined {
    return this.textureHandles.get(id);
  }

  public updateTexture(id: string, data: Uint8Array): boolean {
    const handle = this.textureHandles.get(id);
    const desc = this.textureDescriptors.get(id);
    if (!handle || !desc) return false;
    this.textureDescriptors.set(id, { ...desc, data });
    this.backend.updateTexture(handle, data);
    return true;
  }

  public destroyTexture(id: string): void {
    const handle = this.textureHandles.get(id);
    if (!handle) return;
    this.backend.destroyTexture(handle);
    this.textureHandles.delete(id);
    this.textureDescriptors.delete(id);
    this.stats.gpuTextures = this.textureHandles.size;
    this.recomputeMemoryStats();
  }

  public createFramebuffer(desc: FramebufferDesc): FramebufferHandle {
    const existing = this.framebufferHandles.get(desc.id);
    if (existing) return existing;
    const handle = this.backend.createFramebuffer(desc);
    this.framebufferDescriptors.set(desc.id, desc);
    this.framebufferHandles.set(desc.id, handle);
    this.stats.gpuFramebuffers = this.framebufferHandles.size;
    this.recomputeMemoryStats();
    return handle;
  }

  public destroyFramebuffer(id: string): void {
    const handle = this.framebufferHandles.get(id);
    if (!handle) return;
    this.backend.destroyFramebuffer(handle);
    this.framebufferHandles.delete(id);
    this.framebufferDescriptors.delete(id);
    this.stats.gpuFramebuffers = this.framebufferHandles.size;
    this.recomputeMemoryStats();
  }

  public ensureShadowMap(resolution: number): ShadowMapHandle {
    const desired = Math.max(128, Math.round(resolution));
    if (this.shadowMapHandle && this.shadowMapHandle.resolution === desired) {
      return this.shadowMapHandle;
    }
    if (this.shadowMapHandle) {
      this.backend.destroyShadowMap(this.shadowMapHandle);
    }
    this.shadowMapHandle = this.backend.createShadowMap(SHADOW_MAP_ID, desired);
    this.recomputeMemoryStats();
    return this.shadowMapHandle;
  }

  public ensureSceneTarget(
    width: number,
    height: number,
    colorAttachments: number = 1,
  ): FramebufferHandle {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const attachments = Math.max(1, Math.min(2, Math.round(colorAttachments)));
    if (
      this.sceneTargetHandle &&
      this.sceneTargetHandle.width === w &&
      this.sceneTargetHandle.height === h &&
      this.sceneTargetColorAttachments === attachments
    ) {
      return this.sceneTargetHandle;
    }
    if (this.sceneTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneTargetHandle);
    }
    this.sceneTargetHandle = this.backend.createFramebuffer({
      id: SCENE_TARGET_ID,
      width: w,
      height: h,
      colorAttachments: attachments,
      depthAttachment: true,
      depthTexture: true,
    });
    this.sceneTargetColorAttachments = attachments;
    this.recomputeMemoryStats();
    return this.sceneTargetHandle;
  }

  public ensureSceneCopyTarget(
    width: number,
    height: number,
    withDepthTexture: boolean,
  ): FramebufferHandle {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (
      this.sceneCopyTargetHandle &&
      this.sceneCopyTargetHandle.width === w &&
      this.sceneCopyTargetHandle.height === h &&
      this.sceneCopyHasDepthTexture === withDepthTexture
    ) {
      return this.sceneCopyTargetHandle;
    }
    if (this.sceneCopyTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneCopyTargetHandle);
    }
    this.sceneCopyTargetHandle = this.backend.createFramebuffer({
      id: SCENE_COPY_TARGET_ID,
      width: w,
      height: h,
      colorAttachments: 1,
      depthAttachment: withDepthTexture,
      depthTexture: withDepthTexture,
    });
    this.sceneCopyHasDepthTexture = withDepthTexture;
    this.recomputeMemoryStats();
    return this.sceneCopyTargetHandle;
  }

  public ensureDistortionTarget(width: number, height: number): FramebufferHandle {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (
      this.distortionTargetHandle &&
      this.distortionTargetHandle.width === w &&
      this.distortionTargetHandle.height === h
    ) {
      return this.distortionTargetHandle;
    }
    if (this.distortionTargetHandle) {
      this.backend.destroyFramebuffer(this.distortionTargetHandle);
    }
    this.distortionTargetHandle = this.backend.createFramebuffer({
      id: DISTORTION_TARGET_ID,
      width: w,
      height: h,
      colorAttachments: 2,
      depthAttachment: false,
    });
    this.recomputeMemoryStats();
    return this.distortionTargetHandle;
  }

  public handleContextLost(): void {
    this.shadowMapHandle = null;
    this.sceneTargetHandle = null;
    this.sceneTargetColorAttachments = 1;
    this.sceneCopyTargetHandle = null;
    this.sceneCopyHasDepthTexture = false;
    this.distortionTargetHandle = null;
    this.recomputeMemoryStats();
  }

  public rebuildAll(): void {
    for (const [id, desc] of this.meshDescriptors.entries()) {
      this.meshHandles.set(id, this.backend.createMesh(desc));
    }
    for (const [id, desc] of this.textureDescriptors.entries()) {
      this.textureHandles.set(id, this.backend.createTexture(desc));
    }
    for (const [id, desc] of this.framebufferDescriptors.entries()) {
      this.framebufferHandles.set(id, this.backend.createFramebuffer(desc));
    }
  }

  public disposeAll(): void {
    if (this.shadowMapHandle) {
      this.backend.destroyShadowMap(this.shadowMapHandle);
      this.shadowMapHandle = null;
    }
    if (this.sceneTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneTargetHandle);
      this.sceneTargetHandle = null;
    }
    if (this.sceneCopyTargetHandle) {
      this.backend.destroyFramebuffer(this.sceneCopyTargetHandle);
      this.sceneCopyTargetHandle = null;
      this.sceneCopyHasDepthTexture = false;
    }
    if (this.distortionTargetHandle) {
      this.backend.destroyFramebuffer(this.distortionTargetHandle);
      this.distortionTargetHandle = null;
    }
    for (const handle of this.meshHandles.values()) this.backend.destroyMesh(handle);
    for (const handle of this.textureHandles.values()) this.backend.destroyTexture(handle);
    for (const handle of this.framebufferHandles.values()) this.backend.destroyFramebuffer(handle);

    this.meshHandles.clear();
    this.meshDescriptors.clear();
    this.textureHandles.clear();
    this.textureDescriptors.clear();
    this.framebufferHandles.clear();
    this.framebufferDescriptors.clear();
    this.stats.gpuMeshes = 0;
    this.stats.gpuTextures = 0;
    this.stats.gpuFramebuffers = 0;
    this.stats.geometryMemoryBytes = 0;
    this.stats.textureMemoryBytes = 0;
  }

  private recomputeMemoryStats(): void {
    let geomBytes = 0;
    for (const desc of this.meshDescriptors.values()) {
      for (const p of desc.primitives) {
        geomBytes += p.vertexData.byteLength;
        if (p.indices) geomBytes += p.indices.byteLength;
        if (p.skinVertexData) geomBytes += p.skinVertexData.byteLength;
      }
    }

    let texBytes = 0;
    for (const desc of this.textureDescriptors.values()) {
      const bpp = desc.format === 'rgb8' ? 3 : 4;
      const mipFactor = desc.generateMipmaps ? 1.33 : 1;
      texBytes += Math.round(desc.width * desc.height * bpp * mipFactor);
    }
    for (const desc of this.framebufferDescriptors.values()) {
      const colorCount = desc.colorAttachments ?? 1;
      const depthBytes = desc.depthAttachment ? 4 : 0;
      texBytes += desc.width * desc.height * (colorCount * 4 + depthBytes);
    }
    if (this.shadowMapHandle) {
      texBytes += this.shadowMapHandle.resolution * this.shadowMapHandle.resolution * 4;
    }
    if (this.sceneTargetHandle) {
      // Estimated RGBA16F color attachment(s) (8 Bpp each) + DEPTH_COMPONENT24 (4 Bpp)
      const bpp = this.sceneTargetColorAttachments * 8 + 4;
      texBytes += this.sceneTargetHandle.width * this.sceneTargetHandle.height * bpp;
    }
    if (this.sceneCopyTargetHandle) {
      const bpp = this.sceneCopyHasDepthTexture ? 12 : 8;
      texBytes += this.sceneCopyTargetHandle.width * this.sceneCopyTargetHandle.height * bpp;
    }
    if (this.distortionTargetHandle) {
      texBytes += this.distortionTargetHandle.width * this.distortionTargetHandle.height * 16;
    }

    this.stats.geometryMemoryBytes = geomBytes;
    this.stats.textureMemoryBytes = texBytes;
  }
}
