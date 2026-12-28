import type { DamageType, ModifierDef } from '../data/combat-defs';
import type { TeamId } from '../data/game-mode';
import { type AbilityExecContext, handlePostDamageEffects } from './ability-executor';
import { resolveDamage } from './combat-resolver';
import { distToSegmentSq } from './sim-geometry';
import type { ProjectileVisualKind, SimProjectile, SimUnit } from './sim-types';

/**
 * Zero-GC pooled projectile scheduler supporting:
 * 1) Sub-stepped linear skillshots (wall-blocked ground layer vs elevated air layer)
 * 2) Homing unit auto-attacks & tower shots (safe dissipation on death/stasis)
 * 3) Ballistic building-targeted projectiles hitting near-surface structure anchors
 */

export interface SpawnProjectileRequest {
  readonly sourceId: number;
  readonly team: TeamId;
  readonly abilityId: string;
  readonly isAutoAttack: boolean;
  readonly projectileKind?: ProjectileVisualKind | undefined;
  readonly x: number;
  readonly z: number;
  readonly startY?: number | undefined;
  readonly dirX: number;
  readonly dirZ: number;
  readonly speed: number;
  readonly maxRange: number;
  readonly radius: number;
  readonly heightLayer: 'ground' | 'air';
  readonly damage: number;
  readonly damageType: DamageType;
  readonly onHitModifier?: ModifierDef | undefined;
  readonly bonusVsShieldMultiplier?: number | undefined;
  readonly targetUnitId?: number | null | undefined;
  readonly targetStructureId?: string | null | undefined;
  readonly endX?: number | undefined;
  readonly endY?: number | undefined;
  readonly endZ?: number | undefined;
  readonly arcHeight?: number | undefined;
}

export interface ProjectilePoolStats {
  readonly activeCount: number;
  readonly peakActiveCount: number;
  readonly poolCapacity: number;
  readonly spawnedTotal: number;
}

const INITIAL_POOL_SIZE = 160;

function createBlankProjectile(): SimProjectile {
  return {
    active: false,
    id: 0,
    sourceId: 0,
    team: 'blue',
    abilityId: '',
    isAutoAttack: false,
    projectileKind: 'skillshot',
    speed: 0,
    maxRange: 0,
    radius: 0.35,
    heightLayer: 'air',
    damage: 0,
    damageType: 'physical',
    onHitModifier: undefined,
    bonusVsShieldMultiplier: undefined,
    targetUnitId: null,
    targetStructureId: null,
    startX: 0,
    startY: 0,
    startZ: 0,
    endX: 0,
    endY: 0,
    endZ: 0,
    totalDist: 0,
    arcHeight: 0,
    x: 0,
    y: 0,
    z: 0,
    prevX: 0,
    prevZ: 0,
    dirX: 1,
    dirZ: 0,
    traveled: 0,
  };
}

export class ProjectileSystem {
  public readonly active: SimProjectile[] = [];
  private readonly pool: SimProjectile[] = [];
  private readonly freeIndices: number[] = [];
  private nextId = 1;
  private peakActiveCount = 0;
  private spawnedTotal = 0;

  public constructor() {
    for (let i = 0; i < INITIAL_POOL_SIZE; i++) {
      this.pool.push(createBlankProjectile());
      this.freeIndices.push(INITIAL_POOL_SIZE - 1 - i);
    }
  }

  public reset(): void {
    for (let i = 0; i < this.active.length; i++) {
      const p = this.active[i];
      if (!p) continue;
      p.active = false;
      const poolIdx = this.pool.indexOf(p);
      if (poolIdx >= 0) this.freeIndices.push(poolIdx);
    }
    this.active.length = 0;
    this.nextId = 1;
    this.peakActiveCount = 0;
    this.spawnedTotal = 0;
  }

  public getStats(): ProjectilePoolStats {
    return {
      activeCount: this.active.length,
      peakActiveCount: this.peakActiveCount,
      poolCapacity: this.pool.length,
      spawnedTotal: this.spawnedTotal,
    };
  }

  private acquireSlot(): SimProjectile {
    let idx = this.freeIndices.pop();
    if (idx === undefined) {
      idx = this.pool.length;
      this.pool.push(createBlankProjectile());
    }
    const slot = this.pool[idx] as SimProjectile;
    slot.active = true;
    return slot;
  }

