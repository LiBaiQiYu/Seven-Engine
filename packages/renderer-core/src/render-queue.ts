import { AABB, type Matrix4 } from '@ure/math';
import type { MeshHandle } from './handles';
import type { RenderLodLevel } from './lod';
import type { Material } from './material';
import type { RenderCameraView } from './render-backend';

export interface RenderSubmissionItem {
  readonly mesh: MeshHandle;
  readonly material: Material;
  readonly worldMatrix: Matrix4;
  /** Explicit world-space bounds (skip if omitted and engine derives from mesh upload bounds). */
  readonly worldBounds?: AABB | undefined;
  /** Optional local-space bounds override used for automatic world-space frustum culling. */
  readonly localBounds?: AABB | undefined;
  readonly renderOrder?: number | undefined;
  readonly layerMask?: number | undefined;
  readonly castShadow?: boolean | undefined;
  /** Optional contiguous column-major skinning matrices (`jointCount * 16` floats). */
  readonly jointMatrices?: Float32Array | null | undefined;
  /** Optional discrete LOD levels (LOD 1..N) selected by projected screen radius (ADR-0127). */
  readonly lods?: readonly RenderLodLevel[] | undefined;
}

/** Per-submission effective overrides used by LOD selection without allocating a new item. */
export interface RenderSubmissionOverride {
  readonly mesh?: MeshHandle | undefined;
  readonly material?: Material | undefined;
  readonly worldBounds?: AABB | undefined;
  readonly localBounds?: AABB | undefined;
  readonly renderOrder?: number | undefined;
  readonly layerMask?: number | undefined;
  readonly castShadow?: boolean | undefined;
  readonly jointMatrices?: Float32Array | null | undefined;
}

export interface QueuedRenderItem {
  mesh: MeshHandle;
  material: Material;
  materialId: string;
  worldMatrix: Matrix4;
  readonly worldBounds: AABB;
  hasWorldBounds: boolean;
  renderOrder: number;
  distanceSq: number;
  shadingSortKey: number;
  pipelineSortKey: number;
  blendSortKey: number;
  refractionLayerKey: number;
  castShadow: boolean;
  jointMatrices: Float32Array | null;
}

function compareOpaque(a: QueuedRenderItem, b: QueuedRenderItem): number {
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  if (a.shadingSortKey !== b.shadingSortKey) return a.shadingSortKey - b.shadingSortKey;
  if (a.pipelineSortKey !== b.pipelineSortKey) return a.pipelineSortKey - b.pipelineSortKey;
  if (a.materialId !== b.materialId) return a.materialId < b.materialId ? -1 : 1;
  if (a.mesh.id !== b.mesh.id) return a.mesh.id < b.mesh.id ? -1 : 1;
  // Front-to-back reduces overdraw on mobile tile GPUs
  return a.distanceSq - b.distanceSq;
}

function compareTransparent(a: QueuedRenderItem, b: QueuedRenderItem): number {
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  // Back-to-front for correct alpha / premultiplied blending; tie-break by blend layer then mesh ID
  const distDiff = b.distanceSq - a.distanceSq;
  if (Math.abs(distDiff) > 1e-4) return distDiff;
  if (a.blendSortKey !== b.blendSortKey) return a.blendSortKey - b.blendSortKey;
  if (a.mesh.id !== b.mesh.id) return a.mesh.id < b.mesh.id ? -1 : 1;
  return 0;
}

function compareRefraction(a: QueuedRenderItem, b: QueuedRenderItem): number {
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  // Render planar water refraction before curved volumetric lenses/shields at equal renderOrder
  if (a.refractionLayerKey !== b.refractionLayerKey) {
    return a.refractionLayerKey - b.refractionLayerKey;
  }
  const distDiff = b.distanceSq - a.distanceSq;
  if (Math.abs(distDiff) > 1e-4) return distDiff;
  if (a.mesh.id !== b.mesh.id) return a.mesh.id < b.mesh.id ? -1 : 1;
  return 0;
}

/**
 * Reusable frustum-culling and state-sorted render queue (URE-TD-001 §9.1).
 * Reuses internal item buffers across frames to keep per-frame heap allocations near zero.
 */
export class RenderQueue {
  private readonly opaquePool: QueuedRenderItem[] = [];
  private readonly waterPool: QueuedRenderItem[] = [];
  private readonly refractionPool: QueuedRenderItem[] = [];
  private readonly distortionPool: QueuedRenderItem[] = [];
  private readonly transparentPool: QueuedRenderItem[] = [];
  private readonly _opaqueItems: QueuedRenderItem[] = [];
  private readonly _waterItems: QueuedRenderItem[] = [];
  private readonly _refractionItems: QueuedRenderItem[] = [];
  private readonly _distortionItems: QueuedRenderItem[] = [];
  private readonly _transparentItems: QueuedRenderItem[] = [];

  private _submittedCount = 0;
  private _culledCount = 0;

  public get opaqueItems(): readonly QueuedRenderItem[] {
    return this._opaqueItems;
  }

  public get waterItems(): readonly QueuedRenderItem[] {
    return this._waterItems;
  }

  public get refractionItems(): readonly QueuedRenderItem[] {
    return this._refractionItems;
  }

