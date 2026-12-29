import { RvoCrowdSolver, type RvoAgentInput } from '@ure/nav';
import type { CompiledMap } from './map-compiler';
import { wrapAngle } from './sim-geometry';
import type { SimUnit } from './sim-types';

/**
 * Unified Navigation, Repath Scheduler, Stuck Recovery & Spatial-Bucketed RVO Crowd Steering.
 * Separates route planning (A* / FlowField) from natural physical motion & smooth turning.
 */

export interface NavTelemetry {
  pathRequests: number;
  astarCalls: number;
  cacheHits: number;
  budgetDeferred: number;
  stuckRecoveries: number;
  lastStepMs: number;
}

export interface RequestPathOptions {
  readonly repathThreshold?: number | undefined;
  readonly priority?: 'player' | 'normal' | undefined;
}

const MAX_ASTAR_PER_TICK = 10;
const BUCKET_CELL_SIZE = 4.5;
const HERO_TURN_RATE = 18.0;
const MINION_TURN_RATE = 12.0;
const STUCK_WINDOW_SEC = 0.5;
const STUCK_MIN_PROGRESS = 0.22;

function turnToward(current: number, target: number, maxStep: number): number {
  const diff = wrapAngle(target - current);
  if (Math.abs(diff) <= maxStep) return wrapAngle(target);
  return wrapAngle(current + Math.sign(diff) * maxStep);
}

export class NavigationSystem {
  private readonly rvo = new RvoCrowdSolver({
    timeHorizon: 0.9,
    neighborDist: 4.5,
    sampleSteps: 8,
  });
  private readonly agentPool: RvoAgentInput[] = [];
  private readonly movableUnits: SimUnit[] = [];
  private readonly prefVx = new Float32Array(256);
  private readonly prefVz = new Float32Array(256);
  private rvoOut = new Float32Array(512);
  private outVx = new Float32Array(256);
  private outVz = new Float32Array(256);

  // Zero-GC 2D uniform spatial grid for O(N) local RVO / separation at 50–100+ units
  private readonly gridW: number;
  private readonly gridH: number;
  private readonly bucketHead: Int32Array;
  private bucketNext = new Int32Array(256);
  private readonly clampScratch = { x: 0, z: 0 };

  public readonly telemetry: NavTelemetry = {
    pathRequests: 0,
    astarCalls: 0,
    cacheHits: 0,
    budgetDeferred: 0,
    stuckRecoveries: 0,
    lastStepMs: 0,
  };

  public constructor(private readonly map: CompiledMap) {
    this.gridW = Math.max(4, Math.ceil(map.navGrid.worldWidth / BUCKET_CELL_SIZE));
    this.gridH = Math.max(4, Math.ceil(map.navGrid.worldDepth / BUCKET_CELL_SIZE));
    this.bucketHead = new Int32Array(this.gridW * this.gridH);
    this.bucketHead.fill(-1);
  }

  public resetTelemetry(): void {
    this.telemetry.pathRequests = 0;
    this.telemetry.astarCalls = 0;
    this.telemetry.cacheHits = 0;
    this.telemetry.budgetDeferred = 0;
    this.telemetry.stuckRecoveries = 0;
    this.telemetry.lastStepMs = 0;
  }

  public clearPath(u: SimUnit): void {
    u.waypoints = [];
    u.waypointIndex = 0;
    u.targetX = null;
    u.targetZ = null;
    u.pendingRepath = false;
    u.stuckTimer = 0;
  }

