import { NavGrid, NavPathfinder } from '@ure/nav';
import { Heightmap, HeightmapViewshedSolver } from '@ure/terrain';
import type { BrushZoneDef, MapBlueprint, Point2D, StructurePlacementDef } from '../data/map-blueprint';

/** Pure headless single-source-of-truth map compiler (Layer 2: zero DOM / zero renderer deps). */

export type ZoneKind = 'void' | 'highground' | 'lane' | 'ramp' | 'bridge' | 'river';

export interface BlueprintSample {
  readonly height: number;
  readonly zone: ZoneKind;
  readonly walkable: boolean;
  readonly navCost: number;
}

export interface CompiledMapStats {
  readonly widthSamples: number;
  readonly depthSamples: number;
  readonly navWidth: number;
  readonly navHeight: number;
  readonly walkableCells: number;
  readonly blockedCells: number;
  readonly maxRampSlopeDeg: number;
}

export interface CompiledMap {
  readonly blueprint: MapBlueprint;
  readonly heightmap: Heightmap;
  readonly navGrid: NavGrid;
  readonly pathfinder: NavPathfinder;
  readonly viewshed: HeightmapViewshedSolver;
  readonly structuresById: ReadonlyMap<string, StructurePlacementDef>;
  readonly stats: CompiledMapStats;
  sampleAt(x: number, z: number): BlueprintSample;
  getHeightAt(x: number, z: number): number;
  getZoneAt(x: number, z: number): ZoneKind;
  getBrushAt(x: number, z: number): BrushZoneDef | null;
  isWalkable(x: number, z: number): boolean;
}

export const STRUCTURE_NAV_CLEARANCE = 0.6;

/** Exact mirror-symmetric analytic height, zone, walkability, and nav cost evaluator. */
export function sampleBlueprintAt(bp: MapBlueprint, x: number, z: number): BlueprintSample {
  const ax = bp.symmetry === 'mirror-x' ? Math.abs(x) : x;
  const az = Math.abs(z);

  const hgHeight = bp.elevationTiers.find((t) => t.id === 'highground')?.height ?? 2.4;
  const laneHeight = bp.elevationTiers.find((t) => t.id === 'lane')?.height ?? 0.0;
  const riverHeight = bp.elevationTiers.find((t) => t.id === 'river')?.height ?? -1.4;

  const bridge = bp.bridges[0];
  const bridgeHalfX = bridge?.halfLengthX ?? bp.riverHalfLengthX;
  const bridgeHalfZ = bridge?.halfWidthZ ?? 4.5;
  const parapetOuterZ = bridge?.parapetOuterZ ?? bp.riverInnerZ;
  const deckHeight = bridge?.deckHeight ?? laneHeight;

  // 1. Base highground plateau.
  if (ax >= bp.baseStartX && ax <= bp.baseEndX && az <= bp.baseHalfWidth) {
    return { height: hgHeight, zone: 'highground', walkable: true, navCost: 1.0 };
  }

  // 2. Base ramp connecting main lane (0.0) to base highground (+2.4).
  if (ax >= bp.laneEndX && ax < bp.baseStartX && az <= 7.0) {
    const span = Math.max(1e-3, bp.baseStartX - bp.laneEndX);
    const t = Math.max(0, Math.min(1, (ax - bp.laneEndX) / span));
    return {
      height: laneHeight + (hgHeight - laneHeight) * t,
      zone: 'ramp',
      walkable: true,
      navCost: 1.0,
    };
  }

  // 3. Central bridge deck.
  if (ax <= bridgeHalfX && az <= bridgeHalfZ) {
    return { height: deckHeight, zone: 'bridge', walkable: true, navCost: 1.0 };
  }

  // 4. Bridge side parapet / drop cliff (unwalkable vertical boundary separating bridge & river).
  if (ax <= bridgeHalfX && az > bridgeHalfZ && az < parapetOuterZ) {
    return { height: riverHeight, zone: 'void', walkable: false, navCost: 0 };
  }

  // 5. Dual-side river shallows.
  if (ax <= bp.riverHalfLengthX && az >= bp.riverInnerZ && az <= bp.riverOuterZ) {
    return {
      height: riverHeight,
      zone: 'river',
      walkable: true,
      navCost: bp.riverNavCostMultiplier,
    };
  }

  // 6. River-to-bridgehead ramps (keep gentle <= 18 deg slope).
  if (
    ax > bp.riverHalfLengthX &&
    ax <= bp.riverRampEndX &&
    az >= bp.riverRampInnerZ &&
    az <= bp.riverRampOuterZ
  ) {
    const span = Math.max(1e-3, bp.riverRampEndX - bp.riverHalfLengthX);
    const t = Math.max(0, Math.min(1, (ax - bp.riverHalfLengthX) / span));
    const cost = bp.riverNavCostMultiplier * (1 - t * 0.5) + 1.0 * (t * 0.5);
    return {
      height: riverHeight + (laneHeight - riverHeight) * t,
      zone: 'ramp',
      walkable: true,
      navCost: cost,
    };
  }

  // 7. Main lane & widened bridgehead plaza.
  if (ax > bp.laneStartX && ax < bp.laneEndX) {
    let halfW = bp.laneHalfWidth;
    if (ax < bp.plazaStartX) {
      const plazaT = (bp.plazaStartX - ax) / Math.max(1e-3, bp.plazaStartX - bp.laneStartX);
      halfW = bp.laneHalfWidth + (bp.plazaHalfWidth - bp.laneHalfWidth) * plazaT;
    }
    if (az <= halfW) {
      return { height: laneHeight, zone: 'lane', walkable: true, navCost: 1.0 };
    }
  }

  // 8. Surrounding stepped abyssal cliff escarpment & chasm (strict mirror-X symmetry).
  const edgeDist = computePlayableEdgeDistance(bp, ax, az);
  const crag = sampleMirroredCliffNoise(ax, az);
  const cliffH = evaluateAbyssCliffHeight(edgeDist, crag);
  return { height: cliffH, zone: 'void', walkable: false, navCost: 0 };
}

