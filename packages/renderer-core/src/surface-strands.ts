import type { ColorLike, Vec3Like } from '@ure/math';
import type { MaterialShaderExtension } from './shader-extension';

/**
 * Compact GPU-instanced surface strand / micro-card layout (`48` bytes per instance, `ADR-0133`):
 * - `[0..3]`  base position `(x, y, z)` and strand `length`
 * - `[4..7]`  normalized growth direction `(dx, dy, dz)` and `halfWidth`
 * - `[8..11]` linear root/base RGB tint `(r, g, b)` and `tipBoost` multiplier
 */
export const SURFACE_STRAND_FLOATS = 12;

export interface SurfaceStrandBatch {
  readonly id: string;
  /** Packed `instanceCount * SURFACE_STRAND_FLOATS` floats. */
  readonly instanceData: Float32Array;
  readonly instanceCount: number;
  /** Optional world-space center used for distance LOD thinning (defaults to origin). */
  readonly lodCenter?: Vec3Like | undefined;
  /** Distance at which full strand density is rendered (default `2.5`). */
  readonly lodNear?: number | undefined;
  /** Distance at which density reaches `minDensity` (default `12.0`). */
  readonly lodFar?: number | undefined;
  /** Minimum fraction `[0.05..1]` of strands retained at `lodFar` (default `1.0`). */
  readonly minDensity?: number | undefined;
  /** Minimum screen-space half-width clamp in physical pixels to suppress shimmering (default `1.15`). */
  readonly minPixelWidth?: number | undefined;
  /** Root ambient occlusion brightness multiplier `[0..1]` (default `0.45`). */
  readonly rootOcclusion?: number | undefined;
  /** Global tip brightness multiplier (default `1.0`). */
  readonly tipBrightness?: number | undefined;
  /** Forward-scattering backlit translucency multiplier `[0..3]` (default `0.55`). */
  readonly backlitStrength?: number | undefined;
  /** Optional linear backlit translucency tint (default warm olive-cream). */
  readonly backlitColor?: ColorLike | undefined;
  /** Surface roughness `[0.1..1.0]` used for Kajiya-Kay sheen lobe (default `0.86`). */
  readonly roughness?: number | undefined;
  /** Whether strands receive directional / CSM shadows (default `true`). */
  readonly receiveShadow?: boolean | undefined;
  /** Optional vertex shader extension hook (compatible with e.g. branch sway, ADR-0112). */
  shaderExtension?: MaterialShaderExtension | null | undefined;
  /** Monotonic version counter: bump only when `instanceData` changes to avoid redundant uploads. */
  version?: number | undefined;
}

/** Pack one surface strand / micro-card into a `Float32Array` with zero allocations. */
export function packSurfaceStrand(
  out: Float32Array,
  index: number,
  px: number,
  py: number,
  pz: number,
  length: number,
  dx: number,
  dy: number,
  dz: number,
  halfWidth: number,
  r: number,
  g: number,
  b: number,
  tipBoost: number = 1.25,
): void {
  const o = index * SURFACE_STRAND_FLOATS;
  out[o] = px;
  out[o + 1] = py;
  out[o + 2] = pz;
  out[o + 3] = length;
  out[o + 4] = dx;
  out[o + 5] = dy;
  out[o + 6] = dz;
  out[o + 7] = halfWidth;
  out[o + 8] = r;
  out[o + 9] = g;
  out[o + 10] = b;
  out[o + 11] = tipBoost;
}

/**
 * Pure, allocation-free distance-based strand density LOD calculation.
 * Returns the active instance prefix count in `[0, maxUsable]`.
 */
export function computeSurfaceStrandLodCount(
  batch: SurfaceStrandBatch,
  cameraWorldPos: Vec3Like,
): number {
  const maxUsable = Math.min(
    batch.instanceCount,
    Math.floor(batch.instanceData.length / SURFACE_STRAND_FLOATS),
  );
  if (maxUsable <= 0) return 0;
  const minDensity = Math.min(1, Math.max(0.05, batch.minDensity ?? 1));
  if (minDensity >= 0.999) return maxUsable;
  const near = Math.max(0, batch.lodNear ?? 2.5);
  const far = Math.max(near + 0.001, batch.lodFar ?? 12.0);
  const c = batch.lodCenter;
  const dist = Math.hypot(
    cameraWorldPos.x - (c ? c.x : 0),
    cameraWorldPos.y - (c ? c.y : 0),
    cameraWorldPos.z - (c ? c.z : 0),
  );
  if (dist <= near) return maxUsable;
  const t = dist >= far ? 1 : (dist - near) / (far - near);
  const smooth = t * t * (3 - 2 * t);
  return Math.max(1, Math.min(maxUsable, Math.round(maxUsable * (1 + (minDensity - 1) * smooth))));
}

/** Structural stats slice updated by `submitSurfaceStrands` (zero cycle with `render-backend.ts`). */
export interface SurfaceStrandStatsTarget {
  opaqueCalls: number;
  drawCalls: number;
  triangles: number;
  vertices: number;
}

/** Filter visible surface strand batches by distance LOD, invoke `draw`, and accumulate frame stats. */
export function submitSurfaceStrands(
  batches: readonly SurfaceStrandBatch[] | undefined,
  cameraWorldPos: Vec3Like,
  stats: SurfaceStrandStatsTarget,
  draw: (batch: SurfaceStrandBatch, activeCount: number, receiveShadow: boolean) => void,
): void {
  if (!batches?.length) return;
  for (const batch of batches) {
    if (!batch || batch.instanceCount <= 0) continue;
    const activeCount = computeSurfaceStrandLodCount(batch, cameraWorldPos);
    if (activeCount <= 0) continue;
    draw(batch, activeCount, batch.receiveShadow !== false);
    stats.opaqueCalls++;
    stats.drawCalls++;
    stats.triangles += activeCount;
    stats.vertices += activeCount * 3;
  }
}
