import type { ColorLike, Matrix4, Vec3Like } from '@ure/math';
import type { MeshHandle } from './handles';
import type { Material } from './material';

/**
 * Generic GPU Instanced Mesh batching contract (ADR-0026):
 * Renders hundreds of static or wind-swaying 3D props (trees, rocks, lanterns, creeps)
 * in a single instanced PBR draw call + single instanced shadow draw call per CSM cascade.
 *
 * Layout per instance (`MESH_INSTANCE_FLOATS = 20`):
 * - `[0..15]`  column-major 4×4 world transform matrix
 * - `[16..19]` per-instance linear RGBA tint/variation multiplier (`default [1, 1, 1, 1]`)
 */
export const MESH_INSTANCE_FLOATS = 20;

export interface InstancedMeshBatch {
  readonly id: string;
  readonly mesh: MeshHandle;
  readonly primitiveIndex?: number | undefined;
  readonly material: Material;
  /** Contiguous packed instance transforms & tints (`instanceCount * MESH_INSTANCE_FLOATS`). */
  readonly instanceData: Float32Array;
  readonly instanceCount: number;
  /** Cast shadows into directional / CSM shadow passes (default `material.castShadow`). */
  readonly castShadow?: boolean | undefined;
  /** Optional per-instance thermal/emissive stream (`instanceCount * 4` floats `[r, g, b, intensity]`, ADR-0104 / URE-0039). */
  readonly emissiveData?: Float32Array | undefined;
  /** Monotonic version counter: bump only when `instanceData` changes to avoid redundant GPU uploads. */
  readonly version?: number | undefined;
}

/** Write one per-instance linear HDR emissive/thermal color + intensity multiplier (`[r, g, b, intensity]`). */
export function packMeshInstanceEmissive(
  out: Float32Array,
  index: number,
  r: number,
  g: number,
  b: number,
  intensity: number = 1,
): void {
  const base = index * 4;
  out[base] = r;
  out[base + 1] = g;
  out[base + 2] = b;
  out[base + 3] = intensity;
}

/** Write one column-major world `Matrix4` + optional RGBA tint into an `InstancedMeshBatch` buffer with zero GC. */
export function packMeshInstance(
  out: Float32Array,
  index: number,
  worldMatrix: Matrix4,
  tint?: ColorLike,
): void {
  const base = index * MESH_INSTANCE_FLOATS;
  const e = worldMatrix.elements;
  for (let i = 0; i < 16; i++) {
    out[base + i] = e[i] ?? 0;
  }
  out[base + 16] = tint ? tint.r : 1;
  out[base + 17] = tint ? tint.g : 1;
  out[base + 18] = tint ? tint.b : 1;
  out[base + 19] = tint ? tint.a : 1;
}

/**
 * Fast zero-allocation helper packing a Y-axis rotated TRS transform + optional RGBA tint directly
 * into a column-major `InstancedMeshBatch` slot (ideal for trees, rocks, pillars, lanterns, creeps).
 */
export function packMeshInstanceTRS(
  out: Float32Array,
  index: number,
  position: Vec3Like,
  yawRadians: number,
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  tint?: ColorLike,
): void {
  const base = index * MESH_INSTANCE_FLOATS;
  const c = Math.cos(yawRadians);
  const s = Math.sin(yawRadians);
  // Column 0
  out[base + 0] = c * scaleX;
  out[base + 1] = 0;
  out[base + 2] = -s * scaleX;
  out[base + 3] = 0;
  // Column 1
  out[base + 4] = 0;
  out[base + 5] = scaleY;
  out[base + 6] = 0;
  out[base + 7] = 0;
  // Column 2
  out[base + 8] = s * scaleZ;
  out[base + 9] = 0;
  out[base + 10] = c * scaleZ;
  out[base + 11] = 0;
  // Column 3 (translation)
  out[base + 12] = position.x;
  out[base + 13] = position.y;
  out[base + 14] = position.z;
  out[base + 15] = 1;
  // Linear tint
  out[base + 16] = tint ? tint.r : 1;
  out[base + 17] = tint ? tint.g : 1;
  out[base + 18] = tint ? tint.b : 1;
  out[base + 19] = tint ? tint.a : 1;
}
