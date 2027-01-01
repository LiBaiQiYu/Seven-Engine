import type { SeededRandom } from '@ure/math';
import type { AugmentHookTrigger } from '../data/augments-defs';
import type { AbilityDef, AbilitySlot, ModifierDef } from '../data/combat-defs';
import {
  ATTACK_EXPOSURE_DEBUFF,
  COMBAT_EXPOSURE_MAX_RANGE,
  GRIEVOUS_HEAL_MULTIPLIER,
  GRIEVOUS_WOUNDS_DEBUFF,
} from '../data/items-defs';
import {
  RUNE_BUFF_ID_INVIS,
  RUNE_BUFF_ID_INVIS_FADE,
  RUNE_BUFF_ID_REGEN,
} from '../data/runes-defs';
import type { AugmentSystem } from './augment-system';
import { isUnitHitByCircle, isUnitHitByCone, isUnitHitByLine } from './ability-spatial';
import { type CombatEvent, type DamageEvent, resolveDamage } from './combat-resolver';
import type { CompiledMap } from './map-compiler';
import { resolveDashEndpoint } from './sim-geometry';
import type {
  SimDelayedAoe,
  SimPeriodicPulse,
  SimUnit,
  SimVisionZone,
  SimVortex,
  SimZone,
} from './sim-types';
import { computeCooldownScale } from './stats-and-modifiers';
import type { StructureSystem } from './structure-system';

/** Extracted ability primitive executor, augment hook dispatcher & exposure/heal helpers (Layer 2). */

export function scaleAbilityAmount(
  base: number,
  caster: Pick<SimUnit, 'stats' | 'archetype'>,
  apRatio?: number,
  bonusAdRatio?: number,
): number {
  const ap = Math.max(0, caster.stats.abilityPower);
  const bonusAd = Math.max(0, caster.stats.attackDamage - caster.archetype.baseStats.attackDamage);
  return base + ap * (apRatio ?? 0) + bonusAd * (bonusAdRatio ?? 0);
}

export interface AbilityExecContext {
  readonly map: CompiledMap;
  readonly rng: SeededRandom;
  readonly tickCount: number;
  readonly simTimeSec: number;
  readonly matchLoop: boolean;
  readonly enableAugments: boolean;
  readonly units: readonly SimUnit[];
  readonly unitsById: ReadonlyMap<number, SimUnit>;
  readonly delayedAoes: SimDelayedAoe[];
  readonly zones: SimZone[];
  readonly vortices: SimVortex[];
  readonly periodicPulses: SimPeriodicPulse[];
  readonly visionZones: SimVisionZone[];
  readonly pendingEvents: CombatEvent[];
  readonly augments: AugmentSystem;
  readonly structures: StructureSystem;
  readonly nextAoeId: () => number;
  readonly nextZoneId: () => number;
  readonly nextVortexId: () => number;
  readonly nextPulseId: () => number;
  readonly nextVisionZoneId: () => number;
  readonly spawnSummon: (opts: {
    owner: SimUnit;
    archetypeId: 'summon_eidolon';
    x: number;
    z: number;
    durationSec: number;
    maxHpBonus: number;
    attackDamageBonus: number;
    splitAfterAttacks: number;
    splitGen: number;
    maxSplitGen: number;
    maxPerCaster: number;
    isSplit: boolean;
    originX?: number | undefined;
    originZ?: number | undefined;
  }) => SimUnit | null;
  readonly cancelUnitChannel: (u: SimUnit, interrupted?: boolean) => void;
  readonly spawnProjectile: (opts: {
    sourceId: number;
    team: 'blue' | 'red';
    abilityId: string;
    isAutoAttack: boolean;
    x: number;
    z: number;
    dirX: number;
    dirZ: number;
    speed: number;
    maxRange: number;
    radius: number;
    heightLayer: 'ground' | 'air';
    damage: number;
    damageType: 'physical' | 'magical' | 'true';
    onHitModifier?: ModifierDef | undefined;
    bonusVsShieldMultiplier?: number | undefined;
  }) => void;
  readonly applyModifierToUnit: (targetId: number, def: ModifierDef, sourceId: number) => boolean;
  readonly handleUnitKilled: (killer: SimUnit | null, victim: SimUnit) => void;
  readonly clearUnitPath: (u: SimUnit) => void;
  readonly markVisionDirty: () => void;
  readonly cancelPendingOrChannel: () => void;
  readonly isPlayerFlying: () => boolean;
}

export function applyUnitHeal(
  target: SimUnit,
  rawAmount: number,
  tick: number,
  outEvents: CombatEvent[],
): number {
  if (!target.alive || rawAmount <= 0) return 0;
  const grievousMult = target.modifiers.hasFlag('grievous') ? GRIEVOUS_HEAL_MULTIPLIER : 1.0;
  const gained = Math.min(target.stats.maxHp - target.hp, rawAmount * grievousMult);
  if (gained <= 0) return 0;
  target.hp += gained;
  outEvents.push({
    kind: 'heal',
    tick,
    targetId: target.id,
    amount: Math.round(gained),
    x: target.x,
    y: target.y,
    z: target.z,
  });
  return gained;
}

