import { FlowField, RvoCrowdSolver, type RvoAgentInput } from '@ure/nav';
import type { TeamId } from '../data/game-mode';
import { MINION_ARCHETYPES, type MinionKind } from '../data/items-defs';
import type { CompiledMap } from './map-compiler';
import type { SimUnit } from './sim-types';
import type { StructureSystem } from './structure-system';

/** Lane minion wave spawner + @ure/nav FlowField & RvoCrowdSolver steering (Layer 2: headless). */

export const FIRST_WAVE_SEC = 3.0;
export const WAVE_INTERVAL_SEC = 28.0;
export const MINION_ACQUIRE_RANGE = 9.5;
export const MINION_BOUNTY_GOLD = 22;
export const MINION_BOUNTY_XP = 36;

export interface MinionAttackHandlers {
  onAttackUnit(attacker: SimUnit, target: SimUnit): void;
  onAttackStructure(attacker: SimUnit, structureId: string): void;
  onSpawnMinion(team: TeamId, kind: MinionKind, x: number, z: number): SimUnit;
}

export class MinionWaveSystem {
  public readonly blueToRedFlow: FlowField;
  public readonly redToBlueFlow: FlowField;
  public readonly rvo: RvoCrowdSolver;
  private lastNavVersion = -1;
  private waveCount = 0;
  private nextWaveAtSec = FIRST_WAVE_SEC;
  private readonly dirScratch = { x: 0, z: 0 };
  private rvoOut = new Float32Array(128);
  private readonly rvoAgents: RvoAgentInput[] = [];

  public constructor(private readonly map: CompiledMap) {
    this.blueToRedFlow = new FlowField(map.navGrid);
    this.redToBlueFlow = new FlowField(map.navGrid);
    this.rvo = new RvoCrowdSolver({ timeHorizon: 1.0, neighborDist: 4.2, sampleSteps: 8 });
    this.ensureFlowFields();
  }

  public get currentWaveCount(): number {
    return this.waveCount;
  }

  public getNextWaveRemaining(simTimeSec: number): number {
    return Math.max(0, this.nextWaveAtSec - simTimeSec);
  }

  public reset(): void {
    this.waveCount = 0;
    this.nextWaveAtSec = FIRST_WAVE_SEC;
    this.lastNavVersion = -1;
    this.ensureFlowFields();
  }

  public ensureFlowFields(): void {
    if (this.lastNavVersion === this.map.navGrid.version) return;
    this.lastNavVersion = this.map.navGrid.version;
    const blueNexus = this.map.blueprint.structures.find((s) => s.id === 'blue_nexus');
    const redNexus = this.map.blueprint.structures.find((s) => s.id === 'red_nexus');
    this.blueToRedFlow.compute(redNexus?.x ?? 123.5, redNexus?.z ?? 0);
    this.redToBlueFlow.compute(blueNexus?.x ?? -123.5, blueNexus?.z ?? 0);
  }

  public tick(
    dt: number,
    simTimeSec: number,
    units: readonly SimUnit[],
    structures: StructureSystem,
    handlers: MinionAttackHandlers,
    spawnEnabled: boolean,
    overloadActive = false,
  ): void {
    this.ensureFlowFields();

    if (spawnEnabled && simTimeSec >= this.nextWaveAtSec) {
      this.waveCount++;
      this.spawnWave(this.waveCount, structures, handlers);
      const interval = overloadActive ? WAVE_INTERVAL_SEC * 0.78 : WAVE_INTERVAL_SEC;
      this.nextWaveAtSec = simTimeSec + interval;
    }

    const minions: SimUnit[] = [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u && u.alive && u.archetype.id.startsWith('minion_')) {
        minions.push(u);
      }
    }
    if (minions.length === 0) return;

    this.rvoAgents.length = 0;
    const pendingUnitTargets = new Map<number, SimUnit | null>();
    const pendingStructTargets = new Map<number, string | null>();

    for (let i = 0; i < minions.length; i++) {
      const m = minions[i];
      if (!m) continue;
      if (m.attackCooldown > 0) m.attackCooldown = Math.max(0, m.attackCooldown - dt);
      if (m.attackTimer > 0) {
        m.attackTimer = Math.max(0, m.attackTimer - dt);
        if (m.attackTimer <= 0) m.attackPhase = 'idle';
      }

      const flow = m.team === 'blue' ? this.blueToRedFlow : this.redToBlueFlow;
      let targetUnit: SimUnit | null = null;
      let bestUnitDist = MINION_ACQUIRE_RANGE;
      for (let j = 0; j < units.length; j++) {
        const cand = units[j];
        if (!cand || !cand.alive || cand.team === m.team) continue;
        const d = Math.hypot(cand.x - m.x, cand.z - m.z);
        if (d <= bestUnitDist) {
          bestUnitDist = d;
          targetUnit = cand;
        }
      }

      let targetStructId: string | null = null;
      let targetStructPos: { x: number; z: number; radius: number } | null = null;
      if (!targetUnit) {
        let bestSDist = MINION_ACQUIRE_RANGE + 2.5;
        for (const st of structures.getAllStates()) {
          if (!st.alive || st.def.team === m.team || !st.vulnerable) continue;
          const d = Math.hypot(st.def.x - m.x, st.def.z - m.z);
          if (d <= bestSDist) {
            bestSDist = d;
            targetStructId = st.def.id;
            targetStructPos = { x: st.def.x, z: st.def.z, radius: st.def.radius };
          }
        }
      }

      pendingUnitTargets.set(m.id, targetUnit);
      pendingStructTargets.set(m.id, targetStructId);

      let prefVx = 0;
      let prefVz = 0;
      const locked =
        m.modifiers.hasFlag('stun') ||
        m.modifiers.hasFlag('airborne') ||
        m.modifiers.hasFlag('root');

      if (!locked) {
        if (targetUnit) {
          const dist = Math.hypot(targetUnit.x - m.x, targetUnit.z - m.z);
          if (dist > m.stats.attackRange + targetUnit.radius) {
            prefVx = ((targetUnit.x - m.x) / Math.max(0.01, dist)) * m.stats.moveSpeed;
            prefVz = ((targetUnit.z - m.z) / Math.max(0.01, dist)) * m.stats.moveSpeed;
          }
        } else if (targetStructPos) {
          const dist = Math.hypot(targetStructPos.x - m.x, targetStructPos.z - m.z);
          if (dist > m.stats.attackRange + targetStructPos.radius) {
            prefVx = ((targetStructPos.x - m.x) / Math.max(0.01, dist)) * m.stats.moveSpeed;
            prefVz = ((targetStructPos.z - m.z) / Math.max(0.01, dist)) * m.stats.moveSpeed;
          }
        } else {
          flow.sampleDirection(m.x, m.z, this.dirScratch);
          prefVx = this.dirScratch.x * m.stats.moveSpeed;
          prefVz = this.dirScratch.z * m.stats.moveSpeed;
        }
      }

      this.rvoAgents.push({
        id: String(m.id),
        x: m.x,
        z: m.z,
        vx: 0,
        vz: 0,
        prefVx,
        prefVz,
        radius: m.radius,
        maxSpeed: m.stats.moveSpeed,
      });
    }

