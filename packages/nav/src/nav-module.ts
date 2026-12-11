import type { EngineContext, EngineModule } from '@ure/core';
import { NavPathfinder } from './astar';
import {
  type INavigationSystem,
  NAV_TOKEN,
  type NavGridOptions,
  type NavObstacleCircle,
  type NavPathOptions,
  type NavPathResult,
  type RvoSolverOptions,
} from './contracts';
import { FlowField } from './flow-field';
import { NavGrid } from './nav-grid';
import { RvoCrowdSolver } from './rvo';

export interface NavigationSystemOptions {
  readonly grid: NavGridOptions;
  readonly rvo?: RvoSolverOptions | undefined;
}

/**
 * Facade combining `NavGrid`, `NavPathfinder`, `FlowField`, and `RvoCrowdSolver`
 * behind the `INavigationSystem` contract (ADR-0027).
 */
export class NavigationSystem implements INavigationSystem {
  public readonly grid: NavGrid;
  public readonly pathfinder: NavPathfinder;
  public readonly crowdSolver: RvoCrowdSolver;

  public constructor(options: NavigationSystemOptions) {
    this.grid = new NavGrid(options.grid);
    this.pathfinder = new NavPathfinder(this.grid);
    this.crowdSolver = new RvoCrowdSolver(options.rvo);
  }

  public get gridVersion(): number {
    return this.grid.version;
  }

  public findPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    options?: NavPathOptions,
  ): NavPathResult {
    return this.pathfinder.findPath(startX, startZ, goalX, goalZ, options);
  }

  public createFlowField(): FlowField {
    return new FlowField(this.grid);
  }

  public addDynamicObstacle(obstacle: NavObstacleCircle): void {
    this.grid.addDynamicObstacle(obstacle);
  }

  public removeDynamicObstacle(id: string): boolean {
    return this.grid.removeDynamicObstacle(id);
  }

  public clearDynamicObstacles(): void {
    this.grid.clearDynamicObstacles();
  }

  public isWalkable(worldX: number, worldZ: number): boolean {
    return this.grid.isWorldWalkable(worldX, worldZ);
  }

  public dispose(): void {
    this.grid.clearDynamicObstacles();
  }
}

export class NavigationModule implements EngineModule {
  public readonly name = 'nav';
  public readonly provides = [NAV_TOKEN] as const;

  private system: NavigationSystem | null = null;

  public constructor(private readonly options: NavigationSystemOptions) {}

  public initialize(context: EngineContext): void {
    this.system = new NavigationSystem(this.options);
    context.registerService(NAV_TOKEN, this.system);
  }

  public dispose(): void {
    this.system?.dispose();
    this.system = null;
  }
}
