import type {
  ForwardRenderer,
  InstancedBillboardBatch,
  RenderSubmissionItem,
  RibbonBatch,
  TextureHandle,
} from '@ure/renderer-core';
import type { CompiledMap } from '../sim/map-compiler';
import type { SimWorldSnapshot } from '../sim/sim-types';
import type { VolcanicVfxAnchor } from './env-assets/volcanic-lava-system';
import type { SevenWorldQualitySettings } from './quality-config';
import type { LandmarkLightAnchor } from './stage1-faction-landmarks';
import type { StructureCoreAnchor } from './stage2-structures';
import { HeroAbilityVfxLayer } from './vfx/hero-ability-vfx';
import { StructureCombatVfxLayer } from './vfx/structure-combat-vfx';
import { UnitStatusVfxLayer } from './vfx/unit-status-vfx';
import { VoidAbilityVfxLayer } from './vfx/void-ability-vfx';
import { VFX_FRAME, createVfxAtlasTextureDesc } from './vfx/vfx-atlas';
import { VfxDynamicLightPool } from './vfx/vfx-dynamic-lights';
import { VfxParticleBank } from './vfx/vfx-particle-bank';
import { VfxRibbonBank } from './vfx/vfx-ribbon-bank';

interface SlashRibbonSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
  tiltRoll: number;
  swingSign: number;
  elapsed: number;
  duration: number;
  width: number;
  r: number;
  g: number;
  b: number;
  arcSpan: number;
}

const MAX_SLASH_RIBBONS = 28;

/**
 * Zero-GC Stage 2 VFX Coordinator powered by P0 modular banks (`apps/seven-world/src/render/vfx/`):
 * - Multi-channel `VfxParticleBank` (`standard` 4x4 atlas, `spark`, `fire`, `smoke`, `ground`)
 * - Shared HDR `VfxRibbonBank` (arcane helixes, 21 Hz fractal lightning, projectile tails, slashes)
 * - Budgeted `VfxDynamicLightPool` (0 / 2 / 4 transient flash lights)
 * - P1 `StructureCombatVfxLayer` (tower beams, charge wisps, backdoor shields, damage & collapse)
 */
export class Stage2VfxLayer {
  private readonly atlasTex: TextureHandle;
  private readonly particles: VfxParticleBank;
  private readonly ribbons: VfxRibbonBank;
  private readonly lights: VfxDynamicLightPool;
  private readonly structureVfx: StructureCombatVfxLayer;
  private readonly heroVfx: HeroAbilityVfxLayer;
  private readonly statusVfx: UnitStatusVfxLayer;
  private readonly voidVfx: VoidAbilityVfxLayer | null;

  private readonly slashRibbons: SlashRibbonSlot[] = [];
  private readonly outBillboards: InstancedBillboardBatch[] = [];
  private readonly outRibbons: RibbonBatch[] = [];

  private rngState = 0x7f4a7c15;
  private lastEventTick = -1;
  private ambientAccum = 0;
  private slashRibbonParity = 0;
  private softFadeRibbon = 0.45;

