import type { InstancedMeshBatch } from './instanced-mesh';
import type { FrameRenderStats, IRenderBackend, RenderCameraView } from './render-backend';
import type { CsmFrameData } from './csm';
import type { ShadowMapHandle } from './handles';
import type { RenderEnvironment } from './lighting';
import type { Matrix4 } from '@ure/math';

interface SortedInstancedBatch {
  batch: InstancedMeshBatch;
  distanceSq: number;
}

function computeBatchDistanceSq(
  batch: InstancedMeshBatch,
  camX: number,
  camY: number,
  camZ: number,
): number {
  const d = batch.instanceData;
  const n = batch.instanceCount;
  if (n <= 0) return 0;
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < n; i++) {
    const base = i * 20;
    sx += d[base + 12] ?? 0;
    sy += d[base + 13] ?? 0;
    sz += d[base + 14] ?? 0;
  }
  const inv = 1 / n;
  const dx = sx * inv - camX;
  const dy = sy * inv - camY;
  const dz = sz * inv - camZ;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Reusable zero-steady-state-allocation sorter submitting transparent `InstancedMeshBatch`
 * entries back-to-front by batch centroid distance during `TransparentRenderPass` (ADR-0099).
 */
export class TransparentInstancedBatchSorter {
  private readonly pool: SortedInstancedBatch[] = [];
  private readonly active: SortedInstancedBatch[] = [];

  public execute(
    backend: IRenderBackend,
    camera: RenderCameraView,
    environment: RenderEnvironment,
    shadowMap: ShadowMapHandle | null,
    lightViewProjection: Matrix4 | null,
    csm: CsmFrameData | null,
    applyOutputEncodingInMainPass: boolean,
    instancedMeshBatches: readonly InstancedMeshBatch[],
    stats: FrameRenderStats,
  ): void {
    if (!backend.drawInstancedMesh || instancedMeshBatches.length === 0) return;

    this.active.length = 0;
    const { x: cx, y: cy, z: cz } = camera.worldPosition;
    for (let i = 0; i < instancedMeshBatches.length; i++) {
      const batch = instancedMeshBatches[i];
      if (!batch || batch.instanceCount <= 0 || !batch.material.isTransparent) continue;
      const distSq = computeBatchDistanceSq(batch, cx, cy, cz);
      const idx = this.active.length;
      let slot = this.pool[idx];
      if (!slot) {
        slot = { batch, distanceSq: distSq };
        this.pool.push(slot);
      } else {
        slot.batch = batch;
        slot.distanceSq = distSq;
      }
      this.active.push(slot);
    }

    if (this.active.length === 0) return;
    this.active.sort((a, b) => b.distanceSq - a.distanceSq);

    for (let i = 0; i < this.active.length; i++) {
      const entry = this.active[i];
      if (!entry) continue;
      const { batch } = entry;
      backend.setPipelineState(batch.material.getPipelineState());
      backend.drawInstancedMesh({
        batch,
        camera,
        environment,
        shadowMap: batch.material.receiveShadow ? shadowMap : null,
        lightViewProjection: batch.material.receiveShadow ? lightViewProjection : null,
        csm: batch.material.receiveShadow ? csm : null,
        applyOutputEncoding: applyOutputEncodingInMainPass,
      });
      stats.instancedMeshCalls++;
      stats.instancedMeshInstances += batch.instanceCount;
      stats.transparentCalls++;
      stats.drawCalls++;
      stats.triangles += batch.mesh.triangleCount * batch.instanceCount;
      stats.vertices += batch.mesh.vertexCount * batch.instanceCount;
    }
  }
}
