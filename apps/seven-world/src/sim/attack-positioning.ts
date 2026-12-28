import type { StructurePlacementDef } from '../data/map-blueprint';
import { getUnitAttackRangeToStructure, getUnitAttackRangeToUnit } from './attack-targeting';
import { type CompiledMap, STRUCTURE_NAV_CLEARANCE } from './map-compiler';
import type { SimUnit } from './sim-types';

/**
 * Valid attack-slot planner for units & structures (Layer 2).
 * Prevents multiple attackers from targeting a structure's blocked center or stacking on one cell.
 */

const STRUCT_SLOTS = 16;
const UNIT_MELEE_SLOTS = 8;
const RANGED_THRESHOLD = 3.5;

export interface AttackSlotResult {
  readonly x: number;
  readonly z: number;
}

function scoreSlotOccupancy(
  attacker: SimUnit,
  cx: number,
  cz: number,
  allUnits: readonly SimUnit[],
  targetId: number | null,
): number {
  let penalty = 0;
  for (let i = 0; i < allUnits.length; i++) {
    const o = allUnits[i];
    if (!o || !o.alive || o.id === attacker.id || o.id === targetId) continue;
    const minR = attacker.radius + o.radius + 0.5;
    const minRSq = minR * minR;
    const dx = o.x - cx;
    const dz = o.z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < minRSq) {
      penalty += 1 - Math.sqrt(dSq) / minR;
    }
    if (o.hasAttackSlot) {
      const sdx = o.attackSlotX - cx;
      const sdz = o.attackSlotZ - cz;
      const sdSq = sdx * sdx + sdz * sdz;
      if (sdSq < minRSq) {
        penalty += (1 - Math.sqrt(sdSq) / minR) * 0.7;
      }
    }
  }
  return penalty;
}

/** Find a valid, walkable, spread-out attack position around a structure perimeter. */
export function findStructureAttackSlot(
  map: CompiledMap,
  attacker: SimUnit,
  stDef: StructurePlacementDef,
  allUnits: readonly SimUnit[],
): AttackSlotResult {
  const maxRange = getUnitAttackRangeToStructure(attacker, stDef) - 0.25;
  const minSafeRadius = stDef.radius + STRUCTURE_NAV_CLEARANCE + attacker.radius + 0.25;
  const isRanged = attacker.stats.attackRange > RANGED_THRESHOLD;
  const baseBearing = Math.atan2(attacker.z - stDef.z, attacker.x - stDef.x);
  const curDist = Math.hypot(attacker.x - stDef.x, attacker.z - stDef.z);

  const ringR = isRanged
    ? Math.max(
        minSafeRadius + 0.4,
        Math.min(maxRange - 0.3, curDist > minSafeRadius + 0.4 ? curDist : maxRange - 0.6),
      )
    : Math.min(maxRange, Math.max(minSafeRadius, stDef.radius + attacker.radius + 1.05));

  let bestX = attacker.x;
  let bestZ = attacker.z;
  let bestScore = Infinity;
  let found = false;

  for (let i = 0; i < STRUCT_SLOTS; i++) {
    const stepIdx = i === 0 ? 0 : i % 2 === 1 ? Math.ceil(i / 2) : -Math.ceil(i / 2);
    const angle = baseBearing + (stepIdx * Math.PI * 2) / STRUCT_SLOTS;
    const cx = stDef.x + Math.cos(angle) * ringR;
    const cz = stDef.z + Math.sin(angle) * ringR;
    if (!map.isWalkable(cx, cz)) continue;
    if (Math.hypot(cx - stDef.x, cz - stDef.z) > maxRange + 0.15) continue;

    const travelDist = Math.hypot(cx - attacker.x, cz - attacker.z);
    const occ = scoreSlotOccupancy(attacker, cx, cz, allUnits, null);
    let score = travelDist * 0.55 + occ * 4.5;
    if (attacker.hasAttackSlot) {
      const prevD = Math.hypot(cx - attacker.attackSlotX, cz - attacker.attackSlotZ);
      if (prevD < 1.35) score -= 1.25;
    }
    if (score < bestScore) {
      bestScore = score;
      bestX = cx;
      bestZ = cz;
      found = true;
    }
  }

  if (found) {
    attacker.attackSlotX = bestX;
    attacker.attackSlotZ = bestZ;
    attacker.hasAttackSlot = true;
    return { x: bestX, z: bestZ };
  }

  // Fallback: pull slightly toward approach bearing on any walkable cell.
  const fbX = stDef.x + Math.cos(baseBearing) * minSafeRadius;
  const fbZ = stDef.z + Math.sin(baseBearing) * minSafeRadius;
  const out = { x: fbX, z: fbZ };
  map.navGrid.clampToWalkable(fbX, fbZ, out, 10);
  attacker.attackSlotX = out.x;
  attacker.attackSlotZ = out.z;
  attacker.hasAttackSlot = true;
  return out;
}

