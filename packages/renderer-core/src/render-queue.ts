import type { AABB, Matrix4 } from '@ure/math';
import type { MeshHandle } from './handles';
import type { Material } from './material';
import type { RenderCameraView } from './render-backend';

export interface RenderSubmissionItem {
  readonly mesh: MeshHandle;
  readonly material: Material;
  readonly worldMatrix: Matrix4;
  readonly worldBounds?: AABB | undefined;
  readonly renderOrder?: number | undefined;
  readonly layerMask?: number | undefined;
  readonly castShadow?: boolean | undefined;
  /** Optional contiguous column-major skinning matrices (`jointCount * 16` floats). */
  readonly jointMatrices?: Float32Array | null | undefined;
}

export interface QueuedRenderItem {
  mesh: MeshHandle;
  material: Material;
  worldMatrix: Matrix4;
  renderOrder: number;
  distanceSq: number;
  shadingSortKey: number;
  castShadow: boolean;
  jointMatrices: Float32Array | null;
}

function compareOpaque(a: QueuedRenderItem, b: QueuedRenderItem): number {
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  if (a.shadingSortKey !== b.shadingSortKey) return a.shadingSortKey - b.shadingSortKey;
  if (a.mesh.id !== b.mesh.id) return a.mesh.id < b.mesh.id ? -1 : 1;
  // Front-to-back reduces overdraw on mobile tile GPUs
  return a.distanceSq - b.distanceSq;
}

function compareTransparent(a: QueuedRenderItem, b: QueuedRenderItem): number {
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  // Back-to-front for correct alpha blending
  return b.distanceSq - a.distanceSq;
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
  ): boolean {
    if (item.layerMask !== undefined && (item.layerMask & layerMask) === 0) {
      this._culledCount++;
      return false;
    }

    if (item.worldBounds && !item.worldBounds.isEmpty()) {
      if (!camera.frustum.intersectsAABB(item.worldBounds)) {
        this._culledCount++;
        return false;
      }
    }

    const e = item.worldMatrix.elements;
    const dx = (e[12] ?? 0) - camera.worldPosition.x;
    const dy = (e[13] ?? 0) - camera.worldPosition.y;
    const dz = (e[14] ?? 0) - camera.worldPosition.z;
    const distanceSq = dx * dx + dy * dy + dz * dz;

    const renderOrder = item.renderOrder ?? 0;
    const shadingSortKey =
      item.material.shadingModel === 'unlit'
        ? 0
        : item.material.shadingModel === 'lit-basic'
          ? 1
          : 2;
    const castShadow = item.castShadow ?? item.material.castShadow;
    const jointMatrices = item.jointMatrices ?? null;

    const targetPool = item.material.isDistortion
      ? this.distortionPool
      : item.material.isWater
        ? this.waterPool
        : item.material.isRefractive
          ? this.refractionPool
          : item.material.isTransparent
            ? this.transparentPool
            : this.opaquePool;
    const targetList = item.material.isDistortion
      ? this._distortionItems
      : item.material.isWater
        ? this._waterItems
        : item.material.isRefractive
          ? this._refractionItems
          : item.material.isTransparent
            ? this._transparentItems
            : this._opaqueItems;

    const idx = targetList.length;
    let slot = targetPool[idx];
    if (!slot) {
      slot = {
        mesh: item.mesh,
        material: item.material,
        worldMatrix: item.worldMatrix,
        renderOrder,
        distanceSq,
        shadingSortKey,
        castShadow,
        jointMatrices,
      };
      targetPool.push(slot);
    } else {
      slot.mesh = item.mesh;
      slot.material = item.material;
      slot.worldMatrix = item.worldMatrix;
      slot.renderOrder = renderOrder;
      slot.distanceSq = distanceSq;
      slot.shadingSortKey = shadingSortKey;
      slot.castShadow = castShadow;
      slot.jointMatrices = jointMatrices;
    }
    targetList.push(slot);

    this._submittedCount++;
    return true;
  }

  public sort(): void {
    this._opaqueItems.sort(compareOpaque);
    this._waterItems.sort(compareTransparent);
    this._refractionItems.sort(compareTransparent);
    this._distortionItems.sort(compareTransparent);
    this._transparentItems.sort(compareTransparent);
  }
}
