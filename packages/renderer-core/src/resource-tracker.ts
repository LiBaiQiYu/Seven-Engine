import {
  type Mesh,
  type MeshBVH,
  buildMeshBVH,
  countMeshLineSegments,
  createWireframeMesh,
} from '@ure/geometry';
import type { AABB } from '@ure/math';
import {
  type CubemapDesc,
  type CubemapHandle,
  type FramebufferDesc,
  type FramebufferHandle,
  type GpuMeshDesc,
  type MeshHandle,
  type ShadowMapHandle,
  type TextureDesc,
  type TextureHandle,
  cloneCubemapDesc,
  cloneTextureData,
  meshToGpuMeshDesc,
} from './handles';
import type { FrameRenderStats, IRenderBackend } from './render-backend';
import {
  type Texture3DDesc,
  type Texture3DHandle,
  cloneTexture3DDesc,
  texture3DByteLength,
} from './texture3d-types';
import { ManagedRenderTargets } from './managed-targets';
import {
  type TransientPoolStats,
  TransientRenderTargetPool,
  type TransientTargetSpec,
  computeTrackerMemoryBytes,
} from './transient-target-pool';

/**
 * Tracks uploaded GPU meshes, textures, framebuffers, and managed internal targets
 * (directional shadow map + offscreen post-process scene target) with automatic
 * `webglcontextrestored` recovery.
 */
export class RendererResourceTracker {
  private readonly meshDescriptors = new Map<string, GpuMeshDesc>();
  private readonly meshHandles = new Map<string, MeshHandle>();
  private readonly meshSources = new Map<string, Mesh>();
  private readonly meshLocalBounds = new Map<string, AABB>();
  private readonly meshBvhCache = new Map<string, (MeshBVH | null | undefined)[]>();
  private readonly meshLineCounts = new Map<string, number>();
  private readonly wireframeHandles = new Map<string, MeshHandle>();
  private readonly textureDescriptors = new Map<string, TextureDesc>();
  private readonly textureHandles = new Map<string, TextureHandle>();
  private readonly cubemapDescriptors = new Map<string, CubemapDesc>();
  private readonly cubemapHandles = new Map<string, CubemapHandle>();
  private readonly texture3dDescriptors = new Map<string, Texture3DDesc>();
  private readonly texture3dHandles = new Map<string, Texture3DHandle>();
  private readonly framebufferDescriptors = new Map<string, FramebufferDesc>();
  private readonly framebufferHandles = new Map<string, FramebufferHandle>();

  private readonly managed: ManagedRenderTargets;
  private readonly transientPool: TransientRenderTargetPool;

  public constructor(
    private readonly backend: IRenderBackend,
    private readonly stats: FrameRenderStats,
  ) {
    this.managed = new ManagedRenderTargets(backend, () => this.recomputeMemoryStats());
    this.transientPool = new TransientRenderTargetPool(backend, 60);
  }

  public beginFramePool(): void {
    this.transientPool.beginFrame();
  }

  public acquireTransientTarget(spec: TransientTargetSpec): FramebufferHandle {
    const handle = this.transientPool.acquire(spec);
    this.recomputeMemoryStats();
    return handle;
  }

  public releaseTransientTarget(handle: FramebufferHandle): void {
    this.transientPool.release(handle);
  }

  public endFramePool(): TransientPoolStats {
    this.transientPool.endFrame();
    const poolStats = this.transientPool.getStats();
    this.stats.transientPoolHits = poolStats.poolHits;
    this.stats.transientPoolMisses = poolStats.poolMisses;
    this.recomputeMemoryStats();
    return poolStats;
  }

  public getTransientPoolStats(): TransientPoolStats {
    return this.transientPool.getStats();
  }

