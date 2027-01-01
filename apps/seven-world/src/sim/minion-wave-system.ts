import { FlowField } from '@ure/nav';
import type { TeamId } from '../data/game-mode';
import { MINION_ARCHETYPES, type MinionKind } from '../data/items-defs';
import { findStructureAttackSlot, findUnitAttackSlot } from './attack-positioning';
import {
  ATTACK_WINDUP_BREAK_BUFFER,
  STRUCTURE_WINDUP_BREAK_BUFFER,
  getEffectiveAttackTimings,
  getUnitAttackRangeToStructure,
  getUnitAttackRangeToUnit,
  isUnitBrushStealthedFromTeam,
  isUnitStealthConcealedFromTeam,
  isUnitCannotAttack,
  isValidAttackTargetStructure,
  isValidAttackTargetUnit,
} from './attack-targeting';
import type { CompiledMap } from './map-compiler';
import type { SimUnit } from './sim-types';
import type { StructureSystem } from './structure-system';

/**
 * Lane minion wave spawner, target acquisition, attack state machine (windup -> fire -> backswing),
 * and attack-slot preference provider. Actual velocity/RVO/turning executes inside `NavigationSystem`.
 */

export const FIRST_WAVE_SEC = 3.0;
export const WAVE_INTERVAL_SEC = 28.0;
export const MINION_ACQUIRE_RANGE = 9.5;
export const MINION_BOUNTY_GOLD = 22;
export const MINION_BOUNTY_XP = 36;

export interface MinionAttackHandlers {
  onAttackUnit(attacker: SimUnit, target: SimUnit): void;
  onAttackStructure(attacker: SimUnit, structureId: string): void;
  onSpawnMinion(team: TeamId, kind: MinionKind, x: number, z: number): SimUnit;
  onSummonAttacked?: (summon: SimUnit) => void;
  canSeeUnit?: (observerTeam: TeamId, target: SimUnit) => boolean;
}

export class MinionWaveSystem {
  public readonly blueToRedFlow: FlowField;
  public readonly redToBlueFlow: FlowField;
  private lastNavVersion = -1;
  private waveCount = 0;
  private nextWaveAtSec = FIRST_WAVE_SEC;
  private readonly dirScratch = { x: 0, z: 0 };