/** Reveal any attacking unit (hero, minion, summon) within aggro exposure range for 2.0s. */
export function applyAttackAggroReveal(
  attacker: SimUnit,
  targetX: number,
  targetZ: number,
  applyModifierToUnit: (targetId: number, def: ModifierDef, sourceId: number) => boolean,
): void {
  if (!attacker.alive || attacker.isDummy) return;
  const dx = attacker.x - targetX;
  const dz = attacker.z - targetZ;
  if (dx * dx + dz * dz <= COMBAT_EXPOSURE_MAX_RANGE * COMBAT_EXPOSURE_MAX_RANGE) {
    applyModifierToUnit(attacker.id, ATTACK_EXPOSURE_DEBUFF, attacker.id);
  }
}

export function applyCombatExposureReveal(
  actor: SimUnit,
  map: CompiledMap,
  applyModifierToUnit: (targetId: number, def: ModifierDef, sourceId: number) => boolean,
): void {
  if (!actor.alive || !actor.isHero) return;
  // Empty offensive casts only immediately expose when firing from inside brush; high-ground
  // attackers expose upon attacking a unit/structure or landing direct damage (no cross-map leak).
  if (map.getBrushAt(actor.x, actor.z) !== null) {
    applyModifierToUnit(actor.id, ATTACK_EXPOSURE_DEBUFF, actor.id);
  }
}

/** Break active or fading Invisibility rune stealth on attack or ability/item action. */
export function breakRuneInvisibility(unit: SimUnit, markVisionDirty?: () => void): boolean {
  const removedInvis = unit.modifiers.removeModifier(RUNE_BUFF_ID_INVIS);
  const removedFade = unit.modifiers.removeModifier(RUNE_BUFF_ID_INVIS_FADE);
  const hadFade = unit.runeInvisFadeSec > 0;
  unit.runeInvisFadeSec = 0;
  if (removedInvis || removedFade || hadFade) {
    markVisionDirty?.();
    return true;
  }
  return false;
}

export function handlePostDamageEffects(
  ctx: AbilityExecContext,
  event: DamageEvent,
  hpDealt: number,
  attacker: SimUnit | null,
  victim: SimUnit,
): void {
  // Dota 2 Regeneration rune breaks immediately on damage from enemy heroes or towers (sourceId=0).
  if (
    victim.isHero &&
    hpDealt > 0 &&
    victim.modifiers.hasModifier(RUNE_BUFF_ID_REGEN) &&
    (attacker === null || (attacker.isHero && attacker.team !== victim.team))
  ) {
    victim.modifiers.removeModifier(RUNE_BUFF_ID_REGEN);
    victim.runeRegenHealAccum = 0;
    victim.runeRegenEmitTimer = 0;
  }
  if (!attacker) return;
  if (
    attacker.alive &&
    victim.team !== attacker.team &&
    !event.sourceFlags.isDot &&
    !event.sourceFlags.isDerivedAugment
  ) {
    applyAttackAggroReveal(attacker, victim.x, victim.z, ctx.applyModifierToUnit);
  }
  if (attacker.isHero && hpDealt > 0) {
    if (victim.isHero && victim.team !== attacker.team) {
      ctx.structures.notifyHeroAggro(attacker, victim.team);
      victim.economy?.notifyHeroDamageTaken();
    }
    if (attacker.economy?.hasGrievousOnHit() && victim.alive) {
      ctx.applyModifierToUnit(victim.id, GRIEVOUS_WOUNDS_DEBUFF, attacker.id);
    }
    if (!event.sourceFlags.isDerivedAugment) {
      dispatchHeroAugmentHook(ctx, 'onDamageDealt', attacker, victim);
    }
  }
  if (victim.isHero && hpDealt > 0 && !event.sourceFlags.isDerivedAugment) {
    dispatchHeroAugmentHook(ctx, 'onTakeDamage', victim, attacker);
  }
}

export function dispatchHeroAugmentHook(
  ctx: AbilityExecContext,
  trigger: AugmentHookTrigger,
  actor: SimUnit,
  target: SimUnit | null,
): void {
  if (!ctx.enableAugments || !actor.isHero) return;
  const hpRatio = target ? target.hp / Math.max(1, target.stats.maxHp) : 1.0;
  ctx.augments.dispatchHook(trigger, actor.id, ctx.simTimeSec, hpRatio, {
    onDerivedDamage: (amount, damageType, augmentId) => {
      if (!target || !target.alive) return;
      const res = resolveDamage(
        {
          sourceUnitId: actor.id,
          targetUnitId: target.id,
          abilityOrItemId: augmentId,
          damageType,
          rawAmount: amount,
          sourceFlags: { isAutoAttack: false, isDot: false, isDerivedAugment: true },
        },
        actor,
        target,
        ctx.rng,
        ctx.pendingEvents,
        { tick: ctx.tickCount },
      );
      if (res.killed) ctx.handleUnitKilled(actor, target);
    },
    onSelfShield: (id, amount, durationSec) => {
      if (!actor.alive) return;
      actor.modifiers.applyShield(id, amount, durationSec);
      ctx.pendingEvents.push({
        kind: 'shield',
        tick: ctx.tickCount,
        targetId: actor.id,
        shieldId: id,
        amount,
        x: actor.x,
        y: actor.y,
        z: actor.z,
      });
    },
    onSelfHeal: (amount) => {
      applyUnitHeal(actor, amount, ctx.tickCount, ctx.pendingEvents);
    },
    onCooldownRefund: (refundSec) => {
      for (const [slot, cd] of actor.abilityCooldowns) {
        if (cd > 0) actor.abilityCooldowns.set(slot, Math.max(0, cd - refundSec));
      }
    },
  });
}

