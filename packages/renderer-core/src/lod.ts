import type { AABB } from '@ure/math';
import type { MeshHandle } from './handles';
import type { Material } from './material';
import type { RenderCameraView } from './render-backend';

/**
 * Optional discrete LOD level for a `RenderSubmissionItem` (ADR-0127). The base item is LOD 0;
 * entries are checked from coarsest to finest once the base mesh's projected screen radius
 * (normalized NDC radius relative to half the viewport height) falls within `maxScreenRadius`.
 */
export interface RenderLodLevel {
  readonly mesh: MeshHandle;
  readonly material?: Material | undefined;
  readonly localBounds?: AABB | undefined;
  readonly worldBounds?: AABB | undefined;
  readonly renderOrder?: number | undefined;
  readonly layerMask?: number | undefined;
  readonly castShadow?: boolean | undefined;
  readonly jointMatrices?: Float32Array | null | undefined;
  /** Select this level when the projected screen-space radius is `<= maxScreenRadius`. */
  readonly maxScreenRadius: number;
}

/** Lookup for uploaded mesh local bounds used by LOD frustum culling. */
export interface MeshBoundsLookup {
  getMeshLocalBounds(id: string): AABB | undefined;
}

/**
 * Project a world AABB's bounding sphere into a normalized screen-space radius
 * (`1.0` = half the viewport height on the limiting axis). Supports both perspective
 * and orthographic cameras with zero allocations.
 */
export function computeScreenSpaceRadius(bounds: AABB, camera: RenderCameraView): number {
  if (bounds.isEmpty()) return 0;
  const centerX = (bounds.min.x + bounds.max.x) * 0.5;
  const centerY = (bounds.min.y + bounds.max.y) * 0.5;
  const centerZ = (bounds.min.z + bounds.max.z) * 0.5;
  const halfX = (bounds.max.x - bounds.min.x) * 0.5;
  const halfY = (bounds.max.y - bounds.min.y) * 0.5;
  const halfZ = (bounds.max.z - bounds.min.z) * 0.5;
  const radius = Math.hypot(halfX, halfY, halfZ);
  if (radius <= 1e-8) return 0;
  const p = camera.projectionMatrix.elements;
  const scale = Math.max(Math.abs(p[0] ?? 1), Math.abs(p[5] ?? 1));
  const isOrtho = Math.abs((p[15] ?? 0) - 1) < 1e-4 && Math.abs(p[11] ?? 0) < 1e-4;
  if (isOrtho) return radius * scale;
  const dx = centerX - camera.worldPosition.x;
  const dy = centerY - camera.worldPosition.y;
  const dz = centerZ - camera.worldPosition.z;
  const distance = Math.max(Math.hypot(dx, dy, dz), camera.near, 1e-4);
  return (radius * scale) / distance;
}

/**
 * Return the selected higher LOD index or `-1` for the base LOD 0.
 * Order-independent: picks the matching level (`screenRadius <= maxScreenRadius`) with the
 * smallest threshold (ties resolve to the later entry).
 */
export function selectLodLevelIndex(
  screenRadius: number,
  levels: readonly RenderLodLevel[],
): number {
  let bestIndex = -1;
  let bestThreshold = Infinity;
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i];
    if (!level) continue;
    const threshold = Math.max(0, level.maxScreenRadius);
    if (screenRadius <= threshold && threshold <= bestThreshold) {
      bestThreshold = threshold;
      bestIndex = i;
    }
  }
  return bestIndex;
}
