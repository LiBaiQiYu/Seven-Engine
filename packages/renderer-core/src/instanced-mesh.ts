import type { AABB, ColorLike, Matrix4, Vec3Like } from '@ure/math';
import type { MeshHandle, TextureDesc, TextureHandle } from './handles';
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

/**
 * Per-instance bone-palette VAT animation descriptor (`[row0, row1, blend, enabled]`, ADR-0130).
 */
export const MESH_INSTANCE_ANIM_FLOATS = 4;

export interface InstancedMeshBatch {
  readonly id: string;
  readonly mesh: MeshHandle;
  readonly primitiveIndex?: number | undefined;
  /** Material used for this batch; may be swapped per frame (e.g. fade/xray highlight materials). */
  material: Material;
  /** Contiguous packed instance transforms & tints (`instanceCount * MESH_INSTANCE_FLOATS`). */
  readonly instanceData: Float32Array;
  readonly instanceCount: number;
  /** Cast shadows into directional / CSM shadow passes (default `material.castShadow`). */
  castShadow?: boolean | undefined;
  /** Optional per-instance thermal/emissive stream (`instanceCount * 4` floats `[r, g, b, intensity]`, ADR-0104 / URE-0039). */
  emissiveData?: Float32Array | undefined;
  /** Optional baked bone-palette VAT texture (`rgba16f`, `nearest`, `clamp-to-edge`, ADR-0130). */
  vatTexture?: TextureHandle | null | undefined;
  /** Optional per-instance VAT playback frames (`instanceCount * 4` floats `[row0, row1, blend, enabled]`, ADR-0130). */
  animData?: Float32Array | undefined;
  /**
   * Optional explicit world-space AABB override. When omitted, the renderer derives the batch
   * bounds from uploaded mesh bounds + `instanceData` for frustum culling (zero extra uploads).
   */
  readonly worldBounds?: AABB | undefined;
  /** Monotonic version counter: bump only when `instanceData` changes to avoid redundant GPU uploads. */
  version?: number | undefined;
}

/**
 * Pure, allocation-free world-space AABB aggregation for an `InstancedMeshBatch`.
 * Uses the same Arvo slab expansion as `AABB.transformByMatrix4` on every instance transform.
 */
export function computeInstancedMeshBounds(
  batch: InstancedMeshBatch,
  localBounds: AABB,
  out: AABB,
): AABB {
  out.makeEmpty();
  if (batch.instanceCount <= 0 || localBounds.isEmpty()) return out;
  const data = batch.instanceData;
  const usableCount = Math.min(batch.instanceCount, Math.floor(data.length / MESH_INSTANCE_FLOATS));
  if (usableCount <= 0) return out;

  const minX = localBounds.min.x;
  const minY = localBounds.min.y;
  const minZ = localBounds.min.z;
  const maxX = localBounds.max.x;
  const maxY = localBounds.max.y;
  const maxZ = localBounds.max.z;

  for (let i = 0; i < usableCount; i++) {
    const base = i * MESH_INSTANCE_FLOATS;
    const e0 = data[base] ?? 0;
    const e1 = data[base + 1] ?? 0;
    const e2 = data[base + 2] ?? 0;
    const e4 = data[base + 4] ?? 0;
    const e5 = data[base + 5] ?? 0;
    const e6 = data[base + 6] ?? 0;
    const e8 = data[base + 8] ?? 0;
    const e9 = data[base + 9] ?? 0;
    const e10 = data[base + 10] ?? 0;
    const e12 = data[base + 12] ?? 0;
    const e13 = data[base + 13] ?? 0;
    const e14 = data[base + 14] ?? 0;

    let iMinX = e12;
    let iMaxX = e12;
    let iMinY = e13;
    let iMaxY = e13;
    let iMinZ = e14;
    let iMaxZ = e14;

    // Column 0 (local X)
    let a = e0 * minX;
    let b = e0 * maxX;
    iMinX += a < b ? a : b;
    iMaxX += a < b ? b : a;
    a = e1 * minX;
    b = e1 * maxX;
    iMinY += a < b ? a : b;
    iMaxY += a < b ? b : a;
    a = e2 * minX;
    b = e2 * maxX;
    iMinZ += a < b ? a : b;
    iMaxZ += a < b ? b : a;

    // Column 1 (local Y)
    a = e4 * minY;
    b = e4 * maxY;
    iMinX += a < b ? a : b;
    iMaxX += a < b ? b : a;
    a = e5 * minY;
    b = e5 * maxY;
    iMinY += a < b ? a : b;
    iMaxY += a < b ? b : a;
    a = e6 * minY;
    b = e6 * maxY;
    iMinZ += a < b ? a : b;
    iMaxZ += a < b ? b : a;

    // Column 2 (local Z)
    a = e8 * minZ;
    b = e8 * maxZ;
    iMinX += a < b ? a : b;
    iMaxX += a < b ? b : a;
    a = e9 * minZ;
    b = e9 * maxZ;
    iMinY += a < b ? a : b;
    iMaxY += a < b ? b : a;
    a = e10 * minZ;
    b = e10 * maxZ;
    iMinZ += a < b ? a : b;
    iMaxZ += a < b ? b : a;

    if (iMinX < out.min.x) out.min.x = iMinX;
    if (iMinY < out.min.y) out.min.y = iMinY;
    if (iMinZ < out.min.z) out.min.z = iMinZ;
    if (iMaxX > out.max.x) out.max.x = iMaxX;
    if (iMaxY > out.max.y) out.max.y = iMaxY;
    if (iMaxZ > out.max.z) out.max.z = iMaxZ;
  }
  return out;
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

/** Write one per-instance VAT animation frame (`[row0, row1, blend, enabled]`, ADR-0130). */
export function packMeshInstanceAnim(
  out: Float32Array,
  index: number,
  row0: number,
  row1: number,
  blend: number,
  enabled: number = 1,
): void {
  const base = index * MESH_INSTANCE_ANIM_FLOATS;
  out[base] = row0;
  out[base + 1] = row1;
  out[base + 2] = blend;
  out[base + 3] = enabled;
}

/** Build a backend-agnostic `TextureDesc` for a baked `rgba16f` bone-palette VAT texture (ADR-0130). */
export function createVatTextureDesc(
  id: string,
  width: number,
  height: number,
  data: Uint16Array,
): TextureDesc {
  return {
    id,
    width,
    height,
    format: 'rgba16f',
    minFilter: 'nearest',
    magFilter: 'nearest',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data,
  };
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
