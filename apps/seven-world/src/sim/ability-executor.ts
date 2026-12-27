import type { SeededRandom } from '@ure/math';
import type { AugmentHookTrigger } from '../data/augments-defs';
import type { AbilityDef, AbilitySlot, ModifierDef } from '../data/combat-defs';
import {
  ATTACK_EXPOSURE_DEBUFF,
  GRIEVOUS_HEAL_MULTIPLIER,
  GRIEVOUS_WOUNDS_DEBUFF,
} from '../data/items-defs';
import type { AugmentSystem } from './augment-system';
import { type CombatEvent, type DamageEvent, resolveDamage } from './combat-resolver';
import type { CompiledMap } from './map-compiler';
import { resolveDashEndpoint } from './sim-geometry';
import type { SimDelayedAoe, SimUnit, SimZone } from './sim-types';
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
  readonly pendingEvents: CombatEvent[];
  readonly augments: AugmentSystem;
  readonly structures: StructureSystem;
  readonly nextAoeId: () => number;
  readonly nextZoneId: () => number;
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

export function applyCombatExposureReveal(
  actor: SimUnit,
  map: CompiledMap,
  applyModifierToUnit: (targetId: number, def: ModifierDef, sourceId: number) => boolean,
): void {
  if (!actor.alive || !actor.isHero) return;
  const inBrush = map.getBrushAt(actor.x, actor.z) !== null;
  const onHigh = actor.y > 0.5 || map.sampleAt(actor.x, actor.z).zone === 'bridge';
  if (inBrush || onHigh) {
    applyModifierToUnit(actor.id, ATTACK_EXPOSURE_DEBUFF, actor.id);
  }
}

export function handlePostDamageEffects(
  ctx: AbilityExecContext,
  event: DamageEvent,
  hpDealt: number,
  attacker: SimUnit | null,
  victim: SimUnit,
): void {
  if (!attacker) return;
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

  if (caster.attackPhase === 'backswing') {
    caster.attackPhase = 'idle';
    caster.attackTimer = 0;
  }
  if (caster.isPlayer) ctx.cancelPendingOrChannel();

  const dx = targetX - caster.x;
  const dz = targetZ - caster.z;
  if (Math.hypot(dx, dz) > 1e-3) caster.yaw = Math.atan2(dx, dz);

  if (ability.castType === 'instant' || ability.windupSec <= 0) {
    executeAbilityPrimitives(ctx, caster, ability, targetX, targetZ);
    caster.abilityCooldowns.set(
      slot,
      ability.cooldownSec * computeCooldownScale(caster.stats.cooldownHaste),
    );
  } else {
    ctx.clearUnitPath(caster);
    caster.attackTargetId = null;
    caster.attackStructureId = null;
    caster.castState = { ability, remainingSec: ability.windupSec, targetX, targetZ, targetId };
  }
}

export function executeAbilityPrimitives(
  ctx: AbilityExecContext,
  caster: SimUnit,
  ability: AbilityDef,
  targetX: number,
  targetZ: number,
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
      p.kind === 'delayed-aoe' ||
      p.kind === 'zone',
  );
  if (hasOffensive) {
    applyCombatExposureReveal(caster, ctx.map, ctx.applyModifierToUnit);
  }

  const shieldMult =
    ctx.matchLoop && caster.economy ? caster.economy.getBonusVsShieldMultiplier() : 1.0;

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
        const rx = u.x - caster.x;
        const rz = u.z - caster.z;
        const projAlong = rx * dirX + rz * dirZ;
        const projPerp = Math.abs(rx * -dirZ + rz * dirX);
        if (
          projAlong >= -0.4 &&
          projAlong <= prim.range + u.radius &&
          projPerp <= halfW + u.radius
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
      const ax = ability.range > 0 ? caster.x + dirX * clamped : caster.x;
      const az = ability.range > 0 ? caster.z + dirZ * clamped : caster.z;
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
      });
    } else if (prim.kind === 'pull') {
      const halfW = prim.width * 0.5;
      const dmgAmt = scaleAbilityAmount(prim.damage, caster, prim.apRatio, prim.bonusAdRatio);
      let firstHit: SimUnit | null = null;
      for (const u of ctx.units) {
        if (!u.alive || u.team === caster.team) continue;
        const rx = u.x - caster.x;
        const rz = u.z - caster.z;
        const projAlong = rx * dirX + rz * dirZ;
        const projPerp = Math.abs(rx * -dirZ + rz * dirX);
        if (
          projAlong >= 0.4 &&
          projAlong <= prim.range + u.radius &&
          projPerp <= halfW + u.radius
        ) {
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
              onPostDamageHook: (ev, hpDealt) =>
                handlePostDamageEffects(ctx, ev, hpDealt, caster, u),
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
        if (Math.hypot(u.x - rx, u.z - rz) <= prim.radius) {
          ctx.applyModifierToUnit(u.id, revealDef, caster.id);
        }
      }
    } else if (prim.kind === 'ally-shield') {
      const ally = findLowestHpAlly(ctx.units, caster, prim.range);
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
      const ally = findLowestHpAlly(ctx.units, caster, prim.range);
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
