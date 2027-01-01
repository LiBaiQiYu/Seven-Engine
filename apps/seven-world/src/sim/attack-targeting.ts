import type { TeamId } from '../data/game-mode';
import { COMBAT_EXPOSURE_MAX_RANGE } from '../data/items-defs';
import type { StructurePlacementDef } from '../data/map-blueprint';
import { TOWER_TRUE_SIGHT_RADIUS } from '../data/runes-defs';
import { VISION_MAX_ELEVATION_GAIN } from './m0-sandbox';
import type { CompiledMap } from './map-compiler';
import type { SimUnit, SimVisionZone, SimVortex } from './sim-types';
import type { StructureRuntimeState, StructureSystem } from './structure-system';
import { computeUnitVisionRadius, type VisionRadiiSample } from './vortex-and-pulses';

/**
 * Unified attack range, AS-scaled attack timings, visibility, and target acquisition (Layer 2).
 * Shared by heroes, attack-move, minions, and snapshot builder to avoid duplicated rules.
 */

export { COMBAT_EXPOSURE_MAX_RANGE };
export const BRUSH_REVEAL_PROXIMITY = 3.2;
export const ATTACK_WINDUP_BREAK_BUFFER = 2.4;
export const STRUCTURE_WINDUP_BREAK_BUFFER = 1.6;
export const ATTACK_MOVE_LEASH_SLACK = 1.5;

export interface EffectiveAttackTimings {
  readonly intervalSec: number;
  readonly windupSec: number;
  readonly backswingSec: number;
}

/** Check whether `target` is concealed inside brush from `observerTeam` (symmetric for both teams). */
export function isUnitBrushStealthedFromTeam(
  target: SimUnit,
  observerTeam: TeamId,
  units: readonly SimUnit[],
  map: CompiledMap,
): boolean {
  if (target.team === observerTeam || target.isDummy) return false;
  if (target.modifiers.hasFlag('revealed')) return false;
  const brush = map.getBrushAt(target.x, target.z);
  if (!brush) return false;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.team !== observerTeam) continue;
    const allyBrush = map.getBrushAt(u.x, u.z);
    if (allyBrush?.id === brush.id) return false;
    if (Math.hypot(u.x - target.x, u.z - target.z) <= BRUSH_REVEAL_PROXIMITY) return false;
  }
  return true;
}

/** Check whether `target` is concealed by `stealth` rune/buff from `observerTeam` (enemy towers grant 12m True Sight). */
export function isUnitStealthConcealedFromTeam(
  target: SimUnit,
  observerTeam: TeamId,
  structures?: StructureSystem,
): boolean {
  if (target.team === observerTeam || target.isDummy) return false;
  if (!target.modifiers.hasFlag('stealth') || target.modifiers.hasFlag('revealed')) return false;
  if (structures) {
    const rSq = TOWER_TRUE_SIGHT_RADIUS * TOWER_TRUE_SIGHT_RADIUS;
    const allStructs = structures.getAllStates();
    for (let i = 0; i < allStructs.length; i++) {
      const st = allStructs[i];
      if (!st || !st.alive || st.def.team !== observerTeam) continue;
      if (st.def.attackRange <= 0) continue;
      const dx = target.x - st.def.x;
      const dz = target.z - st.def.z;
      if (dx * dx + dz * dz <= rSq) return false;
    }
  }
  return true;
}

export function isUnitVisibleToTeam(
  target: SimUnit,
  activeTeam: TeamId,
  units: readonly SimUnit[],
  map: CompiledMap,
  structures?: StructureSystem,
): boolean {
  if (target.team === activeTeam || target.isDummy) return true;
  if (target.modifiers.hasFlag('revealed')) return true;
  if (isUnitStealthConcealedFromTeam(target, activeTeam, structures)) return false;
  if (!map.viewshed.isVisible(target.x, target.z, 0.25)) return false;
  return !isUnitBrushStealthedFromTeam(target, activeTeam, units, map);
}

/**
 * Zero-allocation, team-symmetric tactical sight check (safe for both Blue and Red AI/minions;
 * never reads the single-team `map.viewshed` grid). Respects elevation gain limits, brush stealth,
 * invisibility rune stealth (+ tower true sight), allied structures, flying vision zones, vortices,
 * and the `revealed` combat-exposure flag.
 */
