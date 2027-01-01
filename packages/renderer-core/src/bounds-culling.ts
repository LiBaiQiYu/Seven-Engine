import { AABB } from '@ure/math';
import type { MeshHandle } from './handles';
import { type InstancedMeshBatch, computeInstancedMeshBounds } from './instanced-mesh';
import { computeScreenSpaceRadius, selectLodLevelIndex } from './lod';
import type { Material } from './material';
import type { RenderCameraView } from './render-backend';
import type { RenderQueue, RenderSubmissionItem, RenderSubmissionOverride } from './render-queue';

/** Read-only lookup for uploaded mesh local-space bounds. */
export interface MeshLocalBoundsLookup {
  getMeshLocalBounds(id: string): AABB | undefined;
}

interface MutableLodOverride {
  mesh?: MeshHandle | undefined;
  material?: Material | undefined;
  worldBounds?: AABB | undefined;
  localBounds?: AABB | undefined;
  renderOrder?: number | undefined;
  layerMask?: number | undefined;
  castShadow?: boolean | undefined;
  jointMatrices?: Float32Array | null | undefined;
}

/**
 * Reusable per-frame scene culler: derives world bounds for mesh submissions from uploaded
 * mesh bounds and caches aggregate bounds for instanced batches by version (ADR-0106).
 */
export class SceneCuller {
  private readonly cache = new Map<
    string,
    {
      version: number;
      data: Float32Array;
      count: number;
      localBounds: AABB;
      bounds: AABB;
    }
  >();
  private readonly visibleBatches: InstancedMeshBatch[] = [];
  private readonly visibleBatchBounds: (AABB | null)[] = [];
  private readonly unversionedBoundsPool: AABB[] = [];
  private readonly scratchBatchBounds = new AABB();
  private readonly scratchSubmissionBounds = new AABB();
  private readonly lodOverride: MutableLodOverride = {};
  private _lodSelections = 0;

  public get visible(): readonly InstancedMeshBatch[] {
    return this.visibleBatches;
  }

  /** World-space aggregate bounds parallel to `visible` for per-cascade shadow culling. */
  public get visibleBounds(): readonly (AABB | null)[] {
    return this.visibleBatchBounds;
  }

  /** Number of submissions that used a higher LOD during the latest `submitSubmissions`. */
  public get lodSelections(): number {
    return this._lodSelections;
  }

  public submitSubmissions(
    queue: RenderQueue,
    items: readonly RenderSubmissionItem[],
    camera: RenderCameraView,
    layerMask: number,
    lookup: MeshLocalBoundsLookup,
  ): void {
    this._lodSelections = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      let bounds = item.worldBounds ?? null;
      if (!bounds) {
        const localBounds = item.localBounds ?? lookup.getMeshLocalBounds(item.mesh.id);
        if (localBounds && !localBounds.isEmpty()) {
          bounds = this.scratchSubmissionBounds
            .copy(localBounds)
            .transformByMatrix4(item.worldMatrix);
        }
      }
      let override: RenderSubmissionOverride | undefined;
      const lods = item.lods;
      if (lods && lods.length > 0 && bounds && !bounds.isEmpty()) {
        const screenRadius = computeScreenSpaceRadius(bounds, camera);
        const index = selectLodLevelIndex(screenRadius, lods);
        const lod = index >= 0 ? lods[index] : undefined;
        if (lod) {
          const o = this.lodOverride;
          o.mesh = lod.mesh;
          o.material = lod.material ?? item.material;
          o.worldBounds = lod.worldBounds ?? bounds;
          o.localBounds = lod.localBounds;
          o.renderOrder = lod.renderOrder ?? item.renderOrder;
          o.layerMask = lod.layerMask ?? item.layerMask;
          o.castShadow = lod.castShadow ?? item.castShadow;
          o.jointMatrices = lod.jointMatrices ?? item.jointMatrices;
          override = o;
        }
      }
      if (queue.submit(item, camera, layerMask, bounds, override) && override) {
        this._lodSelections++;
      }
    }
  }

  public cull(
    camera: RenderCameraView,
    batches: readonly InstancedMeshBatch[],
    lookup: MeshLocalBoundsLookup,
  ): number {
    this.visibleBatches.length = 0;
    this.visibleBatchBounds.length = 0;
    let culled = 0;
    let unversionedIdx = 0;
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      if (!batch) continue;
      const bounds = this.resolveWorldBounds(batch, lookup);
      if (bounds && !bounds.isEmpty() && !camera.frustum.intersectsAABB(bounds)) {
        culled++;
        continue;
      }
      this.visibleBatches.push(batch);
      if (!bounds || bounds.isEmpty()) {
        this.visibleBatchBounds.push(null);
      } else if (bounds === this.scratchBatchBounds) {
        let pooled = this.unversionedBoundsPool[unversionedIdx];
        if (!pooled) {
          pooled = new AABB();
          this.unversionedBoundsPool.push(pooled);
        }
        pooled.copy(bounds);
        unversionedIdx++;
        this.visibleBatchBounds.push(pooled);
      } else {
        this.visibleBatchBounds.push(bounds);
      }
    }
    return culled;
  }

  public clear(): void {
    this.cache.clear();
    this.visibleBatches.length = 0;
    this.visibleBatchBounds.length = 0;
  }

  private resolveWorldBounds(
    batch: InstancedMeshBatch,
    lookup: MeshLocalBoundsLookup,
  ): AABB | null {
    if (batch.worldBounds) return batch.worldBounds;
    const localBounds = lookup.getMeshLocalBounds(batch.mesh.id);
    if (!localBounds || localBounds.isEmpty()) return null;
    if (batch.version === undefined) {
      return computeInstancedMeshBounds(batch, localBounds, this.scratchBatchBounds);
    }
    let cached = this.cache.get(batch.id);
    if (
      cached &&
      cached.version === batch.version &&
      cached.data === batch.instanceData &&
      cached.count === batch.instanceCount &&
      cached.localBounds === localBounds
    ) {
      return cached.bounds;
    }
    if (!cached) {
      cached = {
        version: batch.version,
        data: batch.instanceData,
        count: batch.instanceCount,
        localBounds,
        bounds: new AABB(),
      };
      this.cache.set(batch.id, cached);
    }
    cached.version = batch.version;
    cached.data = batch.instanceData;
    cached.count = batch.instanceCount;
    cached.localBounds = localBounds;
    computeInstancedMeshBounds(batch, localBounds, cached.bounds);
    return cached.bounds;
  }
}
