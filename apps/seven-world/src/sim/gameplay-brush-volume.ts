import type { BrushZoneDef, MapBlueprint, Point2D } from '../data/map-blueprint';

export type BrushBiomeSlot = 'radiant-lane' | 'dire-lane' | 'radiant-river' | 'dire-river';

export interface BrushBounds2D {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly centerX: number;
  readonly centerZ: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
}

/**
 * Pure Layer-2 gameplay contract for MOBA tactical brushes.
 * Strictly decoupled from rendering meshes, foliage palettes, wind, and visual themes.
 */
export interface GameplayBrushVolume {
  readonly id: string;
  readonly label: string;
  readonly polygon: readonly Point2D[];
  readonly bounds: BrushBounds2D;
  readonly biomeSlot: BrushBiomeSlot;
  readonly blocksVision: true;
  readonly concealsUnits: true;
  readonly blocksMovement: false;
}

function pointInPolygon2D(x: number, z: number, polygon: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;
    const xi = pi[0];
    const zi = pi[1];
    const xj = pj[0];
    const zj = pj[1];
    const intersects = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function computeBounds(polygon: readonly Point2D[]): BrushBounds2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [px, pz] of polygon) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }
  if (!Number.isFinite(minX)) {
    return {
      minX: 0,
      maxX: 0,
      minZ: 0,
      maxZ: 0,
      centerX: 0,
      centerZ: 0,
      halfWidth: 0,
      halfDepth: 0,
    };
  }
  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    centerX,
    centerZ,
    halfWidth: Math.max(0, (maxX - minX) * 0.5),
    halfDepth: Math.max(0, (maxZ - minZ) * 0.5),
  };
}

function classifyBiomeSlot(brush: BrushZoneDef, bounds: BrushBounds2D): BrushBiomeSlot {
  const isRiver = brush.id.includes('river') || Math.abs(bounds.centerX) <= 18;
  const isDire =
    brush.id.startsWith('red_') || (!brush.id.startsWith('blue_') && bounds.centerX > 0);
  if (isRiver) return isDire ? 'dire-river' : 'radiant-river';
  return isDire ? 'dire-lane' : 'radiant-lane';
}

export function createGameplayBrushVolumes(
  blueprint: MapBlueprint,
): readonly GameplayBrushVolume[] {
  const volumes: GameplayBrushVolume[] = [];
  for (const brush of blueprint.brushPolygons) {
    const bounds = computeBounds(brush.polygon);
    volumes.push({
      id: brush.id,
      label: brush.label,
      polygon: brush.polygon,
      bounds,
      biomeSlot: classifyBiomeSlot(brush, bounds),
      blocksVision: true,
      concealsUnits: true,
      blocksMovement: false,
    });
  }
  return volumes;
}

export function isPointInBrushVolume(volume: GameplayBrushVolume, x: number, z: number): boolean {
  const b = volume.bounds;
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
  return pointInPolygon2D(x, z, volume.polygon);
}

export function findBrushVolumeAt(
  volumes: readonly GameplayBrushVolume[],
  x: number,
  z: number,
): GameplayBrushVolume | null {
  for (let i = 0; i < volumes.length; i++) {
    const vol = volumes[i];
    if (vol && isPointInBrushVolume(vol, x, z)) return vol;
  }
  return null;
}
