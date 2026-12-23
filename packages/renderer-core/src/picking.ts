import { type MeshBVH, intersectMeshBVH } from '@ure/geometry';
import { Matrix4, Ray, Vector3 } from '@ure/math';
import type { MeshHandle } from './handles';
import { type InstancedMeshBatch, MESH_INSTANCE_FLOATS } from './instanced-mesh';
import type { Material } from './material';
import type { RenderSubmissionItem } from './render-queue';

/** Scene pick payload: visible mesh submissions plus optional instanced mesh batches. */
export interface ScenePickInput {
  readonly items: readonly RenderSubmissionItem[];
  readonly instancedMeshBatches?: readonly InstancedMeshBatch[] | undefined;
  /** When `true` (default) both triangle faces are pickable. */
  readonly doubleSided?: boolean | undefined;
}

/** Mutable hit record optionally reused through the `out` parameter of `pick()`. */
export interface ScenePickHit {
  mesh: MeshHandle;
  material: Material | null;
  primitiveIndex: number;
  triangleIndex: number;
  /** Distance along the supplied world ray direction (normalize the ray for world units). */
  distance: number;
  /** Instance index inside `batchId`, or `null` for regular mesh submissions. */
  instanceIndex: number | null;
  /** Instanced batch id, or `null` for regular mesh submissions. */
  batchId: string | null;
}

/**
 * Allocation-free (after warmup) CPU scene picker using lazily built `MeshBVH`s.
 * Reuses all scratch matrices/rays and optionally writes into a caller-provided hit record.
 */
export class ScenePicker {
  private readonly tmpWorld = new Matrix4();
  private readonly tmpInv = new Matrix4();
  private readonly tmpRay = new Ray();
  private readonly tmpOrigin = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly tmpEnd = new Vector3();

  public constructor(
    private readonly resolveBvh: (meshId: string, primitiveIndex: number) => MeshBVH | null,
  ) {}

  public pick(input: ScenePickInput, worldRay: Ray, out?: ScenePickHit): ScenePickHit | null {
    const doubleSided = input.doubleSided ?? true;
    const ox = worldRay.origin.x;
    const oy = worldRay.origin.y;
    const oz = worldRay.origin.z;
    const dx = worldRay.direction.x;
    const dy = worldRay.direction.y;
    const dz = worldRay.direction.z;

    let bestT = Infinity;
    let bestMesh: MeshHandle | null = null;
    let bestMaterial: Material | null = null;
    let bestPrimitive = 0;
    let bestTriangle = -1;
    let bestInstance: number | null = null;
    let bestBatchId: string | null = null;

    const items = input.items;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || item.mesh.primitiveCount <= 0) continue;
      this.tmpInv.copy(item.worldMatrix);
      if (!this.tmpInv.invert()) continue;
      this.tmpInv.transformPoint(worldRay.origin, this.tmpOrigin);
      this.tmpEnd.set(ox + dx, oy + dy, oz + dz);
      this.tmpInv.transformPoint(this.tmpEnd, this.tmpDir);
      this.tmpDir.x -= this.tmpOrigin.x;
      this.tmpDir.y -= this.tmpOrigin.y;
      this.tmpDir.z -= this.tmpOrigin.z;
      const dirLen = Math.hypot(this.tmpDir.x, this.tmpDir.y, this.tmpDir.z);
      if (dirLen < 1e-9) continue;
      this.tmpDir.scale(1 / dirLen);
      this.tmpRay.set(this.tmpOrigin, this.tmpDir);

      for (let p = 0; p < item.mesh.primitiveCount; p++) {
        const bvh = this.resolveBvh(item.mesh.id, p);
        if (!bvh) continue;
        const hit = intersectMeshBVH(bvh, this.tmpRay, doubleSided);
        if (!hit) continue;
        const worldDist = hit.distance / dirLen;
        if (worldDist < bestT) {
          bestT = worldDist;
          bestMesh = item.mesh;
          bestMaterial = item.material;
          bestPrimitive = p;
          bestTriangle = hit.triangleIndex;
          bestInstance = null;
          bestBatchId = null;
        }
      }
    }

    const batches = input.instancedMeshBatches;
    if (batches) {
      const matrix = this.tmpWorld.elements;
      for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        if (!batch || batch.instanceCount <= 0) continue;
        const primitiveIndex = batch.primitiveIndex ?? 0;
        const bvh = this.resolveBvh(batch.mesh.id, primitiveIndex);
        if (!bvh) continue;
        const data = batch.instanceData;
        const count = Math.min(batch.instanceCount, Math.floor(data.length / MESH_INSTANCE_FLOATS));
        for (let inst = 0; inst < count; inst++) {
          const base = inst * MESH_INSTANCE_FLOATS;
          for (let k = 0; k < 16; k++) matrix[k] = data[base + k] ?? 0;
          this.tmpInv.copy(this.tmpWorld);
          if (!this.tmpInv.invert()) continue;
          this.tmpInv.transformPoint(worldRay.origin, this.tmpOrigin);
          this.tmpEnd.set(ox + dx, oy + dy, oz + dz);
          this.tmpInv.transformPoint(this.tmpEnd, this.tmpDir);
          this.tmpDir.x -= this.tmpOrigin.x;
          this.tmpDir.y -= this.tmpOrigin.y;
          this.tmpDir.z -= this.tmpOrigin.z;
          const dirLen = Math.hypot(this.tmpDir.x, this.tmpDir.y, this.tmpDir.z);
          if (dirLen < 1e-9) continue;
          this.tmpDir.scale(1 / dirLen);
          this.tmpRay.set(this.tmpOrigin, this.tmpDir);
          const hit = intersectMeshBVH(bvh, this.tmpRay, doubleSided);
          if (!hit) continue;
          const worldDist = hit.distance / dirLen;
          if (worldDist < bestT) {
            bestT = worldDist;
            bestMesh = batch.mesh;
            bestMaterial = batch.material;
            bestPrimitive = primitiveIndex;
            bestTriangle = hit.triangleIndex;
            bestInstance = inst;
            bestBatchId = batch.id;
          }
        }
      }
    }

    if (!bestMesh) return null;
    if (out) {
      out.mesh = bestMesh;
      out.material = bestMaterial;
      out.primitiveIndex = bestPrimitive;
      out.triangleIndex = bestTriangle;
      out.distance = bestT;
      out.instanceIndex = bestInstance;
      out.batchId = bestBatchId;
      return out;
    }
    return {
      mesh: bestMesh,
      material: bestMaterial,
      primitiveIndex: bestPrimitive,
      triangleIndex: bestTriangle,
      distance: bestT,
      instanceIndex: bestInstance,
      batchId: bestBatchId,
    };
  }
}
