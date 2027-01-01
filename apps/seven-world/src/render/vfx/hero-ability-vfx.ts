import type { CombatEvent } from '../../sim/combat-resolver';
import type { SimUnitSnapshot, SimWorldSnapshot } from '../../sim/sim-types';
import { VFX_FRAME } from './vfx-atlas';
import { HERO_VFX_PALETTES, type RgbColor, resolveAbilityVfxStyle } from './vfx-catalog';
import type { VfxDynamicLightPool } from './vfx-dynamic-lights';
import type { VfxParticleBank } from './vfx-particle-bank';
import type { VfxRibbonBank } from './vfx-ribbon-bank';

interface DashStreakSlot {
  active: boolean;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  elapsed: number;
  duration: number;
  width: number;
  r: number;
  g: number;
  b: number;
  isBlink: boolean;
  spiral: boolean;
}

interface TetherSlot {
  active: boolean;
  fx: number;
  fy: number;
  fz: number;
  tx: number;
  ty: number;
  tz: number;
  elapsed: number;
  duration: number;
}

const MAX_DASH_STREAKS = 12;
const MAX_TETHERS = 8;

export function isPointInRiverWater(x: number, y: number, z: number, waterLevel: number): boolean {
  return Math.abs(x) <= 20 && Math.abs(z) >= 5.5 && y <= waterLevel + 0.18;
}

export function emitRiverWaterSplash(
  particles: VfxParticleBank,
  x: number,
  waterLevel: number,
  z: number,
  scale = 1.0,
): void {
  const dropCount = Math.max(3, Math.round(7 * scale));
  for (let i = 0; i < dropCount; i++) {
    const ang = (i / dropCount) * Math.PI * 2 + (x * 0.7 + z * 0.3);
    const spd = (1.6 + ((i * 37) % 10) * 0.18) * scale;
    particles.spawn({
      channel: 'spark',
      x,
      y: waterLevel + 0.08,
      z,
      vx: Math.cos(ang) * spd,
      vy: (2.8 + ((i * 19) % 7) * 0.28) * scale,
      vz: Math.sin(ang) * spd,
      drag: 1.1,
      gravity: 10.5,
      duration: 0.36 + (i % 3) * 0.08,
      size0: 0.22 * Math.min(1.4, scale),
      size1: 0.05,
      r: 0.65,
      g: 1.42,
      b: 1.72,
      a: 0.78,
    });
  }
  particles.spawnGroundRing(
    x,
    waterLevel + 0.05,
    z,
    0.38 * scale,
    2.45 * scale,
    0.42,
    0.58,
    1.38,
    1.62,
    0.66,
    VFX_FRAME.SHOCK_RING,
  );
}

function resolveShieldColor(shieldId: string): RgbColor {
  if (shieldId.startsWith('shield_van_')) return { r: 0.58, g: 1.95, b: 2.6 };
  if (shieldId.startsWith('shield_bru_')) return { r: 2.35, g: 1.25, b: 0.32 };
  if (shieldId.startsWith('shield_con_')) return { r: 1.65, g: 0.68, b: 2.65 };
  if (shieldId.startsWith('shield_ass_')) return { r: 2.25, g: 0.42, b: 1.38 };
  if (shieldId.startsWith('shield_enc_')) return { r: 0.58, g: 2.22, b: 2.25 };
  if (shieldId.startsWith('shield_eni_')) return { r: 1.18, g: 0.48, b: 2.65 };
  return { r: 0.62, g: 2.05, b: 2.55 };
}

/**
 * Zero-GC P3 Hero Ability & River-Coupled VFX layer covering all 7 heroes / 35 abilities,
 * dash/blink warp streaks, fiery hook tethers, active zone visuals, vision beacons, and
 * cast windup / Enigma channel ribbons.
 */
export class HeroAbilityVfxLayer {
  private readonly dashStreaks: DashStreakSlot[] = [];
  private readonly tethers: TetherSlot[] = [];
  private readonly unitMap = new Map<number, SimUnitSnapshot>();
  private rngState = 0x2c1b3c6d;
  private zoneAccum = 0;
  private lastEventTick = -1;

  public constructor(private readonly waterLevel = -1.35) {
    for (let i = 0; i < MAX_DASH_STREAKS; i++) {
      this.dashStreaks.push({
        active: false,
        x0: 0,
        y0: 0,
        z0: 0,
        x1: 0,
        y1: 0,
        z1: 0,
        elapsed: 0,
        duration: 0.28,
        width: 0.26,
        r: 1,
        g: 1,
        b: 1,
        isBlink: false,
        spiral: false,
      });
    }
    for (let i = 0; i < MAX_TETHERS; i++) {
      this.tethers.push({
        active: false,
        fx: 0,
        fy: 1.1,
        fz: 0,
        tx: 0,
        ty: 1.1,
        tz: 0,
        elapsed: 0,
        duration: 0.34,
      });
    }
  }

