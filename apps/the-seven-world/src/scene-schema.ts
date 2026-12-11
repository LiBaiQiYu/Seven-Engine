import type { ColorLike } from '@ure/math';
import type { ProceduralMaterialPreset } from '@ure/renderer-core';

export type TeamId = 'blue' | 'red' | 'neutral';

export interface FootprintCircle {
  readonly type: 'circle';
  readonly r: number;
}

export interface FootprintBox {
  readonly type: 'box';
  readonly w: number;
  readonly d: number;
}

export type BuildingFootprint = FootprintCircle | FootprintBox | null;

export interface BuildingPlacement {
  readonly id: string;
  readonly asset: string;
  readonly team: TeamId;
  readonly role: string;
  readonly pos: readonly [number, number, number];
  readonly rotY: number;
  readonly scale: number;
  readonly footprint: BuildingFootprint;
  readonly teamColorSlots: readonly string[];
  readonly sockets: Readonly<Record<string, readonly [number, number, number]>>;
  readonly surface?: string | undefined;
}

export interface SurfaceConfig {
  readonly id: string;
  readonly asset: string;
  readonly y: number;
  readonly walkable: boolean;
  readonly polygon: readonly (readonly [number, number])[];
  readonly placementId?: string | undefined;
}

export interface RiverWaterConfig {
  readonly id: string;
  readonly type: 'plane';
  readonly y: number;
  readonly bounds: readonly [readonly [number, number], readonly [number, number]];
  readonly preset: string;
  readonly flowDir: readonly [number, number, number];
  readonly flowSpeed: number;
  readonly navCost?: number | undefined;
  readonly shallowColor: string;
  readonly deepColor: string;
  readonly absorptionRgb: readonly [number, number, number];
  readonly foamShoreWidth: number;
  readonly foamShoreIntensity: number;
}

export interface WaterfallConfig {
  readonly id: string;
  readonly type: 'fall';
  readonly x: readonly [number, number];
  readonly z: number;
  readonly topY: number;
  readonly bottomY: number;
}

export type WaterZoneConfig = RiverWaterConfig | WaterfallConfig;

export interface BrushPolygon {
  readonly id: string;
  readonly polygon: readonly (readonly [number, number])[];
}

export interface UnitDefinitionConfig {
  readonly id: string;
  readonly asset: string;
  readonly role: 'minion_melee' | 'minion_ranged' | 'siege' | string;
  readonly footprint: BuildingFootprint;
  readonly height: number;
  readonly teamColorSlots: readonly string[];
  readonly sockets: Readonly<Record<string, readonly [number, number, number]>>;
}

export interface VegetationInstanceConfig {
  readonly pos: readonly [number, number, number];
  readonly rotY: number;
  readonly scale: number;
  readonly brushId: string;
}

export interface VegetationGroupConfig {
  readonly asset: string;
  readonly instances: readonly VegetationInstanceConfig[];
}

export interface SevenWorldSceneConfig {
  readonly meta: {
    readonly version: string;
    readonly units: string;
    readonly upAxis: string;
    readonly handedness: string;
    readonly camera: { readonly pitchDeg: number; readonly lookAxis: string };
    readonly stage: string;
    readonly teamColors: { readonly blue: string; readonly red: string };
  };
  readonly terrain: {
    readonly heightmap: string;
    readonly heightRaw: string;
    readonly resolution: readonly [number, number];
    readonly cellSize: number;
    readonly size: readonly [number, number];
    readonly originX: number;
    readonly originZ: number;
    readonly heightMin: number;
    readonly heightMax: number;
    readonly slopeWalkableMaxDeg: number;
    readonly weights: {
      readonly file: string;
      readonly raw: string;
      readonly layers: readonly [
        ProceduralMaterialPreset,
        ProceduralMaterialPreset,
        ProceduralMaterialPreset,
        ProceduralMaterialPreset,
      ];
      readonly triplanarCliffLayer: number;
    };
    readonly walkable: {
      readonly file: string;
      readonly resolution: readonly [number, number];
      readonly originX: number;
      readonly originZ: number;
      readonly cellSize: number;
    };
  };
  readonly surfaces: readonly SurfaceConfig[];
  readonly water: readonly WaterZoneConfig[];
  readonly lighting: {
    readonly sun: {
      readonly direction: readonly [number, number, number];
      readonly color: string;
      readonly intensity: number;
      readonly castShadow: boolean;
    };
    readonly ambient: {
      readonly skyColor: string;
      readonly groundColor: string;
      readonly intensity: number;
      readonly iblIntensity: number;
    };
    readonly shadows: {
      readonly technique: 'csm' | 'single';
      readonly cascadeCount: number;
      readonly csmMaxDistance: number;
    };
    readonly fog: {
      readonly color: string;
      readonly start: number;
      readonly end: number;
    };
  };
  readonly brush: readonly BrushPolygon[];
  readonly spawns: {
    readonly blue: readonly (readonly [number, number, number])[];
    readonly red: readonly (readonly [number, number, number])[];
  };
  readonly units?: readonly UnitDefinitionConfig[] | undefined;
  readonly placements: readonly BuildingPlacement[];
  readonly vegetation?: readonly VegetationGroupConfig[] | undefined;
}

/** Parse `#RRGGBB` hex string into linear-friendly `[0, 1]` RGBA `ColorLike`. */
export function parseHexColor(hex: string, alpha: number = 1): ColorLike {
  const clean = hex.replace(/^#/, '');
  const num = Number.parseInt(clean, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return { r, g, b, a: alpha };
}

/** 2D ray-casting point-in-polygon test in world `(x, z)` coordinates. */
export function pointInPolygonXZ(
  x: number,
  z: number,
  polygon: readonly (readonly [number, number])[],
): boolean {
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
