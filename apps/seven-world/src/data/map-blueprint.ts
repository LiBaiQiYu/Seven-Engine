import type { TeamId } from './game-mode';

/** Single-source-of-truth declarative map blueprint for Seven World (Layer 1: zero runtime deps). */

export type Point2D = readonly [number, number];

export type ElevationTierId = 'highground' | 'lane' | 'river' | 'void';

export interface ElevationTierDef {
  readonly id: ElevationTierId;
  readonly label: string;
  readonly height: number;
  readonly walkable: boolean;
  readonly colorHex: number;
}

export interface RampDef {
  readonly id: string;
  readonly xMin: number;
  readonly xMax: number;
  readonly zHalfWidth: number;
  readonly zOffset?: number | undefined;
  readonly heightAtInner: number;
  readonly heightAtOuter: number;
}

export interface BridgeSurfaceDef {
  readonly id: string;
  readonly halfLengthX: number;
  readonly halfWidthZ: number;
  readonly deckHeight: number;
  readonly parapetOuterZ: number;
}

export interface BrushZoneDef {
  readonly id: string;
  readonly label: string;
  readonly polygon: readonly Point2D[];
}

export type StructureKind = 'outer' | 'tier2' | 'inner' | 'crystal' | 'base' | 'nexus';

export interface StructurePlacementDef {
  readonly id: string;
  readonly team: TeamId;
  readonly kind: StructureKind;
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
  readonly attackRange: number;
  readonly visionRadius: number;
  readonly prerequisiteIds: readonly string[];
  readonly prerequisiteMode?: 'all' | 'any' | undefined;
}

