import { Mesh, mergeMeshPrimitives } from '@ure/geometry';
import type { Matrix4 } from '@ure/math';
import type { Material } from './material';

/** One static mesh instance eligible for CPU-side batching into a shared material mesh (ADR-0127). */
export interface StaticBatchEntry {
  readonly mesh: Mesh;
  readonly material: Material;
  readonly worldMatrix: Matrix4;
  readonly castShadow?: boolean | undefined;
  readonly receiveShadow?: boolean | undefined;
  readonly layerMask?: number | undefined;
  readonly renderOrder?: number | undefined;
}

export interface StaticBatchOptions {
  /** Prefix for generated mesh/group ids (default `'static-batch'`). */
  readonly id?: string | undefined;
}

/** Merged static geometry sharing one material and render-state group. */
export interface StaticBatchGroup {
  readonly id: string;
  readonly material: Material;
  readonly mesh: Mesh;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly layerMask?: number | undefined;
  readonly renderOrder?: number | undefined;
  readonly sourceIndexes: readonly number[];
  readonly triangleCount: number;
}

const SUPPORTED_SEMANTICS = new Set([
  'POSITION',
  'NORMAL',
  'TEXCOORD_0',
  'TANGENT',
  'COLOR_0',
  'TEXCOORD_1',
]);

function assertBatchable(mesh: Mesh, entryIndex: number): void {
  for (const prim of mesh.primitives) {
    if (prim.topology !== 'triangles') {
      throw new Error(
        `Static batch entry ${entryIndex} ("${mesh.id}") uses non-triangle topology "${prim.topology}".`,
      );
    }
    if (prim.skinning) {
      throw new Error(
        `Static batch entry ${entryIndex} ("${mesh.id}") is skinned and cannot be baked.`,
      );
    }
    for (const attr of prim.vertices.attributes) {
      if (!SUPPORTED_SEMANTICS.has(attr.semantic)) {
        throw new Error(
          `Static batch entry ${entryIndex} ("${mesh.id}") carries unsupported attribute ${attr.semantic}; merge supports POSITION/NORMAL/TEXCOORD_0/TANGENT/COLOR_0/TEXCOORD_1.`,
        );
      }
    }
  }
}

/**
 * Merge static mesh submissions that share material and render state into deduplicated batches.
 * World transforms are baked into vertex data (negative determinants flip winding), reducing
 * draw calls from one per instance to one per material/state group. Inputs are never mutated.
 */
export function buildStaticBatches(
  entries: readonly StaticBatchEntry[],
  options: StaticBatchOptions = {},
): StaticBatchGroup[] {
  const baseId = options.id ?? 'static-batch';
  interface Bucket {
    readonly key: string;
    readonly material: Material;
    readonly castShadow: boolean;
    readonly receiveShadow: boolean;
    readonly layerMask?: number | undefined;
    readonly renderOrder?: number | undefined;
    readonly primitives: { primitive: Mesh['primitives'][number]; matrix: Matrix4 }[];
    readonly sourceIndexes: number[];
  }
  const buckets = new Map<string, Bucket>();
  const materialIds = new Map<Material, number>();
  let nextMaterialKey = 1;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    assertBatchable(entry.mesh, i);
    if (entry.mesh.primitives.length === 0) continue;
    let matKey = materialIds.get(entry.material);
    if (matKey === undefined) {
      matKey = nextMaterialKey++;
      materialIds.set(entry.material, matKey);
    }
    const castShadow = entry.castShadow ?? entry.material.castShadow;
    const receiveShadow = entry.receiveShadow ?? entry.material.receiveShadow;
    const layerMask = entry.layerMask;
    const renderOrder = entry.renderOrder;
    const key = [
      matKey,
      entry.material.id,
      castShadow ? 1 : 0,
      receiveShadow ? 1 : 0,
      layerMask ?? '',
      renderOrder ?? '',
    ].join('|');
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        material: entry.material,
        castShadow,
        receiveShadow,
        layerMask,
        renderOrder,
        primitives: [],
        sourceIndexes: [],
      };
      buckets.set(key, bucket);
    }
    for (const primitive of entry.mesh.primitives) {
      bucket.primitives.push({ primitive, matrix: entry.worldMatrix });
    }
    bucket.sourceIndexes.push(i);
  }

  const groups: StaticBatchGroup[] = [];
  let index = 0;
  for (const bucket of buckets.values()) {
    const id = `${baseId}:${index}:${bucket.material.id}`;
    const merged = mergeMeshPrimitives(bucket.primitives, `${id}:prim`);
    const mesh = new Mesh(`${id}:mesh`, id, [merged]);
    groups.push({
      id,
      material: bucket.material,
      mesh,
      castShadow: bucket.castShadow,
      receiveShadow: bucket.receiveShadow,
      layerMask: bucket.layerMask,
      renderOrder: bucket.renderOrder,
      sourceIndexes: bucket.sourceIndexes,
      triangleCount: mesh.totalTriangleCount,
    });
    index++;
  }
  return groups;
}
