import { createModuleToken } from '@ure/core';

export interface NavPoint2D {
  readonly x: number;
  readonly z: number;
}

export interface NavPoint2DMutable {
  x: number;
  z: number;
}

export interface NavGridOptions {
  /** Number of grid columns along world X (default `64`). */
  readonly width: number;
  /** Number of grid rows along world Z (default `64`). */
  readonly height: number;
  /** Total world span along X in meters. */
  readonly worldWidth: number;
  /** Total world span along Z in meters. */
  readonly worldDepth: number;
  /** World X origin of cell `(0, 0)` (defaults to `-worldWidth / 2`). */
  readonly originX?: number | undefined;
  /** World Z origin of cell `(0, 0)` (defaults to `-worldDepth / 2`). */
  readonly originZ?: number | undefined;
  /** Optional walkability callback sampled at each cell center during initial bake. */
  readonly walkableSampler?: ((worldX: number, worldZ: number) => boolean) | undefined;
  /** Optional traversal cost multiplier (`>= 1`, e.g. `1.4` for mud/shallow water; `Infinity` = blocked). */
  readonly costSampler?: ((worldX: number, worldZ: number) => number) | undefined;
}

export interface NavObstacleCircle {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

export interface NavPathOptions {
  /** Apply supercover LOS string-pulling to remove grid staircase zig-zags (default `true`). */
  readonly smooth?: boolean | undefined;
  /** Maximum A* node expansions before returning the best partial path (default `8192`). */
  readonly maxIterations?: number | undefined;
  /** Snap blocked start/goal coordinates to the nearest walkable cell (default `true`). */
  readonly snapBlockedEndpoints?: boolean | undefined;
  /** Allow 8-directional diagonal movement with strict corner-cutting guard (default `true`). */
  readonly allowDiagonal?: boolean | undefined;
  /** Maximum spiral search radius (in cells) when snapping blocked endpoints (default `12`). */
  readonly maxSnapCells?: number | undefined;
}

export interface NavPathResult {
  readonly found: boolean;
  readonly partial: boolean;
  readonly waypoints: readonly NavPoint2D[];
  readonly cost: number;
  readonly expandedNodes: number;
}

export interface RvoAgentInput {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
  readonly prefVx: number;
  readonly prefVz: number;
  readonly radius: number;
  readonly maxSpeed: number;
}

export interface RvoSolverOptions {
  /** Time horizon in seconds for predicting reciprocal collisions (default `1.2`). */
  readonly timeHorizon?: number | undefined;
  /** Maximum neighbor search distance in meters (default `4.5`). */
  readonly neighborDist?: number | undefined;
  /** Candidate angular samples per side during velocity selection (default `12`). */
  readonly sampleSteps?: number | undefined;
}

export interface INavigationSystem {
  readonly gridVersion: number;
  findPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    options?: NavPathOptions,
  ): NavPathResult;
  addDynamicObstacle(obstacle: NavObstacleCircle): void;
  removeDynamicObstacle(id: string): boolean;
  clearDynamicObstacles(): void;
  isWalkable(worldX: number, worldZ: number): boolean;
  dispose(): void;
}

export const NAV_TOKEN = createModuleToken<INavigationSystem>(
  'ure.nav.system',
  'Headless 2.5D grid A*, flow-field, and reciprocal crowd avoidance navigation system',
);