    const needed = minions.length * 2;
    if (this.rvoOut.length < needed) {
      this.rvoOut = new Float32Array(Math.max(needed * 2, 128));
    }
    this.rvo.computeVelocities(this.rvoAgents, this.rvoOut);

    for (let i = 0; i < minions.length; i++) {
      const m = minions[i];
      if (!m || m.knockbackState || m.dashState) continue;
      const vx = this.rvoOut[i * 2] ?? 0;
      const vz = this.rvoOut[i * 2 + 1] ?? 0;
      const speed = Math.hypot(vx, vz);
      if (speed > 0.05) {
        const nx = m.x + vx * dt;
        const nz = m.z + vz * dt;
        if (this.map.isWalkable(nx, nz)) {
          m.x = nx;
          m.z = nz;
          m.y = this.map.getHeightAt(nx, nz);
        } else if (this.map.isWalkable(nx, m.z)) {
          m.x = nx;
          m.y = this.map.getHeightAt(nx, m.z);
        } else if (this.map.isWalkable(m.x, nz)) {
          m.z = nz;
          m.y = this.map.getHeightAt(m.x, nz);
        }
        m.yaw = Math.atan2(vx, vz);
      }

      const targetUnit = pendingUnitTargets.get(m.id) ?? null;
      const targetStructId = pendingStructTargets.get(m.id) ?? null;
      if (!m.modifiers.hasFlag('stun') && !m.modifiers.hasFlag('disarm')) {
        let inRange = false;
        if (targetUnit && targetUnit.alive) {
          const dist = Math.hypot(targetUnit.x - m.x, targetUnit.z - m.z);
          inRange = dist <= m.stats.attackRange + targetUnit.radius + 0.15;
          if (inRange && m.attackCooldown <= 0) {
            m.yaw = Math.atan2(targetUnit.x - m.x, targetUnit.z - m.z);
            m.attackCooldown = 1 / Math.max(0.25, m.stats.attackSpeed);
            m.attackPhase = 'backswing';
            m.attackTimer = 0.24;
            handlers.onAttackUnit(m, targetUnit);
          }
        } else if (targetStructId) {
          const st = structures.getState(targetStructId);
          if (st && st.alive && st.vulnerable) {
            const dist = Math.hypot(st.def.x - m.x, st.def.z - m.z);
            inRange = dist <= m.stats.attackRange + st.def.radius + 0.25;
            if (inRange && m.attackCooldown <= 0) {
              m.yaw = Math.atan2(st.def.x - m.x, st.def.z - m.z);
              m.attackCooldown = 1 / Math.max(0.25, m.stats.attackSpeed);
              m.attackPhase = 'backswing';
              m.attackTimer = 0.24;
              handlers.onAttackStructure(m, targetStructId);
            }
          }
        }
        if (
          inRange &&
          m.attackCooldown > 0 &&
          m.attackCooldown <= 0.16 &&
          m.attackPhase === 'idle'
        ) {
          m.attackPhase = 'windup';
          m.attackTimer = 0.16;
        }
      }
    }
  }

  private spawnWave(
    waveIndex: number,
    structures: StructureSystem,
    handlers: MinionAttackHandlers,
  ): void {
    const includeSiege = waveIndex % 3 === 0;
    const teams: readonly TeamId[] = ['blue', 'red'];
    for (const team of teams) {
      const sign = team === 'blue' ? -1 : 1;
      const meleeX = sign * 101.0;
      const rangedX = sign * 104.2;
      const offsets = [-1.8, 0, 1.8];
      for (const zOff of offsets) {
        handlers.onSpawnMinion(team, 'melee', meleeX, zOff);
      }
      handlers.onSpawnMinion(team, 'ranged', rangedX, -1.3);
      handlers.onSpawnMinion(team, 'ranged', rangedX, 1.3);
      if (includeSiege) {
        handlers.onSpawnMinion(team, 'siege', rangedX + sign * 1.8, 0);
      }
      const enemyCrystalId = team === 'blue' ? 'red_crystal' : 'blue_crystal';
      if (!structures.isAlive(enemyCrystalId)) {
        handlers.onSpawnMinion(team, 'super', meleeX - sign * 1.6, 0);
      }
    }
  }
}

export { MINION_ARCHETYPES };