  public uploadMesh(mesh: Mesh, dynamic: boolean = false): MeshHandle {
    const existing = this.meshHandles.get(mesh.id);
    if (existing) {
      // Re-registering an existing upload refreshes CPU-side bounds/BVH metadata.
      this.meshSources.set(mesh.id, mesh);
      this.meshLocalBounds.set(mesh.id, mesh.bounds.clone());
      this.meshBvhCache.delete(mesh.id);
      return existing;
    }
    const desc = meshToGpuMeshDesc(mesh, dynamic);
    const handle = this.backend.createMesh(desc);
    this.meshDescriptors.set(mesh.id, desc);
    this.meshHandles.set(mesh.id, handle);
    this.meshSources.set(mesh.id, mesh);
    this.meshLocalBounds.set(mesh.id, mesh.bounds.clone());
    this.meshLineCounts.set(mesh.id, countMeshLineSegments(mesh));
    this.stats.gpuMeshes = this.meshHandles.size;
    this.recomputeMemoryStats();
    return handle;
  }

  /** Uploaded local-space mesh bounds used for automatic frustum culling; `undefined` when unknown. */
  public getMeshLocalBounds(id: string): AABB | undefined {
    return this.meshLocalBounds.get(id);
  }

  /** Lazily built CPU BVH for picking; returns `null` when the mesh was not uploaded or updated. */
  public getMeshPrimitiveBVH(id: string, primitiveIndex: number): MeshBVH | null {
    const source = this.meshSources.get(id);
    if (!source || !Number.isInteger(primitiveIndex) || primitiveIndex < 0) return null;
    let list = this.meshBvhCache.get(id);
    if (!list) {
      list = new Array<MeshBVH | null | undefined>(source.primitives.length);
      this.meshBvhCache.set(id, list);
    }
    const cached = list[primitiveIndex];
    if (cached !== undefined) return cached;
    const prim = source.primitives[primitiveIndex];
    const built =
      prim && !prim.bounds.isEmpty() && prim.triangleCount > 0 ? buildMeshBVH(prim) : null;
    list[primitiveIndex] = built;
    return built;
  }

  public updateMeshVertices(id: string, primitiveIndex: number, vertexData: Float32Array): boolean {
    const handle = this.meshHandles.get(id);
    const desc = this.meshDescriptors.get(id);
    const prim = desc?.primitives[primitiveIndex];
    if (
      !handle ||
      !desc ||
      !prim ||
      !Number.isInteger(primitiveIndex) ||
      !vertexData.length ||
      vertexData.length > prim.vertexData.length ||
      this.backend.isContextLost ||
      !this.backend.updateMeshVertices
    )
      return false;
    if (this.backend.updateMeshVertices(handle, primitiveIndex, vertexData) === false) return false;

    if (prim.dynamic) {
      prim.vertexData.set(vertexData);
    } else {
      // Static geometry is borrowed. Promote only the first time this primitive changes.
      const owned = prim.vertexData.slice();
      owned.set(vertexData);
      const primitives = desc.primitives.slice();
      primitives[primitiveIndex] = { ...prim, dynamic: true, vertexData: owned };
      this.meshDescriptors.set(id, { ...desc, primitives });
    }
    // CPU bounds/BVH derived from the original `Mesh` can no longer be trusted after vertex updates.
    this.meshSources.delete(id);
    this.meshLocalBounds.delete(id);
    this.meshBvhCache.delete(id);
    return true;
  }

  public getMeshHandle(id: string): MeshHandle | undefined {
    return this.meshHandles.get(id);
  }

  /** Number of line segments encoded in `mesh` (`0` for triangle-only meshes, ADR-0116). */
  public getMeshLineCount(id: string): number {
    return this.meshLineCounts.get(id) ?? 0;
  }

  /** Lazily build & cache a deduplicated `lines` wireframe handle for `handle` (ADR-0116). */
  public getWireframeMesh(handle: MeshHandle): MeshHandle {
    const cached = this.wireframeHandles.get(handle.id);
    if (cached) return cached;
    const source = this.meshSources.get(handle.id);
    if (!source) return handle;
    if (source.primitives.every((p) => p.triangleCount === 0)) {
      this.wireframeHandles.set(handle.id, handle);
      return handle;
    }
    const wireMesh = createWireframeMesh(source, `${source.id}__wireframe`);
    const wireHandle = this.uploadMesh(wireMesh, false);
    this.wireframeHandles.set(handle.id, wireHandle);
    return wireHandle;
  }

