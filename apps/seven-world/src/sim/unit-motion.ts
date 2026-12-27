import { WALL_SLAM_STUN_DEBUFF } from '../data/combat-defs';
import {
  type AbilityExecContext,
  applyUnitHeal,
  dispatchHeroAugmentHook,
  handlePostDamageEffects,
} from './ability-executor';
import { isUnitHitByCircle } from './ability-spatial';
import { resolveDamage } from './combat-resolver';
import type { CompiledMap } from './map-compiler';
import type { SimUnit } from './sim-types';

/**
 * Legacy helper exports + knockback/wall-slam, dash, delayed AOE, and persistent zone steppers.
 * Routine unit movement & crowd avoidance now live in `NavigationSystem`; projectile pooling &
 * collision live in `ProjectileSystem`.
 */

export function setUnitPathTo(map: CompiledMap, u: SimUnit, tx: number, tz: number): void {
  const res = map.pathfinder.findPath(u.x, u.z, tx, tz, {
    smooth: true,
    snapBlockedEndpoints: true,
    maxSnapCells: 20,
  });
  if (res.found && res.waypoints.length > 0) {
    u.waypoints = [...res.waypoints];
    u.waypointIndex = 0;
    const last = res.waypoints[res.waypoints.length - 1];
    u.targetX = last?.x ?? tx;
    u.targetZ = last?.z ?? tz;
    u.pathGoalX = tx;
    u.pathGoalZ = tz;
    u.pathNavVersion = map.navGrid.version;
    u.pendingRepath = false;
  }
}

export function clearUnitPath(u: SimUnit): void {
  u.waypoints = [];
  u.waypointIndex = 0;
  u.targetX = null;
  u.targetZ = null;
  u.pendingRepath = false;
  u.stuckTimer = 0;
}

/** Step knockbacks (with wall-slam detection) and dashes prior to routine steering. */
export function tickUnitDisplacements(ctx: AbilityExecContext, dt: number): void {
  for (let idx = 0; idx < ctx.units.length; idx++) {
    const u = ctx.units[idx];
    if (!u || !u.alive) continue;

    if (u.knockbackState) {
      const kb = u.knockbackState;
      const moveDist = Math.min(kb.remainingDist, kb.speed * dt);
      const subSteps = Math.max(1, Math.ceil(moveDist / 0.35));
      const stepDist = moveDist / subSteps;
      let hitWall = false;
      for (let i = 0; i < subSteps; i++) {
        const nx = u.x + kb.dirX * stepDist;
        const nz = u.z + kb.dirZ * stepDist;
        if (!ctx.map.isWalkable(nx, nz)) {
          hitWall = true;
          break;
        }
        u.x = nx;
        u.z = nz;
        u.y = ctx.map.getHeightAt(u.x, u.z);
        kb.remainingDist -= stepDist;
      }
      if (hitWall) {
        u.knockbackState = null;
        if (kb.wallSlamDamage > 0) {
          ctx.pendingEvents.push({
            kind: 'wallSlam',
            tick: ctx.tickCount,
            sourceId: kb.sourceId,
            targetId: u.id,
            x: u.x,
            y: u.y,
            z: u.z,
          });
          const src = ctx.unitsById.get(kb.sourceId) ?? null;
          const res = resolveDamage(
            {
              sourceUnitId: kb.sourceId,
              targetUnitId: u.id,
              abilityOrItemId: `${kb.abilityId}_wall_slam`,
              damageType: 'physical',
              rawAmount: kb.wallSlamDamage,
              sourceFlags: { isAutoAttack: false, isDot: false, isDerivedAugment: false },
            },
            src,
            u,
            ctx.rng,
            ctx.pendingEvents,
            {
              tick: ctx.tickCount,
              onPostDamageHook: (ev, hpDealt) => handlePostDamageEffects(ctx, ev, hpDealt, src, u),
            },
          );
          if (src?.isHero) dispatchHeroAugmentHook(ctx, 'onWallSlam', src, u);
          if (u.alive && kb.wallSlamStunSec > 0) {
            ctx.applyModifierToUnit(
              u.id,
              { ...WALL_SLAM_STUN_DEBUFF, durationSec: kb.wallSlamStunSec },
              kb.sourceId,
            );
          } else if (res.killed) {
            ctx.handleUnitKilled(src, u);
          }
        }
      } else if (kb.remainingDist <= 0.01) {
        u.knockbackState = null;
      }
      if (u.isPlayer || u.isHero) ctx.markVisionDirty();
      continue;
    }

    if (u.dashState) {
      const ds = u.dashState;
      ds.elapsedSec += dt;
      const t = ds.durationSec > 0 ? Math.min(1, ds.elapsedSec / ds.durationSec) : 1;
      u.x = ds.startX + (ds.targetX - ds.startX) * t;
      u.z = ds.startZ + (ds.targetZ - ds.startZ) * t;
      u.y = ctx.map.getHeightAt(u.x, u.z) + (t < 1 ? Math.sin(t * Math.PI) * 1.4 : 0);
      if (t >= 1) {
        u.dashState = null;
        u.y = ctx.map.getHeightAt(u.x, u.z);
      }
      if (u.isPlayer || u.isHero) ctx.markVisionDirty();
    }
  }
}

