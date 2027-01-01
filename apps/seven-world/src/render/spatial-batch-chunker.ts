import { AABB } from '@ure/math';
import { MESH_INSTANCE_FLOATS, type InstancedMeshBatch } from '@ure/renderer-core';

/**
 * Spatial lane-chunking helper for static GPU-instanced scene props.
 * Splits 332m full-map batches into X-axis buckets with tight world-space AABBs so
 * `ForwardRenderer`'s `SceneCuller` frustum-culls off-screen chunks in O(1) across
 * both main rendering and CSM shadow cascades (zero engine changes required).
 */

export type ChunkShadowCategory = 'hero-prop' | 'minor-decor' | 'none';

export interface ChunkedStaticBatch {
  readonly batch: InstancedMeshBatch;
  readonly baseCastShadow: boolean;
  readonly shadowCategory: ChunkShadowCategory;
}

export interface ChunkStaticBatchOptions {
  readonly bucketEdgesX?: readonly number[] | undefined;
  readonly defaultPadRadius?: number | undefined;
  readonly shadowCategory?: ChunkShadowCategory | undefined;
  readonly minSplitInstances?: number | undefined;
  readonly minSplitSpanX?: number | undefined;
}

const DEFAULT_BUCKET_EDGES_X: readonly number[] = [-48, 48];
const DEFAULT_MIN_SPLIT_INSTANCES = 16;
const DEFAULT_MIN_SPLIT_SPAN_X = 76;

function findBucketIndex(x: number, edges: readonly number[]): number {
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    if (edge !== undefined && x < edge) return i;
  }
  return edges.length;
}

