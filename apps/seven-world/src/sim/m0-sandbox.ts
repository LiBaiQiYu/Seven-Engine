import type { NavPoint2D } from '@ure/nav';
import type { ViewshedObserver } from '@ure/terrain';
import type { SimCommand, TeamId } from '../data/game-mode';
import type {
  FastTravelDestDef,
  FastTravelGateDef,
  StructurePlacementDef,
} from '../data/map-blueprint';
import { type CompiledMap, STRUCTURE_NAV_CLEARANCE, type ZoneKind } from './map-compiler';

/** Pure headless 30Hz deterministic M0 sandbox world (Layer 2: zero DOM / zero renderer deps). */

export const SIM_HZ = 30;
export const SIM_DT = 1 / SIM_HZ;
export const HERO_BASE_SPEED = 5.8;
export const HERO_RIVER_SPEED = 5.0;
export const HERO_VISION_RADIUS = 20;
export const VISION_MAX_ELEVATION_GAIN = 0.85;

export type HeroTravelPhase = 'none' | 'channeling' | 'flying';

export interface M0GateState {
  readonly def: FastTravelGateDef;
  readonly activeDest: FastTravelDestDef | null;
  readonly available: boolean;
}

export interface M0StructureState {
  readonly def: StructurePlacementDef;
  readonly alive: boolean;
  readonly vulnerable: boolean;
}

export interface M0HeroSnapshot {
  readonly team: TeamId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly prevX: number;
  readonly prevY: number;
  readonly prevZ: number;
  readonly yaw: number;
  readonly prevYaw: number;
  readonly speed: number;
  readonly moving: boolean;
  readonly zone: ZoneKind;
  readonly brushId: string | null;
  readonly brushLabel: string | null;
  readonly waypoints: readonly NavPoint2D[];
  readonly waypointIndex: number;
  readonly targetX: number | null;
  readonly targetZ: number | null;
  readonly travelPhase: HeroTravelPhase;
  readonly travelProgress: number;
  readonly travelDestLabel: string | null;
  readonly inShopZone: boolean;
}

