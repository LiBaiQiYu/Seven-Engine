import type { SimWorldSnapshot } from '../../sim/sim-types';
import { VFX_FRAME } from './vfx-atlas';
import type { VfxParticleBank } from './vfx-particle-bank';

/**
 * Zero-GC P4 Combat Status VFX layer rendering 9 readable status signatures directly through the
 * shared `VfxParticleBank` (zero additional Draw Calls, balanced HDR luminance under AgX):
 * - `stun`: 3 orbiting golden stars overhead
 * - `root`: rotating violet-gold ground snare rune + binding crystal slivers
 * - `slow`: icy-cyan frost ground star + drifting frost motes
 * - `silence`: hovering magenta-violet arcane seal overhead
 * - `disarm`: flickering crimson-amber crossed blade glare near weapon height
 * - `shield`: 2 orbiting cyan-white hex shield facets at chest height
 * - `stasis`: golden crystalline hex + star encasement
 * - `grievous`: drifting crimson wound droplets
 * - `revealed`: pulsing golden-cyan reveal eye glint overhead
 */
export class UnitStatusVfxLayer {
  private moteAccum = 0;

  public updateAndEmit(
    snapshot: SimWorldSnapshot | null,
    dt: number,
    simTimeSec: number,
    nightFactor: number,
    camTargetX: number | undefined,
    particles: VfxParticleBank,
  ): void {
    if (!snapshot) return;
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const cullSpan = particles.getCullHalfSpan();
    const boost = 1 + nightFactor * 0.32;

    this.moteAccum += safeDt;
    const emitMotes = this.moteAccum >= 0.14;
    if (emitMotes) this.moteAccum -= 0.14;

    for (let i = 0; i < snapshot.units.length; i++) {
      const u = snapshot.units[i];
      if (!u || !u.alive || !u.visibleToActiveTeam) continue;
      if (camTargetX !== undefined && Math.abs(u.x - camTargetX) > cullSpan) continue;

      const flags = u.debuffFlags;
      let hasStun = u.stunned;
      let hasRoot = false;
      let hasSlow = false;
      let hasSilence = false;
      let hasDisarm = false;
      let hasGrievous = false;
      let hasRevealed = false;
      for (let f = 0; f < flags.length; f++) {
        const flag = flags[f];
        if (flag === 'stun') hasStun = true;
        else if (flag === 'root') hasRoot = true;
        else if (flag === 'slow') hasSlow = true;
        else if (flag === 'silence') hasSilence = true;
        else if (flag === 'disarm') hasDisarm = true;
        else if (flag === 'grievous') hasGrievous = true;
        else if (flag === 'revealed') hasRevealed = true;
      }

      const headY = u.y + (u.isHero ? 2.28 : 1.72);
      const scale = u.isHero ? 1.0 : 0.78;

      if (hasStun) {
        const r = 0.56 * scale;
        for (let k = 0; k < 3; k++) {
          const ang = simTimeSec * 4.2 + (k * Math.PI * 2) / 3 + u.id * 0.4;
          particles.pushFrameAdditive(
            u.x + Math.cos(ang) * r,
            headY + Math.sin(ang * 2.0) * 0.06,
            u.z + Math.sin(ang) * r,
            0.44 * scale,
            2.35 * boost,
            1.88 * boost,
            0.38,
            0.94,
            simTimeSec * 3.0 + k,
            VFX_FRAME.STAR_FLARE,
          );
        }
      }

      if (hasRoot) {
        particles.pushFrameGround(
          u.x,
          u.y + 0.11,
          u.z,
          1.42 * scale,
          1.72 * boost,
          0.62 * boost,
          2.45 * boost,
          0.56,
          simTimeSec * 1.1 + u.id,
          VFX_FRAME.ARCANE_RUNE,
        );
        if (emitMotes) {
          const ang = simTimeSec * 2.7 + u.id;
          particles.spawn({
            x: u.x + Math.cos(ang) * 0.52 * scale,
            y: u.y + 0.18,
            z: u.z + Math.sin(ang) * 0.52 * scale,
            vy: 0.75,
            duration: 0.36,
            size0: 0.28 * scale,
            size1: 0.08,
            r: 1.85,
            g: 0.72,
            b: 2.55,
            a: 0.85,
            frame: VFX_FRAME.CRYSTAL_SHARD,
          });
        }
      }

      if (hasSlow) {
        particles.pushFrameGround(
          u.x,
          u.y + 0.1,
          u.z,
          1.34 * scale,
          0.42 * boost,
          1.68 * boost,
          2.35 * boost,
          0.38,
          -simTimeSec * 0.85 + u.id,
          VFX_FRAME.FROST_STAR,
        );
        if (emitMotes) {
          const ang = simTimeSec * 3.1 + u.id * 1.7;
          particles.spawn({
            x: u.x + Math.cos(ang) * 0.45 * scale,
            y: u.y + 0.38,
            z: u.z + Math.sin(ang) * 0.45 * scale,
            vy: 0.35,
            duration: 0.42,
            size0: 0.22 * scale,
            size1: 0.06,
            r: 0.55,
            g: 1.95,
            b: 2.45,
            a: 0.72,
            frame: VFX_FRAME.FROST_STAR,
          });
        }
      }

      if (hasSilence) {
        const sy = headY + (hasStun ? 0.36 : 0.12);
        const pulse = 0.92 + Math.sin(simTimeSec * 6.0 + u.id) * 0.1;
        particles.pushFrameAdditive(
          u.x,
          sy,
          u.z,
          0.62 * scale * pulse,
          2.05 * boost,
          0.52 * boost,
          2.48 * boost,
          0.86,
          -simTimeSec * 2.2,
          VFX_FRAME.ARCANE_RUNE,
        );
        particles.pushFrameAdditive(
          u.x,
          sy,
          u.z,
          0.46 * scale,
          1.55 * boost,
          0.36 * boost,
          2.15 * boost,
          0.6,
          simTimeSec * 3.2,
          VFX_FRAME.VOID_WISP,
        );
      }

      if (hasDisarm) {
        const dy = u.y + (u.isHero ? 1.25 : 0.95);
        const flick = 0.8 + Math.sin(simTimeSec * 7.5 + u.id) * 0.2;
        particles.pushFrameAdditive(
          u.x,
          dy,
          u.z,
          0.74 * scale * flick,
          2.25 * boost,
          0.72 * boost,
          0.32,
          0.82,
          Math.PI * 0.25,
          VFX_FRAME.BLADE_GLARE,
        );
        particles.pushFrameAdditive(
          u.x,
          dy,
          u.z,
          0.74 * scale * flick,
          2.25 * boost,
          0.72 * boost,
          0.32,
          0.82,
          -Math.PI * 0.25,
          VFX_FRAME.BLADE_GLARE,
        );
        if (emitMotes) {
          particles.spawn({
            channel: 'smoke',
            x: u.x,
            y: dy + 0.15,
            z: u.z,
            vy: 0.4,
            duration: 0.45,
            size0: 0.34,
            size1: 0.68,
            r: 0.35,
            g: 0.18,
            b: 0.12,
            a: 0.28,
          });
        }
      }

      if (u.shield > 0 && u.primaryShieldId !== 'shield_eni_void') {
        const sr = 0.68 * scale;
        const cy = u.y + (u.isHero ? 1.08 : 0.84);
        for (let k = 0; k < 2; k++) {
          const ang = simTimeSec * 2.4 + k * Math.PI + u.id * 0.6;
          particles.pushFrameAdditive(
            u.x + Math.cos(ang) * sr,
            cy + Math.sin(simTimeSec * 3.0 + k) * 0.08,
            u.z + Math.sin(ang) * sr,
            0.52 * scale,
            0.48 * boost,
            1.82 * boost,
            2.38 * boost,
            0.72,
            simTimeSec * 1.1,
            VFX_FRAME.HEX_SHIELD,
          );
        }
        particles.pushFrameGround(
          u.x,
          u.y + 0.12,
          u.z,
          1.32 * scale,
          0.42 * boost,
          1.62 * boost,
          2.18 * boost,
          0.26,
          simTimeSec * 0.5,
          VFX_FRAME.HEX_SHIELD,
        );
      }

      if (u.inStasis) {
        const cy = u.y + (u.isHero ? 1.15 : 0.85);
        particles.pushFrameAdditive(
          u.x,
          cy,
          u.z,
          1.42 * scale,
          2.35 * boost,
          1.98 * boost,
          0.62,
          0.74,
          simTimeSec * 0.8,
          VFX_FRAME.HEX_SHIELD,
        );
        particles.pushFrameAdditive(
          u.x,
          cy,
          u.z,
          0.95 * scale,
          2.45 * boost,
          2.2 * boost,
          0.92,
          0.65,
          -simTimeSec * 1.2,
          VFX_FRAME.STAR_FLARE,
        );
      }

      if (hasGrievous && emitMotes) {
        const ang = simTimeSec * 3.8 + u.id;
        particles.spawn({
          channel: 'spark',
          x: u.x + Math.cos(ang) * 0.34,
          y: u.y + (u.isHero ? 1.15 : 0.85),
          z: u.z + Math.sin(ang) * 0.34,
          vx: Math.cos(ang) * 0.4,
          vy: -0.6,
          vz: Math.sin(ang) * 0.4,
          gravity: 4.0,
          duration: 0.32,
          size0: 0.18,
          size1: 0.04,
          r: 2.25,
          g: 0.22,
          b: 0.32,
          a: 0.82,
        });
      }

      if (hasRevealed) {
        const ry = headY + (hasStun || hasSilence ? 0.56 : 0.32);
        const pulse = 0.85 + Math.sin(simTimeSec * 5.2 + u.id) * 0.18;
        particles.pushFrameAdditive(
          u.x,
          ry,
          u.z,
          0.42 * scale * pulse,
          2.15 * boost,
          2.25 * boost,
          0.85,
          0.76,
          0,
          VFX_FRAME.STAR_FLARE,
        );
      }

      // Active Dota 2 river rune buff auras (zero extra draw calls)
      const runeBuffs = u.activeRuneBuffs;
      if (!runeBuffs || runeBuffs.length === 0) continue;
      for (let ri = 0; ri < runeBuffs.length; ri++) {
        const rb = runeBuffs[ri];
        if (!rb) continue;
        const rr = (((rb.colorHex >> 16) & 255) / 255) * 1.85 * boost;
        const rg = (((rb.colorHex >> 8) & 255) / 255) * 1.85 * boost;
        const rbCol = ((rb.colorHex & 255) / 255) * 1.85 * boost;
        if (rb.kind === 'arcane' || rb.kind === 'regeneration') {
          particles.pushFrameGround(
            u.x,
            u.y + 0.11,
            u.z,
            1.55 * scale,
            rr,
            rg,
            rbCol,
            0.36,
            simTimeSec * (rb.kind === 'arcane' ? -1.4 : 0.85),
            VFX_FRAME.ARCANE_RUNE,
          );
        }
        if (rb.kind === 'shield') {
          const ang = simTimeSec * 2.2 + u.id;
          particles.pushFrameAdditive(
            u.x + Math.cos(ang) * 0.78 * scale,
            u.y + 1.1,
            u.z + Math.sin(ang) * 0.78 * scale,
            0.54 * scale,
            rr,
            rg,
            rbCol,
            0.78,
            simTimeSec * 1.5,
            VFX_FRAME.HEX_SHIELD,
          );
        }
        if (emitMotes && rb.kind !== 'invisibility') {
          const ang = simTimeSec * 3.8 + u.id * 1.3 + ri;
          particles.spawn({
            channel: rb.kind === 'haste' || rb.kind === 'double_damage' ? 'spark' : 'additive',
            x: u.x + Math.cos(ang) * 0.55 * scale,
            y: u.y + (rb.kind === 'regeneration' ? 0.25 : 0.95),
            z: u.z + Math.sin(ang) * 0.55 * scale,
            vx: rb.kind === 'haste' ? -Math.sin(u.yaw) * 1.6 : Math.cos(ang) * 0.25,
            vy: rb.kind === 'regeneration' ? 1.15 : 0.65,
            vz: rb.kind === 'haste' ? -Math.cos(u.yaw) * 1.6 : Math.sin(ang) * 0.25,
            duration: 0.42,
            size0: 0.24 * scale,
            size1: 0.05,
            r: rr,
            g: rg,
            b: rbCol,
            a: 0.82,
            frame: VFX_FRAME.GLOW,
          });
        }
      }
    }
  }
}
