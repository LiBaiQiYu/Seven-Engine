import { clamp } from '@ure/math';
import { BLACK_HOLE_CAPTURE_DEBUFF } from '../data/combat-defs';
import { type AbilityExecContext, handlePostDamageEffects } from './ability-executor';
import { resolveDamage } from './combat-resolver';
import type { CompiledMap } from './map-compiler';
import type { SimPeriodicPulse, SimUnit, SimVisionZone, SimVortex } from './sim-types';

/**
 * Pure headless steppers for gravitational vortices (Black Hole), periodic target pulses (Malefice),
 * temporary flying vision zones (reveal flares/scanners), and Dota 2 day/night vision scaling.
 * Layer 2: zero DOM, zero renderer imports, deterministic 30Hz integration.
 */

export const HERO_DAY_VISION_RADIUS = 20.0;
export const HERO_NIGHT_VISION_RADIUS = 11.5;
export const MINION_DAY_VISION_RADIUS = 11.5;
export const MINION_NIGHT_VISION_RADIUS = 9.0;
export const SUMMON_DAY_VISION_RADIUS = 12.5;
export const SUMMON_NIGHT_VISION_RADIUS = 9.5;
export const VISION_CYCLE_DURATION_SEC = 600;

export type VisionDayNightMode = 'auto' | 'day' | 'dusk' | 'night';

export interface VisionRadiiSample {
  readonly heroRadius: number;
  readonly minionRadius: number;
  readonly summonRadius: number;
  readonly nightFactor: number;
  readonly isNight: boolean;
}

/**
 * Synchronized with `Stage2DayNightController` (600s full cycle):
 * Day 0..270s -> Dusk blend 270..330s -> Night 330..570s -> Dawn blend 570..600s.
 * Sandbox (`matchLoop === false`) remains locked at crisp daytime vision radii.
 */
export function computeVisionRadii(
  simTimeSec: number,
  matchLoop: boolean,
  modeOverride: VisionDayNightMode = 'auto',
): VisionRadiiSample {
  let nightFactor = 0;
  if (modeOverride === 'day') {
    nightFactor = 0;
  } else if (modeOverride === 'dusk') {
    nightFactor = 0.55;
  } else if (modeOverride === 'night') {
    nightFactor = 1.0;
  } else if (matchLoop) {
    const cyc = ((simTimeSec % VISION_CYCLE_DURATION_SEC) + VISION_CYCLE_DURATION_SEC) % VISION_CYCLE_DURATION_SEC;
    if (cyc >= 270 && cyc < 330) {
      nightFactor = (cyc - 270) / 60;
    } else if (cyc >= 330 && cyc < 570) {
      nightFactor = 1;
    } else if (cyc >= 570) {
      nightFactor = 1 - (cyc - 570) / 30;
    }
  }
  return {
    heroRadius: HERO_DAY_VISION_RADIUS + (HERO_NIGHT_VISION_RADIUS - HERO_DAY_VISION_RADIUS) * nightFactor,
    minionRadius:
      MINION_DAY_VISION_RADIUS + (MINION_NIGHT_VISION_RADIUS - MINION_DAY_VISION_RADIUS) * nightFactor,
    summonRadius:
      SUMMON_DAY_VISION_RADIUS + (SUMMON_NIGHT_VISION_RADIUS - SUMMON_DAY_VISION_RADIUS) * nightFactor,
    nightFactor,
    isNight: nightFactor >= 0.5,
  };
}

export function computeUnitVisionRadius(
  unit: Pick<SimUnit, 'isHero' | 'isSummon' | 'archetype'>,
  radii: VisionRadiiSample,
): number {
  if (unit.isHero) {
    const dayR = unit.archetype.dayVisionRadius ?? HERO_DAY_VISION_RADIUS;
    const nightR = unit.archetype.nightVisionRadius ?? HERO_NIGHT_VISION_RADIUS;
    return dayR + (nightR - dayR) * radii.nightFactor;
  }
  return unit.isSummon ? radii.summonRadius : radii.minionRadius;
}

function tryMoveUnitWalkable(map: CompiledMap, u: SimUnit, dx: number, dz: number): boolean {
  if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) return false;
  const nx = u.x + dx;
  const nz = u.z + dz;
  if (map.isWalkable(nx, nz)) {
    u.x = nx;
    u.z = nz;
    u.y = map.getHeightAt(nx, nz);
    return true;
  }
  if (map.isWalkable(nx, u.z)) {
    u.x = nx;
    u.y = map.getHeightAt(nx, u.z);
    return true;
  }
  if (map.isWalkable(u.x, nz)) {
    u.z = nz;
    u.y = map.getHeightAt(u.x, nz);
    return true;
  }
  return false;
}