/**
 * Find an intelligent surround slot (melee) or optimal standoff point (ranged) for attacking
 * a mobile unit target.
 */
export function findUnitAttackSlot(
  map: CompiledMap,
  attacker: SimUnit,
  target: SimUnit,
  allUnits: readonly SimUnit[],
): AttackSlotResult {
  const effRange = getUnitAttackRangeToUnit(attacker, target);
  const isRanged = attacker.stats.attackRange > RANGED_THRESHOLD;
  const baseBearing = Math.atan2(attacker.z - target.z, attacker.x - target.x);

  if (isRanged) {
    const standoff = Math.max(target.radius + attacker.radius + 0.8, effRange - 0.55);
    const fanAngles = [0, 0.35, -0.35, 0.7, -0.7];
    let bestX = target.x;
    let bestZ = target.z;
    let bestScore = Infinity;
    let found = false;
    for (let i = 0; i < fanAngles.length; i++) {
      const ang = baseBearing + (fanAngles[i] ?? 0);
      const cx = target.x + Math.cos(ang) * standoff;
      const cz = target.z + Math.sin(ang) * standoff;
      if (!map.isWalkable(cx, cz)) continue;
      const occ = scoreSlotOccupancy(attacker, cx, cz, allUnits, target.id);
      const dist = Math.hypot(cx - attacker.x, cz - attacker.z);
      const score = dist * 0.6 + occ * 3.5;
      if (score < bestScore) {
        bestScore = score;
        bestX = cx;
        bestZ = cz;
        found = true;
      }
    }
    if (found) {
      attacker.attackSlotX = bestX;
      attacker.attackSlotZ = bestZ;
      attacker.hasAttackSlot = true;
      return { x: bestX, z: bestZ };
    }
    const out = { x: target.x, z: target.z };
    map.navGrid.clampToWalkable(target.x, target.z, out, 8);
    return out;
  }

  // Melee surround ring around target unit.
  const ringR = Math.min(effRange - 0.15, target.radius + attacker.radius + 0.22);
  let bestX = target.x;
  let bestZ = target.z;
  let bestScore = Infinity;
  let found = false;
  for (let i = 0; i < UNIT_MELEE_SLOTS; i++) {
    const stepIdx = i === 0 ? 0 : i % 2 === 1 ? Math.ceil(i / 2) : -Math.ceil(i / 2);
    const ang = baseBearing + (stepIdx * Math.PI * 2) / UNIT_MELEE_SLOTS;
    const cx = target.x + Math.cos(ang) * ringR;
    const cz = target.z + Math.sin(ang) * ringR;
    if (!map.isWalkable(cx, cz)) continue;
    const occ = scoreSlotOccupancy(attacker, cx, cz, allUnits, target.id);
    let score = Math.hypot(cx - attacker.x, cz - attacker.z) * 0.5 + occ * 4.0;
    if (
      attacker.hasAttackSlot &&
      Math.hypot(cx - attacker.attackSlotX, cz - attacker.attackSlotZ) < 1.1
    ) {
      score -= 0.9;
    }
    if (score < bestScore) {
      bestScore = score;
      bestX = cx;
      bestZ = cz;
      found = true;
    }
  }
  if (found) {
    attacker.attackSlotX = bestX;
    attacker.attackSlotZ = bestZ;
    attacker.hasAttackSlot = true;
    return { x: bestX, z: bestZ };
  }
  const out = { x: target.x, z: target.z };
  map.navGrid.clampToWalkable(target.x, target.z, out, 8);
  return out;
}