function findLowestHpAlly(
  units: readonly SimUnit[],
  caster: SimUnit,
  range: number,
): SimUnit | null {
  let best: SimUnit | null = null;
  let bestRatio = Infinity;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || !u.isHero || u.team !== caster.team || u.id === caster.id) continue;
    if (Math.hypot(u.x - caster.x, u.z - caster.z) > range) continue;
    const ratio = u.hp / Math.max(1, u.stats.maxHp);
    if (ratio < bestRatio) {
      bestRatio = ratio;
      best = u;
    }
  }
  return best;
}

function findAllyTarget(
  units: readonly SimUnit[],
  caster: SimUnit,
  range: number,
  explicitTargetId: number | null,
): SimUnit | null {
  if (explicitTargetId !== null) {
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || u.id !== explicitTargetId) continue;
      if (
        u.alive &&
        u.isHero &&
        u.team === caster.team &&
        u.id !== caster.id &&
        !u.modifiers.hasFlag('stasis') &&
        Math.hypot(u.x - caster.x, u.z - caster.z) <= range + u.radius
      ) {
        return u;
      }
      break;
    }
  }
  return findLowestHpAlly(units, caster, range);
}

export function tryCastUnitAbility(
  ctx: AbilityExecContext,
  caster: SimUnit,
  slot: AbilitySlot,
  targetX: number,
  targetZ: number,
  targetId: number | null,
): void {
  const ability = caster.abilities.get(slot);
  if (!ability || !caster.alive || (caster.isPlayer && ctx.isPlayerFlying())) return;
  if ((caster.abilityCooldowns.get(slot) ?? 0) > 0) return;

  const isStrongCleanse = ability.primitives.some(
    (p) => p.kind === 'dispel' && p.tier === 'strong',
  );
  if (
    !isStrongCleanse &&
    (caster.modifiers.hasFlag('stun') ||
      caster.modifiers.hasFlag('airborne') ||
      caster.modifiers.hasFlag('silence') ||
      caster.modifiers.hasFlag('stasis'))
  ) {
    return;
  }

  // Cancel attack windup (refunding cooldown since shot never fired) or backswing cleanly.
  if (caster.attackPhase === 'windup') {
    caster.attackPhase = 'idle';
    caster.attackTimer = 0;
    caster.attackCooldown = 0;
    caster.attackFired = false;
  } else if (caster.attackPhase === 'backswing') {
    caster.attackPhase = 'idle';
    caster.attackTimer = 0;
  }
  if (caster.channelState) {
    ctx.cancelUnitChannel(caster, true);
  }
  if (caster.isPlayer) ctx.cancelPendingOrChannel();

  // Single-primitive targeted pulse validation: avoid wasting cooldown when no enemy is near cursor.
  if (ability.primitives.length === 1 && ability.primitives[0]?.kind === 'periodic-pulse') {
    const prim = ability.primitives[0];
    const resolved = resolvePulseTarget(
      ctx,
      caster,
      targetX,
      targetZ,
      targetId,
      prim.range,
      prim.lockRadius,
    );
    if (!resolved) return;
  }

  const dx = targetX - caster.x;
  const dz = targetZ - caster.z;
  if (Math.hypot(dx, dz) > 1e-3) caster.yaw = Math.atan2(dx, dz);

  if (ability.castType === 'instant' || ability.windupSec <= 0) {
    breakRuneInvisibility(caster, ctx.markVisionDirty);
    executeAbilityPrimitives(ctx, caster, ability, targetX, targetZ, targetId);
    caster.abilityCooldowns.set(
      slot,
      ability.cooldownSec * computeCooldownScale(caster.stats.cooldownHaste),
    );
  } else {
    breakRuneInvisibility(caster, ctx.markVisionDirty);
    ctx.clearUnitPath(caster);
    caster.attackTargetId = null;
    caster.attackStructureId = null;
    caster.castState = { ability, remainingSec: ability.windupSec, targetX, targetZ, targetId };
  }
}

function resolvePulseTarget(
  ctx: AbilityExecContext,
  caster: SimUnit,
  targetX: number,
  targetZ: number,
  targetId: number | null,
  range: number,
  lockRadius: number,
): SimUnit | null {
  if (targetId !== null) {
    const direct = ctx.unitsById.get(targetId);
    if (
      direct &&
      direct.alive &&
      direct.team !== caster.team &&
      Math.hypot(direct.x - caster.x, direct.z - caster.z) <= range + direct.radius
    ) {
      return direct;
    }
  }
  let best: SimUnit | null = null;
  let bestDist = lockRadius;
  for (let i = 0; i < ctx.units.length; i++) {
    const u = ctx.units[i];
    if (!u || !u.alive || u.team === caster.team) continue;
    if (Math.hypot(u.x - caster.x, u.z - caster.z) > range + u.radius) continue;
    const dCursor = Math.hypot(u.x - targetX, u.z - targetZ);
    const score = u.isHero ? dCursor - 0.5 : dCursor;
    if (dCursor <= lockRadius + u.radius && score < bestDist) {
      bestDist = score;
      best = u;
    }
  }
  return best;
}