  public updateAndEmit(
    snapshot: SimWorldSnapshot | null,
    dt: number,
    simTimeSec: number,
    nightFactor: number,
    camTargetX: number | undefined,
    particles: VfxParticleBank,
    ribbons: VfxRibbonBank,
    lights: VfxDynamicLightPool,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const cullSpan = particles.getCullHalfSpan();
    const boost = 1 + nightFactor * 0.48;

    this.unitMap.clear();
    if (snapshot) {
      for (let i = 0; i < snapshot.units.length; i++) {
        const u = snapshot.units[i];
        if (u) this.unitMap.set(u.id, u);
      }

      if (snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
        this.lastEventTick = snapshot.tick;
        for (let i = 0; i < snapshot.combatEvents.length; i++) {
          const ev = snapshot.combatEvents[i];
          if (!ev) continue;
          this.handleCombatEvent(ev, particles, lights, boost);
        }
      }

      // Continuous telegraphs, elemental zones, vision beacons, casts, knockbacks & wading
      this.zoneAccum += safeDt;
      const emitStep = this.zoneAccum >= 0.08;
      if (emitStep) this.zoneAccum -= 0.08;

      this.emitDelayedAoes(snapshot, simTimeSec, camTargetX, cullSpan, boost, emitStep, particles);
      this.emitZones(
        snapshot,
        simTimeSec,
        camTargetX,
        cullSpan,
        boost,
        emitStep,
        particles,
        ribbons,
      );
      this.emitVisionZones(snapshot, simTimeSec, camTargetX, cullSpan, boost, particles);
      this.emitCastAndMotion(
        snapshot,
        simTimeSec,
        camTargetX,
        cullSpan,
        boost,
        emitStep,
        particles,
        ribbons,
      );
    }

    // Active dash & blink warp ribbons
    for (let i = 0; i < MAX_DASH_STREAKS; i++) {
      const ds = this.dashStreaks[i];
      if (!ds || !ds.active) continue;
      ds.elapsed += safeDt;
      if (ds.elapsed >= ds.duration) {
        ds.active = false;
        continue;
      }
      const t = ds.elapsed / ds.duration;
      const fade = (1 - t) * (1 - t);
      ribbons.emitBeam(
        ds.x0,
        ds.y0,
        ds.z0,
        ds.x1,
        ds.y1,
        ds.z1,
        ds.width * (ds.isBlink ? 0.55 : 0.9) * fade,
        ds.width * 0.25 * fade,
        ds.r,
        ds.g,
        ds.b,
        fade * (ds.isBlink ? 0.92 : 0.72),
      );
      if (ds.spiral) {
        ribbons.emitSpiralHelix(
          ds.x0,
          ds.y0,
          ds.z0,
          ds.x1,
          ds.y1,
          ds.z1,
          0.42,
          2.2,
          simTimeSec * 9.0 + i,
          0.075 * fade,
          ds.r * 1.1,
          ds.g * 1.1,
          ds.b * 1.1,
          fade * 0.78,
          10,
        );
      }
    }

    // Upgraded fiery magma-steel hook tether ribbons (`bru_q_hook`)
    for (let i = 0; i < MAX_TETHERS; i++) {
      const th = this.tethers[i];
      if (!th || !th.active) continue;
      th.elapsed += safeDt;
      if (th.elapsed >= th.duration) {
        th.active = false;
        continue;
      }
      const fade = Math.max(0, 1 - th.elapsed / th.duration);
      ribbons.emitBeam(
        th.fx,
        th.fy,
        th.fz,
        th.tx,
        th.ty,
        th.tz,
        0.16 * fade,
        0.13 * fade,
        2.65,
        1.25,
        0.28,
        fade * 0.9,
      );
      ribbons.emitSpiralHelix(
        th.fx,
        th.fy,
        th.fz,
        th.tx,
        th.ty,
        th.tz,
        0.26,
        3.0,
        simTimeSec * 12 + i,
        0.055 * fade,
        2.85,
        1.95,
        0.55,
        fade * 0.8,
        10,
      );
      particles.pushFrameAdditive(
        th.tx,
        th.ty,
        th.tz,
        0.78 * fade + 0.2,
        2.8,
        1.45,
        0.38,
        fade * 0.92,
        simTimeSec * 8,
        VFX_FRAME.STAR_FLARE,
      );
    }
  }