  public constructor(private readonly map: CompiledMap) {
    this.blueToRedFlow = new FlowField(map.navGrid);
    this.redToBlueFlow = new FlowField(map.navGrid);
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

  /** Advance wave spawns and minion targeting / attack state machines. */
  public tickCombat(
    dt: number,
    simTimeSec: number,
    units: readonly SimUnit[],
    unitsById: ReadonlyMap<number, SimUnit>,
    structures: StructureSystem,
    handlers: MinionAttackHandlers,
    spawnEnabled: boolean,
    overloadActive = false,
    reverseOrder = false,
  ): void {
    this.ensureFlowFields();

    if (spawnEnabled && simTimeSec >= this.nextWaveAtSec) {
      this.waveCount++;
      this.spawnWave(this.waveCount, structures, handlers);
      const interval = overloadActive ? WAVE_INTERVAL_SEC * 0.78 : WAVE_INTERVAL_SEC;
      this.nextWaveAtSec = simTimeSec + interval;
    }

    const start = reverseOrder ? units.length - 1 : 0;
    const end = reverseOrder ? -1 : units.length;
    const step = reverseOrder ? -1 : 1;
    for (let i = start; i !== end; i += step) {
      const m = units[i];
      if (!m || !m.alive || (!m.isMinion && !m.isSummon)) continue;

      if (m.dashState || m.knockbackState) {
        m.behaviorState = m.knockbackState ? 'knockback' : 'dashing';
        continue;
      }

      const cannotAttack = isUnitCannotAttack(m);
      const timings = getEffectiveAttackTimings(m);

      // 1. Progress active attack windup -> fire -> backswing strictly in order.
      if (m.attackPhase === 'windup') {
        m.behaviorState = 'attack-windup';
        if (cannotAttack) {
          m.attackPhase = 'idle';
          m.attackTimer = 0;
          m.attackCooldown = 0;
          m.attackFired = false;
          continue;
        }
        const tUnit = m.attackTargetId !== null ? unitsById.get(m.attackTargetId) : undefined;
        const tStruct = m.attackStructureId ? structures.getState(m.attackStructureId) : undefined;
        const unitStillValid =
          tUnit !== undefined &&
          isValidAttackTargetUnit(m, tUnit, this.map, units, false) &&
          !isUnitStealthConcealedFromTeam(tUnit, m.team, structures) &&
          !isUnitBrushStealthedFromTeam(tUnit, m.team, units, this.map) &&
          Math.hypot(tUnit.x - m.x, tUnit.z - m.z) <=
            getUnitAttackRangeToUnit(m, tUnit) + ATTACK_WINDUP_BREAK_BUFFER;
        const structStillValid =
          !unitStillValid &&
          tStruct !== undefined &&
          isValidAttackTargetStructure(m, tStruct) &&
          Math.hypot(tStruct.def.x - m.x, tStruct.def.z - m.z) <=
            getUnitAttackRangeToStructure(m, tStruct.def) + STRUCTURE_WINDUP_BREAK_BUFFER;

        if (!unitStillValid && !structStillValid) {
          m.attackPhase = 'idle';
          m.attackTimer = 0;
          m.attackCooldown = 0;
          m.attackFired = false;
        } else {
          m.attackTimer -= dt;
          if (m.attackTimer <= 0) {
            m.attackFired = true;
            if (unitStillValid && tUnit) {
              handlers.onAttackUnit(m, tUnit);
              if (m.isSummon) handlers.onSummonAttacked?.(m);
            } else if (structStillValid && tStruct) {
              handlers.onAttackStructure(m, tStruct.def.id);
              if (m.isSummon) handlers.onSummonAttacked?.(m);
            }
            m.attackPhase = 'backswing';
            m.attackTimer = timings.backswingSec;
            m.attackCooldown = Math.max(0, timings.intervalSec - timings.windupSec);
          }
          continue;
        }
      }

      if (m.attackPhase === 'backswing') {
        m.behaviorState = 'attack-backswing';
        m.attackTimer -= dt;
        if (m.attackTimer <= 0) m.attackPhase = 'idle';
        else continue;
      }

      // 2. Manual player orders for summons (move / hold / attack-unit / attack-structure / attack-move).
      const isVisibleToTeam = (cand: SimUnit): boolean =>
        handlers.canSeeUnit
          ? handlers.canSeeUnit(m.team, cand)
          : !isUnitStealthConcealedFromTeam(cand, m.team, structures) &&
            !isUnitBrushStealthedFromTeam(cand, m.team, units, this.map);
      let targetUnit: SimUnit | null = null;
      let targetStructId: string | null = null;
      const isManualSummon = m.isSummon && m.manualOrderKind !== 'none';

      if (isManualSummon) {
        if (m.manualOrderKind === 'hold') {
          m.attackTargetId = null;
          m.attackStructureId = null;
          m.hasAttackSlot = false;
          m.behaviorState = 'idle';
          continue;
        }
        if (m.manualOrderKind === 'move') {
          m.attackTargetId = null;
          m.attackStructureId = null;
          m.hasAttackSlot = false;
          if (m.waypointIndex >= m.waypoints.length && m.targetX === null) {
            m.manualOrderKind = 'none';
            m.behaviorState = 'idle';
          } else {
            m.behaviorState = 'moving';
          }
          continue;
        }
        if (m.manualOrderKind === 'attack-unit') {
          const forced = m.attackTargetId !== null ? unitsById.get(m.attackTargetId) : undefined;
          if (
            isValidAttackTargetUnit(m, forced, this.map, units, false) &&
            isVisibleToTeam(forced)
          ) {
            targetUnit = forced;
          } else {
            m.attackTargetId = null;
            m.hasAttackSlot = false;
            m.manualOrderKind = 'none';
          }
        } else if (m.manualOrderKind === 'attack-structure') {
          const forcedSt = m.attackStructureId
            ? structures.getState(m.attackStructureId)
            : undefined;
          if (isValidAttackTargetStructure(m, forcedSt)) {
            targetStructId = forcedSt.def.id;
          } else {
            m.attackStructureId = null;
            m.hasAttackSlot = false;
            m.manualOrderKind = 'none';
          }
        }
      }

      // 3. Keep current target if still valid and within leash, else acquire best target.
      if (!isManualSummon || m.manualOrderKind === 'attack-move') {
        if (!targetUnit && m.isSummon && m.ownerUnitId !== null && m.manualOrderKind === 'none') {
          const owner = unitsById.get(m.ownerUnitId);
          if (owner?.alive && owner.attackTargetId !== null) {
            const ownersTgt = unitsById.get(owner.attackTargetId);
            if (
              isValidAttackTargetUnit(m, ownersTgt, this.map, units, false) &&
              isVisibleToTeam(ownersTgt) &&
              Math.hypot(ownersTgt.x - m.x, ownersTgt.z - m.z) <= 16.0
            ) {
              targetUnit = ownersTgt;
            }
          }
        }
        if (!targetUnit && m.attackTargetId !== null) {
          const cur = unitsById.get(m.attackTargetId);
          if (
            isValidAttackTargetUnit(m, cur, this.map, units, false) &&
            isVisibleToTeam(cur) &&
            Math.hypot(cur.x - m.x, cur.z - m.z) <= MINION_ACQUIRE_RANGE + 2.0
          ) {
            targetUnit = cur;
          }
        }
        if (!targetUnit) {
          let bestUnitDist = MINION_ACQUIRE_RANGE;
          const jStart = reverseOrder ? units.length - 1 : 0;
          const jEnd = reverseOrder ? -1 : units.length;
          const jStep = reverseOrder ? -1 : 1;
          for (let j = jStart; j !== jEnd; j += jStep) {
            const cand = units[j];
            if (!isValidAttackTargetUnit(m, cand, this.map, units, false)) continue;
            if (!isVisibleToTeam(cand)) continue;
            const d = Math.hypot(cand.x - m.x, cand.z - m.z);
            if (d < bestUnitDist || (targetUnit === null && d <= bestUnitDist)) {
              bestUnitDist = d;
              targetUnit = cand;
            }
          }
        }

        if (targetUnit) {
          if (m.attackTargetId !== targetUnit.id || m.attackStructureId !== null) {
            m.hasAttackSlot = false;
          }
          m.attackTargetId = targetUnit.id;
          m.attackStructureId = null;
        } else {
          m.attackTargetId = null;
          if (m.attackStructureId) {
            const curSt = structures.getState(m.attackStructureId);
            if (
              isValidAttackTargetStructure(m, curSt) &&
              Math.hypot(curSt.def.x - m.x, curSt.def.z - m.z) <= MINION_ACQUIRE_RANGE + 4.5
            ) {
              targetStructId = curSt.def.id;
            }
          }
          if (!targetStructId) {
            let bestSDist = MINION_ACQUIRE_RANGE + 3.0;
            for (const st of structures.getAllStates()) {
              if (!isValidAttackTargetStructure(m, st)) continue;
              const d = Math.hypot(st.def.x - m.x, st.def.z - m.z);
              if (d <= bestSDist) {
                bestSDist = d;
                targetStructId = st.def.id;
              }
            }
          }
          if (m.attackStructureId !== targetStructId) {
            m.hasAttackSlot = false;
          }
          m.attackStructureId = targetStructId;
        }

        if (
          m.manualOrderKind === 'attack-move' &&
          !targetUnit &&
          !targetStructId &&
          m.attackMoveTarget &&
          Math.hypot(m.attackMoveTarget.x - m.x, m.attackMoveTarget.z - m.z) <= 0.75
        ) {
          m.attackMoveTarget = null;
          m.manualOrderKind = 'none';
        }
      }

      // 3. Initiate windup when in effective range & off cooldown; otherwise clear slot on march.
      if (targetUnit) {
        const effRange = getUnitAttackRangeToUnit(m, targetUnit);
        const dist = Math.hypot(targetUnit.x - m.x, targetUnit.z - m.z);
        if (dist <= effRange + 0.08) {
          m.behaviorState = 'idle';
          if (m.attackCooldown <= 0 && !cannotAttack) {
            m.attackPhase = 'windup';
            m.attackTimer = timings.windupSec;
            m.attackFired = false;
            m.behaviorState = 'attack-windup';
          }
        } else {
          m.behaviorState = 'approaching';
        }
      } else if (targetStructId) {
        const st = structures.getState(targetStructId);
        if (st) {
          const effRange = getUnitAttackRangeToStructure(m, st.def);
          const dist = Math.hypot(st.def.x - m.x, st.def.z - m.z);
          if (dist <= effRange + 0.12) {
            m.behaviorState = 'idle';
            if (m.attackCooldown <= 0 && !cannotAttack) {
              m.attackPhase = 'windup';
              m.attackTimer = timings.windupSec;
              m.attackFired = false;
              m.behaviorState = 'attack-windup';
            }
          } else {
            m.behaviorState = 'approaching';
          }
        }
      } else {
        m.hasAttackSlot = false;
        m.behaviorState = 'moving';
      }
    }
  }

  /** Compute preferred steering velocity & combat facing yaw for a lane minion. */
  public fillPreferredVelocity(
    m: SimUnit,
    units: readonly SimUnit[],
    unitsById: ReadonlyMap<number, SimUnit>,
    structures: StructureSystem,
    out: { vx: number; vz: number; desiredYaw: number | null },
  ): void {
    if (m.attackPhase === 'windup' || m.attackPhase === 'backswing') {
      const tUnit = m.attackTargetId !== null ? unitsById.get(m.attackTargetId) : undefined;
      if (tUnit && tUnit.alive) {
        out.desiredYaw = Math.atan2(tUnit.x - m.x, tUnit.z - m.z);
      } else if (m.attackStructureId) {
        const st = structures.getState(m.attackStructureId);
        if (st && st.alive) out.desiredYaw = Math.atan2(st.def.x - m.x, st.def.z - m.z);
      }
      return;
    }

    if (m.attackTargetId !== null) {
      const target = unitsById.get(m.attackTargetId);
      if (target && target.alive) {
        const effRange = getUnitAttackRangeToUnit(m, target);
        const dist = Math.hypot(target.x - m.x, target.z - m.z);
        out.desiredYaw = Math.atan2(target.x - m.x, target.z - m.z);
        if (dist > effRange) {
          const needSlot =
            !m.hasAttackSlot ||
            Math.hypot(m.attackSlotX - target.x, m.attackSlotZ - target.z) > effRange + 0.5;
          const slot = needSlot
            ? findUnitAttackSlot(this.map, m, target, units)
            : { x: m.attackSlotX, z: m.attackSlotZ };
          const dx = slot.x - m.x;
          const dz = slot.z - m.z;
          const sd = Math.hypot(dx, dz) || 1;
          out.vx = (dx / sd) * m.stats.moveSpeed;
          out.vz = (dz / sd) * m.stats.moveSpeed;
        }
        return;
      }
    }

    if (m.attackStructureId) {
      const st = structures.getState(m.attackStructureId);
      if (st && st.alive && st.vulnerable) {
        const effRange = getUnitAttackRangeToStructure(m, st.def);
        const dist = Math.hypot(st.def.x - m.x, st.def.z - m.z);
        out.desiredYaw = Math.atan2(st.def.x - m.x, st.def.z - m.z);
        if (dist > effRange) {
          const slot = m.hasAttackSlot
            ? { x: m.attackSlotX, z: m.attackSlotZ }
            : findStructureAttackSlot(this.map, m, st.def, units);
          const dx = slot.x - m.x;
          const dz = slot.z - m.z;
          const sd = Math.hypot(dx, dz) || 1;
          out.vx = (dx / sd) * m.stats.moveSpeed;
          out.vz = (dz / sd) * m.stats.moveSpeed;
        }
        return;
      }
    }

    if (m.isSummon && m.ownerUnitId !== null) {
      const owner = unitsById.get(m.ownerUnitId);
      if (owner?.alive) {
        const dx = owner.x - m.x;
        const dz = owner.z - m.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 18.0) {
          if (dist > 3.2) {
            out.vx = (dx / dist) * m.stats.moveSpeed;
            out.vz = (dz / dist) * m.stats.moveSpeed;
          }
          return;
        }
      }
    }

    const flow = m.team === 'blue' ? this.blueToRedFlow : this.redToBlueFlow;
    flow.sampleDirection(m.x, m.z, this.dirScratch);
    out.vx = this.dirScratch.x * m.stats.moveSpeed;
    out.vz = this.dirScratch.z * m.stats.moveSpeed;
  }

  private spawnWave(
    waveIndex: number,
    structures: StructureSystem,
    handlers: MinionAttackHandlers,
  ): void {
    const includeSiege = waveIndex % 3 === 0;
    const teams: readonly TeamId[] = waveIndex % 2 === 1 ? ['blue', 'red'] : ['red', 'blue'];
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
