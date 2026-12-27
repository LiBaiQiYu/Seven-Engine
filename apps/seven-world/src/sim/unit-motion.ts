import { WALL_SLAM_STUN_DEBUFF } from '../data/combat-defs';
import {
  type AbilityExecContext,
  applyUnitHeal,
  dispatchHeroAugmentHook,
  handlePostDamageEffects,
} from './ability-executor';
import { resolveDamage } from './combat-resolver';
import type { CompiledMap } from './map-compiler';
import { distToSegmentSq } from './sim-geometry';
import type { SimProjectile, SimUnit } from './sim-types';

/** Extracted pathing, knockback/wall-slam, dash, projectile, AOE & zone steppers (Layer 2). */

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
  }
}

export function clearUnitPath(u: SimUnit): void {
  u.waypoints = [];
  u.waypointIndex = 0;
  u.targetX = null;
  u.targetZ = null;
}

export function tickUnitsMotion(
  ctx: AbilityExecContext,
  dt: number,
  travelActive: boolean,
  onIntegratePlayerTravel: (hero: SimUnit, dt: number) => void,
  onCheckPlayerGateArrival: (hero: SimUnit) => void,
): void {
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

  for (let idx = 0; idx < ctx.units.length; idx++) {
    const hero = ctx.units[idx];
    if (!hero || !hero.isHero || !hero.alive) continue;
    if (hero.isPlayer && travelActive) {
      onIntegratePlayerTravel(hero, dt);
      continue;
    }
    if (
      hero.dashState ||
      hero.knockbackState ||
      hero.castState ||
      hero.modifiers.hasFlag('stun') ||
      hero.modifiers.hasFlag('root') ||
      hero.modifiers.hasFlag('airborne') ||
      hero.modifiers.hasFlag('stasis')
    ) {
      continue;
    }

    let budget = hero.stats.moveSpeed * dt;
    while (budget > 1e-5 && hero.waypointIndex < hero.waypoints.length) {
      const wp = hero.waypoints[hero.waypointIndex];
      if (!wp) break;
      const dx = wp.x - hero.x;
      const dz = wp.z - hero.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= 1e-4) {
        hero.waypointIndex++;
        continue;
      }
      hero.yaw = Math.atan2(dx, dz);
      if (dist <= budget) {
        if (ctx.map.isWalkable(wp.x, wp.z)) {
          hero.x = wp.x;
          hero.z = wp.z;
          ctx.markVisionDirty();
        }
        budget -= dist;
        hero.waypointIndex++;
      } else {
        const nx = hero.x + (dx / dist) * budget;
        const nz = hero.z + (dz / dist) * budget;
        if (ctx.map.isWalkable(nx, nz)) {
          hero.x = nx;
          hero.z = nz;
          ctx.markVisionDirty();
        } else {
          clearUnitPath(hero);
        }
        budget = 0;
      }
    }
    if (hero.waypointIndex >= hero.waypoints.length && hero.waypoints.length > 0) {
      clearUnitPath(hero);
    }
    hero.y = ctx.map.getHeightAt(hero.x, hero.z);

    if (hero.isPlayer) {
      onCheckPlayerGateArrival(hero);
    }
  }
}

export function tickProjectilesStep(
  ctx: AbilityExecContext,
  projectiles: SimProjectile[],
  dt: number,
): void {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    if (!p) continue;
    p.prevX = p.x;
    p.prevZ = p.z;
    if (p.targetUnitId !== null) {
      const target = ctx.unitsById.get(p.targetUnitId);
      if (!target || !target.alive) {
        projectiles.splice(i, 1);
        continue;
      }
      const dx = target.x - p.x;
      const dz = target.z - p.z;
      const len = Math.hypot(dx, dz) || 1;
      p.dirX = dx / len;
      p.dirZ = dz / len;
    }
    const stepDist = p.speed * dt;
    p.x += p.dirX * stepDist;
    p.z += p.dirZ * stepDist;
    p.y = ctx.map.getHeightAt(p.x, p.z) + (p.heightLayer === 'air' ? 1.5 : 0.9);
    p.traveled += stepDist;

    if (p.heightLayer === 'ground' && !ctx.map.isWalkable(p.x, p.z)) {
      ctx.pendingEvents.push({
        kind: 'projectileHit',
        tick: ctx.tickCount,
        projectileId: p.id,
        abilityId: p.abilityId,
        targetId: null,
        hitWall: true,
        x: p.x,
        y: p.y,
        z: p.z,
      });
      projectiles.splice(i, 1);
      continue;
    }

    let hitTarget: SimUnit | null = null;
    for (let j = 0; j < ctx.units.length; j++) {
      const u = ctx.units[j];
      if (!u || !u.alive || u.team === p.team) continue;
      if (p.targetUnitId !== null && u.id !== p.targetUnitId) continue;
      const hitR = u.radius + p.radius;
      if (distToSegmentSq(u.x, u.z, p.prevX, p.prevZ, p.x, p.z) <= hitR * hitR) {
        hitTarget = u;
        break;
      }
    }
    if (hitTarget) {
      const src = p.sourceId > 0 ? (ctx.unitsById.get(p.sourceId) ?? null) : null;
      const res = resolveDamage(
        {
          sourceUnitId: p.sourceId,
          targetUnitId: hitTarget.id,
          abilityOrItemId: p.abilityId,
          damageType: p.damageType,
          rawAmount: p.damage,
          sourceFlags: {
            isAutoAttack: p.isAutoAttack,
            isDot: false,
            isDerivedAugment: false,
            bonusVsShieldMultiplier: p.bonusVsShieldMultiplier,
          },
        },
        src,
        hitTarget,
        ctx.rng,
        ctx.pendingEvents,
        {
          tick: ctx.tickCount,
          onPostDamageHook: (ev, hpDealt) =>
            handlePostDamageEffects(ctx, ev, hpDealt, src, hitTarget),
        },
      );
      if (!res.missed && hitTarget.alive && p.onHitModifier) {
        ctx.applyModifierToUnit(hitTarget.id, p.onHitModifier, p.sourceId);
      }
      if (res.killed) ctx.handleUnitKilled(src, hitTarget);
      ctx.pendingEvents.push({
        kind: 'projectileHit',
        tick: ctx.tickCount,
        projectileId: p.id,
        abilityId: p.abilityId,
        targetId: hitTarget.id,
        hitWall: false,
        x: hitTarget.x,
        y: hitTarget.y + 1.0,
        z: hitTarget.z,
      });
      projectiles.splice(i, 1);
      continue;
    }
    if (p.traveled >= p.maxRange) projectiles.splice(i, 1);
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
        if (Math.hypot(u.x - aoe.x, u.z - aoe.z) <= aoe.radius + u.radius) {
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
        if (Math.hypot(u.x - z.x, u.z - z.z) > z.radius + u.radius) continue;
        if (u.team !== z.team && z.damagePerTick > 0) {
          const res = resolveDamage(
            {
              sourceUnitId: z.sourceId,
              targetUnitId: u.id,
              abilityOrItemId: z.abilityId,
              damageType: z.damageType,
              rawAmount: z.damagePerTick,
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