export function tickDelayedAoesStep(ctx: AbilityExecContext, dt: number): void {
  for (let i = ctx.delayedAoes.length - 1; i >= 0; i--) {
    const aoe = ctx.delayedAoes[i];
    if (!aoe) continue;
    aoe.remainingSec -= dt;
    if (aoe.remainingSec <= 0) {
      ctx.pendingEvents.push({
        kind: 'aoeDetonate',
        tick: ctx.tickCount,
        abilityId: aoe.abilityId,
        radius: aoe.radius,
        x: aoe.x,
        y: aoe.y,
        z: aoe.z,
      });
      const src = ctx.unitsById.get(aoe.sourceId) ?? null;
      for (const u of ctx.units) {
        if (!u.alive || u.team === aoe.team) continue;
        if (isUnitHitByCircle(aoe.x, aoe.z, aoe.radius, u.x, u.z, u.radius)) {
          const res = resolveDamage(
            {
              sourceUnitId: aoe.sourceId,
              targetUnitId: u.id,
              abilityOrItemId: aoe.abilityId,
              damageType: aoe.damageType,
              rawAmount: aoe.damage,
              sourceFlags: { isAutoAttack: false, isDot: false, isDerivedAugment: false },
            },
            src,
            u,
            ctx.rng,
            ctx.pendingEvents,
            {
              tick: ctx.tickCount,
              onPostDamageHook: (ev, hpDealt) => handlePostDamageEffects(ctx, ev, hpDealt, src, u),
            },
          );
          if (u.alive && aoe.onHitModifier) {
            ctx.applyModifierToUnit(u.id, aoe.onHitModifier, aoe.sourceId);
          }
          if (res.killed) ctx.handleUnitKilled(src, u);
        }
      }
      ctx.delayedAoes.splice(i, 1);
    }
  }
}

export function tickZonesStep(ctx: AbilityExecContext, dt: number): void {
  for (let i = ctx.zones.length - 1; i >= 0; i--) {
    const z = ctx.zones[i];
    if (!z) continue;
    z.remainingSec -= dt;
    z.tickTimer -= dt;
    if (z.tickTimer <= 0) {
      z.tickTimer += z.tickIntervalSec;
      const src = ctx.unitsById.get(z.sourceId) ?? null;
      for (let j = 0; j < ctx.units.length; j++) {
        const u = ctx.units[j];
        if (!u || !u.alive) continue;
        if (!isUnitHitByCircle(z.x, z.z, z.radius, u.x, u.z, u.radius)) continue;
        if (u.team !== z.team && (z.damagePerTick > 0 || z.maxHpPctPerTick > 0)) {
          const maxHpRef = u.isHero ? u.stats.maxHp : Math.min(u.stats.maxHp, z.maxHpNonHeroCap);
          const pctBonus = z.maxHpPctPerTick > 0 ? maxHpRef * z.maxHpPctPerTick : 0;
          const res = resolveDamage(
            {
              sourceUnitId: z.sourceId,
              targetUnitId: u.id,
              abilityOrItemId: z.abilityId,
              damageType: z.damageType,
              rawAmount: z.damagePerTick + pctBonus,
              sourceFlags: { isAutoAttack: false, isDot: true, isDerivedAugment: false },
            },
            src,
            u,
            ctx.rng,
            ctx.pendingEvents,
            {
              tick: ctx.tickCount,
              onPostDamageHook: (ev, hpDealt) => handlePostDamageEffects(ctx, ev, hpDealt, src, u),
            },
          );
          if (u.alive && z.onTickModifier) {
            ctx.applyModifierToUnit(u.id, z.onTickModifier, z.sourceId);
          }
          if (res.killed) ctx.handleUnitKilled(src, u);
        } else if (u.team === z.team && u.isHero && z.healPerTick > 0) {
          applyUnitHeal(u, z.healPerTick, ctx.tickCount, ctx.pendingEvents);
        }
      }
    }
    if (z.remainingSec <= 0) {
      ctx.zones.splice(i, 1);
    }
  }
}