  private releaseAt(activeIdx: number): void {
    const p = this.active[activeIdx];
    if (!p) return;
    p.active = false;
    p.onHitModifier = undefined;
    p.targetUnitId = null;
    p.targetStructureId = null;
    const poolIdx = this.pool.indexOf(p);
    if (poolIdx >= 0) this.freeIndices.push(poolIdx);
    const lastIdx = this.active.length - 1;
    if (activeIdx !== lastIdx) {
      this.active[activeIdx] = this.active[lastIdx] as SimProjectile;
    }
    this.active.pop();
  }

  public spawn(opts: SpawnProjectileRequest, groundY: number): SimProjectile {
    const p = this.acquireSlot();
    const len = Math.hypot(opts.dirX, opts.dirZ) || 1;
    const startY = opts.startY ?? groundY + (opts.heightLayer === 'air' ? 1.5 : 0.9);
    const targetStructId = opts.targetStructureId ?? null;
    const endX = opts.endX ?? opts.x + (opts.dirX / len) * opts.maxRange;
    const endY = opts.endY ?? startY;
    const endZ = opts.endZ ?? opts.z + (opts.dirZ / len) * opts.maxRange;
    const totalDist = Math.max(0.01, Math.hypot(endX - opts.x, endZ - opts.z));

    p.id = this.nextId++;
    p.sourceId = opts.sourceId;
    p.team = opts.team;
    p.abilityId = opts.abilityId;
    p.isAutoAttack = opts.isAutoAttack;
    p.projectileKind =
      opts.projectileKind ??
      (targetStructId
        ? 'structure-bolt'
        : opts.sourceId === 0
          ? 'tower-shot'
          : opts.isAutoAttack
            ? 'unit-auto'
            : 'skillshot');
    p.speed = opts.speed;
    p.maxRange = opts.maxRange;
    p.radius = opts.radius;
    p.heightLayer = opts.heightLayer;
    p.damage = opts.damage;
    p.damageType = opts.damageType;
    p.onHitModifier = opts.onHitModifier;
    p.bonusVsShieldMultiplier = opts.bonusVsShieldMultiplier;
    p.targetUnitId = opts.targetUnitId ?? null;
    p.targetStructureId = targetStructId;
    p.startX = opts.x;
    p.startY = startY;
    p.startZ = opts.z;
    p.endX = endX;
    p.endY = endY;
    p.endZ = endZ;
    p.totalDist = totalDist;
    p.arcHeight = opts.arcHeight ?? 0;
    p.x = opts.x;
    p.y = startY;
    p.z = opts.z;
    p.prevX = opts.x;
    p.prevZ = opts.z;
    p.dirX = opts.dirX / len;
    p.dirZ = opts.dirZ / len;
    p.traveled = 0;

    this.active.push(p);
    this.spawnedTotal++;
    if (this.active.length > this.peakActiveCount) {
      this.peakActiveCount = this.active.length;
    }
    return p;
  }

  public tick(
    ctx: AbilityExecContext,
    dt: number,
    onStructureImpact: (
      source: SimUnit | null,
      sourceId: number,
      structureId: string,
      damage: number,
      hitX: number,
      hitY: number,
      hitZ: number,
    ) => void,
  ): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      if (!p || !p.active) continue;
      p.prevX = p.x;
      p.prevZ = p.z;

      // 1. Building-targeted ballistic projectile
      if (p.targetStructureId !== null) {
        const st = ctx.structures.getState(p.targetStructureId);
        const stepDist = p.speed * dt;
        p.traveled += stepDist;
        const progress = Math.min(1, p.traveled / Math.max(0.01, p.totalDist));
        p.x = p.startX + (p.endX - p.startX) * progress;
        p.z = p.startZ + (p.endZ - p.startZ) * progress;
        p.y =
          p.startY + (p.endY - p.startY) * progress + 4 * p.arcHeight * progress * (1 - progress);

        if (progress >= 1) {
          ctx.pendingEvents.push({
            kind: 'projectileHit',
            tick: ctx.tickCount,
            projectileId: p.id,
            abilityId: p.abilityId,
            targetId: null,
            hitWall: false,
            x: p.endX,
            y: p.endY,
            z: p.endZ,
          });
          if (st && st.alive && st.vulnerable) {
            const src = p.sourceId > 0 ? (ctx.unitsById.get(p.sourceId) ?? null) : null;
            onStructureImpact(
              src,
              p.sourceId,
              p.targetStructureId,
              p.damage,
              p.endX,
              p.endY,
              p.endZ,
            );
          }
          this.releaseAt(i);
        }
        continue;
      }

