import type { TeamId } from '../data/game-mode';
import { STRUCTURE_COMBAT_STATS } from '../data/items-defs';
import type { StructurePlacementDef } from '../data/map-blueprint';
import { TOWER_TRUE_SIGHT_RADIUS } from '../data/runes-defs';
import { type CompiledMap, STRUCTURE_NAV_CLEARANCE } from './map-compiler';
import type { SimUnit } from './sim-types';
import { computeMitigation } from './stats-and-modifiers';

/** Runtime DAG structure health, backdoor protection, aggro priority & firing (Layer 2: headless). */

export const BACKDOOR_DAMAGE_MULTIPLIER = 0.35;
export const BACKDOOR_MINION_CHECK_RADIUS = 13.5;

export interface StructureRuntimeState {
  readonly def: StructurePlacementDef;
  alive: boolean;
  vulnerable: boolean;
  hp: number;
  maxHp: number;
  armor: number;
  attackDamage: number;
  attackCooldownSec: number;
  attackTimer: number;
  projectileSpeed: number;
  goldBounty: number;
  targetUnitId: number | null;
  heatTargetUnitId: number | null;
  heatStacks: number;
  backdoorActive: boolean;
}

export interface StructureFireEvent {
  readonly structureId: string;
  readonly team: TeamId;
  readonly x: number;
  readonly z: number;
  readonly targetUnitId: number;
  readonly damage: number;
  readonly projectileSpeed: number;
}

export interface StructureDamageResult {
  readonly applied: number;
  readonly destroyed: boolean;
  readonly goldBounty: number;
  readonly isNexus: boolean;
  readonly backdoorActive: boolean;
}

function getAggroPriority(u: SimUnit): number {
  if (u.isSummon) return 4;
  if (u.archetype.id === 'minion_super') return 4;
  if (u.archetype.id === 'minion_siege') return 4;
  if (u.archetype.id === 'minion_melee') return 3;
  if (u.archetype.id === 'minion_ranged') return 2;
  return 1; // hero lowest priority unless hero-aggro triggered
}

export class StructureSystem {
  private readonly states: StructureRuntimeState[] = [];
  private readonly byId = new Map<string, StructureRuntimeState>();
  private readonly heroAggro: Record<TeamId, { unitId: number | null; timer: number }> = {
    blue: { unitId: null, timer: 0 },
    red: { unitId: null, timer: 0 },
  };

  public constructor(private readonly map: CompiledMap) {
    this.reset();
  }

  public reset(): void {
    this.states.length = 0;
    this.byId.clear();
    this.heroAggro.blue.unitId = null;
    this.heroAggro.blue.timer = 0;
    this.heroAggro.red.unitId = null;
    this.heroAggro.red.timer = 0;

    for (const def of this.map.blueprint.structures) {
      const combat = STRUCTURE_COMBAT_STATS[def.kind];
      const isCrystal = def.kind === 'crystal' || def.kind === 'nexus';
      const st: StructureRuntimeState = {
        def,
        alive: true,
        vulnerable: false,
        hp: combat.maxHp,
        maxHp: combat.maxHp,
        armor: combat.armor,
        attackDamage: isCrystal ? 0 : combat.attackDamage,
        attackCooldownSec: isCrystal ? 0 : combat.attackCooldownSec,
        attackTimer: 0,
        projectileSpeed: isCrystal ? 0 : combat.projectileSpeed,
        goldBounty: combat.goldBounty,
        targetUnitId: null,
        heatTargetUnitId: null,
        heatStacks: 0,
        backdoorActive: true,
      };
      this.states.push(st);
      this.byId.set(def.id, st);
      this.map.navGrid.addDynamicObstacle({
        id: def.id,
        x: def.x,
        z: def.z,
        radius: def.radius + STRUCTURE_NAV_CLEARANCE,
      });
    }
    this.refreshVulnerability();
  }

  public getAllStates(): readonly StructureRuntimeState[] {
    return this.states;
  }

  public getState(id: string): StructureRuntimeState | undefined {
    return this.byId.get(id);
  }

  public isAlive(id: string): boolean {
    return this.byId.get(id)?.alive ?? false;
  }

  public isVulnerable(id: string): boolean {
    return this.byId.get(id)?.vulnerable ?? false;
  }

