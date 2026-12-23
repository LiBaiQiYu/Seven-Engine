import type { Material } from './material';
import type { RenderSubmissionItem } from './render-queue';

/** Options for temporary per-pass material replacement and filtering (ADR-0113). */
export interface SubmissionOverrideOptions {
  /** Replace every kept item's material with a fixed material or per-item selector. */
  readonly overrideMaterial?:
    Material | ((item: RenderSubmissionItem) => Material | null | undefined) | null | undefined;
  /** Return `false` to temporarily hide an item without mutating the source scene. */
  readonly filter?: ((item: RenderSubmissionItem) => boolean) | undefined;
  /** Optional bitmask filter matching `item.layerMask` (defaults to allowing all). */
  readonly layerMask?: number | undefined;
  /** Optional override for `item.castShadow`. */
  readonly castShadow?: boolean | undefined;
}

interface MutableSubmissionItem {
  mesh: RenderSubmissionItem['mesh'];
  material: RenderSubmissionItem['material'];
  worldMatrix: RenderSubmissionItem['worldMatrix'];
  worldBounds: RenderSubmissionItem['worldBounds'];
  localBounds: RenderSubmissionItem['localBounds'];
  renderOrder: RenderSubmissionItem['renderOrder'];
  layerMask: RenderSubmissionItem['layerMask'];
  castShadow: RenderSubmissionItem['castShadow'];
  jointMatrices: RenderSubmissionItem['jointMatrices'];
}

function resolveMaterial(
  item: RenderSubmissionItem,
  override: SubmissionOverrideOptions['overrideMaterial'],
): Material {
  if (!override) return item.material;
  if (typeof override === 'function') return override(item) ?? item.material;
  return override;
}

/**
 * Apply temporary material overrides and visibility filtering to a submission list.
 * Non-mutating with respect to source items and materials.
 */
export function applyMaterialOverrides(
  items: readonly RenderSubmissionItem[],
  options: SubmissionOverrideOptions,
  out: RenderSubmissionItem[] = [],
): RenderSubmissionItem[] {
  out.length = 0;
  const { overrideMaterial, filter, layerMask, castShadow } = options;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    if (layerMask !== undefined && ((item.layerMask ?? 0xffffffff) & layerMask) === 0) continue;
    if (filter && !filter(item)) continue;
    const mat = resolveMaterial(item, overrideMaterial);
    const nextCast = castShadow !== undefined ? castShadow : item.castShadow;
    if (mat === item.material && nextCast === item.castShadow) {
      out.push(item);
    } else {
      out.push({
        mesh: item.mesh,
        material: mat,
        worldMatrix: item.worldMatrix,
        worldBounds: item.worldBounds,
        localBounds: item.localBounds,
        renderOrder: item.renderOrder,
        layerMask: item.layerMask,
        castShadow: nextCast,
        jointMatrices: item.jointMatrices,
      });
    }
  }
  return out;
}

/**
 * Zero-GC reusable builder for per-frame / per-pass submission overrides and filtering (ADR-0113).
 */
export class SubmissionOverrideBuilder {
  private readonly pool: MutableSubmissionItem[] = [];
  private readonly out: RenderSubmissionItem[] = [];

  public apply(
    items: readonly RenderSubmissionItem[],
    options: SubmissionOverrideOptions,
  ): readonly RenderSubmissionItem[] {
    this.out.length = 0;
    const { overrideMaterial, filter, layerMask, castShadow } = options;
    let poolIdx = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      if (layerMask !== undefined && ((item.layerMask ?? 0xffffffff) & layerMask) === 0) continue;
      if (filter && !filter(item)) continue;
      const mat = resolveMaterial(item, overrideMaterial);
      const nextCast = castShadow !== undefined ? castShadow : item.castShadow;
      if (mat === item.material && nextCast === item.castShadow) {
        this.out.push(item);
        continue;
      }
      let slot = this.pool[poolIdx];
      if (!slot) {
        slot = {
          mesh: item.mesh,
          material: mat,
          worldMatrix: item.worldMatrix,
          worldBounds: item.worldBounds,
          localBounds: item.localBounds,
          renderOrder: item.renderOrder,
          layerMask: item.layerMask,
          castShadow: nextCast,
          jointMatrices: item.jointMatrices,
        };
        this.pool.push(slot);
      } else {
        slot.mesh = item.mesh;
        slot.material = mat;
        slot.worldMatrix = item.worldMatrix;
        slot.worldBounds = item.worldBounds;
        slot.localBounds = item.localBounds;
        slot.renderOrder = item.renderOrder;
        slot.layerMask = item.layerMask;
        slot.castShadow = nextCast;
        slot.jointMatrices = item.jointMatrices;
      }
      poolIdx++;
      this.out.push(slot);
    }
    return this.out;
  }
}