      // 2. Homing unit attack / tower shot
      if (p.targetUnitId !== null) {
        const target = ctx.unitsById.get(p.targetUnitId);
        if (
          !target ||
          !target.alive ||
          target.modifiers.hasFlag('stasis') ||
          target.modifiers.hasFlag('untargetable')
        ) {
          ctx.pendingEvents.push({
            kind: 'projectileHit',
            tick: ctx.tickCount,
            projectileId: p.id,
            abilityId: p.abilityId,
            targetId: null,
            hitWall: false,
            x: p.x,
            y: p.y,
            z: p.z,
          });
          this.releaseAt(i);
          continue;
        }
        const dx = target.x - p.x;
        const dz = target.z - p.z;
        const distToTarget = Math.hypot(dx, dz) || 1e-4;
        p.dirX = dx / distToTarget;
        p.dirZ = dz / distToTarget;
        const stepDist = p.speed * dt;
        const moveDist = Math.min(stepDist, distToTarget);
        p.x += p.dirX * moveDist;
        p.z += p.dirZ * moveDist;
        p.traveled += moveDist;
        const ty = target.y + (target.isHero ? 1.05 : 0.78);
        const tArc = Math.min(1, p.traveled / Math.max(0.01, p.totalDist));
        p.y = p.startY + (ty - p.startY) * tArc + 4 * p.arcHeight * tArc * (1 - tArc);

        const hitR = target.radius + p.radius;
        if (
          distToSegmentSq(target.x, target.z, p.prevX, p.prevZ, p.x, p.z) <= hitR * hitR ||
          distToTarget <= stepDist + 0.15
        ) {
          this.resolveUnitHit(ctx, p, target);
          this.releaseAt(i);
        } else if (p.traveled >= p.maxRange) {
          this.releaseAt(i);
        }
        continue;
      }

      // 3. Linear skillshot with sub-stepped ground wall collision (prevents parapet tunneling).
      const stepDist = p.speed * dt;
      let hitWall = false;
      if (p.heightLayer === 'ground') {
        const subSteps = Math.max(1, Math.ceil(stepDist / 0.4));
        const subDist = stepDist / subSteps;
        for (let s = 0; s < subSteps; s++) {
          const nx = p.x + p.dirX * subDist;
          const nz = p.z + p.dirZ * subDist;
          if (!ctx.map.isWalkable(nx, nz)) {
            p.x = nx;
            p.z = nz;
            hitWall = true;
            break;
          }
          p.x = nx;
          p.z = nz;
          p.traveled += subDist;
        }
      } else {
        p.x += p.dirX * stepDist;
        p.z += p.dirZ * stepDist;
        p.traveled += stepDist;
      }
      p.y = ctx.map.getHeightAt(p.x, p.z) + (p.heightLayer === 'air' ? 1.5 : 0.9);

      if (hitWall) {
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
        this.releaseAt(i);
        continue;
      }

      let hitTarget: SimUnit | null = null;
      for (let j = 0; j < ctx.units.length; j++) {
        const u = ctx.units[j];
        if (!u || !u.alive || u.team === p.team) continue;
        const hitR = u.radius + p.radius;
        if (distToSegmentSq(u.x, u.z, p.prevX, p.prevZ, p.x, p.z) <= hitR * hitR) {
          hitTarget = u;
          break;
        }
      }
      if (hitTarget) {
        this.resolveUnitHit(ctx, p, hitTarget);
        this.releaseAt(i);
        continue;
      }
      if (p.traveled >= p.maxRange) {
        this.releaseAt(i);
      }
    }
  }

  private resolveUnitHit(ctx: AbilityExecContext, p: SimProjectile, hitTarget: SimUnit): void {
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
  }
}