export function hasTacticalElevationSight(
  observerTeam: TeamId,
  target: SimUnit,
  units: readonly SimUnit[],
  structures: StructureSystem,
  visionZones: readonly SimVisionZone[],
  vortices: readonly SimVortex[],
  map: CompiledMap,
  radii: VisionRadiiSample,
): boolean {
  if (target.team === observerTeam || target.isDummy) return true;
  if (target.modifiers.hasFlag('revealed')) return true;
  if (isUnitStealthConcealedFromTeam(target, observerTeam, structures)) return false;
  if (isUnitBrushStealthedFromTeam(target, observerTeam, units, map)) return false;

  const tx = target.x;
  const ty = target.y;
  const tz = target.z;

  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.team !== observerTeam) continue;
    if (ty - u.y > VISION_MAX_ELEVATION_GAIN) continue;
    const vr = computeUnitVisionRadius(u, radii);
    const dx = tx - u.x;
    const dz = tz - u.z;
    if (dx * dx + dz * dz <= vr * vr) return true;
  }

  const allStructs = structures.getAllStates();
  for (let i = 0; i < allStructs.length; i++) {
    const st = allStructs[i];
    if (!st || !st.alive || st.def.team !== observerTeam) continue;
    const stY = map.getHeightAt(st.def.x, st.def.z);
    if (ty - stY > VISION_MAX_ELEVATION_GAIN) continue;
    const vr = st.def.visionRadius;
    const dx = tx - st.def.x;
    const dz = tz - st.def.z;
    if (dx * dx + dz * dz <= vr * vr) return true;
  }

  for (let i = 0; i < visionZones.length; i++) {
    const vz = visionZones[i];
    if (!vz || vz.team !== observerTeam) continue;
    if (!vz.flying && ty - map.getHeightAt(vz.x, vz.z) > VISION_MAX_ELEVATION_GAIN) continue;
    const dx = tx - vz.x;
    const dz = tz - vz.z;
    if (dx * dx + dz * dz <= vz.radius * vz.radius) return true;
  }

  for (let i = 0; i < vortices.length; i++) {
    const v = vortices[i];
    if (!v || v.visionRadius <= 0) continue;
    const dx = tx - v.x;
    const dz = tz - v.z;
    if (dx * dx + dz * dz <= v.visionRadius * v.visionRadius) return true;
  }

  return false;
}

export function getUnitAttackRangeToUnit(attacker: SimUnit, target: SimUnit): number {
  return attacker.radius + target.radius + attacker.stats.attackRange;
}

export function getUnitAttackRangeToStructure(
  attacker: SimUnit,
  stDef: Pick<StructurePlacementDef, 'radius'>,
): number {
  return attacker.radius + stDef.radius + attacker.stats.attackRange;
}

/** Scale windup & backswing proportionally with current attackSpeed while capping inside cycle. */
export function getEffectiveAttackTimings(u: SimUnit): EffectiveAttackTimings {
  const baseAs = Math.max(0.25, u.archetype.baseStats.attackSpeed);
  const curAs = Math.max(0.25, u.stats.attackSpeed);
  const intervalSec = 1 / curAs;
  const scale = Math.min(1.5, baseAs / curAs);
  let windupSec = Math.max(0.06, u.archetype.attackWindupSec * scale);
  let backswingSec = Math.max(0.06, u.archetype.attackBackswingSec * scale);
  const maxAnim = intervalSec * 0.92;
  if (windupSec + backswingSec > maxAnim) {
    const k = maxAnim / (windupSec + backswingSec);
    windupSec *= k;
    backswingSec *= k;
  }
  return { intervalSec, windupSec, backswingSec };
}

export function isUnitCannotAttack(u: SimUnit): boolean {
  return (
    u.modifiers.hasFlag('stun') ||
    u.modifiers.hasFlag('disarm') ||
    u.modifiers.hasFlag('airborne') ||
    u.modifiers.hasFlag('stasis')
  );
}

export function isValidAttackTargetUnit(
  attacker: SimUnit,
  target: SimUnit | undefined,
  map: CompiledMap,
  units: readonly SimUnit[],
  checkVision: boolean,
  structures?: StructureSystem,
): target is SimUnit {
  if (!target || !target.alive || target.team === attacker.team) return false;
  if (
    target.modifiers.hasFlag('stasis') ||
    target.modifiers.hasFlag('untargetable') ||
    target.modifiers.hasFlag('invulnerable')
  ) {
    return false;
  }
  if (checkVision && !isUnitVisibleToTeam(target, attacker.team, units, map, structures)) {
    return false;
  }
  return true;
}

export function isValidAttackTargetStructure(
  attacker: SimUnit,
  st: StructureRuntimeState | undefined,
): st is StructureRuntimeState {
  return Boolean(st && st.alive && st.vulnerable && st.def.team !== attacker.team);
}