function snapWalkable(map: CompiledMap, x: number, z: number): { x: number; z: number } {
  if (map.isWalkable(x, z)) return { x, z };
  const g = map.navGrid;
  const cell = g.findNearestWalkableCell(g.worldToCellX(x), g.worldToCellZ(z), 16);
  if (cell >= 0) {
    const pt = { x: 0, z: 0 };
    g.cellToWorld(cell % g.width, Math.floor(cell / g.width), pt);
    return pt;
  }
  return { x, z };
}

export function executeAbilityPrimitives(
  ctx: AbilityExecContext,
  caster: SimUnit,
  ability: AbilityDef,
  targetX: number,
  targetZ: number,
  targetId: number | null = null,
): void {
  let dirX = targetX - caster.x;
  let dirZ = targetZ - caster.z;
  const dist = Math.hypot(dirX, dirZ);
  if (dist > 1e-4) {
    dirX /= dist;
    dirZ /= dist;
  } else {
    dirX = Math.sin(caster.yaw);
    dirZ = Math.cos(caster.yaw);
  }

  const hasOffensive = ability.primitives.some(
    (p) =>
      p.kind === 'projectile' ||
      p.kind === 'knockback' ||
      p.kind === 'pull' ||
      p.kind === 'cone' ||
      p.kind === 'delayed-aoe' ||
      p.kind === 'zone' ||
      p.kind === 'periodic-pulse' ||
      p.kind === 'vortex',
  );
  if (hasOffensive) {
    applyCombatExposureReveal(caster, ctx.map, ctx.applyModifierToUnit);
  }

  const shieldMult =
    ctx.matchLoop && caster.economy ? caster.economy.getBonusVsShieldMultiplier() : 1.0;

  // Track resolved landing point for compound dash/blink + delayed-aoe skills.
  let landX = caster.x;
  let landZ = caster.z;
  let hasDisplacement = false;

  for (const prim of ability.primitives) {
    if (prim.kind === 'projectile') {
      ctx.spawnProjectile({
        sourceId: caster.id,
        team: caster.team,
        abilityId: ability.id,
        isAutoAttack: false,
        x: caster.x + dirX * 0.6,
        z: caster.z + dirZ * 0.6,
        dirX,
        dirZ,
        speed: prim.speed,
        maxRange: prim.range,
        radius: prim.radius,
        heightLayer: prim.projectileHeight,
        damage: scaleAbilityAmount(prim.damage, caster, prim.apRatio, prim.bonusAdRatio),
        damageType: prim.damageType,
        onHitModifier: prim.onHitModifier,
        bonusVsShieldMultiplier: Math.max(prim.bonusVsShieldMultiplier ?? 1.0, shieldMult),
      });
    } else if (prim.kind === 'cone') {
      ctx.pendingEvents.push({
        kind: 'meleeSlash',
        tick: ctx.tickCount,
        sourceId: caster.id,
        x: caster.x,
        y: caster.y + 1.05,
        z: caster.z,
        yaw: Math.atan2(dirX, dirZ),
        radius: prim.range,
        team: caster.team,
        style: 'ability',
      });
      const dmgAmt = scaleAbilityAmount(prim.damage, caster, prim.apRatio, prim.bonusAdRatio);
      for (const u of ctx.units) {
        if (!u.alive || u.team === caster.team) continue;
        if (
          !isUnitHitByCone(
            caster.x,
            caster.z,
            dirX,
            dirZ,
            prim.range,
            prim.halfAngleRad,
            u.x,
            u.z,
            u.radius,
          )
        ) {
          continue;
        }
        const res = resolveDamage(
          {
            sourceUnitId: caster.id,
            targetUnitId: u.id,
            abilityOrItemId: ability.id,
            damageType: prim.damageType,
            rawAmount: dmgAmt,
            sourceFlags: {
              isAutoAttack: false,
              isDot: false,
              isDerivedAugment: false,
              bonusVsShieldMultiplier: shieldMult,
            },
          },
          caster,
          u,
          ctx.rng,
          ctx.pendingEvents,
          {
            tick: ctx.tickCount,
            onPostDamageHook: (ev, hpDealt) => handlePostDamageEffects(ctx, ev, hpDealt, caster, u),
          },
        );
        if (u.alive && prim.onHitModifier) {
          ctx.applyModifierToUnit(u.id, prim.onHitModifier, caster.id);
        }
        if (res.killed) ctx.handleUnitKilled(caster, u);
      }
    } else if (prim.kind === 'knockback') {
      ctx.pendingEvents.push({
        kind: 'meleeSlash',
        tick: ctx.tickCount,
        sourceId: caster.id,
        x: caster.x,
        y: caster.y + 1.1,
        z: caster.z,
        yaw: Math.atan2(dirX, dirZ),
        radius: Math.min(4.8, prim.range * 0.55),
        team: caster.team,
        style: 'ability',
      });
      const halfW = prim.width * 0.5;
      const dmgAmt = scaleAbilityAmount(prim.damage, caster, prim.apRatio, prim.bonusAdRatio);
      const slamDmgAmt = scaleAbilityAmount(
        prim.wallSlamDamage,
        caster,
        undefined,
        prim.wallSlamBonusAdRatio,
      );
      for (const u of ctx.units) {
        if (!u.alive || u.team === caster.team) continue;
        if (
          isUnitHitByLine(
            caster.x,
            caster.z,
            dirX,
            dirZ,
            prim.range,
            halfW,
            -0.4,
            u.x,
            u.z,
            u.radius,
          )
        ) {
          const res = resolveDamage(
            {
              sourceUnitId: caster.id,
              targetUnitId: u.id,
              abilityOrItemId: ability.id,
              damageType: prim.damageType,
              rawAmount: dmgAmt,
              sourceFlags: {
                isAutoAttack: false,
                isDot: false,
                isDerivedAugment: false,
                bonusVsShieldMultiplier: shieldMult,
              },
            },
            caster,
            u,
            ctx.rng,
            ctx.pendingEvents,
            {
              tick: ctx.tickCount,
              onPostDamageHook: (ev, hpDealt) =>
                handlePostDamageEffects(ctx, ev, hpDealt, caster, u),
            },
          );
          if (res.killed) ctx.handleUnitKilled(caster, u);
          if (u.alive && !u.modifiers.hasFlag('stasis')) {
            u.knockbackState = {
              sourceId: caster.id,
              abilityId: ability.id,
              dirX,
              dirZ,
              remainingDist: prim.pushDistance,
              speed: prim.pushSpeed,
              wallSlamDamage: slamDmgAmt,
              wallSlamStunSec: prim.wallSlamStunSec,
            };
            ctx.pendingEvents.push({
              kind: 'ccApplied',
              tick: ctx.tickCount,
              sourceId: caster.id,
              targetId: u.id,
              modifierId: 'cc_knockback',
              label: '击退',
              ccCategory: 'hard',
              durationSec: Math.min(0.55, prim.pushDistance / Math.max(1, prim.pushSpeed)),
              drMultiplier: 1,
              x: u.x,
              y: u.y,
              z: u.z,
            });
          }
        }
      }
    } else if (prim.kind === 'delayed-aoe') {
      const clamped = Math.min(dist, ability.range);
      const ax = hasDisplacement ? landX : ability.range > 0 ? caster.x + dirX * clamped : caster.x;
      const az = hasDisplacement ? landZ : ability.range > 0 ? caster.z + dirZ * clamped : caster.z;
      ctx.delayedAoes.push({
        id: ctx.nextAoeId(),
        sourceId: caster.id,
        team: caster.team,
        abilityId: ability.id,
        x: ax,
        y: ctx.map.getHeightAt(ax, az),
        z: az,
        radius: prim.radius,
        delaySec: prim.delaySec,
        remainingSec: prim.delaySec,
        damage: scaleAbilityAmount(prim.damage, caster, prim.apRatio, prim.bonusAdRatio),
        damageType: prim.damageType,
        onHitModifier: prim.onHitModifier,
      });
    } else if (prim.kind === 'dash') {
      const desired = dist > 0.5 ? Math.min(dist, prim.maxDistance) : prim.maxDistance;
      const end = resolveDashEndpoint(
        ctx.map,
        caster.x,
        caster.z,
        dirX,
        dirZ,
        desired,
        prim.canCrossCliff,
      );
      landX = end.x;
      landZ = end.z;
      hasDisplacement = true;
      if (end.dist > 0.2) {
        ctx.clearUnitPath(caster);
        caster.dashState = {
          startX: caster.x,
          startZ: caster.z,
          targetX: end.x,
          targetZ: end.z,
          speed: prim.speed,
          elapsedSec: 0,
          durationSec: end.dist / prim.speed,
        };
        ctx.pendingEvents.push({
          kind: 'dash',
          tick: ctx.tickCount,
          unitId: caster.id,
          fromX: caster.x,
          fromZ: caster.z,
          toX: end.x,
          toZ: end.z,
        });
      }
      dispatchHeroAugmentHook(ctx, 'onDashOrBlink', caster, null);
    } else if (prim.kind === 'blink') {
      const desired = dist > 0.5 ? Math.min(dist, prim.maxDistance) : prim.maxDistance;
      const end = resolveDashEndpoint(
        ctx.map,
        caster.x,
        caster.z,
        dirX,
        dirZ,
        desired,
        prim.canCrossCliff,
      );
      landX = end.x;
      landZ = end.z;
      hasDisplacement = true;
      if (end.dist > 0.2) {
        ctx.clearUnitPath(caster);
        const fromX = caster.x;
        const fromZ = caster.z;
        caster.x = end.x;
        caster.z = end.z;
        caster.y = ctx.map.getHeightAt(caster.x, caster.z);
        ctx.pendingEvents.push({
          kind: 'dash',
          tick: ctx.tickCount,
          unitId: caster.id,
          fromX,
          fromZ,
          toX: end.x,
          toZ: end.z,
        });
        ctx.pendingEvents.push({
          kind: 'blink',
          tick: ctx.tickCount,
          unitId: caster.id,
          abilityId: ability.id,
          fromX,
          fromZ,
          toX: end.x,
          toZ: end.z,
        });
        if (caster.isPlayer) ctx.markVisionDirty();
        dispatchHeroAugmentHook(ctx, 'onDashOrBlink', caster, null);
      }
    } else if (prim.kind === 'shield') {
      const shieldAmt = Math.round(
        scaleAbilityAmount(prim.amount, caster, prim.apRatio, prim.bonusAdRatio),
      );
      caster.modifiers.applyShield(prim.id, shieldAmt, prim.durationSec);
      ctx.pendingEvents.push({
        kind: 'shield',
        tick: ctx.tickCount,
        targetId: caster.id,
        shieldId: prim.id,
        amount: shieldAmt,
        x: caster.x,
        y: caster.y,
        z: caster.z,
      });
      dispatchHeroAugmentHook(ctx, 'onShieldOrHeal', caster, null);
    } else if (prim.kind === 'heal') {
      applyUnitHeal(
        caster,
        scaleAbilityAmount(prim.amount, caster, prim.apRatio, prim.bonusAdRatio),
        ctx.tickCount,
        ctx.pendingEvents,
      );
      dispatchHeroAugmentHook(ctx, 'onShieldOrHeal', caster, null);
    } else if (prim.kind === 'dispel') {
      const removed = caster.modifiers.dispel(prim.tier);
      ctx.pendingEvents.push({
        kind: 'dispel',
        tick: ctx.tickCount,
        targetId: caster.id,
        tier: prim.tier,
        removedCount: removed.length,
        x: caster.x,
        y: caster.y,
        z: caster.z,
      });
    } else if (prim.kind === 'apply-self-modifier') {
      ctx.applyModifierToUnit(caster.id, prim.modifier, caster.id);
    } else if (prim.kind === 'zone') {
      const clamped = Math.min(dist, ability.range);
      const zx = ability.range > 0 ? caster.x + dirX * clamped : caster.x;
      const zz = ability.range > 0 ? caster.z + dirZ * clamped : caster.z;
      ctx.zones.push({
        id: ctx.nextZoneId(),
        sourceId: caster.id,
        team: caster.team,
        abilityId: ability.id,
        x: zx,
        y: ctx.map.getHeightAt(zx, zz),
        z: zz,
        radius: prim.radius,
        durationSec: prim.durationSec,
        remainingSec: prim.durationSec,
        tickIntervalSec: prim.tickIntervalSec,
        tickTimer: 0.05,
        damagePerTick: scaleAbilityAmount(
          prim.damagePerTick,
          caster,
          prim.apRatio,
          prim.bonusAdRatio,
        ),
        damageType: prim.damageType,
        onTickModifier: prim.onTickModifier,
        healPerTick: scaleAbilityAmount(prim.healPerTick ?? 0, caster, prim.healApRatio),
        maxHpPctPerTick: prim.maxHpPctPerTick ?? 0,
        maxHpNonHeroCap: prim.maxHpNonHeroCap ?? 500,
        visualStyle: prim.visualStyle ?? (prim.healPerTick ? 'heal' : 'default'),
      });
    } else if (prim.kind === 'periodic-pulse') {
      const tgt = resolvePulseTarget(
        ctx,
        caster,
        targetX,
        targetZ,
        targetId,
        prim.range,
        prim.lockRadius,
      );
      if (tgt && tgt.alive) {
        applyAttackAggroReveal(caster, tgt.x, tgt.z, ctx.applyModifierToUnit);
        const carrierDuration = Math.max(0.3, (prim.pulses - 1) * prim.intervalSec + 0.25);
        ctx.applyModifierToUnit(
          tgt.id,
          {
            id: prim.debuffId,
            label: prim.debuffLabel,
            polarity: 'debuff',
            dispelTier: prim.dispelTier,
            stackRule: 'refresh',
            maxStacks: 1,
            durationSec: carrierDuration,
          },
          caster.id,
        );
        const pulseDmg = scaleAbilityAmount(
          prim.damagePerPulse,
          caster,
          prim.apRatio,
          prim.bonusAdRatio,
        );
        const res = resolveDamage(
          {
            sourceUnitId: caster.id,
            targetUnitId: tgt.id,
            abilityOrItemId: ability.id,
            damageType: prim.damageType,
            rawAmount: pulseDmg,
            sourceFlags: { isAutoAttack: false, isDot: true, isDerivedAugment: false },
          },
          caster,
          tgt,
          ctx.rng,
          ctx.pendingEvents,
          {
            tick: ctx.tickCount,
            onPostDamageHook: (ev, hpDealt) =>
              handlePostDamageEffects(ctx, ev, hpDealt, caster, tgt),
          },
        );
        if (tgt.alive && prim.pulseModifier) {
          ctx.applyModifierToUnit(tgt.id, prim.pulseModifier, caster.id);
        }
        ctx.pendingEvents.push({
          kind: 'maleficePulse',
          tick: ctx.tickCount,
          sourceId: caster.id,
          targetId: tgt.id,
          pulseIndex: 0,
          x: tgt.x,
          y: tgt.y,
          z: tgt.z,
        });
        if (res.killed) {
          ctx.handleUnitKilled(caster, tgt);
        } else if (prim.pulses > 1) {
          ctx.periodicPulses.push({
            id: ctx.nextPulseId(),
            sourceId: caster.id,
            targetId: tgt.id,
            team: caster.team,
            abilityId: ability.id,
            debuffId: prim.debuffId,
            remainingPulses: prim.pulses - 1,
            totalPulses: prim.pulses,
            pulseIndex: 1,
            intervalSec: prim.intervalSec,
            timerSec: prim.intervalSec,
            damagePerPulse: pulseDmg,
            damageType: prim.damageType,
            pulseModifier: prim.pulseModifier,
          });
        }
      }
    } else if (prim.kind === 'summon') {
      if (prim.selfHpCostRatio && prim.selfHpCostRatio > 0 && caster.hp > 1) {
        const hpCost = caster.stats.maxHp * prim.selfHpCostRatio;
        caster.hp = Math.max(1, caster.hp - hpCost);
      }
      const clamped = Math.min(dist, ability.range);
      const rawX =
        ability.range > 0 && dist > 0.5 ? caster.x + dirX * clamped : caster.x + dirX * 2.2;
      const rawZ =
        ability.range > 0 && dist > 0.5 ? caster.z + dirZ * clamped : caster.z + dirZ * 2.2;
      const anchor = snapWalkable(ctx.map, rawX, rawZ);

      const activeMine = ctx.units
        .filter((u) => u.alive && u.isSummon && u.ownerUnitId === caster.id)
        .sort((a, b) => a.summonRemainingSec - b.summonRemainingSec);
      const overflow = activeMine.length + prim.count - prim.maxActivePerCaster;
      for (let k = 0; k < overflow; k++) {
        const old = activeMine[k];
        if (old) old.alive = false;
      }

      const ap = Math.max(0, caster.stats.abilityPower);
      const maxHpBonus = Math.round(ap * (prim.hpApRatio ?? 0));
      const adBonus = Math.round(ap * (prim.adApRatio ?? 0));
      const baseAngle = Math.atan2(dirZ, dirX);
      for (let i = 0; i < prim.count; i++) {
        const ang = baseAngle + (i - (prim.count - 1) * 0.5) * 1.15;
        const safe = snapWalkable(
          ctx.map,
          anchor.x + Math.cos(ang) * 1.45,
          anchor.z + Math.sin(ang) * 1.45,
        );
        ctx.spawnSummon({
          owner: caster,
          archetypeId: prim.archetypeId,
          x: safe.x,
          z: safe.z,
          durationSec: prim.durationSec,
          maxHpBonus,
          attackDamageBonus: adBonus,
          splitAfterAttacks: prim.splitAfterAttacks ?? 6,
          splitGen: 0,
          maxSplitGen: prim.maxSplitGenerations ?? 1,
          maxPerCaster: prim.maxActivePerCaster,
          isSplit: false,
          originX: caster.x,
          originZ: caster.z,
        });
      }
      ctx.markVisionDirty();
    } else if (prim.kind === 'vortex') {
      const clamped = Math.min(dist, ability.range);
      const rawX = ability.range > 0 ? caster.x + dirX * clamped : caster.x;
      const rawZ = ability.range > 0 ? caster.z + dirZ * clamped : caster.z;
      const center = snapWalkable(ctx.map, rawX, rawZ);
      const vy = ctx.map.getHeightAt(center.x, center.z);
      const vortexId = ctx.nextVortexId();
      ctx.vortices.push({
        id: vortexId,
        sourceId: caster.id,
        team: caster.team,
        abilityId: ability.id,
        x: center.x,
        y: vy,
        z: center.z,
        outerPullRadius: prim.outerPullRadius,
        controlRadius: prim.controlRadius,
        durationSec: prim.durationSec,
        remainingSec: prim.durationSec,
        tickIntervalSec: prim.tickIntervalSec,
        tickTimer: 0.12,
        damagePerTick: scaleAbilityAmount(
          prim.damagePerTick,
          caster,
          prim.apRatio,
          prim.bonusAdRatio,
        ),
        damageType: prim.damageType,
        channeled: prim.channeled,
        visionRadius: prim.visionRadius ?? 8.5,
        capturedUnitIds: new Set<number>(),
      });
      ctx.pendingEvents.push({
        kind: 'vortexOpen',
        tick: ctx.tickCount,
        vortexId,
        sourceId: caster.id,
        team: caster.team,
        x: center.x,
        y: vy,
        z: center.z,
        outerPullRadius: prim.outerPullRadius,
        controlRadius: prim.controlRadius,
        durationSec: prim.durationSec,
      });
      if (prim.channeled) {
        ctx.clearUnitPath(caster);
        caster.attackTargetId = null;
        caster.attackStructureId = null;
        caster.channelState = {
          abilityId: ability.id,
          slot: ability.slot,
          remainingSec: prim.durationSec,
          durationSec: prim.durationSec,
          targetX: center.x,
          targetZ: center.z,
          vortexId,
        };
      }
      ctx.markVisionDirty();
    } else if (prim.kind === 'pull') {
      const halfW = prim.width * 0.5;
      const dmgAmt = scaleAbilityAmount(prim.damage, caster, prim.apRatio, prim.bonusAdRatio);
      let firstHit: SimUnit | null = null;
      for (const u of ctx.units) {
        if (!u.alive || u.team === caster.team) continue;
        if (
          !isUnitHitByLine(
            caster.x,
            caster.z,
            dirX,
            dirZ,
            prim.range,
            halfW,
            0.4,
            u.x,
            u.z,
            u.radius,
          )
        ) {
          continue;
        }
        const rx = u.x - caster.x;
        const rz = u.z - caster.z;
        const projAlong = rx * dirX + rz * dirZ;
        if (!firstHit) firstHit = u;
        const res = resolveDamage(
          {
            sourceUnitId: caster.id,
            targetUnitId: u.id,
            abilityOrItemId: ability.id,
            damageType: prim.damageType,
            rawAmount: dmgAmt,
            sourceFlags: {
              isAutoAttack: false,
              isDot: false,
              isDerivedAugment: false,
              bonusVsShieldMultiplier: shieldMult,
            },
          },
          caster,
          u,
          ctx.rng,
          ctx.pendingEvents,
          {
            tick: ctx.tickCount,
            onPostDamageHook: (ev, hpDealt) => handlePostDamageEffects(ctx, ev, hpDealt, caster, u),
          },
        );
        if (u.alive && prim.onHitModifier) {
          ctx.applyModifierToUnit(u.id, prim.onHitModifier, caster.id);
        }
        if (res.killed) ctx.handleUnitKilled(caster, u);
        if (u.alive && !u.modifiers.hasFlag('stasis')) {
          u.knockbackState = {
            sourceId: caster.id,
            abilityId: ability.id,
            dirX: -dirX,
            dirZ: -dirZ,
            remainingDist: Math.min(prim.pullDistance, Math.max(0.5, projAlong - 1.5)),
            speed: prim.pullSpeed,
            wallSlamDamage: 0,
            wallSlamStunSec: 0,
          };
        }
      }
      ctx.pendingEvents.push({
        kind: 'pullTether',
        tick: ctx.tickCount,
        sourceId: caster.id,
        targetId: firstHit?.id ?? null,
        fromX: caster.x,
        fromZ: caster.z,
        toX: firstHit ? firstHit.x : caster.x + dirX * prim.range,
        toZ: firstHit ? firstHit.z : caster.z + dirZ * prim.range,
      });
    } else if (prim.kind === 'reveal') {
      const clamped = Math.min(dist, ability.range);
      const rx = ability.range > 0 ? caster.x + dirX * clamped : caster.x;
      const rz = ability.range > 0 ? caster.z + dirZ * clamped : caster.z;
      const revealDef: ModifierDef = {
        id: 'debuff_revealed',
        label: '显形',
        polarity: 'debuff',
        dispelTier: 'basic',
        stackRule: 'refresh',
        maxStacks: 1,
        durationSec: prim.durationSec,
        statusFlags: ['revealed'],
      };
      for (const u of ctx.units) {
        if (!u.alive || u.team === caster.team) continue;
        if (isUnitHitByCircle(rx, rz, prim.radius, u.x, u.z, 0)) {
          ctx.applyModifierToUnit(u.id, revealDef, caster.id);
        }
      }
      ctx.visionZones.push({
        id: ctx.nextVisionZoneId(),
        team: caster.team,
        x: rx,
        z: rz,
        radius: prim.radius,
        remainingSec: prim.durationSec,
        durationSec: prim.durationSec,
        flying: true,
      });
      ctx.markVisionDirty();
    } else if (prim.kind === 'ally-shield') {
      const ally = findAllyTarget(ctx.units, caster, prim.range, targetId);
      if (ally) {
        const shieldAmt = Math.round(
          scaleAbilityAmount(prim.amount, caster, prim.apRatio, prim.bonusAdRatio),
        );
        ally.modifiers.applyShield(prim.id, shieldAmt, prim.durationSec);
        ctx.pendingEvents.push({
          kind: 'shield',
          tick: ctx.tickCount,
          targetId: ally.id,
          shieldId: prim.id,
          amount: shieldAmt,
          x: ally.x,
          y: ally.y,
          z: ally.z,
        });
        dispatchHeroAugmentHook(ctx, 'onShieldOrHeal', caster, ally);
      }
    } else if (prim.kind === 'ally-heal') {
      const ally = findAllyTarget(ctx.units, caster, prim.range, targetId);
      if (ally) {
        applyUnitHeal(
          ally,
          scaleAbilityAmount(prim.amount, caster, prim.apRatio, prim.bonusAdRatio),
          ctx.tickCount,
          ctx.pendingEvents,
        );
        dispatchHeroAugmentHook(ctx, 'onShieldOrHeal', caster, ally);
      }
    }
  }
}