function hash2D(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function sampleMirroredCliffNoise(ax: number, az: number): number {
  return valueNoise2D(ax * 0.16, az * 0.16) * 0.65 + valueNoise2D(ax * 0.34, az * 0.34) * 0.35;
}

function envelopeHalfZ(bp: MapBlueprint, ax: number): number {
  if (ax >= bp.baseStartX) return bp.baseHalfWidth;
  if (ax >= bp.laneEndX) return 7.0;
  if (ax >= bp.plazaStartX) return bp.laneHalfWidth;
  if (ax > bp.riverRampEndX) {
    const t = (bp.plazaStartX - ax) / Math.max(1e-3, bp.plazaStartX - bp.laneStartX);
    return bp.laneHalfWidth + (bp.plazaHalfWidth - bp.laneHalfWidth) * t;
  }
  return bp.riverOuterZ;
}

function computePlayableEdgeDistance(bp: MapBlueprint, ax: number, az: number): number {
  const dxOuter = Math.max(0, ax - bp.baseEndX);
  const clampedAx = Math.min(ax, bp.baseEndX);
  const dzOuter = Math.max(0, az - envelopeHalfZ(bp, clampedAx));
  // Smooth corner chamfer distance outside base ramps (ax in [46,56], az > 7)
  if (ax >= bp.laneEndX && ax < bp.baseStartX && az > 7.0) {
    return Math.min(dzOuter, Math.min(ax - bp.laneEndX, bp.baseStartX - ax) + Math.max(0, az - bp.baseHalfWidth));
  }
  return Math.hypot(dxOuter, dzOuter);
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-4, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function evaluateAbyssCliffHeight(edgeDist: number, crag: number): number {
  // Stepped rim -> craggy buttresses -> deep abyss chasm (-4.2m down to -20.5m).
  const dropRim = smooth(0, 2.2, edgeDist);
  const dropMid = smooth(2.0, 6.8, edgeDist);
  const dropAbyss = smooth(6.5, 13.5, edgeDist);
  const ledge = Math.round((1 - dropMid) * 3) * 0.45 * (0.4 + crag * 0.6);
  const buttress = (crag - 0.5) * 5.2 * (1 - dropAbyss * 0.55);
  return -3.2 - dropRim * 2.2 - dropMid * 8.4 - dropAbyss * 6.8 + ledge + buttress * smooth(0.4, 2.5, edgeDist);
}

export function isPointInPolygon(x: number, z: number, polygon: readonly Point2D[]): boolean {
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

/** Compile a declarative `MapBlueprint` into synchronized Heightmap, NavGrid, A*, and Viewshed. */
export function compileMap(blueprint: MapBlueprint): CompiledMap {
  const [worldWidth, worldDepth] = blueprint.worldSize;
  const cellSize = blueprint.cellSize;
  const cellsX = Math.max(4, Math.round(worldWidth / cellSize));
  const cellsZ = Math.max(4, Math.round(worldDepth / cellSize));
  const widthSamples = cellsX + 1;
  const depthSamples = cellsZ + 1;
  const originX = -worldWidth * 0.5;
  const originZ = -worldDepth * 0.5;

  const heights = new Float32Array(widthSamples * depthSamples);
  for (let iz = 0; iz < depthSamples; iz++) {
    const wz = originZ + iz * cellSize;
    const row = iz * widthSamples;
    for (let ix = 0; ix < widthSamples; ix++) {
      const wx = originX + ix * cellSize;
      heights[row + ix] = sampleBlueprintAt(blueprint, wx, wz).height;
    }
  }

  const heightmap = new Heightmap({
    widthSamples,
    depthSamples,
    worldWidth,
    worldDepth,
    originX,
    originZ,
    heights,
  });

  const navGrid = new NavGrid({
    width: cellsX,
    height: cellsZ,
    worldWidth,
    worldDepth,
    originX,
    originZ,
    walkableSampler: (wx, wz) => sampleBlueprintAt(blueprint, wx, wz).walkable,
    costSampler: (wx, wz) => sampleBlueprintAt(blueprint, wx, wz).navCost,
  });

  const structuresById = new Map<string, StructurePlacementDef>();
  for (const s of blueprint.structures) {
    structuresById.set(s.id, s);
    navGrid.addDynamicObstacle({
      id: s.id,
      x: s.x,
      z: s.z,
      radius: s.radius + STRUCTURE_NAV_CLEARANCE,
    });
  }

  let walkableCells = 0;
  let blockedCells = 0;
  for (let gz = 0; gz < cellsZ; gz++) {
    for (let gx = 0; gx < cellsX; gx++) {
      if (navGrid.isCellWalkable(gx, gz)) walkableCells++;
      else blockedCells++;
    }
  }

  let maxRampSlopeDeg = 0;
  for (const r of blueprint.ramps) {
    const run = Math.max(1e-3, r.xMax - r.xMin);
    const rise = Math.abs(r.heightAtOuter - r.heightAtInner);
    const deg = (Math.atan2(rise, run) * 180) / Math.PI;
    if (deg > maxRampSlopeDeg) maxRampSlopeDeg = deg;
  }

  const pathfinder = new NavPathfinder(navGrid);
  const viewshed = new HeightmapViewshedSolver(heightmap, {
    gridWidth: Math.max(32, Math.round(cellsX * 0.5)),
    gridHeight: Math.max(16, Math.round(cellsZ * 0.5)),
    polarRays: 360,
    bias: 0.08,
  });

  const getBrushAt = (x: number, z: number): BrushZoneDef | null => {
    for (const brush of blueprint.brushPolygons) {
      if (isPointInPolygon(x, z, brush.polygon)) return brush;
    }
    return null;
  };

  return {
    blueprint,
    heightmap,
    navGrid,
    pathfinder,
    viewshed,
    structuresById,
    stats: {
      widthSamples,
      depthSamples,
      navWidth: cellsX,
      navHeight: cellsZ,
      walkableCells,
      blockedCells,
      maxRampSlopeDeg,
    },
    sampleAt: (x, z) => sampleBlueprintAt(blueprint, x, z),
    getHeightAt: (x, z) => heightmap.getHeightAt(x, z),
    getZoneAt: (x, z) => sampleBlueprintAt(blueprint, x, z).zone,
    getBrushAt,
    isWalkable: (x, z) => navGrid.isWorldWalkable(x, z),
  };
}