  /**
   * Deduplicated path request with per-tick A* budgeting for non-player units.
   * Player commands run synchronously (0ms latency).
   */
  public requestPath(
    u: SimUnit,
    goalX: number,
    goalZ: number,
    budgetState: { astarUsed: number },
    options: RequestPathOptions = {},
  ): boolean {
    const isHumanPlayer = u.isPlayer && !u.isAi;
    const priority = options.priority ?? (isHumanPlayer ? 'player' : 'normal');
    const threshold = options.repathThreshold ?? (isHumanPlayer ? 0.35 : 0.75);
    this.telemetry.pathRequests++;

    const hasValidPath =
      u.waypointIndex < u.waypoints.length && u.pathNavVersion === this.map.navGrid.version;
    if (hasValidPath && Math.hypot(goalX - u.pathGoalX, goalZ - u.pathGoalZ) <= threshold) {
      this.telemetry.cacheHits++;
      u.pendingRepath = false;
      return true;
    }

    if (priority !== 'player' && budgetState.astarUsed >= MAX_ASTAR_PER_TICK) {
      u.pathGoalX = goalX;
      u.pathGoalZ = goalZ;
      u.pendingRepath = true;
      this.telemetry.budgetDeferred++;
      return false;
    }

    budgetState.astarUsed++;
    this.telemetry.astarCalls++;
    const res = this.map.pathfinder.findPath(u.x, u.z, goalX, goalZ, {
      smooth: true,
      snapBlockedEndpoints: true,
      maxSnapCells: 20,
    });
    if (res.found && res.waypoints.length > 0) {
      u.waypoints = [...res.waypoints];
      u.waypointIndex = 0;
      const last = res.waypoints[res.waypoints.length - 1];
      u.targetX = last?.x ?? goalX;
      u.targetZ = last?.z ?? goalZ;
      u.pathGoalX = goalX;
      u.pathGoalZ = goalZ;
      u.pathNavVersion = this.map.navGrid.version;
      u.pendingRepath = false;
      u.stuckTimer = 0;
      u.lastProgressX = u.x;
      u.lastProgressZ = u.z;
      return true;
    }
    u.pendingRepath = false;
    return false;
  }

  private ensureCapacity(n: number): void {
    if (this.rvoOut.length < n * 2) {
      const cap = Math.max(n * 2, this.rvoOut.length * 2);
      this.rvoOut = new Float32Array(cap);
    }
    if (this.outVx.length < n) {
      const cap = Math.max(n, this.outVx.length * 2);
      this.outVx = new Float32Array(cap);
      this.outVz = new Float32Array(cap);
      this.bucketNext = new Int32Array(cap);
    }
  }

  private bucketCoord(wx: number, wz: number): number {
    const gx = Math.max(
      0,
      Math.min(this.gridW - 1, Math.floor((wx - this.map.navGrid.originX) / BUCKET_CELL_SIZE)),
    );
    const gz = Math.max(
      0,
      Math.min(this.gridH - 1, Math.floor((wz - this.map.navGrid.originZ) / BUCKET_CELL_SIZE)),
    );
    return gz * this.gridW + gx;
  }

  /**
   * Unified single-pass steering, local collision avoidance (RVO / spatial-bucketed crowd solver),
   * corner sliding, smooth turning, and stuck recovery across ALL alive heroes & minions.
   */
  public stepSteering(
    units: readonly SimUnit[],
    dt: number,
    travelActive: boolean,
    budgetState: { astarUsed: number },
    getPreferredVelocity: (
      u: SimUnit,
      out: { vx: number; vz: number; desiredYaw: number | null },
    ) => void,
    onIntegratePlayerTravel: (hero: SimUnit, dt: number) => void,
    onCheckPlayerGateArrival: (hero: SimUnit) => void,
    onVisionMoved: () => void,
  ): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const active = this.movableUnits;
    active.length = 0;