  public destroyMesh(id: string): void {
    const wire = this.wireframeHandles.get(id);
    this.wireframeHandles.delete(id);
    if (wire && wire.id !== id) this.destroyMesh(wire.id);
    const handle = this.meshHandles.get(id);
    if (!handle) return;
    this.backend.destroyMesh(handle);
    this.meshHandles.delete(id);
    this.meshDescriptors.delete(id);
    this.meshSources.delete(id);
    this.meshLocalBounds.delete(id);
    this.meshBvhCache.delete(id);
    this.meshLineCounts.delete(id);
    this.stats.gpuMeshes = this.meshHandles.size;
    this.recomputeMemoryStats();
  }

  public uploadTexture(desc: TextureDesc): TextureHandle {
    const existing = this.textureHandles.get(desc.id);
    if (existing) return existing;
    const handle = this.backend.createTexture(desc);
    // Callers may immediately reuse upload views, including views into larger buffers.
    this.textureDescriptors.set(desc.id, { ...desc, data: cloneTextureData(desc.data) });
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
    if (
      !handle ||
      !desc ||
      this.backend.isContextLost ||
      desc.format === 'depth24' ||
      desc.format === 'rgba16f' ||
      data.byteLength !== desc.width * desc.height * (desc.format === 'rgb8' ? 3 : 4)
    )
      return false;
    // Keep the previous snapshot intact if the backend throws.
    this.backend.updateTexture(handle, data);
    if (desc.data instanceof Uint8Array) desc.data.set(data);
    else this.textureDescriptors.set(id, { ...desc, data: new Uint8Array(data) });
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

  public uploadCubemap(desc: CubemapDesc): CubemapHandle {
    const existing = this.cubemapHandles.get(desc.id);
    if (existing) return existing;
    if (!this.backend.createCubemap) {
      throw new Error(`Backend "${this.backend.backendId}" does not support cubemaps.`);
    }
    const handle = this.backend.createCubemap(desc);
    this.cubemapDescriptors.set(desc.id, cloneCubemapDesc(desc));
    this.cubemapHandles.set(desc.id, handle);
    return handle;
  }

  public getCubemapHandle(id: string): CubemapHandle | undefined {
    return this.cubemapHandles.get(id);
  }

  public destroyCubemap(id: string): void {
    const handle = this.cubemapHandles.get(id);
    if (!handle) return;
    this.backend.destroyCubemap?.(handle);
    this.cubemapHandles.delete(id);
    this.cubemapDescriptors.delete(id);
  }

  public uploadTexture3D(desc: Texture3DDesc): Texture3DHandle {
    const existing = this.texture3dHandles.get(desc.id);
    if (existing) return existing;
    if (!this.backend.createTexture3D)
      throw new Error(`Backend "${this.backend.backendId}" lacks 3D textures.`);
    const handle = this.backend.createTexture3D(desc);
    this.texture3dDescriptors.set(desc.id, cloneTexture3DDesc(desc));
    this.texture3dHandles.set(desc.id, handle);
    return handle;
  }
  public getTexture3DHandle(id: string): Texture3DHandle | undefined {
    return this.texture3dHandles.get(id);
  }
  public updateTexture3D(id: string, data: Uint8Array): boolean {
    const handle = this.texture3dHandles.get(id);
    const desc = this.texture3dDescriptors.get(id);
    if (!handle || !desc || this.backend.isContextLost || !this.backend.updateTexture3D)
      return false;
    if (data.byteLength !== texture3DByteLength(desc)) return false;
    this.backend.updateTexture3D(handle, data);
    if (desc.data) desc.data.set(data);
    else this.texture3dDescriptors.set(id, { ...desc, data: new Uint8Array(data) });
    return true;
  }
  public destroyTexture3D(id: string): void {
    const handle = this.texture3dHandles.get(id);
    if (!handle) return;
    this.backend.destroyTexture3D?.(handle);
    this.texture3dHandles.delete(id);
    this.texture3dDescriptors.delete(id);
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
    return this.managed.ensureShadowMap(resolution);
  }

  public ensureLocalShadowMap(resolution: number): ShadowMapHandle {
    return this.managed.ensureLocalShadowMap(resolution);
  }

  public ensureSceneTarget(
    width: number,
    height: number,
    colorAttachments: number = 1,
    sampleCount: 1 | 4 = 1,
  ): FramebufferHandle {
    return this.managed.ensureSceneTarget(width, height, colorAttachments, sampleCount);
  }

  public ensureSceneCopyTarget(
    width: number,
    height: number,
    withDepthTexture: boolean,
    withColorMipmaps: boolean = false,
  ): FramebufferHandle {
    return this.managed.ensureSceneCopyTarget(width, height, withDepthTexture, withColorMipmaps);
  }

  public ensureDistortionTarget(width: number, height: number): FramebufferHandle {
    return this.managed.ensureDistortionTarget(width, height);
  }

  public handleContextLost(): void {
    this.managed.handleContextLost();
    this.transientPool.handleContextLost();
    this.recomputeMemoryStats();
  }

  public rebuildAll(): void {
    for (const [id, desc] of this.meshDescriptors.entries()) {
      this.meshHandles.set(id, this.backend.createMesh(desc));
    }
    for (const [id, desc] of this.textureDescriptors.entries()) {
      this.textureHandles.set(id, this.backend.createTexture(desc));
    }
    if (this.backend.createCubemap) {
      for (const [id, desc] of this.cubemapDescriptors.entries()) {
        this.cubemapHandles.set(id, this.backend.createCubemap(desc));
      }
    }
    if (this.backend.createTexture3D) {
      for (const [id, desc] of this.texture3dDescriptors.entries()) {
        this.texture3dHandles.set(id, this.backend.createTexture3D(desc));
      }
    }
    for (const [id, desc] of this.framebufferDescriptors.entries()) {
      this.framebufferHandles.set(id, this.backend.createFramebuffer(desc));
    }
  }

  public disposeAll(): void {
    this.managed.disposeAll();
    this.transientPool.disposeAll();
    for (const handle of this.meshHandles.values()) this.backend.destroyMesh(handle);
    for (const handle of this.textureHandles.values()) this.backend.destroyTexture(handle);
    for (const handle of this.cubemapHandles.values()) this.backend.destroyCubemap?.(handle);
    for (const handle of this.texture3dHandles.values()) this.backend.destroyTexture3D?.(handle);
    for (const handle of this.framebufferHandles.values()) this.backend.destroyFramebuffer(handle);

    this.meshHandles.clear();
    this.meshDescriptors.clear();
    this.meshSources.clear();
    this.meshLocalBounds.clear();
    this.meshBvhCache.clear();
    this.textureHandles.clear();
    this.textureDescriptors.clear();
    this.cubemapHandles.clear();
    this.cubemapDescriptors.clear();
    this.texture3dHandles.clear();
    this.texture3dDescriptors.clear();
    this.framebufferHandles.clear();
    this.framebufferDescriptors.clear();
    this.stats.gpuMeshes = 0;
    this.stats.gpuTextures = 0;
    this.stats.gpuFramebuffers = 0;
    this.stats.activeRenderTargets = 0;
    this.stats.geometryMemoryBytes = 0;
    this.stats.textureMemoryBytes = 0;
  }

  private recomputeMemoryStats(): void {
    const poolStats = this.transientPool.getStats();
    const mem = computeTrackerMemoryBytes(
      this.meshDescriptors.values(),
      this.textureDescriptors.values(),
      this.framebufferDescriptors.values(),
      this.managed.shadowMapHandle,
      this.managed.sceneTargetHandle,
      this.managed.sceneTargetColorAttachments,
      this.managed.sceneCopyTargetHandle,
      this.managed.sceneCopyHasDepthTexture,
      this.managed.sceneCopyHasColorMipmaps,
      this.managed.distortionTargetHandle,
      poolStats.estimatedMemoryBytes,
      this.managed.sceneTargetSampleCount,
    );
    this.stats.activeRenderTargets =
      this.managed.activeCount + this.framebufferHandles.size + poolStats.totalTargets;
    this.stats.geometryMemoryBytes = mem.geometryBytes;
    this.stats.textureMemoryBytes = mem.textureBytes;
  }
}
