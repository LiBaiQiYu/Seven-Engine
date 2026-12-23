import { LifecycleStateError, type QualityProfile, type ViewportMetrics } from '@ure/core';
import type { Mesh } from '@ure/geometry';
import { AABB, Matrix3, Matrix4 } from '@ure/math';
import {
  type CoreEnvironment,
  type CoreFrameStats,
  type CoreRenderItem,
  type ICoreRenderBackend,
  computeCoreShadowMatrix,
  createCoreEnvironment,
  createEmptyCoreFrameStats,
} from './core-types';
import {
  type CubemapDesc,
  type CubemapHandle,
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
import type { ClearOptions, RenderPipelineState } from './pipeline-state';
import { pipelineStatesEqual, resolveTransformPipelineState } from './pipeline-state';
import type { RenderCameraView } from './render-backend';

const CORE_SCENE_TARGET_ID = '__ure_core_scene_target__';
const CORE_SHADOW_MAP_ID = '__ure_core_dir_shadow__';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

interface QueuedCoreEntry {
  item: CoreRenderItem;
  distanceSq: number;
}

/**
 * Lightweight 4-stage PBR/Unlit renderer (shadow, opaque, transparent, basic HDR postprocess)
 * carrying zero optional terrain/water/sky/VFX/post-FX modules (ADR-0091).
 */
export class CoreRenderer {
  public readonly backend: ICoreRenderBackend;
  public readonly environment: CoreEnvironment;

  private readonly meshDescs = new Map<string, GpuMeshDesc>();
  private readonly meshHandles = new Map<string, MeshHandle>();
  private readonly meshBounds = new Map<string, AABB>();
  private readonly textureDescs = new Map<string, TextureDesc>();
  private readonly textureHandles = new Map<string, TextureHandle>();
  private readonly cubemapDescs = new Map<string, CubemapDesc>();
  private readonly cubemapHandles = new Map<string, CubemapHandle>();
  private shadowMap: ShadowMapHandle | null = null;
  private sceneTarget: FramebufferHandle | null = null;
  private sceneTargetSamples: 1 | 4 = 1;

  private readonly opaqueQueue: QueuedCoreEntry[] = [];
  private readonly transparentQueue: QueuedCoreEntry[] = [];
  private readonly scratchAabb = new AABB();
  private readonly scratchNormal = new Matrix3();
  private readonly lightVP = new Matrix4();
  private readonly _stats: CoreFrameStats = createEmptyCoreFrameStats();

  private readonly unsubLost: () => void;
  private readonly unsubRestored: () => void;
  private disposed = false;

  public constructor(backend: ICoreRenderBackend, environment?: CoreEnvironment) {
    this.backend = backend;
    this.environment = environment ?? createCoreEnvironment();
    this.unsubLost = this.backend.onContextLost(() => {
      this.shadowMap = null;
      this.sceneTarget = null;
      this._stats.activeRenderTargets = 0;
    });
    this.unsubRestored = this.backend.onContextRestored(() => {
      if (this.disposed) return;
      for (const [id, desc] of this.meshDescs.entries()) {
        this.meshHandles.set(id, this.backend.createMesh(desc));
      }
      for (const [id, desc] of this.textureDescs.entries()) {
        this.textureHandles.set(id, this.backend.createTexture(desc));
      }
      if (this.backend.createCubemap) {
        for (const [id, desc] of this.cubemapDescs.entries()) {
          this.cubemapHandles.set(id, this.backend.createCubemap(desc));
        }
      }
    });
  }

  public get stats(): Readonly<CoreFrameStats> {
    return this._stats;
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  public applyQualityProfile(profile: QualityProfile): void {
    this.environment.shadows.resolution = profile.shadowMapSize;
  }

  public uploadMesh(mesh: Mesh, dynamic: boolean = false): MeshHandle {
    if (this.disposed) throw new LifecycleStateError('CoreRenderer is disposed.');
    const existing = this.meshHandles.get(mesh.id);
    if (existing) {
      this.meshBounds.set(mesh.id, mesh.bounds.clone());
      return existing;
    }
    const desc = meshToGpuMeshDesc(mesh, dynamic);
    const handle = this.backend.createMesh(desc);
    this.meshDescs.set(mesh.id, desc);
    this.meshHandles.set(mesh.id, handle);
    this.meshBounds.set(mesh.id, mesh.bounds.clone());
    this._stats.gpuMeshes = this.meshHandles.size;
    return handle;
  }

  public updateMeshVertices(id: string, primitiveIndex: number, vertexData: Float32Array): boolean {
    const handle = this.meshHandles.get(id);
    const desc = this.meshDescs.get(id);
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
    ) {
      return false;
    }
    if (this.backend.updateMeshVertices(handle, primitiveIndex, vertexData) === false) return false;
    if (prim.dynamic) {
      prim.vertexData.set(vertexData);
    } else {
      const owned = prim.vertexData.slice();
      owned.set(vertexData);
      const primitives = desc.primitives.slice();
      primitives[primitiveIndex] = { ...prim, dynamic: true, vertexData: owned };
      this.meshDescs.set(id, { ...desc, primitives });
    }
    this.meshBounds.delete(id);
    return true;
  }

  public getMeshHandle(id: string): MeshHandle | undefined {
    return this.meshHandles.get(id);
  }

  public destroyMesh(id: string): void {
    const handle = this.meshHandles.get(id);
    if (!handle) return;
    this.backend.destroyMesh(handle);
    this.meshHandles.delete(id);
    this.meshDescs.delete(id);
    this.meshBounds.delete(id);
    this._stats.gpuMeshes = this.meshHandles.size;
  }

  public uploadTexture(desc: TextureDesc): TextureHandle {
    if (this.disposed) throw new LifecycleStateError('CoreRenderer is disposed.');
    const existing = this.textureHandles.get(desc.id);
    if (existing) return existing;
    const handle = this.backend.createTexture(desc);
    this.textureDescs.set(desc.id, { ...desc, data: cloneTextureData(desc.data) });
    this.textureHandles.set(desc.id, handle);
    this._stats.gpuTextures = this.textureHandles.size;
    return handle;
  }

  public updateTexture(id: string, data: Uint8Array): boolean {
    const handle = this.textureHandles.get(id);
    const desc = this.textureDescs.get(id);
    if (
      !handle ||
      !desc ||
      this.backend.isContextLost ||
      desc.format === 'depth24' ||
      desc.format === 'rgba16f' ||
      data.byteLength !== desc.width * desc.height * (desc.format === 'rgb8' ? 3 : 4)
    ) {
      return false;
    }
    this.backend.updateTexture(handle, data);
    if (desc.data instanceof Uint8Array) desc.data.set(data);
    else this.textureDescs.set(id, { ...desc, data: new Uint8Array(data) });
    return true;
  }

  public getTextureHandle(id: string): TextureHandle | undefined {
    return this.textureHandles.get(id);
  }

  public destroyTexture(id: string): void {
    const handle = this.textureHandles.get(id);
    if (!handle) return;
    this.backend.destroyTexture(handle);
    this.textureHandles.delete(id);
    this.textureDescs.delete(id);
    this._stats.gpuTextures = this.textureHandles.size;
  }

  public uploadCubemap(desc: CubemapDesc): CubemapHandle {
    if (this.disposed) throw new LifecycleStateError('CoreRenderer is disposed.');
    const existing = this.cubemapHandles.get(desc.id);
    if (existing) return existing;
    if (!this.backend.createCubemap) {
      throw new Error(`Backend "${this.backend.backendId}" does not support cubemaps.`);
    }
    const handle = this.backend.createCubemap(desc);
    this.cubemapDescs.set(desc.id, cloneCubemapDesc(desc));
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
    this.cubemapDescs.delete(id);
  }

  public renderFrame(
    camera: RenderCameraView,
    viewport: ViewportMetrics,
    items: readonly CoreRenderItem[],
    clearOverride?: ClearOptions,
  ): Readonly<CoreFrameStats> {
    const startMs = nowMs();
    this._stats.drawCalls = 0;
    this._stats.shadowDrawCalls = 0;
    this._stats.triangles = 0;
    this._stats.vertices = 0;
    this._stats.submittedObjects = 0;
    this._stats.culledObjects = 0;
    this._stats.postProcessActive = false;

    if (this.disposed || this.backend.isContextLost) {
      this._stats.renderSubmitTimeMs = nowMs() - startMs;
      return this._stats;
    }

    this.opaqueQueue.length = 0;
    this.transparentQueue.length = 0;
    const camPos = camera.worldPosition;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || item.visible === false) continue;
      this._stats.submittedObjects++;
      const localBounds = item.localBounds ?? this.meshBounds.get(item.mesh.id);
      if (localBounds && !localBounds.isEmpty()) {
        this.scratchAabb.copy(localBounds).transformByMatrix4(item.worldMatrix);
        if (!camera.frustum.intersectsAABB(this.scratchAabb)) {
          this._stats.culledObjects++;
          continue;
        }
      }
      const m = item.worldMatrix.elements;
      const dx = (m[12] ?? 0) - camPos.x;
      const dy = (m[13] ?? 0) - camPos.y;
      const dz = (m[14] ?? 0) - camPos.z;
      const entry: QueuedCoreEntry = { item, distanceSq: dx * dx + dy * dy + dz * dz };
      if (item.material.isTransparent) this.transparentQueue.push(entry);
      else this.opaqueQueue.push(entry);
    }
    this.opaqueQueue.sort((a, b) => a.distanceSq - b.distanceSq);
    this.transparentQueue.sort((a, b) => b.distanceSq - a.distanceSq);

    const shadowsEnabled = this.environment.shadows.enabled && this.environment.sun.castShadow;
    const activeShadow = shadowsEnabled
      ? this.ensureShadowMap(this.environment.shadows.resolution)
      : null;
    const activeLightVP = activeShadow
      ? computeCoreShadowMatrix(
          this.environment.sun.direction,
          this.environment.shadows,
          this.lightVP,
          this.backend.clipDepth,
        )
      : null;

    if (activeShadow && activeLightVP) {
      this.backend.beginShadowPass(activeShadow);
      for (let i = 0; i < this.opaqueQueue.length; i++) {
        const entry = this.opaqueQueue[i];
        if (!entry || !entry.item.material.castShadow) continue;
        for (let p = 0; p < entry.item.mesh.primitiveCount; p++) {
          this.backend.drawShadowCaster({
            mesh: entry.item.mesh,
            primitiveIndex: p,
            modelMatrix: entry.item.worldMatrix,
            lightViewProjection: activeLightVP,
          });
          this._stats.shadowDrawCalls++;
        }
      }
      this.backend.endShadowPass();
    }

    const coreSamples: 1 | 4 = (this.environment.postProcess.msaaSamples ?? 1) >= 4 ? 4 : 1;
    const activeSceneTarget = this.environment.postProcess.enabled
      ? this.ensureSceneTarget(viewport.physicalWidth, viewport.physicalHeight, coreSamples)
      : null;
    this._stats.activeRenderTargets = (activeShadow ? 1 : 0) + (activeSceneTarget ? 1 : 0);

    const clear: ClearOptions = clearOverride ?? {
      clearColor: true,
      clearDepth: true,
      color: this.environment.clearColor,
      depth: 1,
    };

    this.backend.bindFramebuffer(activeSceneTarget);
    this.backend.beginFrame(viewport, clear);

    let lastState: RenderPipelineState | null = null;
    const drawList = (list: readonly QueuedCoreEntry[]) => {
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (!entry) continue;
        const { mesh, material, worldMatrix } = entry.item;
        const state = resolveTransformPipelineState(
          material.toPipelineState(),
          worldMatrix.elements,
        );
        if (!lastState || !pipelineStatesEqual(lastState, state)) {
          this.backend.setPipelineState(state);
          lastState = state;
        }
        this.scratchNormal.normalFromMatrix4(worldMatrix);
        for (let p = 0; p < mesh.primitiveCount; p++) {
          this.backend.drawMeshPrimitive({
            mesh,
            primitiveIndex: p,
            material,
            modelMatrix: worldMatrix,
            normalMatrix: this.scratchNormal,
            camera,
            environment: this.environment,
            shadowMap: activeShadow,
            lightViewProjection: activeLightVP,
            applyOutputEncoding: activeSceneTarget === null,
          });
          this._stats.drawCalls++;
        }
        this._stats.triangles += mesh.triangleCount;
        this._stats.vertices += mesh.vertexCount;
      }
    };

    drawList(this.opaqueQueue);
    drawList(this.transparentQueue);

    if (activeSceneTarget) {
      this.backend.renderPostProcess(activeSceneTarget, viewport, this.environment.postProcess);
      this._stats.postProcessActive = true;
    }

    this.backend.endFrame();
    this._stats.compiledPrograms = this.backend.getCompiledProgramCount?.() ?? 0;
    this._stats.renderSubmitTimeMs = nowMs() - startMs;
    return this._stats;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubLost();
    this.unsubRestored();
    if (this.shadowMap) {
      this.backend.destroyShadowMap(this.shadowMap);
      this.shadowMap = null;
    }
    if (this.sceneTarget) {
      this.backend.destroyFramebuffer(this.sceneTarget);
      this.sceneTarget = null;
    }
    for (const h of this.meshHandles.values()) this.backend.destroyMesh(h);
    for (const h of this.textureHandles.values()) this.backend.destroyTexture(h);
    for (const h of this.cubemapHandles.values()) this.backend.destroyCubemap?.(h);
    this.meshHandles.clear();
    this.meshDescs.clear();
    this.meshBounds.clear();
    this.textureHandles.clear();
    this.textureDescs.clear();
    this.cubemapHandles.clear();
    this.cubemapDescs.clear();
    this._stats.gpuMeshes = 0;
    this._stats.gpuTextures = 0;
    this._stats.activeRenderTargets = 0;
  }

  private ensureShadowMap(resolution: number): ShadowMapHandle {
    const desired = Math.max(128, Math.round(resolution));
    if (this.shadowMap && this.shadowMap.resolution === desired) return this.shadowMap;
    if (this.shadowMap) {
      this.backend.destroyShadowMap(this.shadowMap);
      this.shadowMap = null;
    }
    this.shadowMap = this.backend.createShadowMap(CORE_SHADOW_MAP_ID, desired);
    return this.shadowMap;
  }

  private ensureSceneTarget(width: number, height: number, samples: 1 | 4 = 1): FramebufferHandle {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (
      this.sceneTarget &&
      this.sceneTarget.width === w &&
      this.sceneTarget.height === h &&
      this.sceneTargetSamples === samples
    ) {
      return this.sceneTarget;
    }
    if (this.sceneTarget) {
      this.backend.destroyFramebuffer(this.sceneTarget);
      this.sceneTarget = null;
    }
    this.sceneTarget = this.backend.createFramebuffer({
      id: CORE_SCENE_TARGET_ID,
      width: w,
      height: h,
      colorAttachments: 1,
      depthAttachment: true,
      depthTexture: false,
      sampleCount: samples,
    });
    this.sceneTargetSamples = samples;
    return this.sceneTarget;
  }
}