    // 1. Collect all alive crowd participants and process deferred repaths / travel.
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive) continue;
      if (u.isPlayer && travelActive) {
        onIntegratePlayerTravel(u, dt);
        u.vx = 0;
        u.vz = 0;
        continue;
      }
      if (u.isDummy) {
        u.vx = 0;
        u.vz = 0;
        active.push(u);
        continue;
      }
      if (
        u.pendingRepath &&
        !u.dashState &&
        !u.knockbackState &&
        budgetState.astarUsed < MAX_ASTAR_PER_TICK
      ) {
        this.requestPath(u, u.pathGoalX, u.pathGoalZ, budgetState, {
          priority: 'normal',
          repathThreshold: 0.05,
        });
      }
      if (
        u.waypointIndex < u.waypoints.length &&
        u.pathNavVersion !== this.map.navGrid.version &&
        !(u.isPlayer && !u.isAi) &&
        budgetState.astarUsed < MAX_ASTAR_PER_TICK
      ) {
        this.requestPath(u, u.pathGoalX, u.pathGoalZ, budgetState, {
          priority: 'normal',
          repathThreshold: 0.01,
        });
      }
      active.push(u);
    }

    const n = active.length;
    if (n === 0) {
      this.telemetry.lastStepMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
      return;
    }
    this.ensureCapacity(n);

    // 2. Build preferred velocities & desired combat yaw for each active unit.
    const desiredYaws: (number | null)[] = new Array(n);
    const prefScratch = { vx: 0, vz: 0, desiredYaw: null as number | null };
    const localPrefVx = n <= 256 ? this.prefVx : new Float32Array(n);
    const localPrefVz = n <= 256 ? this.prefVz : new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const u = active[i] as SimUnit;
      prefScratch.vx = 0;
      prefScratch.vz = 0;
      prefScratch.desiredYaw = null;

      const immobilized =
        u.isDummy ||
        u.dashState !== null ||
        u.knockbackState !== null ||
        u.castState !== null ||
        u.channelState !== null ||
        u.modifiers.hasFlag('stun') ||
        u.modifiers.hasFlag('root') ||
        u.modifiers.hasFlag('airborne') ||
        u.modifiers.hasFlag('stasis');

      if (!immobilized) {
        getPreferredVelocity(u, prefScratch);
      }
      localPrefVx[i] = prefScratch.vx;
      localPrefVz[i] = prefScratch.vz;
      desiredYaws[i] = prefScratch.desiredYaw;
    }

    // 3. Solve collision-free velocities: exact RVO for small groups, O(N) spatial-bucketed RVO for crowds.
    if (n <= 24) {
      this.agentPool.length = 0;
      for (let i = 0; i < n; i++) {
        const u = active[i] as SimUnit;
        this.agentPool.push({
          id: String(u.id),
          x: u.x,
          z: u.z,
          vx: u.vx,
          vz: u.vz,
          prefVx: localPrefVx[i] ?? 0,
          prefVz: localPrefVz[i] ?? 0,
          radius: u.radius,
          maxSpeed: u.isDummy ? 0 : u.stats.moveSpeed,
        });
      }
      this.rvo.computeVelocities(this.agentPool, this.rvoOut);
      for (let i = 0; i < n; i++) {
        this.outVx[i] = this.rvoOut[i * 2] ?? 0;
        this.outVz[i] = this.rvoOut[i * 2 + 1] ?? 0;
      }
    } else {
      this.solveBucketedSteering(active, localPrefVx, localPrefVz, n);
    }

    // 4. Integrate with wall sliding, smooth turning, and stuck recovery.
    for (let i = 0; i < n; i++) {
      const u = active[i] as SimUnit;
      if (u.isDummy || u.dashState || u.knockbackState) {
        u.vx = 0;
        u.vz = 0;
        continue;
      }
      const locked =
        u.castState !== null ||
        u.channelState !== null ||
        u.modifiers.hasFlag('stun') ||
        u.modifiers.hasFlag('root') ||
        u.modifiers.hasFlag('airborne') ||
        u.modifiers.hasFlag('stasis');
      if (locked) {
        u.vx = 0;
        u.vz = 0;
        continue;
      }

      const vx = this.outVx[i] ?? 0;
      const vz = this.outVz[i] ?? 0;
      const prevX = u.x;
      const prevZ = u.z;
      const speed = Math.hypot(vx, vz);

      if (speed > 0.03) {
        this.integrateWithSlide(u, vx * dt, vz * dt);
        u.y = this.map.getHeightAt(u.x, u.z);
        if (u.isHero) onVisionMoved();
      }

      const dispX = u.x - prevX;
      const dispZ = u.z - prevZ;
      u.vx = dispX / dt;
      u.vz = dispZ / dt;

      // Smooth turn rate: combat target facing takes precedence over movement heading.
      const turnRate = (u.isHero ? HERO_TURN_RATE : MINION_TURN_RATE) * dt;
      const combatYaw = desiredYaws[i];
      if (combatYaw !== null && combatYaw !== undefined) {
        u.yaw = turnToward(u.yaw, combatYaw, turnRate);
      } else if (Math.hypot(dispX, dispZ) > 0.008) {
        u.yaw = turnToward(u.yaw, Math.atan2(dispX, dispZ), turnRate);
      } else if (speed > 0.1) {
        u.yaw = turnToward(u.yaw, Math.atan2(vx, vz), turnRate);
      }

      // Stuck detection & recovery for units actively trying to travel along waypoints.
      const prefSpd = Math.hypot(localPrefVx[i] ?? 0, localPrefVz[i] ?? 0);
      if (u.waypointIndex < u.waypoints.length && prefSpd > 0.5) {
        u.stuckTimer += dt;
        if (u.stuckTimer >= STUCK_WINDOW_SEC) {
          const prog = Math.hypot(u.x - u.lastProgressX, u.z - u.lastProgressZ);
          u.lastProgressX = u.x;
          u.lastProgressZ = u.z;
          u.stuckTimer = 0;
          if (prog < STUCK_MIN_PROGRESS && u.targetX !== null && u.targetZ !== null) {
            this.telemetry.stuckRecoveries++;
            u.pathNavVersion = -1; // force fresh A*
            this.requestPath(u, u.targetX, u.targetZ, budgetState, {
              priority: u.isPlayer && !u.isAi ? 'player' : 'normal',
              repathThreshold: 0.01,
            });
          }
        }
      } else {
        u.stuckTimer = 0;
        u.lastProgressX = u.x;
        u.lastProgressZ = u.z;
      }

      if (u.isPlayer) onCheckPlayerGateArrival(u);
    }

    this.telemetry.lastStepMs = (typeof performance !== 'undefined' ? performance.now() : 0) - t0;
  }

  private solveBucketedSteering(
    active: readonly SimUnit[],
    prefVxArr: Float32Array,
    prefVzArr: Float32Array,
    n: number,
  ): void {
    this.bucketHead.fill(-1);
    for (let i = 0; i < n; i++) {
      const u = active[i] as SimUnit;
      const b = this.bucketCoord(u.x, u.z);
      this.bucketNext[i] = this.bucketHead[b] ?? -1;
      this.bucketHead[b] = i;
    }

    const gw = this.gridW;
    const gh = this.gridH;
    const neighborDistSq = BUCKET_CELL_SIZE * BUCKET_CELL_SIZE;
    const horizon = 0.8;

    for (let i = 0; i < n; i++) {
      const a = active[i] as SimUnit;
      const maxSpd = a.isDummy ? 0 : a.stats.moveSpeed;
      const baseVx = prefVxArr[i] ?? 0;
      const baseVz = prefVzArr[i] ?? 0;
      const prefSpd = Math.hypot(baseVx, baseVz);

      if (maxSpd <= 1e-4) {
        this.outVx[i] = 0;
        this.outVz[i] = 0;
        continue;
      }

      const cx = Math.max(
        0,
        Math.min(gw - 1, Math.floor((a.x - this.map.navGrid.originX) / BUCKET_CELL_SIZE)),
      );
      const cz = Math.max(
        0,
        Math.min(gh - 1, Math.floor((a.z - this.map.navGrid.originZ) / BUCKET_CELL_SIZE)),
      );

      let sepX = 0;
      let sepZ = 0;
      let steerX = 0;
      let steerZ = 0;

      for (let dz = -1; dz <= 1; dz++) {
        const nz = cz + dz;
        if (nz < 0 || nz >= gh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= gw) continue;
          let j = this.bucketHead[nz * gw + nx] ?? -1;
          while (j >= 0) {
            if (j !== i) {
              const b = active[j] as SimUnit;
              const rx = a.x - b.x;
              const rz = a.z - b.z;
              const dSq = rx * rx + rz * rz;
              if (dSq < neighborDistSq) {
                const allyHeroPassingMinion = a.isHero && b.isMinion && a.team === b.team;
                const minR = a.radius + b.radius + 0.06;
                const minRSq = minR * minR;
                if (dSq < minRSq) {
                  const dist = Math.sqrt(dSq);
                  const overlap = minR - dist;
                  const weight = allyHeroPassingMinion
                    ? 1.4
                    : a.isMinion && b.isHero && a.team === b.team
                      ? 6.5
                      : 6.0;
                  if (dist > 1e-4) {
                    sepX += (rx / dist) * overlap * weight;
                    sepZ += (rz / dist) * overlap * weight;
                  } else {
                    const ang = (i * 2.399963) % (Math.PI * 2);
                    sepX += Math.cos(ang) * minR * 2.6;
                    sepZ += Math.sin(ang) * minR * 2.6;
                  }
                } else if (prefSpd > 0.1) {
                  // Lightweight TTC lateral deflection for approaching units (breaks head-on clumps)
                  const relVx = a.vx - b.vx;
                  const relVz = a.vz - b.vz;
                  const closing = -(rx * relVx + rz * relVz);
                  if (closing > 0) {
                    const relSpdSq = relVx * relVx + relVz * relVz;
                    const ttc = Math.max(0.08, (dSq - minRSq) / Math.max(0.5, closing));
                    if (ttc < horizon && relSpdSq > 0.04) {
                      const dist = Math.sqrt(dSq) || 1;
                      const sideBias = (-rz / dist) * 0.45 + (rx / dist) * 0.55;
                      const perpZ = (rx / dist) * 0.45 + (rz / dist) * 0.55;
                      const push = (1 - ttc / horizon) * (allyHeroPassingMinion ? 0.55 : 1.75);
                      steerX += sideBias * push;
                      steerZ += perpZ * push;
                    }
                  }
                }
              }
            }
            j = this.bucketNext[j] ?? -1;
          }
        }
      }

      if (prefSpd <= 1e-4) {
        const sm = Math.hypot(sepX, sepZ);
        const cap = maxSpd * 0.45;
        this.outVx[i] = sm > cap ? (sepX / sm) * cap : sepX;
        this.outVz[i] = sm > cap ? (sepZ / sm) * cap : sepZ;
      } else {
        const sepMagSq = sepX * sepX + sepZ * sepZ;
        let fx = baseVx + sepX + steerX;
        let fz = baseVz + sepZ + steerZ;
        // Skip velocity damping while actively resolving overlap so crowds un-compress rapidly.
        if (sepMagSq < 0.09 && Math.hypot(a.vx, a.vz) > 0.1) {
          fx = fx * 0.82 + a.vx * 0.18;
          fz = fz * 0.82 + a.vz * 0.18;
        }
        const fm = Math.hypot(fx, fz);
        if (fm > maxSpd) {
          fx = (fx / fm) * maxSpd;
          fz = (fz / fm) * maxSpd;
        }
        this.outVx[i] = fx;
        this.outVz[i] = fz;
      }
    }
  }

  private integrateWithSlide(u: SimUnit, dx: number, dz: number): void {
    const nx = u.x + dx;
    const nz = u.z + dz;
    if (this.map.isWalkable(nx, nz)) {
      u.x = nx;
      u.z = nz;
      return;
    }
    if (this.map.isWalkable(nx, u.z)) {
      u.x = nx;
      return;
    }
    if (this.map.isWalkable(u.x, nz)) {
      u.z = nz;
      return;
    }
    // Rotated ±40 deg slide keeps heroes flowing along diagonal cliff/tower edges.
    const c = Math.cos(0.7);
    const s = Math.sin(0.7);
    const lx = u.x + (dx * c - dz * s) * 0.85;
    const lz = u.z + (dx * s + dz * c) * 0.85;
    if (this.map.isWalkable(lx, lz)) {
      u.x = lx;
      u.z = lz;
      return;
    }
    const rx = u.x + (dx * c + dz * s) * 0.85;
    const rz = u.z + (-dx * s + dz * c) * 0.85;
    if (this.map.isWalkable(rx, rz)) {
      u.x = rx;
      u.z = rz;
      return;
    }
    if (
      !this.map.isWalkable(u.x, u.z) &&
      this.map.navGrid.clampToWalkable(u.x, u.z, this.clampScratch, 6)
    ) {
      u.x = this.clampScratch.x;
      u.z = this.clampScratch.z;
    }
  }
}