  private handleCombatEvent(
    ev: CombatEvent,
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
    boost: number,
  ): void {
    if (ev.kind === 'damage' && ev.amount > 0) {
      const src = this.unitMap.get(ev.sourceId);
      const abStyle = resolveAbilityVfxStyle(ev.abilityId, src?.heroId);
      const isTrue = ev.damageType === 'true';
      const isHeavy = ev.amount >= 135;
      const isLight = ev.amount < 55;
      const col: RgbColor = isTrue
        ? { r: 2.65, g: 2.45, b: 2.55 }
        : abStyle
          ? abStyle.primary
          : ev.damageType === 'magical'
            ? { r: 1.82, g: 0.65, b: 2.65 }
            : { r: 2.45, g: 1.65, b: 0.42 };
      particles.spawnBurst(
        ev.x,
        ev.y + 1.0,
        ev.z,
        isHeavy ? 10 : isLight ? 2 : 5,
        col.r,
        col.g,
        col.b,
        isHeavy ? 1.45 : isLight ? 0.65 : 0.95,
        isTrue ? VFX_FRAME.STAR_FLARE : VFX_FRAME.SPARK_DROP,
        isHeavy || isTrue ? 'spark' : 'additive',
      );
      if (ev.absorbed > 0) {
        particles.spawnBurst(
          ev.x,
          ev.y + 1.08,
          ev.z,
          3,
          0.55,
          1.95,
          2.55,
          0.75,
          VFX_FRAME.HEX_SHIELD,
        );
      }
      if (isHeavy) {
        particles.spawnGroundRing(ev.x, ev.y + 0.16, ev.z, 0.45, 2.35, 0.26, col.r, col.g, col.b);
        lights.triggerFlash(
          ev.x,
          ev.y + 1.0,
          ev.z,
          col.r * 0.35,
          col.g * 0.35,
          col.b * 0.35,
          3.4,
          8,
          0.18,
          3,
        );
      }
      return;
    }

    if (ev.kind === 'miss') {
      particles.spawn({
        x: ev.x,
        y: ev.y + 1.25,
        z: ev.z,
        vy: 0.95,
        duration: 0.38,
        size0: 0.42,
        size1: 0.85,
        r: 0.92,
        g: 0.94,
        b: 0.98,
        a: 0.42,
        frame: VFX_FRAME.DUST_PUFF,
      });
      return;
    }

    if (ev.kind === 'heal') {
      particles.spawnBurst(
        ev.x,
        ev.y + 0.95,
        ev.z,
        6,
        0.48 * boost,
        2.25 * boost,
        1.48 * boost,
        0.75,
        VFX_FRAME.HEAL_FEATHER,
      );
      particles.spawnGroundRing(ev.x, ev.y + 0.14, ev.z, 0.35, 1.85, 0.32, 0.48, 2.25, 1.55);
      return;
    }

    if (ev.kind === 'shield') {
      const sc = resolveShieldColor(ev.shieldId);
      particles.spawnBurst(
        ev.x,
        ev.y + 1.05,
        ev.z,
        7,
        sc.r,
        sc.g,
        sc.b,
        0.85,
        VFX_FRAME.HEX_SHIELD,
      );
      particles.spawnGroundRing(
        ev.x,
        ev.y + 0.15,
        ev.z,
        0.4,
        2.05,
        0.34,
        sc.r,
        sc.g,
        sc.b,
        0.75,
        VFX_FRAME.ARCANE_RUNE,
      );
      return;
    }

    if (ev.kind === 'shieldBreak') {
      if (ev.shieldId === 'shield_eni_void') return;
      particles.spawnBurst(
        ev.x,
        ev.y + 1.1,
        ev.z,
        14,
        0.65,
        2.05,
        2.8,
        1.45,
        VFX_FRAME.CRYSTAL_SHARD,
      );
      particles.spawnGroundRing(ev.x, ev.y + 0.2, ev.z, 0.5, 2.8, 0.3, 0.6, 2.1, 2.9);
      return;
    }

    if (ev.kind === 'dispel' && ev.removedCount > 0) {
      const strong = ev.tier === 'strong';
      particles.spawnBurst(
        ev.x,
        ev.y + 1.1,
        ev.z,
        strong ? 14 : 8,
        strong ? 2.25 : 0.72,
        strong ? 2.12 : 2.15,
        strong ? 0.92 : 2.48,
        strong ? 1.25 : 0.9,
        strong ? VFX_FRAME.STAR_FLARE : VFX_FRAME.HEAL_FEATHER,
      );
      particles.spawnGroundRing(
        ev.x,
        ev.y + 0.16,
        ev.z,
        0.45,
        strong ? 3.2 : 2.2,
        0.38,
        0.85,
        2.25,
        2.35,
        0.82,
        VFX_FRAME.ARCANE_RUNE,
      );
      return;
    }

    if (ev.kind === 'projectileHit') {
      this.handleProjectileHit(ev, particles, lights);
      return;
    }

    if (ev.kind === 'aoeDetonate') {
      this.handleAoeDetonate(ev, particles, lights);
      return;
    }

    if (ev.kind === 'wallSlam') {
      particles.spawnBurst(
        ev.x,
        ev.y + 0.9,
        ev.z,
        16,
        2.65,
        1.25,
        0.28,
        1.55,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
      particles.spawnBurst(ev.x, ev.y + 0.7, ev.z, 6, 0.78, 0.7, 0.58, 0.9, VFX_FRAME.DUST_PUFF);
      particles.spawnGroundRing(ev.x, ev.y + 0.16, ev.z, 0.7, 3.8, 0.34, 2.55, 1.15, 0.28);
      lights.triggerFlash(ev.x, ev.y + 1.2, ev.z, 1.0, 0.45, 0.12, 5.2, 11, 0.26, 6);
      if (isPointInRiverWater(ev.x, ev.y, ev.z, this.waterLevel)) {
        emitRiverWaterSplash(particles, ev.x, this.waterLevel, ev.z, 1.15);
      }
      return;
    }

    if (ev.kind === 'dash' || ev.kind === 'blink') {
      this.handleDashOrBlink(ev, particles, lights);
      return;
    }

    if (ev.kind === 'pullTether') {
      const from = this.unitMap.get(ev.sourceId);
      const to = ev.targetId !== null ? this.unitMap.get(ev.targetId) : undefined;
      this.allocTether(
        ev.fromX,
        (from?.y ?? 0) + 1.12,
        ev.fromZ,
        ev.toX,
        (to?.y ?? 0) + 1.12,
        ev.toZ,
      );
      particles.spawnBurst(
        ev.toX,
        (to?.y ?? 0) + 1.05,
        ev.toZ,
        6,
        2.65,
        1.12,
        0.28,
        1.0,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
      return;
    }

    if (ev.kind === 'levelUp') {
      particles.spawn({
        x: ev.x,
        y: ev.y + 2.4,
        z: ev.z,
        duration: 0.65,
        size0: 1.65,
        size1: 3.4,
        r: 2.35,
        g: 1.98,
        b: 0.58,
        a: 0.92,
        frame: VFX_FRAME.BEAM_FLARE,
        alwaysSpawn: true,
      });
      particles.spawnBurst(
        ev.x,
        ev.y + 1.2,
        ev.z,
        14,
        2.55,
        2.05,
        0.65,
        1.25,
        VFX_FRAME.STAR_FLARE,
      );
      particles.spawnGroundRing(
        ev.x,
        ev.y + 0.16,
        ev.z,
        0.5,
        3.2,
        0.5,
        2.45,
        2.05,
        0.65,
        0.85,
        VFX_FRAME.ARCANE_RUNE,
      );
      return;
    }

    if (ev.kind === 'respawn') {
      particles.spawn({
        x: ev.x,
        y: ev.y + 2.0,
        z: ev.z,
        duration: 0.55,
        size0: 1.5,
        size1: 2.8,
        r: 0.58,
        g: 2.15,
        b: 2.55,
        a: 0.85,
        frame: VFX_FRAME.BEAM_FLARE,
        alwaysSpawn: true,
      });
      particles.spawnGroundRing(
        ev.x,
        ev.y + 0.16,
        ev.z,
        0.6,
        2.9,
        0.44,
        0.58,
        2.15,
        2.55,
        0.78,
        VFX_FRAME.ARCANE_RUNE,
      );
      return;
    }

    if (ev.kind === 'runeCaptured') {
      particles.spawnBurst(ev.x, ev.y + 1.0, ev.z, 22, 0.45, 2.6, 1.95, 1.5, VFX_FRAME.STAR_FLARE);
      particles.spawnGroundRing(ev.x, ev.y + 0.18, ev.z, 0.6, 5.2, 0.42, 0.5, 2.6, 2.0);
      return;
    }

    if (ev.kind === 'death') {
      particles.spawnBurst(
        ev.x,
        ev.y + 1.1,
        ev.z,
        18,
        2.65,
        0.72,
        0.42,
        1.5,
        VFX_FRAME.STAR_FLARE,
        'spark',
      );
      particles.spawnGroundRing(ev.x, ev.y + 0.18, ev.z, 0.4, 2.9, 0.32, 2.65, 0.85, 0.45);
      return;
    }

    if (ev.kind === 'ccApplied' && ev.ccCategory === 'hard') {
      const isStunOrKb = ev.modifierId.includes('stun') || ev.modifierId === 'cc_knockback';
      const cr = isStunOrKb ? 2.55 : 1.85;
      const cg = isStunOrKb ? 1.82 : 0.72;
      const cb = isStunOrKb ? 0.42 : 2.65;
      particles.spawnGroundRing(ev.x, ev.y + 0.2, ev.z, 0.45, 2.15, 0.26, cr, cg, cb);
      particles.spawnBurst(ev.x, ev.y + 0.95, ev.z, 5, cr, cg, cb, 0.9, VFX_FRAME.STAR_FLARE);
      return;
    }

    if (ev.kind === 'maleficePulse') {
      // Handled with spiral tether, shackles & implosion burst in VoidAbilityVfxLayer.
      return;
    }

    if (ev.kind === 'vortexOpen') {
      particles.spawnBurst(ev.x, ev.y + 1.8, ev.z, 24, 1.25, 0.52, 2.85, 1.75, VFX_FRAME.VOID_WISP);
      particles.spawnGroundRing(
        ev.x,
        ev.y + 0.18,
        ev.z,
        0.8,
        ev.outerPullRadius,
        0.42,
        1.35,
        0.55,
        2.8,
        0.85,
        VFX_FRAME.ARCANE_RUNE,
      );
      lights.triggerFlash(ev.x, ev.y + 2.0, ev.z, 0.55, 0.25, 1.0, 8.5, 16, 0.45, 8);
      return;
    }

    if (ev.kind === 'vortexCollapse') {
      particles.spawnBurst(ev.x, ev.y + 1.8, ev.z, 28, 1.95, 0.85, 2.95, 1.9, VFX_FRAME.STAR_FLARE);
      particles.spawnGroundRing(ev.x, ev.y + 0.18, ev.z, 0.7, 7.2, 0.48, 2.1, 0.9, 2.95);
      lights.triggerFlash(ev.x, ev.y + 2.0, ev.z, 0.78, 0.38, 1.0, 11.0, 19, 0.5, 9);
      return;
    }

    if (ev.kind === 'summonSpawn') {
      // Handled with dark-matter rift conduits & split double-helix in VoidAbilityVfxLayer.
      return;
    }
  }

  private handleProjectileHit(
    ev: Extract<CombatEvent, { readonly kind: 'projectileHit' }>,
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
  ): void {
    if (ev.hitWall) {
      particles.spawnBurst(ev.x, ev.y, ev.z, 5, 0.76, 0.72, 0.66, 0.8, VFX_FRAME.DUST_PUFF);
      particles.spawnBurst(
        ev.x,
        ev.y,
        ev.z,
        4,
        2.15,
        1.65,
        0.85,
        1.1,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
      return;
    }

    const id = ev.abilityId;
    if (id === 'van_q_wave') {
      particles.spawnBurst(ev.x, ev.y, ev.z, 8, 0.78, 0.74, 0.62, 1.0, VFX_FRAME.DUST_PUFF);
      particles.spawnBurst(ev.x, ev.y, ev.z, 7, 0.55, 1.75, 2.6, 1.2, VFX_FRAME.CRYSTAL_SHARD);
    } else if (id === 'con_q_orb') {
      particles.spawnBurst(
        ev.x,
        ev.y,
        ev.z,
        9,
        1.85,
        0.58,
        2.8,
        1.25,
        VFX_FRAME.CRYSTAL_SHARD,
        'spark',
      );
    } else if (id === 'mar_q_pierce') {
      particles.spawn({
        x: ev.x,
        y: ev.y,
        z: ev.z,
        duration: 0.2,
        size0: 1.45,
        size1: 0.25,
        r: 0.45,
        g: 2.55,
        b: 1.52,
        a: 0.95,
        frame: VFX_FRAME.STAR_FLARE,
        alwaysSpawn: true,
      });
      particles.spawnBurst(
        ev.x,
        ev.y,
        ev.z,
        8,
        0.48,
        2.45,
        1.48,
        1.3,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
      lights.triggerFlash(ev.x, ev.y, ev.z, 0.2, 1.0, 0.62, 4.2, 9, 0.16, 4);
    } else if (id === 'ass_q_shuriken') {
      particles.spawn({
        x: ev.x,
        y: ev.y,
        z: ev.z,
        duration: 0.18,
        size0: 1.35,
        size1: 0.28,
        r: 2.75,
        g: 0.34,
        b: 1.02,
        a: 0.95,
        rot: this.rand() * Math.PI,
        frame: VFX_FRAME.BLADE_GLARE,
        alwaysSpawn: true,
      });
      particles.spawnBurst(
        ev.x,
        ev.y,
        ev.z,
        6,
        2.35,
        0.24,
        0.65,
        1.1,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
    } else if (id === 'enc_q_lumen') {
      particles.spawnBurst(ev.x, ev.y, ev.z, 8, 0.72, 2.25, 2.65, 1.0, VFX_FRAME.HEAL_FEATHER);
      particles.spawn({
        x: ev.x,
        y: ev.y,
        z: ev.z,
        duration: 0.2,
        size0: 1.25,
        size1: 0.3,
        r: 2.25,
        g: 2.02,
        b: 0.92,
        a: 0.9,
        frame: VFX_FRAME.STAR_FLARE,
        alwaysSpawn: true,
      });
    } else {
      particles.spawnBurst(
        ev.x,
        ev.y,
        ev.z,
        6,
        1.6,
        2.1,
        2.6,
        1.0,
        VFX_FRAME.CRYSTAL_SHARD,
        'spark',
      );
    }

    if (isPointInRiverWater(ev.x, ev.y, ev.z, this.waterLevel)) {
      emitRiverWaterSplash(particles, ev.x, this.waterLevel, ev.z, 0.9);
    }
  }

  private handleAoeDetonate(
    ev: Extract<CombatEvent, { readonly kind: 'aoeDetonate' }>,
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
  ): void {
    const style = resolveAbilityVfxStyle(ev.abilityId);
    const pr = style?.primary ?? { r: 1.95, g: 0.75, b: 2.8 };
    const sr = style?.secondary ?? { r: 2.1, g: 0.82, b: 2.9 };

    if (ev.abilityId === 'van_e_quake') {
      particles.spawn({
        x: ev.x,
        y: ev.y + 1.8,
        z: ev.z,
        duration: 0.42,
        size0: ev.radius * 0.9,
        size1: ev.radius * 1.4,
        r: pr.r,
        g: pr.g,
        b: pr.b,
        a: 0.92,
        frame: VFX_FRAME.BEAM_FLARE,
        alwaysSpawn: true,
      });
      particles.spawnBurst(ev.x, ev.y + 0.6, ev.z, 12, 0.78, 0.72, 0.56, 1.3, VFX_FRAME.DUST_PUFF);
      particles.spawnBurst(
        ev.x,
        ev.y + 0.8,
        ev.z,
        12,
        pr.r,
        pr.g,
        pr.b,
        1.5,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
    } else if (ev.abilityId === 'bru_r_cleave') {
      particles.spawnBurst(
        ev.x,
        ev.y + 0.8,
        ev.z,
        14,
        2.75,
        0.85,
        0.16,
        1.65,
        VFX_FRAME.FLAME_TONGUE,
        'fire',
      );
      particles.spawnBurst(
        ev.x,
        ev.y + 0.5,
        ev.z,
        8,
        2.55,
        0.62,
        0.16,
        1.15,
        VFX_FRAME.MOLTEN_SPLAT,
      );
      particles.spawnBurst(
        ev.x,
        ev.y + 1.1,
        ev.z,
        6,
        0.24,
        0.18,
        0.18,
        0.85,
        VFX_FRAME.SMOKE_PUFF,
        'smoke',
      );
      particles.spawnBurst(
        ev.x,
        ev.y + 0.8,
        ev.z,
        14,
        2.65,
        1.25,
        0.24,
        1.9,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
    } else if (ev.abilityId === 'con_w_snare') {
      particles.spawnBurst(
        ev.x,
        ev.y + 0.7,
        ev.z,
        16,
        pr.r,
        pr.g,
        pr.b,
        1.25,
        VFX_FRAME.CRYSTAL_SHARD,
      );
    } else if (ev.abilityId === 'con_r_pulse') {
      particles.spawnBurst(
        ev.x,
        ev.y + 1.0,
        ev.z,
        20,
        pr.r,
        pr.g,
        pr.b,
        1.75,
        VFX_FRAME.CRYSTAL_SHARD,
      );
      particles.spawn({
        x: ev.x,
        y: ev.y + 1.4,
        z: ev.z,
        duration: 0.35,
        size0: 1.8,
        size1: ev.radius * 2.1,
        r: sr.r,
        g: sr.g,
        b: sr.b,
        a: 0.75,
        frame: VFX_FRAME.STAR_FLARE,
        alwaysSpawn: true,
      });
    } else if (ev.abilityId === 'mar_w_flare') {
      particles.spawnBurst(
        ev.x,
        ev.y + 1.2,
        ev.z,
        16,
        pr.r,
        pr.g,
        pr.b,
        1.65,
        VFX_FRAME.STAR_FLARE,
      );
    } else if (ev.abilityId === 'ass_w_step') {
      particles.spawnBurst(
        ev.x,
        ev.y + 0.8,
        ev.z,
        7,
        0.28,
        0.16,
        0.34,
        0.85,
        VFX_FRAME.SMOKE_PUFF,
        'smoke',
      );
      particles.spawn({
        x: ev.x,
        y: ev.y + 0.9,
        z: ev.z,
        duration: 0.2,
        size0: 2.1,
        size1: 0.6,
        r: pr.r,
        g: pr.g,
        b: pr.b,
        a: 0.95,
        rot: 0.78,
        frame: VFX_FRAME.BLADE_GLARE,
        alwaysSpawn: true,
      });
    } else if (ev.abilityId === 'ass_r_execute') {
      particles.spawn({
        x: ev.x,
        y: ev.y + 1.1,
        z: ev.z,
        duration: 0.28,
        size0: 3.8,
        size1: 1.2,
        r: pr.r,
        g: pr.g,
        b: pr.b,
        a: 0.98,
        rot: Math.PI * 0.25,
        frame: VFX_FRAME.BLADE_GLARE,
        alwaysSpawn: true,
      });
      particles.spawn({
        x: ev.x,
        y: ev.y + 1.1,
        z: ev.z,
        duration: 0.28,
        size0: 3.8,
        size1: 1.2,
        r: sr.r,
        g: sr.g,
        b: sr.b,
        a: 0.96,
        rot: -Math.PI * 0.25,
        frame: VFX_FRAME.BLADE_GLARE,
        alwaysSpawn: true,
      });
      particles.spawnBurst(
        ev.x,
        ev.y + 1.0,
        ev.z,
        18,
        pr.r,
        pr.g,
        pr.b,
        2.0,
        VFX_FRAME.SPARK_DROP,
        'spark',
      );
    } else {
      particles.spawnBurst(ev.x, ev.y + 0.7, ev.z, 18, pr.r, pr.g, pr.b, 1.6, VFX_FRAME.STAR_FLARE);
    }

    particles.spawnGroundRing(
      ev.x,
      ev.y + 0.16,
      ev.z,
      0.8,
      ev.radius * 1.45,
      0.38,
      pr.r,
      pr.g,
      pr.b,
      0.86,
      style?.ringFrame ?? VFX_FRAME.SHOCK_RING,
    );
    if ((style?.flashIntensity ?? 5.2) > 0) {
      lights.triggerFlash(
        ev.x,
        ev.y + 1.4,
        ev.z,
        Math.min(1, pr.r * 0.4),
        Math.min(1, pr.g * 0.4),
        Math.min(1, pr.b * 0.4),
        style?.flashIntensity ?? 5.2,
        style?.flashRange ?? 12,
        0.28,
        5,
      );
    }
    if (isPointInRiverWater(ev.x, ev.y, ev.z, this.waterLevel)) {
      emitRiverWaterSplash(particles, ev.x, this.waterLevel, ev.z, 1.35);
    }
  }

  private handleDashOrBlink(
    ev: Extract<CombatEvent, { readonly kind: 'dash' | 'blink' }>,
    particles: VfxParticleBank,
    lights: VfxDynamicLightPool,
  ): void {
    const unit = this.unitMap.get(ev.unitId);
    if (ev.kind === 'blink' && ev.abilityId === 'eni_d_void_shift') return;
    if (ev.kind === 'dash' && unit?.heroId === 'hero_enigma') return;
    const pal = unit?.heroId ? HERO_VFX_PALETTES[unit.heroId] : undefined;
    const isBlink = ev.kind === 'blink';
    const baseY = (unit?.y ?? 0) + 0.9;
    const c = pal?.primary ?? { r: 0.95, g: 1.45, b: 2.45 };

    // Departure burst
    if (pal?.dashKind === 'shadow') {
      particles.spawnBurst(
        ev.fromX,
        baseY,
        ev.fromZ,
        7,
        0.26,
        0.14,
        0.34,
        0.95,
        VFX_FRAME.SMOKE_PUFF,
        'smoke',
      );
    } else if (pal?.dashKind === 'void') {
      particles.spawnBurst(ev.fromX, baseY, ev.fromZ, 10, c.r, c.g, c.b, 1.15, VFX_FRAME.VOID_WISP);
    } else if (pal?.dashKind === 'arcane') {
      particles.spawnGroundRing(
        ev.fromX,
        baseY - 0.72,
        ev.fromZ,
        0.3,
        1.9,
        0.32,
        c.r,
        c.g,
        c.b,
        0.8,
        VFX_FRAME.ARCANE_RUNE,
      );
    } else {
      particles.spawnBurst(
        ev.fromX,
        baseY - 0.4,
        ev.fromZ,
        6,
        0.78,
        0.72,
        0.62,
        0.9,
        VFX_FRAME.DUST_PUFF,
      );
    }

    // Streak ribbon connecting departure -> arrival
    const spiral = isBlink || unit?.heroId === 'hero_vanguard' || unit?.heroId === 'hero_assassin';
    this.allocDashStreak(
      ev.fromX,
      baseY,
      ev.fromZ,
      ev.toX,
      baseY,
      ev.toZ,
      isBlink ? 0.34 : 0.24,
      isBlink ? 0.3 : 0.26,
      c.r,
      c.g,
      c.b,
      isBlink,
      spiral,
    );

    // Arrival flare
    particles.spawn({
      x: ev.toX,
      y: baseY,
      z: ev.toZ,
      duration: 0.22,
      size0: isBlink ? 1.55 : 1.05,
      size1: 0.25,
      r: c.r,
      g: c.g,
      b: c.b,
      a: 0.9,
      frame: isBlink ? VFX_FRAME.ARCANE_RUNE : VFX_FRAME.STAR_FLARE,
      alwaysSpawn: true,
    });
    if (isBlink) {
      lights.triggerFlash(
        ev.toX,
        baseY,
        ev.toZ,
        Math.min(1, c.r * 0.4),
        Math.min(1, c.g * 0.4),
        Math.min(1, c.b * 0.4),
        3.2,
        8,
        0.18,
        3,
      );
    }
    if (isPointInRiverWater(ev.toX, unit?.y ?? this.waterLevel, ev.toZ, this.waterLevel)) {
      emitRiverWaterSplash(particles, ev.toX, this.waterLevel, ev.toZ, 1.05);
    }
  }

  private emitDelayedAoes(
    snapshot: SimWorldSnapshot,
    simTimeSec: number,
    camTargetX: number | undefined,
    cullSpan: number,
    boost: number,
    emitStep: boolean,
    particles: VfxParticleBank,
  ): void {
    for (let i = 0; i < snapshot.delayedAoes.length; i++) {
      const a = snapshot.delayedAoes[i];
      if (!a) continue;
      if (camTargetX !== undefined && Math.abs(a.x - camTargetX) > cullSpan) continue;
      const progress = Math.max(0.05, Math.min(1, 1 - a.remainingSec / Math.max(0.01, a.delaySec)));
      const style = resolveAbilityVfxStyle(a.abilityId);
      const col = style?.primary ?? { r: 1.95, g: 0.72, b: 2.65 };
      particles.pushFrameGround(
        a.x,
        a.y + 0.14,
        a.z,
        a.radius * (0.65 + progress * 0.45),
        col.r * boost * 0.65,
        col.g * boost * 0.65,
        col.b * boost * 0.65,
        0.22 + progress * 0.32,
        simTimeSec * (1.2 + progress * 2.2) + a.id,
        style?.ringFrame ?? VFX_FRAME.ARCANE_RUNE,
      );
      if (emitStep && this.rand() < 0.45 + progress * 0.45) {
        const ang = this.rand() * Math.PI * 2;
        const rr = Math.sqrt(this.rand()) * a.radius * 0.85;
        particles.spawn({
          x: a.x + Math.cos(ang) * rr,
          y: a.y + 0.15,
          z: a.z + Math.sin(ang) * rr,
          vy: 0.8 + progress * 1.4,
          duration: 0.38,
          size0: 0.24,
          size1: 0.06,
          r: col.r,
          g: col.g,
          b: col.b,
          a: 0.8,
          frame: style?.burstFrame ?? VFX_FRAME.SPARK_DROP,
        });
      }
    }
  }

  private emitZones(
    snapshot: SimWorldSnapshot,
    simTimeSec: number,
    camTargetX: number | undefined,
    cullSpan: number,
    boost: number,
    emitStep: boolean,
    particles: VfxParticleBank,
    ribbons: VfxRibbonBank,
  ): void {
    for (let i = 0; i < snapshot.zones.length; i++) {
      const z = snapshot.zones[i];
      if (!z) continue;
      if (camTargetX !== undefined && Math.abs(z.x - camTargetX) > cullSpan) continue;
      const id = z.abilityId;

      if (id === 'bru_w_maelstrom') {
        ribbons.emitSlashArc(
          z.x,
          z.y + 0.9,
          z.z,
          simTimeSec * 7.2 + z.id,
          z.radius * 0.78,
          0.14,
          1,
          0.08,
          0.22,
          0.28,
          2.45,
          0.82,
          0.18,
          Math.PI * 0.82,
        );
        ribbons.emitSlashArc(
          z.x,
          z.y + 0.9,
          z.z,
          simTimeSec * 7.2 + Math.PI + z.id,
          z.radius * 0.78,
          -0.14,
          -1,
          0.08,
          0.22,
          0.24,
          2.25,
          0.42,
          0.14,
          Math.PI * 0.72,
        );
        if (emitStep) {
          const ang = this.rand() * Math.PI * 2;
          const rr = z.radius * (0.45 + this.rand() * 0.5);
          particles.spawn({
            channel: 'spark',
            x: z.x + Math.cos(ang) * rr,
            y: z.y + 0.35,
            z: z.z + Math.sin(ang) * rr,
            vx: -Math.sin(ang) * 3.2,
            vy: 1.4,
            vz: Math.cos(ang) * 3.2,
            duration: 0.28,
            size0: 0.24,
            size1: 0.04,
            r: 2.55,
            g: 1.05,
            b: 0.2,
            a: 0.88,
          });
        }
      } else if (id === 'con_e_frost') {
        particles.pushFrameGround(
          z.x,
          z.y + 0.14,
          z.z,
          z.radius * 1.15,
          0.42 * boost,
          1.62 * boost,
          2.35 * boost,
          0.26,
          simTimeSec * 0.65 + z.id,
          VFX_FRAME.FROST_STAR,
        );
        if (emitStep) {
          const ang = this.rand() * Math.PI * 2;
          const rr = Math.sqrt(this.rand()) * z.radius * 0.92;
          particles.spawn({
            x: z.x + Math.cos(ang) * rr,
            y: z.y + 0.28 + this.rand() * 0.6,
            z: z.z + Math.sin(ang) * rr,
            vx: Math.cos(ang + 1.5) * 0.8,
            vy: 0.45 + this.rand() * 0.4,
            vz: Math.sin(ang + 1.5) * 0.8,
            duration: 0.68,
            size0: 0.36,
            size1: 0.12,
            r: 0.52 * boost,
            g: 1.95 * boost,
            b: 2.58 * boost,
            a: 0.78,
            rot: this.rand() * 6.28,
            rotSpeed: 1.5,
            frame: VFX_FRAME.FROST_STAR,
          });
          if (this.rand() < 0.45) {
            particles.spawn({
              channel: 'smoke',
              x: z.x + Math.cos(ang) * rr * 0.8,
              y: z.y + 0.3,
              z: z.z + Math.sin(ang) * rr * 0.8,
              vy: 0.3,
              duration: 1.1,
              size0: 1.4,
              size1: 2.6,
              r: 0.55,
              g: 0.75,
              b: 0.92,
              a: 0.18,
            });
          }
        }
      } else if (id === 'mar_r_volley') {
        if (emitStep) {
          for (let k = 0; k < 2; k++) {
            const ang = this.rand() * Math.PI * 2;
            const rr = Math.sqrt(this.rand()) * z.radius * 0.92;
            const tx = z.x + Math.cos(ang) * rr;
            const tz = z.z + Math.sin(ang) * rr;
            particles.spawn({
              channel: 'spark',
              x: tx - 0.9,
              y: z.y + 6.5,
              z: tz - 0.4,
              vx: 3.6,
              vy: -24.0,
              vz: 1.6,
              duration: 0.28,
              size0: 0.26,
              size1: 0.12,
              r: 0.55,
              g: 2.45,
              b: 1.42,
              a: 0.92,
            });
            particles.spawnGroundRing(tx, z.y + 0.14, tz, 0.18, 0.82, 0.2, 0.55, 2.35, 1.42, 0.55);
          }
        }
      } else if (id === 'ass_e_smoke') {
        if (emitStep) {
          const ang = this.rand() * Math.PI * 2;
          const rr = Math.sqrt(this.rand()) * z.radius * 0.85;
          particles.spawn({
            channel: 'smoke',
            x: z.x + Math.cos(ang) * rr,
            y: z.y + 0.6 + this.rand() * 0.7,
            z: z.z + Math.sin(ang) * rr,
            vx: (this.rand() - 0.5) * 0.5,
            vy: 0.5 + this.rand() * 0.35,
            vz: (this.rand() - 0.5) * 0.5,
            duration: 1.15,
            size0: 1.8,
            size1: 3.2,
            r: 0.18,
            g: 0.12,
            b: 0.24,
            a: 0.36,
            rot: this.rand() * 6.28,
            rotSpeed: 0.6,
          });
          if (this.rand() < 0.65) {
            particles.spawn({
              x: z.x + Math.cos(ang) * rr,
              y: z.y + 0.85,
              z: z.z + Math.sin(ang) * rr,
              duration: 0.22,
              size0: 1.1,
              size1: 0.2,
              r: 2.45,
              g: 0.32,
              b: 1.15,
              a: 0.85,
              rot: this.rand() * Math.PI,
              frame: VFX_FRAME.BLADE_GLARE,
            });
          }
        }
      } else if (id === 'enc_r_sanctuary') {
        particles.pushFrameGround(
          z.x,
          z.y + 0.15,
          z.z,
          z.radius * 1.15,
          0.58 * boost,
          2.18 * boost,
          1.92 * boost,
          0.32,
          simTimeSec * 0.55 + z.id,
          VFX_FRAME.ARCANE_RUNE,
        );
        particles.pushFrameAdditive(
          z.x,
          z.y + 2.2,
          z.z,
          1.45,
          0.72 * boost,
          2.25 * boost,
          2.05 * boost,
          0.28,
          0,
          VFX_FRAME.BEAM_FLARE,
        );
        if (emitStep) {
          const ang = this.rand() * Math.PI * 2;
          const rr = Math.sqrt(this.rand()) * z.radius * 0.9;
          particles.spawn({
            x: z.x + Math.cos(ang) * rr,
            y: z.y + 0.25,
            z: z.z + Math.sin(ang) * rr,
            vy: 1.1 + this.rand() * 0.7,
            duration: 0.85,
            size0: 0.34,
            size1: 0.08,
            r: 0.65 * boost,
            g: 2.3 * boost,
            b: 1.9 * boost,
            a: 0.85,
            frame: this.rand() > 0.4 ? VFX_FRAME.HEAL_FEATHER : VFX_FRAME.STAR_FLARE,
          });
        }
      } else if (z.visualStyle === 'void' || id === 'eni_e_pulse') {
        // Rendered with dual-layer polar nebula discs, pulse rings & pillars in VoidAbilityVfxLayer.
      }
    }
  }

  private emitVisionZones(
    snapshot: SimWorldSnapshot,
    simTimeSec: number,
    camTargetX: number | undefined,
    cullSpan: number,
    boost: number,
    particles: VfxParticleBank,
  ): void {
    for (let i = 0; i < snapshot.visionZones.length; i++) {
      const vz = snapshot.visionZones[i];
      if (!vz) continue;
      if (camTargetX !== undefined && Math.abs(vz.x - camTargetX) > cullSpan) continue;
      const pulse = 0.85 + Math.sin(simTimeSec * 5.0 + vz.id) * 0.15;
      particles.pushFrameAdditive(
        vz.x,
        3.2,
        vz.z,
        0.95 * pulse,
        0.92 * boost,
        2.15 * boost,
        2.45 * boost,
        0.65,
        simTimeSec * 1.4,
        VFX_FRAME.STAR_FLARE,
      );
      particles.pushFrameAdditive(
        vz.x,
        1.6,
        vz.z,
        1.15,
        0.75 * boost,
        1.95 * boost,
        2.35 * boost,
        0.22,
        0,
        VFX_FRAME.BEAM_FLARE,
      );
    }
  }

  private emitCastAndMotion(
    snapshot: SimWorldSnapshot,
    simTimeSec: number,
    camTargetX: number | undefined,
    cullSpan: number,
    boost: number,
    emitStep: boolean,
    particles: VfxParticleBank,
    ribbons: VfxRibbonBank,
  ): void {
    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam) continue;
      if (camTargetX !== undefined && Math.abs(u.x - camTargetX) > cullSpan) continue;

      if (u.castPhase === 'windup' && u.castAbilityId) {
        const style = resolveAbilityVfxStyle(u.castAbilityId, u.heroId);
        const col = style?.primary ?? { r: 1.5, g: 1.9, b: 2.6 };
        particles.pushFrameAdditive(
          u.x + Math.sin(u.yaw) * 0.45,
          u.y + 1.25,
          u.z + Math.cos(u.yaw) * 0.45,
          0.38 + u.castProgress * 0.48,
          col.r * boost,
          col.g * boost,
          col.b * boost,
          0.55 + u.castProgress * 0.35,
          simTimeSec * 4.5 + u.id,
          style?.burstFrame ?? VFX_FRAME.STAR_FLARE,
        );
      }

      if (u.castPhase === 'channel' && u.castAbilityId === 'eni_r_blackhole') {
        for (let v = 0; v < snapshot.vortices.length; v++) {
          const vx = snapshot.vortices[v];
          if (!vx || vx.sourceId !== u.id) continue;
          ribbons.emitBeam(
            u.x,
            u.y + 1.4,
            u.z,
            vx.x,
            vx.y + 1.85,
            vx.z,
            0.12,
            0.22,
            1.45,
            0.52,
            2.85,
            0.78,
          );
          ribbons.emitSpiralHelix(
            u.x,
            u.y + 1.4,
            u.z,
            vx.x,
            vx.y + 1.85,
            vx.z,
            0.28,
            2.5,
            -simTimeSec * 8.0,
            0.055,
            2.15,
            0.92,
            2.95,
            0.68,
            12,
          );
        }
      }

      if (emitStep && u.behaviorState === 'knockback') {
        particles.spawn({
          x: u.x,
          y: u.y + 0.25,
          z: u.z,
          vy: 0.45,
          duration: 0.35,
          size0: 0.48,
          size1: 0.95,
          r: 0.78,
          g: 0.72,
          b: 0.62,
          a: 0.45,
          frame: VFX_FRAME.DUST_PUFF,
        });
      } else if (
        emitStep &&
        u.isHero &&
        isPointInRiverWater(u.x, u.y, u.z, this.waterLevel) &&
        Math.hypot(u.x - u.prevX, u.z - u.prevZ) > 0.08
      ) {
        particles.spawn({
          channel: 'spark',
          x: u.x + (this.rand() - 0.5) * 0.4,
          y: this.waterLevel + 0.06,
          z: u.z + (this.rand() - 0.5) * 0.4,
          vx: (this.rand() - 0.5) * 1.1,
          vy: 1.4 + this.rand() * 0.8,
          vz: (this.rand() - 0.5) * 1.1,
          gravity: 8.5,
          duration: 0.26,
          size0: 0.16,
          size1: 0.04,
          r: 0.62,
          g: 1.38,
          b: 1.65,
          a: 0.65,
        });
      }
    }
  }

  private allocDashStreak(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    duration: number,
    width: number,
    r: number,
    g: number,
    b: number,
    isBlink: boolean,
    spiral: boolean,
  ): void {
    const slot = this.dashStreaks.find((s) => !s.active) ?? this.dashStreaks[0];
    if (!slot) return;
    slot.active = true;
    slot.x0 = x0;
    slot.y0 = y0;
    slot.z0 = z0;
    slot.x1 = x1;
    slot.y1 = y1;
    slot.z1 = z1;
    slot.elapsed = 0;
    slot.duration = duration;
    slot.width = width;
    slot.r = r;
    slot.g = g;
    slot.b = b;
    slot.isBlink = isBlink;
    slot.spiral = spiral;
  }

  private allocTether(
    fx: number,
    fy: number,
    fz: number,
    tx: number,
    ty: number,
    tz: number,
  ): void {
    const slot = this.tethers.find((t) => !t.active) ?? this.tethers[0];
    if (!slot) return;
    slot.active = true;
    slot.fx = fx;
    slot.fy = fy;
    slot.fz = fz;
    slot.tx = tx;
    slot.ty = ty;
    slot.tz = tz;
    slot.elapsed = 0;
    slot.duration = 0.34;
  }

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0xffffffff;
  }
}