function getUnitTargetPriority(u: SimUnit): number {
  if (u.isHero) return 4;
  if (u.archetype.id === 'minion_super' || u.archetype.id === 'minion_siege') return 3;
  if (u.archetype.id === 'minion_ranged') return 2;
  return 1;
}

/**
 * Hysteresis-locked target acquisition for Attack-Move:
 * keeps current target inside range+slack to prevent thrashing, otherwise prioritizes visible
 * in-range enemies -> priority class -> nearest distance, then vulnerable enemy structures.
 */
export function acquireAttackMoveTarget(
  attacker: SimUnit,
  units: readonly SimUnit[],
  unitsById: ReadonlyMap<number, SimUnit>,
  structures: StructureSystem,
  map: CompiledMap,
  currentUnitId: number | null,
  currentStructId: string | null,
): { unitId: number | null; structureId: string | null } {
  if (currentUnitId !== null) {
    const cur = unitsById.get(currentUnitId);
    if (isValidAttackTargetUnit(attacker, cur, map, units, true)) {
      const leashR = getUnitAttackRangeToUnit(attacker, cur) + ATTACK_MOVE_LEASH_SLACK;
      if (Math.hypot(cur.x - attacker.x, cur.z - attacker.z) <= leashR) {
        return { unitId: cur.id, structureId: null };
      }
    }
  }

  let bestUnit: SimUnit | null = null;
  let bestUnitScore = -Infinity;
  const acquireSlack = 6.5;
  for (let i = 0; i < units.length; i++) {
    const cand = units[i];
    if (!isValidAttackTargetUnit(attacker, cand, map, units, true)) continue;
    const effRange = getUnitAttackRangeToUnit(attacker, cand);
    const d = Math.hypot(cand.x - attacker.x, cand.z - attacker.z);
    if (d > effRange + acquireSlack) continue;
    const inRangeBonus = d <= effRange ? 100 : 0;
    const prioBonus = getUnitTargetPriority(cand) * 6;
    const score = inRangeBonus + prioBonus - d;
    if (score > bestUnitScore) {
      bestUnitScore = score;
      bestUnit = cand;
    }
  }
  if (bestUnit) return { unitId: bestUnit.id, structureId: null };

  if (currentStructId) {
    const curSt = structures.getState(currentStructId);
    if (isValidAttackTargetStructure(attacker, curSt)) {
      const leashR = getUnitAttackRangeToStructure(attacker, curSt.def) + 4.5;
      if (Math.hypot(curSt.def.x - attacker.x, curSt.def.z - attacker.z) <= leashR) {
        return { unitId: null, structureId: curSt.def.id };
      }
    }
  }

  let bestStructId: string | null = null;
  let bestStructDist = Infinity;
  for (const st of structures.getAllStates()) {
    if (!isValidAttackTargetStructure(attacker, st)) continue;
    const maxR = getUnitAttackRangeToStructure(attacker, st.def) + 4.5;
    const d = Math.hypot(st.def.x - attacker.x, st.def.z - attacker.z);
    if (d <= maxR && d < bestStructDist) {
      bestStructDist = d;
      bestStructId = st.def.id;
    }
  }
  return { unitId: null, structureId: bestStructId };
}

/** Smart Attack-Move click-point resolution favoring visible enemies near the click. */
export function findClickAssistTarget(
  attacker: SimUnit,
  units: readonly SimUnit[],
  structures: StructureSystem,
  map: CompiledMap,
  px: number,
  pz: number,
  unitRadius = 4.8,
  structRadius = 5.0,
): { unitId: number | null; structureId: string | null } {
  let bestUnit: SimUnit | null = null;
  let bestScore = unitRadius;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!isValidAttackTargetUnit(attacker, u, map, units, true)) continue;
    const d = Math.hypot(u.x - px, u.z - pz);
    if (d > unitRadius) continue;
    const score = u.isHero ? d - 0.6 : d;
    if (score < bestScore) {
      bestScore = score;
      bestUnit = u;
    }
  }
  if (bestUnit) return { unitId: bestUnit.id, structureId: null };

  let bestStructId: string | null = null;
  let bestStructDist = structRadius;
  for (const st of structures.getAllStates()) {
    if (!isValidAttackTargetStructure(attacker, st)) continue;
    const sd = Math.hypot(st.def.x - px, st.def.z - pz) - st.def.radius;
    if (sd <= bestStructDist) {
      bestStructDist = sd;
      bestStructId = st.def.id;
    }
  }
  return { unitId: null, structureId: bestStructId };
}
