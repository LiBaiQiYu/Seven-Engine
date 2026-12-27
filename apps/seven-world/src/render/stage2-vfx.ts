import {
  BILLBOARD_INSTANCE_FLOATS,
  RIBBON_VERTEX_FLOATS,
  type ForwardRenderer,
  type InstancedBillboardBatch,
  type RibbonBatch,
  type TextureHandle,
} from '@ure/renderer-core';
import type { SimWorldSnapshot } from '../sim/sim-types';
import type { VolcanicVfxAnchor } from './env-assets/volcanic-lava-system';
import type { LandmarkLightAnchor } from './stage1-faction-landmarks';
import type { StructureCoreAnchor } from './stage2-structures';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  drag: number;
  gravity: number;
  elapsed: number;
  duration: number;
  size0: number;
  size1: number;
  r: number;
  g: number;
  b: number;
  a: number;
  rot: number;
  rotSpeed: number;
  frame: number;
}

interface TrailSlot {
  id: number;
  lastSeenSec: number;
  team: 'blue' | 'red';
  damageType: 'physical' | 'magical' | 'true';
  isAuto: boolean;
  head: number;
  count: number;
  xs: Float32Array;
  ys: Float32Array;
  zs: Float32Array;
}

interface ActiveTether {
  active: boolean;
  fx: number;
  fz: number;
  tx: number;
  tz: number;
  elapsed: number;
  duration: number;
}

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

const MAX_PARTICLES = 840;
const MAX_RIBBON_VERTS = 3200;
const MAX_SLASH_RIBBONS = 28;
const MAX_TRAILS = 64;
const TRAIL_POINTS = 8;
const MAX_TETHERS = 8;

function createSoftParticleAtlas(): {
  width: number;
  height: number;
  data: Uint8Array;
} {
  const tile = 64;
  const width = tile * 2;
  const height = tile * 2;
  const data = new Uint8Array(width * height * 4);
  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const frame = ty * 2 + tx;
      for (let py = 0; py < tile; py++) {
        for (let px = 0; px < tile; px++) {
          const u = ((px + 0.5) / tile) * 2 - 1;
          const v = ((py + 0.5) / tile) * 2 - 1;
          const r = Math.hypot(u, v);
          let alpha = 0;
          if (frame === 0) {
            // Soft radial glow
            alpha = Math.pow(Math.max(0, 1 - r), 2.1);
          } else if (frame === 1) {
            // 4-point star flare
            const core = Math.pow(Math.max(0, 1 - r * 1.1), 2.4);
            const cross = Math.max(
              Math.exp(-Math.abs(u) * 6.8) * Math.max(0, 1 - Math.abs(v)),
              Math.exp(-Math.abs(v) * 6.8) * Math.max(0, 1 - Math.abs(u)),
            );
            alpha = Math.min(1, core * 0.85 + cross * 0.85);
          } else if (frame === 2) {
            // Crisp hot ember core
            alpha = Math.pow(Math.max(0, 1 - r * r), 3.0);
          } else {
            // Expanding shockwave ring halo
            const ring = Math.exp(-Math.pow((r - 0.58) * 6.5, 2));
            alpha = Math.min(1, ring * 0.92 + Math.pow(Math.max(0, 1 - r), 2.8) * 0.2);
          }
          const o = ((ty * tile + py) * width + (tx * tile + px)) * 4;
          data[o] = 255;
          data[o + 1] = 255;
          data[o + 2] = 255;
          data[o + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
        }
      }
    }
  }
  return { width, height, data };
}

function writeRibbonVert(
  buf: Float32Array,
  idx: number,
  px: number,
  py: number,
  pz: number,
  hw: number,
  tx: number,
  ty: number,
  tz: number,
  u: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const o = idx * RIBBON_VERTEX_FLOATS;
  buf[o] = px;
  buf[o + 1] = py;
  buf[o + 2] = pz;
  buf[o + 3] = hw;
  buf[o + 4] = tx;
  buf[o + 5] = ty;
  buf[o + 6] = tz;
  buf[o + 7] = u;
  buf[o + 8] = r;
  buf[o + 9] = g;
  buf[o + 10] = b;
  buf[o + 11] = a;
}

/**
 * Zero-GC Stage 2 GPU HDR VFX layer combining:
 * - Instanced additive 2x2 soft-sprite particle bursts & ambient embers/motes/rune wisps
 * - Camera-facing HDR `RibbonBatch` beams for tower aggro lasers, projectile comet tails & pull tethers
 */
export class Stage2VfxLayer {
  private readonly atlasTex: TextureHandle;
  private readonly particles: ParticleSlot[] = [];
  private readonly billboardData = new Float32Array(MAX_PARTICLES * BILLBOARD_INSTANCE_FLOATS);
  private readonly ribbonData = new Float32Array(MAX_RIBBON_VERTS * RIBBON_VERTEX_FLOATS);
  private readonly prewarmBillboardData = new Float32Array(BILLBOARD_INSTANCE_FLOATS);
  private readonly prewarmRibbonData = new Float32Array(6 * RIBBON_VERTEX_FLOATS);
  private readonly trails: TrailSlot[] = [];
  private readonly tethers: ActiveTether[] = [];
  private readonly slashRibbons: SlashRibbonSlot[] = [];
  private readonly outBillboards: InstancedBillboardBatch[] = [];
  private readonly outRibbons: RibbonBatch[] = [];
  private readonly unitPos = new Map<number, { x: number; y: number; z: number }>();

  private rngState = 0x7f4a7c15;
  private lastEventTick = -1;
  private ambientAccum = 0;
  private writeCursor = 0;
  private slashRibbonParity = 0;