export function chunkStaticInstancedBatches(
  batches: readonly InstancedMeshBatch[],
  options: ChunkStaticBatchOptions = {},
): ChunkedStaticBatch[] {
  const edges = options.bucketEdgesX ?? DEFAULT_BUCKET_EDGES_X;
  const padRadius = options.defaultPadRadius ?? 5.5;
  const shadowCategory = options.shadowCategory ?? 'minor-decor';
  const minSplitInstances = options.minSplitInstances ?? DEFAULT_MIN_SPLIT_INSTANCES;
  const minSplitSpanX = options.minSplitSpanX ?? DEFAULT_MIN_SPLIT_SPAN_X;
  const bucketCount = edges.length + 1;
  const out: ChunkedStaticBatch[] = [];

  for (let b = 0; b < batches.length; b++) {
    const src = batches[b];
    if (!src || src.instanceCount <= 0) continue;
    const data = src.instanceData;
    const usableCount = Math.min(src.instanceCount, Math.floor(data.length / MESH_INSTANCE_FLOATS));
    if (usableCount <= 0) continue;

    const baseCastShadow =
      src.castShadow ?? (!src.material.isTransparent && src.material.castShadow);

    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < usableCount; i++) {
      const tx = data[i * MESH_INSTANCE_FLOATS + 12] ?? 0;
      if (tx < minX) minX = tx;
      if (tx > maxX) maxX = tx;
    }

    // Keep compact or single-biome batches unsplit while still attaching a tight worldBounds AABB.
    const shouldSplit = usableCount > minSplitInstances && maxX - minX >= minSplitSpanX;
    const buckets: number[][] = shouldSplit
      ? Array.from({ length: bucketCount }, () => [])
      : [Array.from({ length: usableCount }, (_, i) => i)];
    if (shouldSplit) {
      for (let i = 0; i < usableCount; i++) {
        const tx = data[i * MESH_INSTANCE_FLOATS + 12] ?? 0;
        const bucketIdx = findBucketIndex(tx, edges);
        buckets[bucketIdx]?.push(i);
      }
    }

    for (let k = 0; k < buckets.length; k++) {
      const indices = buckets[k];
      if (!indices || indices.length === 0) continue;
      const packed = new Float32Array(indices.length * MESH_INSTANCE_FLOATS);
      const emissivePacked = src.emissiveData ? new Float32Array(indices.length * 4) : undefined;
      const animPacked = src.animData ? new Float32Array(indices.length * 4) : undefined;

      const bounds = new AABB();
      bounds.makeEmpty();

      for (let j = 0; j < indices.length; j++) {
        const srcIdx = indices[j] as number;
        const srcBase = srcIdx * MESH_INSTANCE_FLOATS;
        const dstBase = j * MESH_INSTANCE_FLOATS;
        for (let f = 0; f < MESH_INSTANCE_FLOATS; f++) {
          packed[dstBase + f] = data[srcBase + f] ?? 0;
        }
        if (emissivePacked && src.emissiveData) {
          const es = srcIdx * 4;
          const ed = j * 4;
          emissivePacked[ed] = src.emissiveData[es] ?? 0;
          emissivePacked[ed + 1] = src.emissiveData[es + 1] ?? 0;
          emissivePacked[ed + 2] = src.emissiveData[es + 2] ?? 0;
          emissivePacked[ed + 3] = src.emissiveData[es + 3] ?? 1;
        }
        if (animPacked && src.animData) {
          const as = srcIdx * 4;
          const ad = j * 4;
          animPacked[ad] = src.animData[as] ?? 0;
          animPacked[ad + 1] = src.animData[as + 1] ?? 0;
          animPacked[ad + 2] = src.animData[as + 2] ?? 0;
          animPacked[ad + 3] = src.animData[as + 3] ?? 0;
        }

        // Column lengths of the 3x3 upper-left matrix give exact instance scales.
        const sx = Math.hypot(data[srcBase] ?? 0, data[srcBase + 1] ?? 0, data[srcBase + 2] ?? 0);
        const sy = Math.hypot(
          data[srcBase + 4] ?? 0,
          data[srcBase + 5] ?? 0,
          data[srcBase + 6] ?? 0,
        );
        const sz = Math.hypot(
          data[srcBase + 8] ?? 0,
          data[srcBase + 9] ?? 0,
          data[srcBase + 10] ?? 0,
        );
        const pad = Math.max(0.5, Math.max(sx, sy, sz) * padRadius);
        const tx = data[srcBase + 12] ?? 0;
        const ty = data[srcBase + 13] ?? 0;
        const tz = data[srcBase + 14] ?? 0;

        if (tx - pad < bounds.min.x) bounds.min.x = tx - pad;
        if (ty - pad < bounds.min.y) bounds.min.y = ty - pad;
        if (tz - pad < bounds.min.z) bounds.min.z = tz - pad;
        if (tx + pad > bounds.max.x) bounds.max.x = tx + pad;
        if (ty + pad > bounds.max.y) bounds.max.y = ty + pad;
        if (tz + pad > bounds.max.z) bounds.max.z = tz + pad;
      }

      const chunkBatch: InstancedMeshBatch = {
        id: `${src.id}.cx${k}`,
        mesh: src.mesh,
        ...(src.primitiveIndex !== undefined ? { primitiveIndex: src.primitiveIndex } : {}),
        material: src.material,
        instanceData: packed,
        instanceCount: indices.length,
        castShadow: baseCastShadow,
        ...(emissivePacked ? { emissiveData: emissivePacked } : {}),
        ...(src.vatTexture !== undefined ? { vatTexture: src.vatTexture } : {}),
        ...(animPacked ? { animData: animPacked } : {}),
        worldBounds: bounds,
        version: src.version ?? 1,
      };
      out.push({ batch: chunkBatch, baseCastShadow, shadowCategory });
    }
  }

  return out;
}

export function applyQualityShadowPolicy(
  chunks: readonly ChunkedStaticBatch[],
  allowMinorDecorShadows: boolean,
): void {
  for (let i = 0; i < chunks.length; i++) {
    const entry = chunks[i];
    if (!entry) continue;
    if (!entry.baseCastShadow || entry.shadowCategory === 'none') {
      entry.batch.castShadow = false;
    } else if (entry.shadowCategory === 'minor-decor') {
      entry.batch.castShadow = allowMinorDecorShadows;
    } else {
      entry.batch.castShadow = true;
    }
  }
}