export function isCasterChannelBroken(caster: SimUnit | undefined, vortexId: number): boolean {
  if (!caster || !caster.alive) return true;
  if (!caster.channelState || caster.channelState.vortexId !== vortexId) return true;
  if (
    caster.dashState !== null ||
    caster.knockbackState !== null ||
    caster.modifiers.hasFlag('stun') ||
    caster.modifiers.hasFlag('airborne') ||
    caster.modifiers.hasFlag('silence') ||
    caster.modifiers.hasFlag('stasis')
  ) {
    return true;
  }
  return false;
}

/**
 * Two-zone gravitational vortex adapted from `elevation-arena/src/black-hole-ability.ts`:
 * - Outer pull (`controlRadius < dist < outerPullRadius`): smooth inverse-distance pull + orbital swirl
 * - Inner capture (`dist <= controlRadius`): full channel-aura suppression + tight orbital spin
 * All displacements strictly respect `map.isWalkable` so cliff-edge casts never trap units in void.
 */
export function tickVorticesStep(
  ctx: AbilityExecContext,
  vortices: SimVortex[],
  dt: number,
): void {
  for (let i = vortices.length - 1; i >= 0; i--) {
    const v = vortices[i];
    if (!v) continue;

    if (v.channeled) {
      const caster = ctx.unitsById.get(v.sourceId);
      if (isCasterChannelBroken(caster, v.id)) {
        if (caster && caster.channelState?.vortexId === v.id) {
          caster.channelState = null;
        }
        ctx.pendingEvents.push({
          kind: 'vortexCollapse',
          tick: ctx.tickCount,
          vortexId: v.id,
          sourceId: v.sourceId,
          interrupted: true,
          x: v.x,
          y: v.y,
          z: v.z,
        });
        vortices.splice(i, 1);
        ctx.markVisionDirty();
        continue;
      }
    }

    const fadeOut = clamp(v.remainingSec / 0.35, 0, 1);
    const outerR = Math.max(v.controlRadius + 0.1, v.outerPullRadius);

    for (let j = 0; j < ctx.units.length; j++) {
      const u = ctx.units[j];
      if (!u || !u.alive || u.team === v.team) continue;
      if (u.modifiers.hasFlag('invulnerable') || u.modifiers.hasFlag('stasis')) continue;

      const dx = v.x - u.x;
      const dz = v.z - u.z;
      const dist = Math.hypot(dx, dz);
      if (dist >= outerR) {
        v.capturedUnitIds.delete(u.id);
        continue;
      }

      const dirX = dist > 1e-4 ? dx / dist : 1;
      const dirZ = dist > 1e-4 ? dz / dist : 0;
      const tangX = -dirZ;
      const tangZ = dirX;

      if (dist <= v.controlRadius) {
        if (!u.modifiers.hasFlag('unstoppable')) {
          ctx.clearUnitPath(u);
          u.castState = null;
          if (u.channelState) {
            ctx.cancelUnitChannel(u);
          }
          const newlyCaptured = !v.capturedUnitIds.has(u.id);
          u.modifiers.applyModifier(
            BLACK_HOLE_CAPTURE_DEBUFF,
            v.sourceId,
            0,
            ctx.simTimeSec,
          );
          if (newlyCaptured) {
            v.capturedUnitIds.add(u.id);
            ctx.pendingEvents.push({
              kind: 'ccApplied',
              tick: ctx.tickCount,
              sourceId: v.sourceId,
              targetId: u.id,
              modifierId: BLACK_HOLE_CAPTURE_DEBUFF.id,
              label: BLACK_HOLE_CAPTURE_DEBUFF.label,
              ccCategory: 'hard',
              durationSec: Math.min(0.6, v.remainingSec),
              drMultiplier: 1,
              x: u.x,
              y: u.y,
              z: u.z,
            });
          }
        }
        const radialSpeed = dist > 0.55 ? clamp((dist - 0.45) * 3.6, 0.9, 6.8) * fadeOut : 0;
        const swirlSpeed = 2.6 * fadeOut;
        const moved = tryMoveUnitWalkable(
          ctx.map,
          u,
          (dirX * radialSpeed + tangX * swirlSpeed) * dt,
          (dirZ * radialSpeed + tangZ * swirlSpeed) * dt,
        );
        if (moved && u.isHero) ctx.markVisionDirty();
      } else {
        v.capturedUnitIds.delete(u.id);
        if (u.modifiers.hasFlag('unstoppable')) continue;
        const norm = clamp(1 - (dist - v.controlRadius) / (outerR - v.controlRadius), 0, 1);
        const invFalloff = (norm * norm * 4.8 + norm * 0.75) * fadeOut;
        const swirl = norm * norm * 1.15 * fadeOut;
        const moved = tryMoveUnitWalkable(
          ctx.map,
          u,
          (dirX * invFalloff + tangX * swirl) * dt,
          (dirZ * invFalloff + tangZ * swirl) * dt,
        );
        if (moved && u.isHero) ctx.markVisionDirty();
      }
    }

    v.tickTimer -= dt;
    if (v.tickTimer <= 0) {
      v.tickTimer += v.tickIntervalSec;
      const src = ctx.unitsById.get(v.sourceId) ?? null;
      for (let j = 0; j < ctx.units.length; j++) {
        const u = ctx.units[j];
        if (!u || !u.alive || u.team === v.team) continue;
        if (Math.hypot(u.x - v.x, u.z - v.z) > v.controlRadius + u.radius) continue;
        const res = resolveDamage(
          {
            sourceUnitId: v.sourceId,
            targetUnitId: u.id,
            abilityOrItemId: v.abilityId,
            damageType: v.damageType,
            rawAmount: v.damagePerTick,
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
        if (res.killed) ctx.handleUnitKilled(src, u);
      }
    }

    v.remainingSec -= dt;
    if (v.remainingSec <= 0) {
      const caster = ctx.unitsById.get(v.sourceId);
      if (caster && caster.channelState?.vortexId === v.id) {
        caster.channelState = null;
      }
      ctx.pendingEvents.push({
        kind: 'vortexCollapse',
        tick: ctx.tickCount,
        vortexId: v.id,
        sourceId: v.sourceId,
        interrupted: false,
        x: v.x,
        y: v.y,
        z: v.z,
      });
      vortices.splice(i, 1);
      ctx.markVisionDirty();
    }
  }
}

export function tickPeriodicPulsesStep(
  ctx: AbilityExecContext,
  pulses: SimPeriodicPulse[],
  dt: number,
): void {
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i];
    if (!p) continue;
    const target = ctx.unitsById.get(p.targetId);
    if (!target || !target.alive || !target.modifiers.hasModifier(p.debuffId)) {
      pulses.splice(i, 1);
      continue;
    }
    p.timerSec -= dt;
    if (p.timerSec <= 0) {
      const src = ctx.unitsById.get(p.sourceId) ?? null;
      const res = resolveDamage(
        {
          sourceUnitId: p.sourceId,
          targetUnitId: target.id,
          abilityOrItemId: p.abilityId,
          damageType: p.damageType,
          rawAmount: p.damagePerPulse,
          sourceFlags: { isAutoAttack: false, isDot: true, isDerivedAugment: false },
        },
        src,
        target,
        ctx.rng,
        ctx.pendingEvents,
        {
          tick: ctx.tickCount,
          onPostDamageHook: (ev, hpDealt) =>
            handlePostDamageEffects(ctx, ev, hpDealt, src, target),
        },
      );
      if (target.alive && p.pulseModifier) {
        ctx.applyModifierToUnit(target.id, p.pulseModifier, p.sourceId);
      }
      ctx.pendingEvents.push({
        kind: 'maleficePulse',
        tick: ctx.tickCount,
        sourceId: p.sourceId,
        targetId: target.id,
        pulseIndex: p.pulseIndex,
        x: target.x,
        y: target.y,
        z: target.z,
      });
      if (res.killed) {
        ctx.handleUnitKilled(src, target);
        pulses.splice(i, 1);
        continue;
      }
      p.pulseIndex++;
      p.remainingPulses--;
      if (p.remainingPulses <= 0) {
        pulses.splice(i, 1);
      } else {
        p.timerSec += p.intervalSec;
      }
    }
  }
}

export function tickVisionZonesStep(visionZones: SimVisionZone[], dt: number): boolean {
  let expired = false;
  for (let i = visionZones.length - 1; i >= 0; i--) {
    const vz = visionZones[i];
    if (!vz) continue;
    vz.remainingSec -= dt;
    if (vz.remainingSec <= 0) {
      visionZones.splice(i, 1);
      expired = true;
    }
  }
  return expired;
}