  public constructor(renderer: ForwardRenderer) {
    const atlas = createSoftParticleAtlas();
    this.atlasTex = renderer.uploadTexture({
      id: 'sw.s2.vfx.atlas',
      width: atlas.width,
      height: atlas.height,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear',
      magFilter: 'linear',
      generateMipmaps: false,
      data: atlas.data,
    });

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: 0,
        gravity: 0,
        elapsed: 0,
        duration: 0.5,
        size0: 0.3,
        size1: 0.1,
        r: 1,
        g: 1,
        b: 1,
        a: 1,
        rot: 0,
        rotSpeed: 0,
        frame: 0,
      });
    }
    for (let i = 0; i < MAX_TRAILS; i++) {
      this.trails.push({
        id: -1,
        lastSeenSec: -10,
        team: 'blue',
        damageType: 'physical',
        isAuto: true,
        head: 0,
        count: 0,
        xs: new Float32Array(TRAIL_POINTS),
        ys: new Float32Array(TRAIL_POINTS),
        zs: new Float32Array(TRAIL_POINTS),
      });
    }
    for (let i = 0; i < MAX_TETHERS; i++) {
      this.tethers.push({ active: false, fx: 0, fz: 0, tx: 0, tz: 0, elapsed: 0, duration: 0.25 });
    }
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
    writeRibbonVert(this.prewarmRibbonData, 0, 0, 0, 0, -0.1, 0, 1, 0, 0, 1, 1, 1, 0);
    writeRibbonVert(this.prewarmRibbonData, 1, 0, 0, 0, 0.1, 0, 1, 0, 0, 1, 1, 1, 0);
    writeRibbonVert(this.prewarmRibbonData, 2, 0, 1, 0, -0.1, 0, 1, 0, 1, 1, 1, 1, 0);
    writeRibbonVert(this.prewarmRibbonData, 3, 0, 1, 0, -0.1, 0, 1, 0, 1, 1, 1, 1, 0);
    writeRibbonVert(this.prewarmRibbonData, 4, 0, 0, 0, 0.1, 0, 1, 0, 0, 1, 1, 1, 0);
    writeRibbonVert(this.prewarmRibbonData, 5, 0, 1, 0, 0.1, 0, 1, 0, 1, 1, 1, 1, 0);
  }

  public getPrewarmBatches(): {
    billboardBatches: readonly InstancedBillboardBatch[];
    ribbonBatches: readonly RibbonBatch[];
  } {
    return {
      billboardBatches: [
        {
          id: 'sw.s2.vfx.billboards',
          instanceData: this.prewarmBillboardData,
          instanceCount: 1,
          texture: this.atlasTex,
          tilesX: 2,
          tilesY: 2,
          blendMode: 'additive',
          shadingMode: 'standard',
        },
      ],
      ribbonBatches: [
        {
          id: 'sw.s2.vfx.ribbons',
          vertices: this.prewarmRibbonData,
          vertexCount: 6,
          blendMode: 'additive',
          coreSharpness: 5.5,
          coreIntensity: 3.4,
        },
      ],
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
  ): {
    readonly billboardBatches: readonly InstancedBillboardBatch[];
    readonly ribbonBatches: readonly RibbonBatch[];
  } {
    this.outBillboards.length = 0;
    this.outRibbons.length = 0;
    const boost = 1 + nightFactor * 0.72;

    // 1. Ambient world emitters (crystal shrines, fissures, living ancient/inhibitor cores, tidal rune)
    this.ambientAccum += dt;
    const emitStep = 0.085;
    if (this.ambientAccum >= emitStep) {
      this.ambientAccum -= emitStep;
      for (let i = 0; i < shrineAnchors.length; i++) {
        const sh = shrineAnchors[i];
        if (!sh || this.rand() > 0.55) continue;
        this.spawnParticle(
          sh.x + (this.rand() - 0.5) * 1.4,
          sh.y + 0.3,
          sh.z + (this.rand() - 0.5) * 1.4,
          (this.rand() - 0.5) * 0.35,
          0.45 + this.rand() * 0.5,
          (this.rand() - 0.5) * 0.35,
          0.4,
          0,
          1.2 + this.rand() * 0.7,
          0.34,
          0.08,
          0.42 * boost,
          1.65 * boost,
          2.3 * boost,
          0.85,
          this.rand() * 3.14,
          0.6,
          this.rand() > 0.45 ? 0 : 1,
        );
      }
      for (let i = 0; i < waterfallAnchors.length; i++) {
        const wa = waterfallAnchors[i];
        if (!wa) continue;
        const wfShade = 0.78 - nightFactor * 0.25;
        const dirZ = wa.z < 0 ? -1 : 1;
        if (wa.kind === 'spray') {
          if (this.rand() > 0.72) continue;
          // Fine crisp ballistic water splash droplets near spill lip & impact rocks
          this.spawnParticle(
            wa.x + (this.rand() - 0.5) * 1.8,
            wa.y + (this.rand() - 0.5) * 0.2,
            wa.z + (this.rand() - 0.5) * 0.8,
            (this.rand() - 0.5) * 0.9,
            0.95 + this.rand() * 0.85,
            dirZ * (0.45 + this.rand() * 0.65),
            0.25,
            -4.2,
            0.48 + this.rand() * 0.34,
            0.24,
            0.06,
            0.66 * wfShade,
            0.78 * wfShade,
            0.86 * wfShade,
            0.55,
            this.rand() * 6.28,
            0,
            2,
          );
        } else {
          if (this.rand() > 0.42) continue;
          // Soft low-alpha cool mist plumes drifting smoothly into canyon fog
          this.spawnParticle(
            wa.x + (this.rand() - 0.5) * 2.8,
            wa.y + (this.rand() - 0.5) * 0.5,
            wa.z + (this.rand() - 0.5) * 1.2,
            (this.rand() - 0.5) * 0.5,
            0.25 + this.rand() * 0.42,
            dirZ * (0.24 + this.rand() * 0.4),
            0.35,
            -0.04,
            1.6 + this.rand() * 0.9,
            1.8,
            4.4,
            0.62 * wfShade,
            0.74 * wfShade,
            0.82 * wfShade,
            0.2,
            this.rand() * 6.28,
            (this.rand() - 0.5) * 0.45,
            0,
          );
        }
      }
      for (let i = 0; i < fissureAnchors.length; i++) {
        const fi = fissureAnchors[i];
        if (!fi || this.rand() > 0.65) continue;
        this.spawnParticle(
          fi.x + (this.rand() - 0.5) * 2.4,
          fi.y - 0.35,
          fi.z + (this.rand() - 0.5) * 1.5,
          (this.rand() - 0.5) * 0.4,
          0.7 + this.rand() * 0.75,
          (this.rand() - 0.5) * 0.4,
          0.2,
          0,
          0.85 + this.rand() * 0.55,
          0.28,
          0.05,
          2.5 * boost,
          0.62 * boost,
          0.16,
          0.9,
          0,
          0,
          2,
        );
      }
      for (let i = 0; i < volcanicAnchors.length; i++) {
        const va = volcanicAnchors[i];
        if (!va) continue;
        if (va.kind === 'ember') {
          if (this.rand() > 0.34) continue;
          this.spawnParticle(
            va.x + (this.rand() - 0.5) * 1.8,
            va.y,
            va.z + (this.rand() - 0.5) * 1.8,
            (this.rand() - 0.5) * 0.5,
            1.4 + this.rand() * 1.2,
            (this.rand() - 0.5) * 0.5,
            0.18,
            -0.06,
            1.1 + this.rand() * 0.7,
            0.32,
            0.06,
            2.3 * boost,
            0.78 * boost,
            0.18,
            0.85,
            0,
            0,
            2,
          );
        } else if (va.kind === 'smoke') {
          if (this.rand() > 0.22) continue;
          this.spawnParticle(
            va.x + (this.rand() - 0.5) * 2.4,
            va.y,
            va.z + (this.rand() - 0.5) * 2.4,
            (this.rand() - 0.5) * 0.45,
            0.65 + this.rand() * 0.5,
            (this.rand() - 0.5) * 0.45,
            0.22,
            -0.02,
            2.1 + this.rand() * 0.9,
            2.2,
            5.2,
            0.22,
            0.16,
            0.14,
            0.16,
            this.rand() * 6.28,
            (this.rand() - 0.5) * 0.3,
            0,
          );
        } else if (this.rand() <= 0.28) {
          this.spawnParticle(
            va.x + (this.rand() - 0.5) * 1.6,
            va.y,
            va.z + (this.rand() - 0.5) * 1.6,
            (this.rand() - 0.5) * 0.35,
            0.9 + this.rand() * 0.7,
            (this.rand() - 0.5) * 0.35,
            0.3,
            0,
            0.8 + this.rand() * 0.5,
            0.95,
            2.1,
            0.85 * boost,
            0.28 * boost,
            0.08,
            0.18,
            this.rand() * 6.28,
            0.4,
            0,
          );
        }
      }
      if (snapshot) {
        for (let i = 0; i < snapshot.structures.length; i++) {
          const st = snapshot.structures[i];
          const c = coreAnchors[i];
          if (!st || !c || !st.alive || st.def.kind === 'outer' || st.def.kind === 'tier2')
            continue;
          if (this.rand() > 0.55) continue;
          const isBlue = c.team === 'blue';
          const isNexus = c.kind === 'nexus';
          const rad = isNexus ? 2.4 : 1.4;
          this.spawnParticle(
            c.x + (this.rand() - 0.5) * rad,
            c.y + (this.rand() - 0.5) * 0.9,
            c.z + (this.rand() - 0.5) * rad,
            (this.rand() - 0.5) * 0.4,
            0.55 + this.rand() * 0.6,
            (this.rand() - 0.5) * 0.4,
            0.25,
            0,
            0.9 + this.rand() * 0.6,
            isNexus ? 0.42 : 0.3,
            0.08,
            (isBlue ? 0.4 : 2.3) * boost,
            (isBlue ? 1.55 : 0.52) * boost,
            (isBlue ? 2.35 : 0.22) * boost,
            0.85,
            this.rand() * 3.14,
            1.2,
            isBlue ? 1 : 2,
          );
        }
        const tr = snapshot.tidalRune;
        if (tr.state === 'active') {
          this.spawnParticle(
            tr.x + (this.rand() - 0.5) * 0.75,
            -0.9 + this.rand() * 0.3,
            tr.z + (this.rand() - 0.5) * 0.75,
            (this.rand() - 0.5) * 0.36,
            0.62 + this.rand() * 0.72,
            (this.rand() - 0.5) * 0.36,
            0.5,
            0,
            0.88 + this.rand() * 0.5,
            0.24,
            0.05,
            0.28 * boost,
            1.48 * boost,
            1.18 * boost,
            0.68,
            this.rand() * 6.28,
            1.2,
            this.rand() > 0.4 ? 0 : 1,
          );
        }
        // Midnight Pulse cosmic void motes
        for (let zi = 0; zi < snapshot.zones.length; zi++) {
          const z = snapshot.zones[zi];
          if (!z || z.visualStyle !== 'void') continue;
          const ang = this.rand() * Math.PI * 2;
          const rad = Math.sqrt(this.rand()) * z.radius;
          this.spawnParticle(
            z.x + Math.cos(ang) * rad,
            z.y + 0.2,
            z.z + Math.sin(ang) * rad,
            (this.rand() - 0.5) * 0.35,
            0.9 + this.rand() * 1.1,
            (this.rand() - 0.5) * 0.35,
            0.25,
            0,
            0.75 + this.rand() * 0.45,
            0.34,
            0.08,
            0.95 * boost,
            0.28 * boost,
            2.15 * boost,
            0.78,
            this.rand() * 6.28,
            1.8,
            this.rand() > 0.5 ? 0 : 1,
          );
        }
      }
    }

    // 2. Combat event bursts (once per simulation tick)
    if (snapshot && snapshot.tick !== this.lastEventTick && snapshot.combatEvents.length > 0) {
      this.lastEventTick = snapshot.tick;
      for (let i = 0; i < snapshot.combatEvents.length; i++) {
        const ev = snapshot.combatEvents[i];
        if (!ev) continue;
        if (ev.kind === 'damage' && ev.amount > 0) {
          const isHeavy = ev.amount >= 135;
          const r = isHeavy ? 2.8 : ev.damageType === 'magical' ? 1.85 : 2.5;
          const g = isHeavy ? 0.85 : ev.damageType === 'magical' ? 0.68 : 1.75;
          const b = isHeavy ? 0.55 : ev.damageType === 'magical' ? 2.7 : 0.42;
          this.spawnBurst(
            ev.x,
            ev.y + 1.0,
            ev.z,
            isHeavy ? 10 : 4,
            r,
            g,
            b,
            isHeavy ? 1.4 : 0.9,
            2,
          );
          if (isHeavy) {
            this.spawnRing(ev.x, ev.y + 1.05, ev.z, 0.35, 1.85, 0.24, r, g, b);
          }
        } else if (ev.kind === 'wallSlam') {
          this.spawnBurst(ev.x, ev.y + 0.9, ev.z, 16, 2.9, 1.2, 0.25, 1.55, 2);
          this.spawnRing(ev.x, ev.y + 0.4, ev.z, 0.7, 3.8, 0.34, 2.8, 1.1, 0.25);
        } else if (ev.kind === 'aoeDetonate') {
          this.spawnBurst(ev.x, ev.y + 0.7, ev.z, 18, 1.95, 0.75, 2.8, 1.6, 1);
          this.spawnRing(ev.x, ev.y + 0.35, ev.z, 0.8, ev.radius * 1.45, 0.36, 2.1, 0.82, 2.9);
        } else if (ev.kind === 'shieldBreak') {
          this.spawnBurst(ev.x, ev.y + 1.1, ev.z, 14, 0.65, 2.05, 2.8, 1.45, 1);
          this.spawnRing(ev.x, ev.y + 0.9, ev.z, 0.5, 2.8, 0.3, 0.6, 2.1, 2.9);
        } else if (ev.kind === 'structureDestroyed') {
          this.spawnBurst(ev.x, ev.y + 2.4, ev.z, 34, 3.0, 1.45, 0.38, 2.25, 2);
          this.spawnRing(ev.x, ev.y + 1.2, ev.z, 1.2, 8.2, 0.58, 2.9, 1.4, 0.38);
          this.spawnRing(ev.x, ev.y + 2.2, ev.z, 0.8, 5.6, 0.42, 2.4, 0.55, 0.25);
        } else if (ev.kind === 'runeCaptured') {
          this.spawnBurst(ev.x, ev.y + 1.0, ev.z, 22, 0.45, 2.6, 1.95, 1.5, 1);
          this.spawnRing(ev.x, ev.y + 0.5, ev.z, 0.6, 5.2, 0.42, 0.5, 2.6, 2.0);
        } else if (ev.kind === 'death') {
          this.spawnBurst(ev.x, ev.y + 1.1, ev.z, 18, 2.8, 0.72, 0.42, 1.5, 1);
          this.spawnRing(ev.x, ev.y + 0.9, ev.z, 0.4, 2.9, 0.32, 2.8, 0.85, 0.45);
        } else if (ev.kind === 'pullTether') {
          this.spawnTether(ev.fromX, ev.fromZ, ev.toX, ev.toZ);
        } else if (ev.kind === 'meleeSlash') {
          this.spawnMeleeSlashVfx(ev);
        } else if (ev.kind === 'ccApplied' && ev.ccCategory === 'hard') {
          const isStunOrKb = ev.modifierId.includes('stun') || ev.modifierId === 'cc_knockback';
          const cr = isStunOrKb ? 2.65 : 1.95;
          const cg = isStunOrKb ? 1.85 : 0.78;
          const cb = isStunOrKb ? 0.42 : 2.75;
          this.spawnRing(ev.x, ev.y + 0.95, ev.z, 0.45, 2.15, 0.26, cr, cg, cb);
          this.spawnBurst(ev.x, ev.y + 0.95, ev.z, 5, cr, cg, cb, 0.9, 1);
        } else if (ev.kind === 'projectileHit' && !ev.hitWall) {
          this.spawnBurst(ev.x, ev.y, ev.z, 6, 1.6, 2.1, 2.6, 1.0, 1);
        } else if (ev.kind === 'maleficePulse') {
          this.spawnBurst(ev.x, ev.y + 1.0, ev.z, 10, 1.45, 0.48, 2.65, 1.15, 1);
          this.spawnRing(ev.x, ev.y + 0.85, ev.z, 0.45, 2.35, 0.28, 1.65, 0.55, 2.8);
        } else if (ev.kind === 'vortexOpen') {
          this.spawnBurst(ev.x, ev.y + 1.8, ev.z, 24, 1.25, 0.52, 2.95, 1.75, 1);
          this.spawnRing(ev.x, ev.y + 0.5, ev.z, 0.8, ev.outerPullRadius, 0.42, 1.35, 0.55, 2.85);
        } else if (ev.kind === 'vortexCollapse') {
          this.spawnBurst(ev.x, ev.y + 1.8, ev.z, 28, 1.95, 0.85, 3.0, 1.9, 1);
          this.spawnRing(ev.x, ev.y + 0.5, ev.z, 0.7, 7.2, 0.48, 2.1, 0.9, 3.0);
        } else if (ev.kind === 'summonSpawn') {
          this.spawnBurst(ev.x, ev.y + 0.65, ev.z, ev.isSplit ? 8 : 12, 1.15, 0.42, 2.65, 1.05, 1);
          this.spawnRing(ev.x, ev.y + 0.25, ev.z, 0.3, 1.85, 0.28, 1.35, 0.48, 2.75);
        } else if (ev.kind === 'structureHit') {
          const isHeavy = ev.damage >= 55;
          this.spawnBurst(
            ev.x,
            ev.y,
            ev.z,
            isHeavy ? 11 : 6,
            2.45,
            ev.backdoorActive ? 1.85 : 1.35,
            0.52,
            isHeavy ? 1.15 : 0.78,
            2,
          );
          if (isHeavy) {
            this.spawnRing(ev.x, ev.y, ev.z, 0.3, 1.65, 0.2, 2.4, 1.5, 0.65);
          }
        }
      }
    }

    // 3. Advance & pack live billboard particles
    let bCount = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p || !p.active) continue;
      p.elapsed += dt;
      if (p.elapsed >= p.duration) {
        p.active = false;
        continue;
      }
      const damp = Math.max(0, 1 - p.drag * dt);
      p.vx *= damp;
      p.vy = p.vy * damp - p.gravity * dt;
      p.vz *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.rotSpeed * dt;
      const t = p.elapsed / p.duration;
      const alphaEnv = t < 0.16 ? t / 0.16 : 1 - (t - 0.16) / 0.84;
      const size = p.size0 + (p.size1 - p.size0) * t;
      this.writeBillboard(
        bCount++,
        p.x,
        p.y,
        p.z,
        size,
        p.r,
        p.g,
        p.b,
        p.a * Math.max(0, alphaEnv),
        p.rot,
        p.frame,
      );
    }

    // 4. Build HDR ribbon geometry (tower beams, projectile comet tails, pull tethers) + muzzle/impact flares
    let rVerts = 0;
    if (snapshot) {
      this.unitPos.clear();
      for (let i = 0; i < snapshot.units.length; i++) {
        const u = snapshot.units[i];
        if (u && u.alive && u.visibleToActiveTeam) {
          this.unitPos.set(u.id, { x: u.x, y: u.y, z: u.z });
        }
      }

      // Tower aggro HDR energy beams from exact floating apex crystals
      for (let i = 0; i < snapshot.structures.length; i++) {
        const st = snapshot.structures[i];
        const anchor = coreAnchors[i];
        if (!st || !anchor || !st.alive || st.targetUnitId === null) continue;
        const tgt = this.unitPos.get(st.targetUnitId);
        if (!tgt) continue;
        const isBlue = anchor.team === 'blue';
        const r = isBlue ? 0.45 : 2.65;
        const g = isBlue ? 1.85 : 0.42;
        const b = isBlue ? 2.45 : 0.18;
        rVerts = this.emitBeamRibbon(
          anchor.x,
          anchor.y,
          anchor.z,
          tgt.x,
          tgt.y + 1.05,
          tgt.z,
          0.26,
          0.14,
          r,
          g,
          b,
          0.95,
          rVerts,
        );
        if (bCount < MAX_PARTICLES) {
          this.writeBillboard(
            bCount++,
            anchor.x,
            anchor.y,
            anchor.z,
            1.15 + Math.sin(simTimeSec * 18 + i) * 0.2,
            r,
            g,
            b,
            0.9,
            simTimeSec * 2.5,
            1,
          );
        }
        if (bCount < MAX_PARTICLES) {
          this.writeBillboard(
            bCount++,
            tgt.x,
            tgt.y + 1.05,
            tgt.z,
            0.95 + Math.cos(simTimeSec * 20 + i) * 0.18,
            r,
            g,
            b,
            0.88,
            -simTimeSec * 3.1,
            1,
          );
        }
      }

      // Active projectile coronas + tapered comet tails
      for (let i = 0; i < snapshot.projectiles.length; i++) {
        const pr = snapshot.projectiles[i];
        if (!pr) continue;
        const col = pr.isAutoAttack
          ? ([2.5, 1.95, 0.48] as const)
          : pr.damageType === 'true'
            ? ([2.4, 2.5, 2.7] as const)
            : pr.damageType === 'magical'
              ? ([1.95, 0.72, 2.8] as const)
              : pr.team === 'blue'
                ? ([0.45, 1.85, 2.7] as const)
                : ([2.7, 0.55, 0.62] as const);
        if (bCount < MAX_PARTICLES) {
          this.writeBillboard(
            bCount++,
            pr.x,
            pr.y,
            pr.z,
            pr.isAutoAttack ? 0.62 : Math.max(0.95, pr.radius * 2.6),
            col[0],
            col[1],
            col[2],
            0.9,
            simTimeSec * 4 + pr.id,
            1,
          );
        }
        const slot = this.touchTrail(pr.id, simTimeSec, pr.team, pr.damageType, pr.isAutoAttack);
        if (slot) {
          const prevIdx = (slot.head - 1 + TRAIL_POINTS) % TRAIL_POINTS;
          const dist =
            slot.count === 0
              ? 1
              : Math.hypot(
                  pr.x - (slot.xs[prevIdx] ?? pr.x),
                  pr.y - (slot.ys[prevIdx] ?? pr.y),
                  pr.z - (slot.zs[prevIdx] ?? pr.z),
                );
          if (dist > 0.14) {
            slot.xs[slot.head] = pr.x;
            slot.ys[slot.head] = pr.y;
            slot.zs[slot.head] = pr.z;
            slot.head = (slot.head + 1) % TRAIL_POINTS;
            slot.count = Math.min(TRAIL_POINTS, slot.count + 1);
          }
        }
      }

      for (let i = 0; i < MAX_TRAILS; i++) {
        const tr = this.trails[i];
        if (!tr || tr.count < 2) continue;
        if (simTimeSec - tr.lastSeenSec > 0.16) {
          tr.id = -1;
          tr.count = 0;
          continue;
        }
        const col = tr.isAuto
          ? ([2.2, 1.65, 0.4] as const)
          : tr.damageType === 'true'
            ? ([2.2, 2.3, 2.5] as const)
            : tr.damageType === 'magical'
              ? ([1.8, 0.65, 2.6] as const)
              : tr.team === 'blue'
                ? ([0.42, 1.65, 2.5] as const)
                : ([2.5, 0.48, 0.54] as const);
        const maxHw = tr.isAuto ? 0.13 : 0.28;
        const start = (tr.head - tr.count + TRAIL_POINTS) % TRAIL_POINTS;
        for (let k = 0; k < tr.count - 1; k++) {
          if (rVerts + 6 > MAX_RIBBON_VERTS) break;
          const aIdx = (start + k) % TRAIL_POINTS;
          const bIdx = (start + k + 1) % TRAIL_POINTS;
          const x0 = tr.xs[aIdx] ?? 0;
          const y0 = tr.ys[aIdx] ?? 0;
          const z0 = tr.zs[aIdx] ?? 0;
          const x1 = tr.xs[bIdx] ?? 0;
          const y1 = tr.ys[bIdx] ?? 0;
          const z1 = tr.zs[bIdx] ?? 0;
          const u0 = k / (tr.count - 1);
          const u1 = (k + 1) / (tr.count - 1);
          const w0 = maxHw * u0;
          const w1 = maxHw * u1;
          const tx = x1 - x0;
          const ty = y1 - y0;
          const tz = z1 - z0;
          writeRibbonVert(
            this.ribbonData,
            rVerts,
            x0,
            y0,
            z0,
            -w0,
            tx,
            ty,
            tz,
            u0,
            col[0],
            col[1],
            col[2],
            u0 * 0.85,
          );
          writeRibbonVert(
            this.ribbonData,
            rVerts + 1,
            x0,
            y0,
            z0,
            w0,
            tx,
            ty,
            tz,
            u0,
            col[0],
            col[1],
            col[2],
            u0 * 0.85,
          );
          writeRibbonVert(
            this.ribbonData,
            rVerts + 2,
            x1,
            y1,
            z1,
            -w1,
            tx,
            ty,
            tz,
            u1,
            col[0],
            col[1],
            col[2],
            u1 * 0.85,
          );
          writeRibbonVert(
            this.ribbonData,
            rVerts + 3,
            x1,
            y1,
            z1,
            -w1,
            tx,
            ty,
            tz,
            u1,
            col[0],
            col[1],
            col[2],
            u1 * 0.85,
          );
          writeRibbonVert(
            this.ribbonData,
            rVerts + 4,
            x0,
            y0,
            z0,
            w0,
            tx,
            ty,
            tz,
            u0,
            col[0],
            col[1],
            col[2],
            u0 * 0.85,
          );
          writeRibbonVert(
            this.ribbonData,
            rVerts + 5,
            x1,
            y1,
            z1,
            w1,
            tx,
            ty,
            tz,
            u1,
            col[0],
            col[1],
            col[2],
            u1 * 0.85,
          );
          rVerts += 6;
        }
      }
    }

    // Active hook / pull energy chains
    for (let i = 0; i < MAX_TETHERS; i++) {
      const th = this.tethers[i];
      if (!th || !th.active) continue;
      th.elapsed += dt;
      if (th.elapsed >= th.duration) {
        th.active = false;
        continue;
      }
      const alpha = Math.max(0, 1 - th.elapsed / th.duration);
      rVerts = this.emitBeamRibbon(
        th.fx,
        1.15,
        th.fz,
        th.tx,
        1.15,
        th.tz,
        0.18,
        0.14,
        2.8,
        1.95,
        0.48,
        alpha,
        rVerts,
      );
    }

    // Active curved melee slash HDR ribbons
    for (let i = 0; i < MAX_SLASH_RIBBONS; i++) {
      const sr = this.slashRibbons[i];
      if (!sr || !sr.active) continue;
      sr.elapsed += dt;
      if (sr.elapsed >= sr.duration) {
        sr.active = false;
        continue;
      }
      rVerts = this.emitSlashRibbon(sr, rVerts);
    }

    if (bCount > 0) {
      this.outBillboards.push({
        id: 'sw.s2.vfx.billboards',
        instanceData: this.billboardData,
        instanceCount: bCount,
        texture: this.atlasTex,
        tilesX: 2,
        tilesY: 2,
        blendMode: 'additive',
        shadingMode: 'standard',
      });
    }
    if (rVerts >= 6) {
      this.outRibbons.push({
        id: 'sw.s2.vfx.ribbons',
        vertices: this.ribbonData,
        vertexCount: rVerts,
        blendMode: 'additive',
        coreSharpness: 5.5,
        coreIntensity: 3.4,
        time: simTimeSec,
      });
    }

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

    // Contact point star-flare + tangent arc sparks
    const hitX = ev.targetX ?? ev.x + Math.sin(ev.yaw) * (ev.radius * 0.78);
    const hitY = ev.targetY ?? ev.y;
    const hitZ = ev.targetZ ?? ev.z + Math.cos(ev.yaw) * (ev.radius * 0.78);
    const isMinion = style === 'minion';
    this.spawnParticle(
      hitX,
      hitY,
      hitZ,
      0,
      0,
      0,
      0,
      0,
      isMinion ? 0.1 : 0.13,
      isMinion ? 0.72 : style === 'ability' ? 1.65 : 1.32,
      isMinion ? 0.18 : 0.32,
      r * 1.15,
      g * 1.15,
      b * 1.15,
      0.95,
      this.rand() * Math.PI,
      sign * 3.5,
      1,
    );

    const sparkCount = isMinion ? 2 + (this.slashRibbonParity % 2) : style === 'ability' ? 8 : 6;
    const tanX = Math.cos(ev.yaw) * sign;
    const tanZ = -Math.sin(ev.yaw) * sign;
    const fwdX = Math.sin(ev.yaw);
    const fwdZ = Math.cos(ev.yaw);
    for (let k = 0; k < sparkCount; k++) {
      const spread = (this.rand() - 0.5) * 3.4;
      const spd = (isMinion ? 2.4 : 4.1) + this.rand() * (isMinion ? 2.6 : 4.2);
      this.spawnParticle(
        hitX,
        hitY,
        hitZ,
        tanX * spd + fwdX * (1.2 + spread * 0.5),
        1.2 + this.rand() * (isMinion ? 2.0 : 3.2),
        tanZ * spd + fwdZ * (1.2 + spread * 0.5),
        2.2,
        8.5,
        isMinion ? 0.16 + this.rand() * 0.1 : 0.22 + this.rand() * 0.16,
        isMinion ? 0.2 : 0.34,
        0.04,
        r * 1.2,
        g * 1.2,
        b * 1.2,
        0.95,
        0,
        0,
        2,
      );
    }

    if (style === 'vanguard' || style === 'bruiser' || style === 'ability') {
      this.spawnRing(hitX, hitY, hitZ, 0.35, style === 'ability' ? 2.4 : 1.55, 0.18, r, g, b);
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

  private emitSlashRibbon(sr: SlashRibbonSlot, vertCount: number): number {
    const segs = 6;
    if (vertCount + segs * 6 > MAX_RIBBON_VERTS) return vertCount;
    const t = sr.elapsed / sr.duration;
    const ease = 1 - (1 - t) * (1 - t);
    const rad = sr.radius * (0.82 + ease * 0.34);
    const fade = Math.max(0, 1 - t * t);
    const cosY = Math.cos(sr.yaw);
    const sinY = Math.sin(sr.yaw);
    const cosR = Math.cos(sr.tiltRoll);
    const sinR = Math.sin(sr.tiltRoll);
    const head = Math.min(1, ease * 1.15);
    const tail = Math.max(0, t * 0.62);
    const span = Math.max(0.18, head - tail);

    let prevX = 0;
    let prevY = 0;
    let prevZ = 0;
    let prevW = 0;
    let prevU = 0;
    let out = vertCount;

    for (let k = 0; k <= segs; k++) {
      const u = k / segs;
      const arcU = tail + span * u;
      const ang = (-0.5 + arcU) * sr.arcSpan * sr.swingSign;
      const lx = Math.sin(ang) * rad;
      const lz = Math.cos(ang) * rad;
      const rx = lx * cosR;
      const ry = lx * sinR;
      const wx = sr.x + rx * cosY + lz * sinY;
      const wy = sr.y + ry;
      const wz = sr.z - rx * sinY + lz * cosY;
      const w = sr.width * Math.sin(u * Math.PI) * (0.45 + 0.55 * fade);

      if (k > 0) {
        const tx = wx - prevX;
        const ty = wy - prevY;
        const tz = wz - prevZ;
        const a0 = fade * (0.35 + 0.65 * Math.sin(prevU * Math.PI));
        const a1 = fade * (0.35 + 0.65 * Math.sin(u * Math.PI));
        writeRibbonVert(
          this.ribbonData,
          out,
          prevX,
          prevY,
          prevZ,
          -prevW,
          tx,
          ty,
          tz,
          prevU,
          sr.r,
          sr.g,
          sr.b,
          a0,
        );
        writeRibbonVert(
          this.ribbonData,
          out + 1,
          prevX,
          prevY,
          prevZ,
          prevW,
          tx,
          ty,
          tz,
          prevU,
          sr.r,
          sr.g,
          sr.b,
          a0,
        );
        writeRibbonVert(
          this.ribbonData,
          out + 2,
          wx,
          wy,
          wz,
          -w,
          tx,
          ty,
          tz,
          u,
          sr.r,
          sr.g,
          sr.b,
          a1,
        );
        writeRibbonVert(
          this.ribbonData,
          out + 3,
          wx,
          wy,
          wz,
          -w,
          tx,
          ty,
          tz,
          u,
          sr.r,
          sr.g,
          sr.b,
          a1,
        );
        writeRibbonVert(
          this.ribbonData,
          out + 4,
          prevX,
          prevY,
          prevZ,
          prevW,
          tx,
          ty,
          tz,
          prevU,
          sr.r,
          sr.g,
          sr.b,
          a0,
        );
        writeRibbonVert(
          this.ribbonData,
          out + 5,
          wx,
          wy,
          wz,
          w,
          tx,
          ty,
          tz,
          u,
          sr.r,
          sr.g,
          sr.b,
          a1,
        );
        out += 6;
      }
      prevX = wx;
      prevY = wy;
      prevZ = wz;
      prevW = w;
      prevU = u;
    }
    return out;
  }

  private emitBeamRibbon(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    w0: number,
    w1: number,
    r: number,
    g: number,
    b: number,
    a: number,
    vertCount: number,
  ): number {
    if (vertCount + 6 > MAX_RIBBON_VERTS) return vertCount;
    const tx = x1 - x0;
    const ty = y1 - y0;
    const tz = z1 - z0;
    writeRibbonVert(this.ribbonData, vertCount, x0, y0, z0, -w0, tx, ty, tz, 0, r, g, b, a);
    writeRibbonVert(this.ribbonData, vertCount + 1, x0, y0, z0, w0, tx, ty, tz, 0, r, g, b, a);
    writeRibbonVert(this.ribbonData, vertCount + 2, x1, y1, z1, -w1, tx, ty, tz, 1, r, g, b, a);
    writeRibbonVert(this.ribbonData, vertCount + 3, x1, y1, z1, -w1, tx, ty, tz, 1, r, g, b, a);
    writeRibbonVert(this.ribbonData, vertCount + 4, x0, y0, z0, w0, tx, ty, tz, 0, r, g, b, a);
    writeRibbonVert(this.ribbonData, vertCount + 5, x1, y1, z1, w1, tx, ty, tz, 1, r, g, b, a);
    return vertCount + 6;
  }

  private writeBillboard(
    i: number,
    x: number,
    y: number,
    z: number,
    size: number,
    r: number,
    g: number,
    b: number,
    a: number,
    rot: number,
    frame: number,
  ): void {
    const o = i * BILLBOARD_INSTANCE_FLOATS;
    this.billboardData[o] = x;
    this.billboardData[o + 1] = y;
    this.billboardData[o + 2] = z;
    this.billboardData[o + 3] = size;
    this.billboardData[o + 4] = r;
    this.billboardData[o + 5] = g;
    this.billboardData[o + 6] = b;
    this.billboardData[o + 7] = a;
    this.billboardData[o + 8] = rot;
    this.billboardData[o + 9] = frame;
    this.billboardData[o + 10] = 1;
    this.billboardData[o + 11] = 1;
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    drag: number,
    gravity: number,
    duration: number,
    size0: number,
    size1: number,
    r: number,
    g: number,
    b: number,
    a: number,
    rot: number,
    rotSpeed: number,
    frame: number,
  ): void {
    const idx = this.writeCursor;
    this.writeCursor = (this.writeCursor + 1) % MAX_PARTICLES;
    const p = this.particles[idx];
    if (!p) return;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.drag = drag;
    p.gravity = gravity;
    p.elapsed = 0;
    p.duration = duration;
    p.size0 = size0;
    p.size1 = size1;
    p.r = r;
    p.g = g;
    p.b = b;
    p.a = a;
    p.rot = rot;
    p.rotSpeed = rotSpeed;
    p.frame = frame;
  }

  private spawnRing(
    x: number,
    y: number,
    z: number,
    size0: number,
    size1: number,
    duration: number,
    r: number,
    g: number,
    b: number,
  ): void {
    this.spawnParticle(x, y, z, 0, 0, 0, 0, 0, duration, size0, size1, r, g, b, 0.9, 0, 0, 3);
  }

  private spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    r: number,
    g: number,
    b: number,
    speed: number,
    frame: number,
  ): void {
    for (let k = 0; k < count; k++) {
      const ang = this.rand() * Math.PI * 2;
      const spd = (1.6 + this.rand() * 4.2) * speed;
      this.spawnParticle(
        x,
        y,
        z,
        Math.cos(ang) * spd,
        (2.0 + this.rand() * 4.5) * speed,
        Math.sin(ang) * spd,
        1.6,
        9.5,
        0.3 + this.rand() * 0.28,
        0.36 + this.rand() * 0.22,
        0.04,
        r,
        g,
        b,
        0.95,
        this.rand() * 6.28,
        (this.rand() - 0.5) * 4,
        frame,
      );
    }
  }

  private spawnTether(fx: number, fz: number, tx: number, tz: number): void {
    for (let i = 0; i < MAX_TETHERS; i++) {
      const th = this.tethers[i];
      if (th && !th.active) {
        th.active = true;
        th.fx = fx;
        th.fz = fz;
        th.tx = tx;
        th.tz = tz;
        th.elapsed = 0;
        th.duration = 0.26;
        return;
      }
    }
  }

  private touchTrail(
    id: number,
    nowSec: number,
    team: 'blue' | 'red',
    damageType: 'physical' | 'magical' | 'true',
    isAuto: boolean,
  ): TrailSlot | null {
    let free: TrailSlot | null = null;
    for (let i = 0; i < MAX_TRAILS; i++) {
      const tr = this.trails[i];
      if (!tr) continue;
      if (tr.id === id) {
        tr.lastSeenSec = nowSec;
        return tr;
      }
      if (tr.id === -1 && !free) free = tr;
    }
    if (free) {
      free.id = id;
      free.lastSeenSec = nowSec;
      free.team = team;
      free.damageType = damageType;
      free.isAuto = isAuto;
      free.head = 0;
      free.count = 0;
      return free;
    }
    return null;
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