  public get distortionItems(): readonly QueuedRenderItem[] {
    return this._distortionItems;
  }

  public get transparentItems(): readonly QueuedRenderItem[] {
    return this._transparentItems;
  }

  public get submittedCount(): number {
    return this._submittedCount;
  }

  public get culledCount(): number {
    return this._culledCount;
  }

  public clear(): void {
    this._opaqueItems.length = 0;
    this._waterItems.length = 0;
    this._refractionItems.length = 0;
    this._distortionItems.length = 0;
    this._transparentItems.length = 0;
    this._submittedCount = 0;
    this._culledCount = 0;
  }

  public submit(
    item: RenderSubmissionItem,
    camera: RenderCameraView,
    layerMask: number = 0xffffffff,
    derivedWorldBounds?: AABB | null,
    override?: RenderSubmissionOverride,
  ): boolean {
    const itemLayerMask = override?.layerMask ?? item.layerMask;
    if (itemLayerMask !== undefined && (itemLayerMask & layerMask) === 0) {
      this._culledCount++;
      return false;
    }

    const bounds = override?.worldBounds ?? item.worldBounds ?? derivedWorldBounds ?? null;
    if (bounds && !bounds.isEmpty()) {
      if (!camera.frustum.intersectsAABB(bounds)) {
        this._culledCount++;
        return false;
      }
    }

    const material = override?.material ?? item.material;
    const mesh = override?.mesh ?? item.mesh;
    const e = item.worldMatrix.elements;
    const dx = (e[12] ?? 0) - camera.worldPosition.x;
    const dy = (e[13] ?? 0) - camera.worldPosition.y;
    const dz = (e[14] ?? 0) - camera.worldPosition.z;
    const distanceSq = dx * dx + dy * dy + dz * dz;

    const renderOrder = override?.renderOrder ?? item.renderOrder ?? 0;
    const shadingSortKey =
      material.shadingModel === 'unlit' ? 0 : material.shadingModel === 'lit-basic' ? 1 : 2;
    const blendSortKey =
      material.blendMode === 'alpha' ? 0 : material.blendMode === 'premultiplied' ? 1 : 2;
    const refractionLayerKey =
      material.refractionStyle === 'water' ? 0 : material.refractionStyle === 'lens' ? 1 : 2;
    const castShadow = override?.castShadow ?? item.castShadow ?? material.castShadow;
    const jointMatrices = override?.jointMatrices ?? item.jointMatrices ?? null;
    const cullKey = material.cullMode === 'none' ? 0 : material.cullMode === 'front' ? 1 : 2;
    const pipelineSortKey =
      (material.alphaMode === 'mask' ? 1 : 0) |
      (cullKey << 1) |
      ((material.isTerrainSplat ? 1 : 0) << 3) |
      ((material.normalTexture ? 1 : 0) << 4) |
      ((jointMatrices && jointMatrices.length >= 16 ? 1 : 0) << 5) |
      ((material.shaderExtension ? 1 : 0) << 6) |
      ((material.depthWrite ? 1 : 0) << 7) |
      ((material.wireframe ? 1 : 0) << 8);

    const targetPool = material.isDistortion
      ? this.distortionPool
      : material.isWater
        ? this.waterPool
        : material.isRefractive
          ? this.refractionPool
          : material.isTransparent
            ? this.transparentPool
            : this.opaquePool;
    const targetList = material.isDistortion
      ? this._distortionItems
      : material.isWater
        ? this._waterItems
        : material.isRefractive
          ? this._refractionItems
          : material.isTransparent
            ? this._transparentItems
            : this._opaqueItems;

    const idx = targetList.length;
    let slot = targetPool[idx];
    if (!slot) {
      slot = {
        mesh,
        material,
        materialId: material.id,
        worldMatrix: item.worldMatrix,
        worldBounds: new AABB(),
        hasWorldBounds: false,
        renderOrder,
        distanceSq,
        shadingSortKey,
        pipelineSortKey,
        blendSortKey,
        refractionLayerKey,
        castShadow,
        jointMatrices,
      };
      targetPool.push(slot);
    } else {
      slot.mesh = mesh;
      slot.material = material;
      slot.materialId = material.id;
      slot.worldMatrix = item.worldMatrix;
      slot.renderOrder = renderOrder;
      slot.distanceSq = distanceSq;
      slot.shadingSortKey = shadingSortKey;
      slot.pipelineSortKey = pipelineSortKey;
      slot.blendSortKey = blendSortKey;
      slot.refractionLayerKey = refractionLayerKey;
      slot.castShadow = castShadow;
      slot.jointMatrices = jointMatrices;
    }
    if (bounds && !bounds.isEmpty()) {
      slot.worldBounds.copy(bounds);
      slot.hasWorldBounds = true;
    } else {
      slot.hasWorldBounds = false;
    }
    targetList.push(slot);

    this._submittedCount++;
    return true;
  }

  public sort(): void {
    this._opaqueItems.sort(compareOpaque);
    this._waterItems.sort(compareTransparent);
    this._refractionItems.sort(compareRefraction);
    this._distortionItems.sort(compareTransparent);
    this._transparentItems.sort(compareTransparent);
  }
}