  public constructor(
    renderer: ForwardRenderer,
    map?: CompiledMap,
    quality?: SevenWorldQualitySettings,
  ) {
    this.atlasTex = renderer.uploadTexture(createVfxAtlasTextureDesc('sw.vfx.atlas4x4'));
    this.particles = new VfxParticleBank(this.atlasTex, map);
    this.ribbons = new VfxRibbonBank();
    this.lights = new VfxDynamicLightPool(renderer.environment);
    this.structureVfx = new StructureCombatVfxLayer(renderer, map);
    this.heroVfx = new HeroAbilityVfxLayer(map?.blueprint.waterLevel ?? -1.35);
    this.statusVfx = new UnitStatusVfxLayer();
    this.voidVfx = map ? new VoidAbilityVfxLayer(renderer, map) : null;

    for (let i = 0; i < MAX_SLASH_RIBBONS; i++) {
      this.slashRibbons.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        radius: 1.5,
        tiltRoll: 0,
        swingSign: 1,
        elapsed: 0,
        duration: 0.16,
        width: 0.2,
        r: 1,
        g: 1,
        b: 1,
        arcSpan: Math.PI * 0.8,
      });
    }
    if (quality) this.applyQuality(quality);
  }

  public applyQuality(cfg: SevenWorldQualitySettings): void {
    this.particles.setQuality(cfg);
    this.lights.setBudget(cfg.vfxMaxDynamicLights, cfg.vfxCullHalfSpan);
    this.structureVfx.setQuality(cfg.vfxTrailPoints, cfg.vfxDistortionSlots);
    this.voidVfx?.setDistortionBudget(cfg.vfxDistortionSlots);
    this.softFadeRibbon = cfg.vfxSoftParticles ? 0.45 : 0;
  }

  public getPrewarmItems(): RenderSubmissionItem[] {
    const items = this.structureVfx.getPrewarmItems();
    if (this.voidVfx) {
      items.push(...this.voidVfx.getPrewarmItems());
    }
    return items;
  }

  public getPrewarmBatches(): {
    billboardBatches: readonly InstancedBillboardBatch[];
    ribbonBatches: readonly RibbonBatch[];
  } {
    return {
      billboardBatches: this.particles.getPrewarmBatches(),
      ribbonBatches: this.ribbons.getPrewarmBatches(),
    };
  }

  public updateAndCollect(
    snapshot: SimWorldSnapshot | null,
    simTimeSec: number,
    dt: number,
    nightFactor: number,
    coreAnchors: readonly StructureCoreAnchor[],
    shrineAnchors: readonly LandmarkLightAnchor[],
    fissureAnchors: readonly LandmarkLightAnchor[],
    waterfallAnchors: readonly {
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly kind?: 'spray' | 'mist' | undefined;
    }[] = [],
    volcanicAnchors: readonly VolcanicVfxAnchor[] = [],
    camTargetX?: number,
    outSubmissions?: RenderSubmissionItem[],
  ): {
    readonly billboardBatches: readonly InstancedBillboardBatch[];
    readonly ribbonBatches: readonly RibbonBatch[];
  } {
    this.outBillboards.length = 0;
    this.outRibbons.length = 0;
    this.particles.beginFrame();
    this.ribbons.beginFrame();
    const boost = 1 + nightFactor * 0.72;
    const cullSpan = this.particles.getCullHalfSpan();

    // 1. Ambient world emitters (crystal shrines, waterfalls, fissures, volcanic lava, rune, void)
    this.ambientAccum += dt;
    const emitStep = 0.085;
    if (this.ambientAccum >= emitStep) {
      this.ambientAccum -= emitStep;
      for (let i = 0; i < shrineAnchors.length; i++) {
        const sh = shrineAnchors[i];
        if (!sh || this.rand() > 0.55) continue;
        if (camTargetX !== undefined && Math.abs(sh.x - camTargetX) > cullSpan) continue;
        this.particles.spawn({
          x: sh.x + (this.rand() - 0.5) * 1.4,
          y: sh.y + 0.3,
          z: sh.z + (this.rand() - 0.5) * 1.4,
          vx: (this.rand() - 0.5) * 0.35,
          vy: 0.45 + this.rand() * 0.5,
          vz: (this.rand() - 0.5) * 0.35,
          drag: 0.4,
          duration: 1.2 + this.rand() * 0.7,
          size0: 0.34,
          size1: 0.08,
          r: 0.42 * boost,
          g: 1.65 * boost,
          b: 2.3 * boost,
          a: 0.85,
          rot: this.rand() * 3.14,
          rotSpeed: 0.6,
          frame: this.rand() > 0.45 ? VFX_FRAME.GLOW : VFX_FRAME.STAR_FLARE,
        });
      }
      for (let i = 0; i < waterfallAnchors.length; i++) {
        const wa = waterfallAnchors[i];
        if (!wa) continue;
        if (camTargetX !== undefined && Math.abs(wa.x - camTargetX) > cullSpan) continue;
        const wfShade = 0.78 - nightFactor * 0.25;
        const dirZ = wa.z < 0 ? -1 : 1;
        if (wa.kind === 'spray') {
          if (this.rand() > 0.72) continue;
          this.particles.spawn({
            x: wa.x + (this.rand() - 0.5) * 1.8,
            y: wa.y + (this.rand() - 0.5) * 0.2,
            z: wa.z + (this.rand() - 0.5) * 0.8,
            vx: (this.rand() - 0.5) * 0.9,
            vy: 0.95 + this.rand() * 0.85,
            vz: dirZ * (0.45 + this.rand() * 0.65),
            drag: 0.25,
            gravity: -4.2,
            duration: 0.48 + this.rand() * 0.34,
            size0: 0.24,
            size1: 0.06,
            r: 0.66 * wfShade,
            g: 0.78 * wfShade,
            b: 0.86 * wfShade,
            a: 0.55,
            rot: this.rand() * 6.28,
            frame: VFX_FRAME.SPARK_DROP,
          });
        } else {
          if (this.rand() > 0.42) continue;
          this.particles.spawn({
            x: wa.x + (this.rand() - 0.5) * 2.8,
            y: wa.y + (this.rand() - 0.5) * 0.5,
            z: wa.z + (this.rand() - 0.5) * 1.2,
            vx: (this.rand() - 0.5) * 0.5,
            vy: 0.25 + this.rand() * 0.42,
            vz: dirZ * (0.24 + this.rand() * 0.4),
            drag: 0.35,
            gravity: -0.04,
            duration: 1.6 + this.rand() * 0.9,
            size0: 1.8,
            size1: 4.4,
            r: 0.62 * wfShade,
            g: 0.74 * wfShade,
            b: 0.82 * wfShade,
            a: 0.2,
            rot: this.rand() * 6.28,
            rotSpeed: (this.rand() - 0.5) * 0.45,
            frame: VFX_FRAME.GLOW,
          });
        }
      }
      for (let i = 0; i < fissureAnchors.length; i++) {
        const fi = fissureAnchors[i];
        if (!fi || this.rand() > 0.65) continue;
        if (camTargetX !== undefined && Math.abs(fi.x - camTargetX) > cullSpan) continue;
        this.particles.spawn({
          x: fi.x + (this.rand() - 0.5) * 2.4,
          y: fi.y - 0.35,
          z: fi.z + (this.rand() - 0.5) * 1.5,
          vx: (this.rand() - 0.5) * 0.4,
          vy: 0.7 + this.rand() * 0.75,
          vz: (this.rand() - 0.5) * 0.4,
          drag: 0.2,
          duration: 0.85 + this.rand() * 0.55,
          size0: 0.28,
          size1: 0.05,
          r: 2.5 * boost,
          g: 0.62 * boost,
          b: 0.16,
          a: 0.9,
          frame: VFX_FRAME.SPARK_DROP,
        });
      }
      for (let i = 0; i < volcanicAnchors.length; i++) {
        const va = volcanicAnchors[i];
        if (!va) continue;
        if (camTargetX !== undefined && Math.abs(va.x - camTargetX) > cullSpan + 18) continue;
        if (va.kind === 'ember') {
          if (this.rand() > 0.34) continue;
          this.particles.spawn({
            x: va.x + (this.rand() - 0.5) * 1.8,
            y: va.y,
            z: va.z + (this.rand() - 0.5) * 1.8,
            vx: (this.rand() - 0.5) * 0.5,
            vy: 1.4 + this.rand() * 1.2,
            vz: (this.rand() - 0.5) * 0.5,
            drag: 0.18,
            gravity: -0.06,
            duration: 1.1 + this.rand() * 0.7,
            size0: 0.32,
            size1: 0.06,
            r: 2.3 * boost,
            g: 0.78 * boost,
            b: 0.18,
            a: 0.85,
            frame: VFX_FRAME.SPARK_DROP,
          });
        } else if (va.kind === 'smoke') {
          if (this.rand() > 0.22) continue;
          this.particles.spawn({
            channel: 'smoke',
            x: va.x + (this.rand() - 0.5) * 2.4,
            y: va.y,
            z: va.z + (this.rand() - 0.5) * 2.4,
            vx: (this.rand() - 0.5) * 0.45,
            vy: 0.65 + this.rand() * 0.5,
            vz: (this.rand() - 0.5) * 0.45,
            drag: 0.22,
            gravity: -0.02,
            duration: 2.1 + this.rand() * 0.9,
            size0: 2.2,
            size1: 5.2,
            r: 0.22,
            g: 0.16,
            b: 0.14,
            a: 0.24,
            rot: this.rand() * 6.28,
            rotSpeed: (this.rand() - 0.5) * 0.3,
          });
        } else if (this.rand() <= 0.28) {
          this.particles.spawn({
            x: va.x + (this.rand() - 0.5) * 1.6,
            y: va.y,
            z: va.z + (this.rand() - 0.5) * 1.6,
            vx: (this.rand() - 0.5) * 0.35,
            vy: 0.9 + this.rand() * 0.7,
            vz: (this.rand() - 0.5) * 0.35,
            drag: 0.3,
            duration: 0.8 + this.rand() * 0.5,
            size0: 0.95,
            size1: 2.1,
            r: 0.85 * boost,
            g: 0.28 * boost,
            b: 0.08,
            a: 0.18,
            rot: this.rand() * 6.28,
            rotSpeed: 0.4,
            frame: VFX_FRAME.GLOW,
          });
        }
      }
      if (snapshot) {
        for (let i = 0; i < snapshot.structures.length; i++) {
          const st = snapshot.structures[i];
          const c = coreAnchors[i];
          if (!st || !c || !st.alive || st.def.kind === 'outer' || st.def.kind === 'tier2')
            continue;
          if (this.rand() > 0.55) continue;
          if (camTargetX !== undefined && Math.abs(c.x - camTargetX) > cullSpan) continue;
          const isBlue = c.team === 'blue';
          const isNexus = c.kind === 'nexus';
          const rad = isNexus ? 2.4 : 1.4;
          this.particles.spawn({
            x: c.x + (this.rand() - 0.5) * rad,
            y: c.y + (this.rand() - 0.5) * 0.9,
            z: c.z + (this.rand() - 0.5) * rad,
            vx: (this.rand() - 0.5) * 0.4,
            vy: 0.55 + this.rand() * 0.6,
            vz: (this.rand() - 0.5) * 0.4,
            drag: 0.25,
            duration: 0.9 + this.rand() * 0.6,
            size0: isNexus ? 0.42 : 0.3,
            size1: 0.08,
            r: (isBlue ? 0.4 : 2.3) * boost,
            g: (isBlue ? 1.55 : 0.52) * boost,
            b: (isBlue ? 2.35 : 0.22) * boost,
            a: 0.85,
            rot: this.rand() * 3.14,
            rotSpeed: 1.2,
            frame: isBlue ? VFX_FRAME.STAR_FLARE : VFX_FRAME.SPARK_DROP,
          });
        }
        for (let ri = 0; ri < snapshot.runes.length; ri++) {
          const rs = snapshot.runes[ri];
          if (!rs || rs.state !== 'active') continue;
          if (camTargetX !== undefined && Math.abs(rs.x - camTargetX) > cullSpan) continue;
          const rr = (((rs.colorHex >> 16) & 255) / 255) * 1.65 * boost;
          const rg = (((rs.colorHex >> 8) & 255) / 255) * 1.65 * boost;
          const rb = ((rs.colorHex & 255) / 255) * 1.65 * boost;
          this.particles.spawn({
            x: rs.x + (this.rand() - 0.5) * 0.75,
            y: -0.65 + this.rand() * 0.35,
            z: rs.z + (this.rand() - 0.5) * 0.75,
            vx: (this.rand() - 0.5) * 0.36,
            vy: 0.72 + this.rand() * 0.78,
            vz: (this.rand() - 0.5) * 0.36,
            drag: 0.5,
            duration: 0.85 + this.rand() * 0.45,
            size0: 0.24,
            size1: 0.05,
            r: rr,
            g: rg,
            b: rb,
            a: 0.78,
            rot: this.rand() * 6.28,
            rotSpeed: 1.4,
            frame: this.rand() > 0.4 ? VFX_FRAME.GLOW : VFX_FRAME.STAR_FLARE,
          });
        }
        // Midnight Pulse void zones are emitted by HeroAbilityVfxLayer with rune rings & wisps.
      }
    }

    // 2. Melee slash HDR ribbon & spark events (once per sim tick); other hero/ability events
    // are handled by HeroAbilityVfxLayer below to avoid duplicate bursts.
    if (snapshot && snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
      this.lastEventTick = snapshot.tick;
      for (let i = 0; i < snapshot.combatEvents.length; i++) {
        const ev = snapshot.combatEvents[i];
        if (!ev) continue;
        if (ev.kind === 'meleeSlash') {
          this.spawnMeleeSlashVfx(ev);
        } else if (ev.kind === 'runeCaptured') {
          const hex = ev.colorHex ?? 0xfbbf24;
          const rr = (((hex >> 16) & 255) / 255) * 2.1 * boost;
          const rg = (((hex >> 8) & 255) / 255) * 2.1 * boost;
          const rb = ((hex & 255) / 255) * 2.1 * boost;
          this.particles.spawnGroundRing(ev.x, -0.72, ev.z, 0.5, 3.2, 0.38, rr, rg, rb);
          for (let k = 0; k < 10; k++) {
            const ang = (k / 10) * Math.PI * 2;
            this.particles.spawn({
              channel: 'spark',
              x: ev.x,
              y: -0.25,
              z: ev.z,
              vx: Math.cos(ang) * 3.8,
              vy: 2.2 + this.rand() * 1.8,
              vz: Math.sin(ang) * 3.8,
              drag: 1.8,
              gravity: 5.5,
              duration: 0.45,
              size0: 0.3,
              size1: 0.05,
              r: rr,
              g: rg,
              b: rb,
              a: 0.96,
              alwaysSpawn: true,
            });
          }
        }
      }
    }

    // 2b. P3 Hero Ability & River-Coupled VFX + P4 Unit Status VFX (zero extra Draw Calls)
    this.heroVfx.updateAndEmit(
      snapshot,
      dt,
      simTimeSec,
      nightFactor,
      camTargetX,
      this.particles,
      this.ribbons,
      this.lights,
    );
    this.statusVfx.updateAndEmit(snapshot, dt, simTimeSec, nightFactor, camTargetX, this.particles);
    this.voidVfx?.updateAndAppend(
      outSubmissions,
      snapshot,
      dt,
      simTimeSec,
      nightFactor,
      camTargetX,
      this.particles,
      this.ribbons,
      this.lights,
    );

    // 3. P1 Structure combat & destruction VFX (beams, charge, trails, backdoor shields, debris)
    if (outSubmissions) {
      this.structureVfx.updateAndAppend(
        outSubmissions,
        snapshot,
        dt,
        simTimeSec,
        nightFactor,
        coreAnchors,
        camTargetX,
        this.particles,
        this.ribbons,
        this.lights,
      );
    }

    // 4. Curved melee slash HDR ribbons
    for (let i = 0; i < MAX_SLASH_RIBBONS; i++) {
      const sr = this.slashRibbons[i];
      if (!sr || !sr.active) continue;
      sr.elapsed += dt;
      if (sr.elapsed >= sr.duration) {
        sr.active = false;
        continue;
      }
      this.ribbons.emitSlashArc(
        sr.x,
        sr.y,
        sr.z,
        sr.yaw,
        sr.radius,
        sr.tiltRoll,
        sr.swingSign,
        sr.elapsed,
        sr.duration,
        sr.width,
        sr.r,
        sr.g,
        sr.b,
        sr.arcSpan,
      );
    }

    // 5. Update transient lights and pack multi-channel GPU batches
    this.lights.update(dt, camTargetX);
    this.particles.stepAndPack(dt, simTimeSec, camTargetX, this.outBillboards);
    this.ribbons.finalize(simTimeSec, this.softFadeRibbon, this.outRibbons);
    return { billboardBatches: this.outBillboards, ribbonBatches: this.outRibbons };
  }

  private spawnMeleeSlashVfx(ev: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly yaw: number;
    readonly radius: number;
    readonly team: 'blue' | 'red';
    readonly style?:
      'vanguard' | 'bruiser' | 'assassin' | 'minion' | 'super' | 'ability' | undefined;
    readonly targetX?: number | undefined;
    readonly targetY?: number | undefined;
    readonly targetZ?: number | undefined;
  }): void {
    const style = ev.style ?? 'minion';
    this.slashRibbonParity++;
    const sign = this.slashRibbonParity % 2 === 0 ? 1 : -1;

    let r = 0.85;
    let g = 1.45;
    let b = 2.15;
    let width = 0.17;
    let duration = 0.15;
    let arcSpan = Math.PI * 0.72;
    let tiltRoll = 0.24 * sign;

    if (style === 'vanguard') {
      r = 0.35;
      g = 1.35;
      b = 2.35;
      width = 0.3;
      duration = 0.2;
      arcSpan = Math.PI * 0.84;
      tiltRoll = 0.34 * sign;
    } else if (style === 'bruiser') {
      r = 2.45;
      g = 0.85;
      b = 0.18;
      width = 0.34;
      duration = 0.21;
      arcSpan = Math.PI * 0.88;
      tiltRoll = 0.22 * sign;
    } else if (style === 'assassin') {
      r = 2.35;
      g = 0.32;
      b = 1.25;
      width = 0.22;
      duration = 0.16;
      arcSpan = Math.PI * 0.8;
      this.allocSlashRibbon(
        ev.x,
        ev.y + 0.08,
        ev.z,
        ev.yaw,
        ev.radius * 0.92,
        0.48,
        1,
        duration,
        width,
        r,
        g,
        b,
        arcSpan,
      );
      this.allocSlashRibbon(
        ev.x,
        ev.y - 0.04,
        ev.z,
        ev.yaw,
        ev.radius * 0.92,
        -0.48,
        -1,
        duration,
        width,
        r,
        g,
        b,
        arcSpan,
      );
    } else if (style === 'super') {
      r = 2.45;
      g = 1.85;
      b = 0.45;
      width = 0.24;
      duration = 0.18;
      arcSpan = Math.PI * 0.82;
      tiltRoll = 0.26 * sign;
    } else if (style === 'ability') {
      r = ev.team === 'blue' ? 0.55 : 2.85;
      g = ev.team === 'blue' ? 2.0 : 0.72;
      b = ev.team === 'blue' ? 2.85 : 0.35;
      width = 0.38;
      duration = 0.24;
      arcSpan = Math.PI * 0.92;
      tiltRoll = 0.2 * sign;
    } else if (ev.team === 'red') {
      r = 2.05;
      g = 0.72;
      b = 0.68;
    }

    if (style !== 'assassin') {
      this.allocSlashRibbon(
        ev.x,
        ev.y,
        ev.z,
        ev.yaw,
        ev.radius * 0.92,
        tiltRoll,
        sign,
        duration,
        width,
        r,
        g,
        b,
        arcSpan,
      );
    }

    const hitX = ev.targetX ?? ev.x + Math.sin(ev.yaw) * (ev.radius * 0.78);
    const hitY = ev.targetY ?? ev.y;
    const hitZ = ev.targetZ ?? ev.z + Math.cos(ev.yaw) * (ev.radius * 0.78);
    const isMinion = style === 'minion';
    this.particles.spawn({
      x: hitX,
      y: hitY,
      z: hitZ,
      duration: isMinion ? 0.1 : 0.13,
      size0: isMinion ? 0.72 : style === 'ability' ? 1.65 : 1.32,
      size1: isMinion ? 0.18 : 0.32,
      r: r * 1.15,
      g: g * 1.15,
      b: b * 1.15,
      a: 0.95,
      rot: this.rand() * Math.PI,
      rotSpeed: sign * 3.5,
      frame: VFX_FRAME.STAR_FLARE,
      alwaysSpawn: true,
    });

    const sparkCount = isMinion ? 2 + (this.slashRibbonParity % 2) : style === 'ability' ? 8 : 6;
    const tanX = Math.cos(ev.yaw) * sign;
    const tanZ = -Math.sin(ev.yaw) * sign;
    const fwdX = Math.sin(ev.yaw);
    const fwdZ = Math.cos(ev.yaw);
    for (let k = 0; k < sparkCount; k++) {
      const spread = (this.rand() - 0.5) * 3.4;
      const spd = (isMinion ? 2.4 : 4.1) + this.rand() * (isMinion ? 2.6 : 4.2);
      this.particles.spawn({
        channel: 'spark',
        x: hitX,
        y: hitY,
        z: hitZ,
        vx: tanX * spd + fwdX * (1.2 + spread * 0.5),
        vy: 1.2 + this.rand() * (isMinion ? 2.0 : 3.2),
        vz: tanZ * spd + fwdZ * (1.2 + spread * 0.5),
        drag: 2.2,
        gravity: 8.5,
        duration: isMinion ? 0.16 + this.rand() * 0.1 : 0.22 + this.rand() * 0.16,
        size0: isMinion ? 0.2 : 0.32,
        size1: 0.04,
        r: r * 1.2,
        g: g * 1.2,
        b: b * 1.2,
        a: 0.95,
      });
    }
    if (style === 'vanguard' || style === 'bruiser' || style === 'ability') {
      this.particles.spawnGroundRing(
        hitX,
        hitY - 0.65,
        hitZ,
        0.35,
        style === 'ability' ? 2.4 : 1.55,
        0.18,
        r,
        g,
        b,
      );
    }
  }

  private allocSlashRibbon(
    x: number,
    y: number,
    z: number,
    yaw: number,
    radius: number,
    tiltRoll: number,
    swingSign: number,
    duration: number,
    width: number,
    r: number,
    g: number,
    b: number,
    arcSpan: number,
  ): void {
    for (let i = 0; i < MAX_SLASH_RIBBONS; i++) {
      const sr = this.slashRibbons[i];
      if (!sr || sr.active) continue;
      sr.active = true;
      sr.x = x;
      sr.y = y;
      sr.z = z;
      sr.yaw = yaw;
      sr.radius = radius;
      sr.tiltRoll = tiltRoll;
      sr.swingSign = swingSign;
      sr.elapsed = 0;
      sr.duration = duration;
      sr.width = width;
      sr.r = r;
      sr.g = g;
      sr.b = b;
      sr.arcSpan = arcSpan;
      return;
    }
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