export interface M0WorldSnapshot {
  readonly tick: number;
  readonly activeTeam: TeamId;
  readonly hero: M0HeroSnapshot;
  readonly structures: readonly M0StructureState[];
  readonly gates: readonly M0GateState[];
  readonly visionVersion: number;
  readonly navVersion: number;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class M0SandboxWorld {
  public readonly map: CompiledMap;
  private tickCount = 0;
  private activeTeam: TeamId = 'blue';
  private readonly commandQueue: SimCommand[] = [];
  private readonly structureAlive = new Map<string, boolean>();
  private readonly observerScratch: ViewshedObserver[] = [];
  private visionVersion = 1;
  private visionDirty = true;

  private heroX = -81;
  private heroY = 0;
  private heroZ = 0;
  private prevX = -81;
  private prevY = 0;
  private prevZ = 0;
  private heroYaw = Math.PI * 0.5;
  private prevYaw = Math.PI * 0.5;
  private waypoints: NavPoint2D[] = [];
  private waypointIndex = 0;
  private targetX: number | null = null;
  private targetZ: number | null = null;
  private pendingGateId: string | null = null;
  private travelPhase: HeroTravelPhase = 'none';
  private travelGate: FastTravelGateDef | null = null;
  private travelDest: FastTravelDestDef | null = null;
  private travelTimer = 0;
  private travelStartX = 0;
  private travelStartY = 0;
  private travelStartZ = 0;
  private travelDestY = 0;

  public constructor(map: CompiledMap, initialTeam: TeamId = 'blue') {
    this.map = map;
    this.activeTeam = initialTeam;
    for (const s of map.blueprint.structures) {
      this.structureAlive.set(s.id, true);
    }
    this.placeHeroAtTeamSpawn(initialTeam);
    this.updateVision();
  }

  public get tick(): number {
    return this.tickCount;
  }

  public enqueueCommand(cmd: SimCommand): void {
    this.commandQueue.push(cmd);
  }

  public isStructureAlive(id: string): boolean {
    return this.structureAlive.get(id) ?? false;
  }

  public isStructureVulnerable(id: string): boolean {
    const def = this.map.structuresById.get(id);
    if (!def || !this.isStructureAlive(id)) return false;
    if (def.prerequisiteIds.length === 0) return true;
    const mode = def.prerequisiteMode ?? 'all';
    if (mode === 'any') {
      return def.prerequisiteIds.some((pid) => !this.isStructureAlive(pid));
    }
    return def.prerequisiteIds.every((pid) => !this.isStructureAlive(pid));
  }

  public resolveGateDestination(gate: FastTravelGateDef): FastTravelDestDef | null {
    for (const dest of gate.destinations) {
      if (this.isStructureAlive(dest.requiredStructureId)) return dest;
    }
    return null;
  }

  public step(): M0WorldSnapshot {
    this.prevX = this.heroX;
    this.prevY = this.heroY;
    this.prevZ = this.heroZ;
    this.prevYaw = this.heroYaw;

    this.consumeCommands();
    if (this.travelPhase === 'channeling' || this.travelPhase === 'flying') {
      this.integrateTravel(SIM_DT);
    } else {
      this.integrateMovement(SIM_DT);
    }
    if (this.visionDirty) {
      this.updateVision();
    }

    this.tickCount++;
    return this.getSnapshot();
  }

  private cancelPendingOrChannel(): void {
    this.pendingGateId = null;
    if (this.travelPhase === 'channeling') {
      this.travelPhase = 'none';
      this.travelGate = null;
      this.travelDest = null;
      this.travelTimer = 0;
    }
  }

  private consumeCommands(): void {
    if (this.commandQueue.length === 0) return;
    this.commandQueue.sort((a, b) => a.tick - b.tick || a.actorId - b.actorId);
    const cmds = this.commandQueue.splice(0, this.commandQueue.length);
    for (const cmd of cmds) {
      if (cmd.kind === 'move') {
        if (this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        const tx = typeof cmd.payload.x === 'number' ? cmd.payload.x : this.heroX;
        const tz = typeof cmd.payload.z === 'number' ? cmd.payload.z : this.heroZ;
        const res = this.map.pathfinder.findPath(this.heroX, this.heroZ, tx, tz, {
          smooth: true,
          snapBlockedEndpoints: true,
          maxSnapCells: 20,
        });
        if (res.found && res.waypoints.length > 0) {
          this.waypoints = [...res.waypoints];
          this.waypointIndex = 0;
          const last = res.waypoints[res.waypoints.length - 1];
          this.targetX = last?.x ?? tx;
          this.targetZ = last?.z ?? tz;
        }
      } else if (cmd.kind === 'stop') {
        if (this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        this.clearPath();
      } else if (cmd.kind === 'toggleStructure') {
        const id = typeof cmd.payload.id === 'string' ? cmd.payload.id : '';
        this.toggleStructure(id);
      } else if (cmd.kind === 'switchTeam') {
        this.cancelPendingOrChannel();
        const nextTeam =
          cmd.payload.team === 'red' || cmd.payload.team === 'blue'
            ? cmd.payload.team
            : this.activeTeam === 'blue'
              ? 'red'
              : 'blue';
        this.activeTeam = nextTeam;
        this.visionDirty = true;
      } else if (cmd.kind === 'teleport') {
        if (this.travelPhase === 'flying') continue;
        this.cancelPendingOrChannel();
        const tx = typeof cmd.payload.x === 'number' ? cmd.payload.x : 0;
        const tz = typeof cmd.payload.z === 'number' ? cmd.payload.z : 0;
        this.teleportToNearestWalkable(tx, tz);
      } else if (cmd.kind === 'useGate') {
        if (this.travelPhase === 'flying') continue;
        const requestedId = typeof cmd.payload.gateId === 'string' ? cmd.payload.gateId : '';
        const gate = this.map.blueprint.fastTravelGates.find((g) =>
          requestedId
            ? g.id === requestedId && g.team === this.activeTeam
            : g.team === this.activeTeam,
        );
        if (!gate) continue;
        const dest = this.resolveGateDestination(gate);
        if (!dest) continue;
        const dist = Math.hypot(this.heroX - gate.x, this.heroZ - gate.z);
        if (dist <= gate.interactRadius + 0.4) {
          this.startGateChannel(gate, dest);
        } else {
          this.cancelPendingOrChannel();
          this.pendingGateId = gate.id;
          const res = this.map.pathfinder.findPath(this.heroX, this.heroZ, gate.x, gate.z, {
            smooth: true,
            snapBlockedEndpoints: true,
            maxSnapCells: 20,
          });
          if (res.found && res.waypoints.length > 0) {
            this.waypoints = [...res.waypoints];
            this.waypointIndex = 0;
            this.targetX = gate.x;
            this.targetZ = gate.z;
          }
        }
      }
    }
  }

  private startGateChannel(gate: FastTravelGateDef, dest: FastTravelDestDef): void {
    this.clearPath();
    this.pendingGateId = null;
    this.travelPhase = 'channeling';
    this.travelGate = gate;
    this.travelDest = dest;
    this.travelTimer = 0;
    this.heroYaw = Math.atan2(dest.x - this.heroX, dest.z - this.heroZ);
  }

  private integrateTravel(dt: number): void {
    const gate = this.travelGate;
    if (!gate) {
      this.travelPhase = 'none';
      return;
    }
    this.travelTimer += dt;
    if (this.travelPhase === 'channeling') {
      if (this.travelTimer >= gate.channelSec) {
        const dest = this.resolveGateDestination(gate);
        if (!dest) {
          this.cancelPendingOrChannel();
          return;
        }
        this.travelPhase = 'flying';
        this.travelDest = dest;
        this.travelTimer = 0;
        this.travelStartX = this.heroX;
        this.travelStartY = this.heroY;
        this.travelStartZ = this.heroZ;
        this.travelDestY = this.map.getHeightAt(dest.x, dest.z);
        this.heroYaw = Math.atan2(dest.x - this.heroX, dest.z - this.heroZ);
      }
      return;
    }

    const dest = this.travelDest;
    if (!dest) {
      this.travelPhase = 'none';
      return;
    }
    const rawT = Math.min(1, this.travelTimer / Math.max(0.05, gate.flightSec));
    const easeT = rawT * rawT * (3 - 2 * rawT);
    this.heroX = this.travelStartX + (dest.x - this.travelStartX) * easeT;
    this.heroZ = this.travelStartZ + (dest.z - this.travelStartZ) * easeT;
    const baseY = this.travelStartY + (this.travelDestY - this.travelStartY) * easeT;
    this.heroY = baseY + 4 * gate.arcHeight * rawT * (1 - rawT);
    this.visionDirty = true;

    if (rawT >= 1) {
      this.heroX = dest.x;
      this.heroZ = dest.z;
      this.heroY = this.map.getHeightAt(dest.x, dest.z);
      this.travelPhase = 'none';
      this.travelGate = null;
      this.travelDest = null;
      this.travelTimer = 0;
      this.updateVision();
    }
  }

  private toggleStructure(id: string): void {
    const def = this.map.structuresById.get(id);
    if (!def) return;
    const nextAlive = !this.isStructureAlive(id);
    this.structureAlive.set(id, nextAlive);
    if (nextAlive) {
      this.map.navGrid.addDynamicObstacle({
        id: def.id,
        x: def.x,
        z: def.z,
        radius: def.radius + STRUCTURE_NAV_CLEARANCE,
      });
    } else {
      this.map.navGrid.removeDynamicObstacle(def.id);
    }
    this.visionDirty = true;
  }

  private placeHeroAtTeamSpawn(team: TeamId): void {
    const sp = this.map.blueprint.spawnZones.find((z) => z.team === team);
    const x = sp ? sp.x : team === 'blue' ? -137.0 : 137.0;
    const z = sp ? sp.z : 0;
    this.teleportToNearestWalkable(x, z);
    this.prevX = this.heroX;
    this.prevY = this.heroY;
    this.prevZ = this.heroZ;
    this.heroYaw = team === 'blue' ? Math.PI * 0.5 : -Math.PI * 0.5;
    this.prevYaw = this.heroYaw;
  }

  private teleportToNearestWalkable(x: number, z: number): void {
    const g = this.map.navGrid;
    let wx = x;
    let wz = z;
    if (!g.isWorldWalkable(wx, wz)) {
      const cell = g.findNearestWalkableCell(g.worldToCellX(wx), g.worldToCellZ(wz), 24);
      if (cell >= 0) {
        const pt = { x: 0, z: 0 };
        g.cellToWorld(cell % g.width, Math.floor(cell / g.width), pt);
        wx = pt.x;
        wz = pt.z;
      }
    }
    this.heroX = wx;
    this.heroZ = wz;
    this.heroY = this.map.getHeightAt(wx, wz);
    this.clearPath();
    this.visionDirty = true;
  }

  private clearPath(): void {
    this.waypoints = [];
    this.waypointIndex = 0;
    this.targetX = null;
    this.targetZ = null;
  }

  private integrateMovement(dt: number): void {
    if (this.waypointIndex >= this.waypoints.length) return;

    const currentZone = this.map.getZoneAt(this.heroX, this.heroZ);
    const speed = currentZone === 'river' ? HERO_RIVER_SPEED : HERO_BASE_SPEED;
    let remaining = speed * dt;
    let moved = false;

    while (remaining > 1e-5 && this.waypointIndex < this.waypoints.length) {
      const wp = this.waypoints[this.waypointIndex];
      if (!wp) break;
      const dx = wp.x - this.heroX;
      const dz = wp.z - this.heroZ;
      const dist = Math.hypot(dx, dz);
      if (dist <= 0.05) {
        this.waypointIndex++;
        continue;
      }

      const desiredYaw = Math.atan2(dx, dz);
      const diff = wrapAngle(desiredYaw - this.heroYaw);
      const maxTurn = 18 * dt;
      this.heroYaw = wrapAngle(this.heroYaw + Math.max(-maxTurn, Math.min(maxTurn, diff)));

      const stepLen = Math.min(remaining, dist);
      const nextX = this.heroX + (dx / dist) * stepLen;
      const nextZ = this.heroZ + (dz / dist) * stepLen;
      if (!this.map.isWalkable(nextX, nextZ)) {
        this.clearPath();
        break;
      }
      this.heroX = nextX;
      this.heroZ = nextZ;
      this.heroY = this.map.getHeightAt(nextX, nextZ);
      remaining -= stepLen;
      moved = true;
      if (stepLen >= dist - 1e-4) {
        this.waypointIndex++;
      }
    }

    if (this.pendingGateId) {
      const gate = this.map.blueprint.fastTravelGates.find((g) => g.id === this.pendingGateId);
      if (
        gate &&
        Math.hypot(this.heroX - gate.x, this.heroZ - gate.z) <= gate.interactRadius + 0.4
      ) {
        const dest = this.resolveGateDestination(gate);
        if (dest) this.startGateChannel(gate, dest);
        else this.pendingGateId = null;
      }
    }
    if (this.waypointIndex >= this.waypoints.length) {
      this.clearPath();
    }
    if (moved) {
      this.visionDirty = true;
    }
  }

  public updateVision(): void {
    this.observerScratch.length = 0;
    this.observerScratch.push({
      x: this.heroX,
      z: this.heroZ,
      radius: HERO_VISION_RADIUS,
      eyeHeight: 1.2,
      targetHeight: 0.35,
      maxElevationGain: VISION_MAX_ELEVATION_GAIN,
      elevationBlend: 0.42,
      softEdge: 2.0,
      tacticalDownhill: true,
    });
    for (const s of this.map.blueprint.structures) {
      if (s.team !== this.activeTeam || !this.isStructureAlive(s.id)) continue;
      this.observerScratch.push({
        x: s.x,
        z: s.z,
        radius: s.visionRadius,
        eyeHeight: 2.2,
        targetHeight: 0.35,
        maxElevationGain: VISION_MAX_ELEVATION_GAIN,
        elevationBlend: 0.42,
        softEdge: 2.0,
        tacticalDownhill: true,
      });
    }
    this.map.viewshed.evaluate(this.observerScratch);
    this.visionDirty = false;
    this.visionVersion++;
  }

  public getSnapshot(): M0WorldSnapshot {
    const brush = this.map.getBrushAt(this.heroX, this.heroZ);
    const zone = this.map.getZoneAt(this.heroX, this.heroZ);
    const structures: M0StructureState[] = this.map.blueprint.structures.map((def) => ({
      def,
      alive: this.isStructureAlive(def.id),
      vulnerable: this.isStructureVulnerable(def.id),
    }));
    const gates: M0GateState[] = this.map.blueprint.fastTravelGates.map((def) => {
      const activeDest = this.resolveGateDestination(def);
      return { def, activeDest, available: activeDest !== null };
    });
    const travelDenom =
      this.travelPhase === 'channeling'
        ? Math.max(0.05, this.travelGate?.channelSec ?? 0.45)
        : Math.max(0.05, this.travelGate?.flightSec ?? 0.95);
    const travelProgress =
      this.travelPhase === 'none' ? 0 : Math.min(1, this.travelTimer / travelDenom);
    const shop = this.map.blueprint.shopZones.find((sz) => sz.team === this.activeTeam);
    const inShopZone = shop
      ? Math.hypot(this.heroX - shop.x, this.heroZ - shop.z) <= shop.radius
      : false;
    return {
      tick: this.tickCount,
      activeTeam: this.activeTeam,
      hero: {
        team: this.activeTeam,
        x: this.heroX,
        y: this.heroY,
        z: this.heroZ,
        prevX: this.prevX,
        prevY: this.prevY,
        prevZ: this.prevZ,
        yaw: this.heroYaw,
        prevYaw: this.prevYaw,
        speed: zone === 'river' ? HERO_RIVER_SPEED : HERO_BASE_SPEED,
        moving: this.waypointIndex < this.waypoints.length,
        zone,
        brushId: brush?.id ?? null,
        brushLabel: brush?.label ?? null,
        waypoints: this.waypoints,
        waypointIndex: this.waypointIndex,
        targetX: this.targetX,
        targetZ: this.targetZ,
        travelPhase: this.travelPhase,
        travelProgress,
        travelDestLabel: this.travelDest?.label ?? null,
        inShopZone,
      },
      structures,
      gates,
      visionVersion: this.visionVersion,
      navVersion: this.map.navGrid.version,
    };
  }

  /** Deterministic 32-bit FNV-1a state hash for headless replay verification. */
  public computeStateHash(): number {
    let h = 0x811c9dc5;
    const mix = (n: number): void => {
      h ^= n | 0;
      h = Math.imul(h, 0x01000193);
    };
    mix(this.tickCount);
    mix(this.activeTeam === 'blue' ? 1 : 2);
    mix(Math.round(this.heroX * 1000));
    mix(Math.round(this.heroY * 1000));
    mix(Math.round(this.heroZ * 1000));
    mix(Math.round(this.heroYaw * 1000));
    mix(this.travelPhase === 'none' ? 0 : this.travelPhase === 'channeling' ? 1 : 2);
    mix(Math.round(this.travelTimer * 1000));
    let aliveBits = 0;
    this.map.blueprint.structures.forEach((s, i) => {
      if (this.isStructureAlive(s.id)) aliveBits |= 1 << i;
    });
    mix(aliveBits);
    const vis = this.map.viewshed.visibility;
    for (let i = 0; i < vis.length; i += 17) {
      mix(Math.round((vis[i] ?? 0) * 1000));
    }
    return h >>> 0;
  }
}