export interface ObjectiveAnchorDef {
  readonly id: string;
  readonly kind: 'tidal-rune';
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface SpawnZoneDef {
  readonly id: string;
  readonly team: TeamId;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface ShopZoneDef {
  readonly id: string;
  readonly team: TeamId;
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly stallX: number;
  readonly stallZ: number;
  readonly radius: number;
}

export interface FastTravelDestDef {
  readonly requiredStructureId: string;
  readonly x: number;
  readonly z: number;
  readonly label: string;
}

export interface FastTravelGateDef {
  readonly id: string;
  readonly team: TeamId;
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly interactRadius: number;
  readonly channelSec: number;
  readonly flightSec: number;
  readonly arcHeight: number;
  readonly destinations: readonly FastTravelDestDef[];
}

export interface LaneDefinition {
  readonly id: string;
  readonly waypoints: readonly Point2D[];
}

export interface VisualSpec {
  readonly id: string;
  readonly stage: 'graybox' | 'stylized' | 'final';
  readonly primitive?: 'box' | 'cylinder' | 'capsule' | 'wedge-arrow' | undefined;
  readonly dimensions?: readonly [number, number, number] | undefined;
  readonly glbUri?: string | undefined;
  readonly tintRole: 'blue' | 'red' | 'neutral' | 'terrain-high' | 'terrain-mid' | 'terrain-low';
}

export interface MapBlueprint {
  readonly id: string;
  readonly worldSize: readonly [number, number];
  readonly playableLength: number;
  readonly cellSize: number;
  readonly symmetry: 'mirror-x' | 'rotational-180' | 'none';
  readonly elevationTiers: readonly ElevationTierDef[];
  readonly laneHalfWidth: number;
  readonly laneStartX: number;
  readonly laneEndX: number;
  readonly plazaStartX: number;
  readonly plazaHalfWidth: number;
  readonly baseStartX: number;
  readonly baseEndX: number;
  readonly baseHalfWidth: number;
  readonly riverHalfLengthX: number;
  readonly riverInnerZ: number;
  readonly riverOuterZ: number;
  readonly riverRampEndX: number;
  readonly riverRampInnerZ: number;
  readonly riverRampOuterZ: number;
  readonly waterLevel: number;
  readonly riverNavCostMultiplier: number;
  readonly ramps: readonly RampDef[];
  readonly bridges: readonly BridgeSurfaceDef[];
  readonly brushPolygons: readonly BrushZoneDef[];
  readonly lanes: readonly LaneDefinition[];
  readonly structures: readonly StructurePlacementDef[];
  readonly objectiveAnchors: readonly ObjectiveAnchorDef[];
  readonly spawnZones: readonly SpawnZoneDef[];
  readonly shopZones: readonly ShopZoneDef[];
  readonly fastTravelGates: readonly FastTravelGateDef[];
}

function rectPoly(x0: number, x1: number, z0: number, z1: number): readonly Point2D[] {
  return [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ];
}

function buildTeamStructures(team: TeamId): StructurePlacementDef[] {
  const s = team === 'blue' ? -1 : 1;
  const p = (suffix: string): string => `${team}_${suffix}`;
  const teamLabel = team === 'blue' ? '蓝' : '红';
  return [
    {
      id: p('outer_1'),
      team,
      kind: 'outer',
      label: `${teamLabel}一塔`,
      x: 36 * s,
      z: 0,
      radius: 2.2,
      height: 7.2,
      attackRange: 14,
      visionRadius: 15,
      prerequisiteIds: [],
    },
    {
      id: p('outer_2'),
      team,
      kind: 'tier2',
      label: `${teamLabel}二塔`,
      x: 70 * s,
      z: 0,
      radius: 2.3,
      height: 7.5,
      attackRange: 14,
      visionRadius: 15,
      prerequisiteIds: [p('outer_1')],
    },
    {
      id: p('inner_1'),
      team,
      kind: 'inner',
      label: `${teamLabel}高地塔`,
      x: 96 * s,
      z: 0,
      radius: 2.4,
      height: 7.8,
      attackRange: 14,
      visionRadius: 15,
      prerequisiteIds: [p('outer_2')],
    },
    {
      id: p('crystal'),
      team,
      kind: 'crystal',
      label: `${teamLabel}水晶`,
      x: 107 * s,
      z: 0,
      radius: 2.2,
      height: 4.4,
      attackRange: 0,
      visionRadius: 14,
      prerequisiteIds: [p('inner_1')],
    },
    {
      id: p('base_1'),
      team,
      kind: 'base',
      label: `${teamLabel}北门牙`,
      x: 116 * s,
      z: -5.0,
      radius: 2.0,
      height: 6.8,
      attackRange: 13,
      visionRadius: 15,
      prerequisiteIds: [p('crystal')],
    },
    {
      id: p('base_2'),
      team,
      kind: 'base',
      label: `${teamLabel}南门牙`,
      x: 116 * s,
      z: 5.0,
      radius: 2.0,
      height: 6.8,
      attackRange: 13,
      visionRadius: 15,
      prerequisiteIds: [p('crystal')],
    },
    {
      id: p('nexus'),
      team,
      kind: 'nexus',
      label: `${teamLabel}主水晶`,
      x: 123.5 * s,
      z: 0,
      radius: 3.2,
      height: 6.4,
      attackRange: 0,
      visionRadius: 18,
      prerequisiteIds: [p('base_1'), p('base_2')],
      prerequisiteMode: 'any',
    },
  ];
}

export const ARENA_V1_BLUEPRINT: MapBlueprint = {
  id: 'seven-world-arena-v1-graybox',
  worldSize: [332, 120],
  playableLength: 288,
  cellSize: 1.0,
  symmetry: 'mirror-x',
  elevationTiers: [
    { id: 'highground', label: '基地高地', height: 2.4, walkable: true, colorHex: 0x7d8fa3 },
    { id: 'lane', label: '主路/桥面', height: 0.0, walkable: true, colorHex: 0xa8adb5 },
    { id: 'river', label: '浅滩河床', height: -1.4, walkable: true, colorHex: 0x4c6b7c },
    { id: 'void', label: '不可通行崖壁', height: -3.2, walkable: false, colorHex: 0x3e4652 },
  ],
  laneHalfWidth: 11.0,
  laneStartX: 10.0,
  laneEndX: 82.0,
  plazaStartX: 26.0,
  plazaHalfWidth: 17.0,
  baseStartX: 92.0,
  baseEndX: 144.0,
  baseHalfWidth: 15.0,
  riverHalfLengthX: 10.0,
  riverInnerZ: 6.5,
  riverOuterZ: 17.5,
  riverRampEndX: 18.0,
  riverRampInnerZ: 7.0,
  riverRampOuterZ: 17.0,
  waterLevel: -0.8,
  riverNavCostMultiplier: 2.2,
  ramps: [
    {
      id: 'base_ramp',
      xMin: 82.0,
      xMax: 92.0,
      zHalfWidth: 7.0,
      heightAtInner: 0.0,
      heightAtOuter: 2.4,
    },
    {
      id: 'river_ramp',
      xMin: 10.0,
      xMax: 18.0,
      zHalfWidth: 5.0,
      zOffset: 12.0,
      heightAtInner: -1.4,
      heightAtOuter: 0.0,
    },
  ],
  bridges: [
    {
      id: 'center_bridge',
      halfLengthX: 10.0,
      halfWidthZ: 4.5,
      deckHeight: 0.0,
      parapetOuterZ: 6.5,
    },
  ],
  brushPolygons: [
    {
      id: 'blue_lane_north',
      label: '蓝方主路北草',
      polygon: rectPoly(-35, -24, -10.8, -7.2),
    },
    {
      id: 'red_lane_north',
      label: '红方主路北草',
      polygon: rectPoly(24, 35, -10.8, -7.2),
    },
    {
      id: 'blue_lane_south',
      label: '蓝方二塔前草',
      polygon: rectPoly(-60, -50, 7.2, 10.8),
    },
    {
      id: 'red_lane_south',
      label: '红方二塔前草',
      polygon: rectPoly(50, 60, 7.2, 10.8),
    },
    {
      id: 'blue_river_north',
      label: '蓝方北滩草',
      polygon: rectPoly(-15, -9, -16.8, -12.8),
    },
    {
      id: 'red_river_north',
      label: '红方北滩草',
      polygon: rectPoly(9, 15, -16.8, -12.8),
    },
    {
      id: 'blue_river_south',
      label: '蓝方南滩草',
      polygon: rectPoly(-15, -9, 12.8, 16.8),
    },
    {
      id: 'red_river_south',
      label: '红方南滩草',
      polygon: rectPoly(9, 15, 12.8, 16.8),
    },
  ],
  lanes: [
    {
      id: 'main_lane',
      waypoints: [
        [-123.5, 0],
        [-96, 0],
        [-70, 0],
        [-36, 0],
        [0, 0],
        [36, 0],
        [70, 0],
        [96, 0],
        [123.5, 0],
      ],
    },
  ],
  structures: [...buildTeamStructures('blue'), ...buildTeamStructures('red')],
  objectiveAnchors: [
    {
      id: 'tidal_rune_north',
      kind: 'tidal-rune',
      label: '北浅滩潮汐符印',
      x: 0,
      z: -12.0,
      radius: 4.0,
    },
    {
      id: 'tidal_rune_south',
      kind: 'tidal-rune',
      label: '南浅滩潮汐符印',
      x: 0,
      z: 12.0,
      radius: 4.0,
    },
  ],
  spawnZones: [
    { id: 'blue_fountain', team: 'blue', x: -137.0, z: 0, radius: 5.0 },
    { id: 'red_fountain', team: 'red', x: 137.0, z: 0, radius: 5.0 },
  ],
  shopZones: [
    {
      id: 'blue_shop',
      team: 'blue',
      label: '蓝方商店',
      x: -137.0,
      z: 3.0,
      stallX: -140.5,
      stallZ: 10.5,
      radius: 10.5,
    },
    {
      id: 'red_shop',
      team: 'red',
      label: '红方商店',
      x: 137.0,
      z: 3.0,
      stallX: 140.5,
      stallZ: 10.5,
      radius: 10.5,
    },
  ],
  fastTravelGates: [
    {
      id: 'blue_hexgate',
      team: 'blue',
      label: '蓝方海克斯传送门',
      x: -135.5,
      z: -7.5,
      interactRadius: 3.2,
      channelSec: 0.45,
      flightSec: 1.25,
      arcHeight: 11.5,
      destinations: [
        { requiredStructureId: 'blue_outer_1', x: -41.0, z: 0, label: '蓝一塔后方' },
        { requiredStructureId: 'blue_outer_2', x: -75.0, z: 0, label: '蓝二塔后方' },
        { requiredStructureId: 'blue_inner_1', x: -100.5, z: 0, label: '蓝高地塔后方' },
        { requiredStructureId: 'blue_crystal', x: -111.0, z: 0, label: '蓝水晶后方' },
      ],
    },
    {
      id: 'red_hexgate',
      team: 'red',
      label: '红方海克斯传送门',
      x: 135.5,
      z: -7.5,
      interactRadius: 3.2,
      channelSec: 0.45,
      flightSec: 1.25,
      arcHeight: 11.5,
      destinations: [
        { requiredStructureId: 'red_outer_1', x: 41.0, z: 0, label: '红一塔后方' },
        { requiredStructureId: 'red_outer_2', x: 75.0, z: 0, label: '红二塔后方' },
        { requiredStructureId: 'red_inner_1', x: 100.5, z: 0, label: '红高地塔后方' },
        { requiredStructureId: 'red_crystal', x: 111.0, z: 0, label: '红水晶后方' },
      ],
    },
  ],
};