  public notifyHeroAggro(attackerUnit: SimUnit, victimTeam: TeamId): void {
    this.heroAggro[victimTeam].unitId = attackerUnit.id;
    this.heroAggro[victimTeam].timer = 2.0;
  }

  public toggleStructure(id: string): boolean {
    const st = this.byId.get(id);
    if (!st) return false;
    st.alive = !st.alive;
    st.hp = st.alive ? st.maxHp : 0;
    st.targetUnitId = null;
    st.heatTargetUnitId = null;
    st.heatStacks = 0;
    if (st.alive) {
      this.map.navGrid.addDynamicObstacle({
        id: st.def.id,
        x: st.def.x,
        z: st.def.z,
        radius: st.def.radius + STRUCTURE_NAV_CLEARANCE,
      });
    } else {
      this.map.navGrid.removeDynamicObstacle(st.def.id);
    }
    this.refreshVulnerability();
    return st.alive;
  }

  public hasNearbyEnemyMinion(st: StructureRuntimeState, units: readonly SimUnit[]): boolean {
    const rSq = BACKDOOR_MINION_CHECK_RADIUS * BACKDOOR_MINION_CHECK_RADIUS;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.team === st.def.team || !u.archetype.id.startsWith('minion_')) {
        continue;
      }
      const dx = u.x - st.def.x;
      const dz = u.z - st.def.z;
      if (dx * dx + dz * dz <= rSq) return true;
    }
    return false;
  }

  public applyDamage(
    id: string,
    rawAmount: number,
    units: readonly SimUnit[],
    overloadAmp = 1.0,
  ): StructureDamageResult {
    const st = this.byId.get(id);
    if (!st || !st.alive || !st.vulnerable || rawAmount <= 0) {
      return { applied: 0, destroyed: false, goldBounty: 0, isNexus: false, backdoorActive: true };
    }
    const hasMinion = this.hasNearbyEnemyMinion(st, units);
    st.backdoorActive = !hasMinion;
    const backdoorMult = hasMinion ? 1.0 : BACKDOOR_DAMAGE_MULTIPLIER;
    const mitigated = rawAmount * overloadAmp * backdoorMult * computeMitigation(st.armor);
    const applied = Math.min(st.hp, Math.max(0, mitigated));
    st.hp = Math.max(0, st.hp - applied);

    if (st.hp <= 0) {
      st.alive = false;
      st.targetUnitId = null;
      this.map.navGrid.removeDynamicObstacle(st.def.id);
      this.refreshVulnerability();
      return {
        applied,
        destroyed: true,
        goldBounty: st.goldBounty,
        isNexus: st.def.kind === 'nexus',
        backdoorActive: st.backdoorActive,
      };
    }

    return {
      applied,
      destroyed: false,
      goldBounty: 0,
      isNexus: false,
      backdoorActive: st.backdoorActive,
    };
  }

  public tick(
    dt: number,
    units: readonly SimUnit[],
    unitsById: ReadonlyMap<number, SimUnit>,
    reverseOrder = false,
  ): StructureFireEvent[] {
    for (const team of ['blue', 'red'] as const) {
      const aggro = this.heroAggro[team];
      if (aggro.timer > 0) {
        aggro.timer -= dt;
        if (aggro.timer <= 0) {
          aggro.unitId = null;
          aggro.timer = 0;
        }
      }
    }

    const shots: StructureFireEvent[] = [];
    const sStart = reverseOrder ? this.states.length - 1 : 0;
    const sEnd = reverseOrder ? -1 : this.states.length;
    const sStep = reverseOrder ? -1 : 1;
    for (let sIdx = sStart; sIdx !== sEnd; sIdx += sStep) {
      const st = this.states[sIdx];
      if (!st) continue;
      if (!st.alive) {
        st.targetUnitId = null;
        st.heatTargetUnitId = null;
        st.heatStacks = 0;
        continue;
      }
      st.backdoorActive = !this.hasNearbyEnemyMinion(st, units);

      if (
        st.def.kind === 'crystal' ||
        st.def.kind === 'nexus' ||
        st.def.attackRange <= 0 ||
        st.attackDamage <= 0
      ) {
        st.targetUnitId = null;
        st.heatTargetUnitId = null;
        st.heatStacks = 0;
        continue;
      }
      if (st.attackTimer > 0) st.attackTimer = Math.max(0, st.attackTimer - dt);

      const range = st.def.attackRange;
      // Validate hero aggro switch first (per-team independent slot, respecting stealth outside true sight).
      const aggro = this.heroAggro[st.def.team];
      if (aggro.unitId !== null) {
        const aggroUnit = unitsById.get(aggro.unitId);
        if (aggroUnit && aggroUnit.alive && aggroUnit.team !== st.def.team) {
          const distAggro = Math.hypot(aggroUnit.x - st.def.x, aggroUnit.z - st.def.z);
          const stealthHidden =
            aggroUnit.modifiers.hasFlag('stealth') &&
            !aggroUnit.modifiers.hasFlag('revealed') &&
            distAggro > TOWER_TRUE_SIGHT_RADIUS;
          if (distAggro <= range && !stealthHidden) {
            st.targetUnitId = aggroUnit.id;
          }
        }
      }

      // Keep locked target if still alive, in range, and visible to tower true sight.
      if (st.targetUnitId !== null) {
        const cur = unitsById.get(st.targetUnitId);
        const distCur = cur ? Math.hypot(cur.x - st.def.x, cur.z - st.def.z) : Infinity;
        const stealthHidden =
          cur !== undefined &&
          cur.modifiers.hasFlag('stealth') &&
          !cur.modifiers.hasFlag('revealed') &&
          distCur > TOWER_TRUE_SIGHT_RADIUS;
        if (!cur || !cur.alive || cur.team === st.def.team || distCur > range || stealthHidden) {
          st.targetUnitId = null;
        }
      }

      // Acquire highest-priority enemy inside tower range (stealth revealed within 12m true sight).
      if (st.targetUnitId === null) {
        let best: SimUnit | null = null;
        let bestPrio = -1;
        let bestDist = Infinity;
        const uStart = reverseOrder ? units.length - 1 : 0;
        const uEnd = reverseOrder ? -1 : units.length;
        const uStep = reverseOrder ? -1 : 1;
        for (let i = uStart; i !== uEnd; i += uStep) {
          const u = units[i];
          if (!u || !u.alive || u.team === st.def.team) continue;
          const d = Math.hypot(u.x - st.def.x, u.z - st.def.z);
          if (d > range) continue;
          if (
            u.modifiers.hasFlag('stealth') &&
            !u.modifiers.hasFlag('revealed') &&
            d > TOWER_TRUE_SIGHT_RADIUS
          ) {
            continue;
          }
          const prio = getAggroPriority(u);
          if (prio > bestPrio || (prio === bestPrio && d < bestDist)) {
            bestPrio = prio;
            bestDist = d;
            best = u;
          }
        }
        st.targetUnitId = best?.id ?? null;
      }

      if (st.targetUnitId === null) {
        st.heatTargetUnitId = null;
        st.heatStacks = 0;
      }

      if (st.targetUnitId !== null && st.attackTimer <= 0) {
        st.attackTimer = st.attackCooldownSec;
        const target = unitsById.get(st.targetUnitId);
        let heatMult = 1.0;
        if (target?.isHero) {
          if (st.heatTargetUnitId === target.id) {
            heatMult = 1 + 0.25 * st.heatStacks;
            st.heatStacks = Math.min(3, st.heatStacks + 1);
          } else {
            st.heatTargetUnitId = target.id;
            st.heatStacks = 1;
            heatMult = 1.0;
          }
        } else {
          st.heatTargetUnitId = null;
          st.heatStacks = 0;
        }
        shots.push({
          structureId: st.def.id,
          team: st.def.team,
          x: st.def.x,
          z: st.def.z,
          targetUnitId: st.targetUnitId,
          damage: Math.round(st.attackDamage * heatMult),
          projectileSpeed: st.projectileSpeed,
        });
      }
    }
    return shots;
  }

  private refreshVulnerability(): void {
    for (const st of this.states) {
      if (!st.alive) {
        st.vulnerable = false;
        continue;
      }
      if (st.def.prerequisiteIds.length === 0) {
        st.vulnerable = true;
        continue;
      }
      const mode = st.def.prerequisiteMode ?? 'all';
      st.vulnerable =
        mode === 'any'
          ? st.def.prerequisiteIds.some((pid) => !this.isAlive(pid))
          : st.def.prerequisiteIds.every((pid) => !this.isAlive(pid));
    }
  }
}
