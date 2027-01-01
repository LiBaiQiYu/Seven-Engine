import {
  BILLBOARD_INSTANCE_FLOATS,
  type InstancedBillboardBatch,
  type TextureHandle,
} from '@ure/renderer-core';
import type { CompiledMap } from '../../sim/map-compiler';
import type { SevenWorldQualitySettings } from '../quality-config';
import { sampleTerrainNormal } from '../terrain-overlay';
import { VFX_FRAME } from './vfx-atlas';

export type VfxParticleChannel = 'additive' | 'spark' | 'fire' | 'smoke' | 'ground';

export interface SpawnVfxParticleOptions {
  readonly channel?: VfxParticleChannel | undefined;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx?: number | undefined;
  readonly vy?: number | undefined;
  readonly vz?: number | undefined;
  readonly drag?: number | undefined;
  readonly gravity?: number | undefined;
  readonly duration: number;
  readonly size0: number;
  readonly size1: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
  readonly rot?: number | undefined;
  readonly rotSpeed?: number | undefined;
  readonly frame?: number | undefined;
  readonly alwaysSpawn?: boolean | undefined;
}

interface ParticleSlot {
  active: boolean;
  channel: VfxParticleChannel;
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

const MAX_ADDITIVE = 760;
const MAX_SPARK = 280;
const MAX_FIRE = 160;
const MAX_SMOKE = 120;
const MAX_GROUND = 80;
const MAX_TOTAL_POOL = MAX_ADDITIVE + MAX_SPARK + MAX_FIRE + MAX_SMOKE + MAX_GROUND;

/**
 * Zero-GC multi-mode GPU billboard particle bank supporting:
 * - `'additive'` (4x4 procedural sprite atlas)
 * - `'spark'` (velocity-stretched directional spark streaks)
 * - `'fire'` (procedural solar/magma tongues)
 * - `'smoke'` (half-resolution soft alpha-blended billowing plumes)
 * - `'ground'` (flat terrain-hugging `surfaceAligned` rings & runes)
 */
export class VfxParticleBank {
  private readonly pool: ParticleSlot[] = [];
  private readonly additiveBuf = new Float32Array(MAX_ADDITIVE * BILLBOARD_INSTANCE_FLOATS);
  private readonly sparkBuf = new Float32Array(MAX_SPARK * BILLBOARD_INSTANCE_FLOATS);
  private readonly sparkVelBuf = new Float32Array(MAX_SPARK * 3);
  private readonly fireBuf = new Float32Array(MAX_FIRE * BILLBOARD_INSTANCE_FLOATS);
  private readonly smokeBuf = new Float32Array(MAX_SMOKE * BILLBOARD_INSTANCE_FLOATS);
  private readonly groundBuf = new Float32Array(MAX_GROUND * BILLBOARD_INSTANCE_FLOATS);
  private readonly groundNorBuf = new Float32Array(MAX_GROUND * 3);
  private readonly prewarmBuf = new Float32Array(BILLBOARD_INSTANCE_FLOATS);
  private readonly prewarmVel = new Float32Array([0, 1, 0]);

  private cursor = 0;
  private additiveCount = 0;
  private frameGroundCount = 0;
  private rngState = 0x9e3779b9;
  private particleScale = 1.0;
  private softFade = true;
  private cullHalfSpan = 64;

  public constructor(
    private readonly atlasTex: TextureHandle,
    private readonly map?: Pick<CompiledMap, 'getHeightAt'>,
  ) {
    for (let i = 0; i < MAX_TOTAL_POOL; i++) {
      this.pool.push({
        active: false,
        channel: 'additive',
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
    this.prewarmBuf[10] = 1;
    this.prewarmBuf[11] = 1;
  }

  public setQuality(
    cfg: Pick<
      SevenWorldQualitySettings,
      'vfxParticleScale' | 'vfxSoftParticles' | 'vfxCullHalfSpan'
    >,
  ): void {
    this.particleScale = cfg.vfxParticleScale;
    this.softFade = cfg.vfxSoftParticles;
    this.cullHalfSpan = cfg.vfxCullHalfSpan;
  }

  public getCullHalfSpan(): number {
    return this.cullHalfSpan;
  }

  public getPrewarmBatches(): readonly InstancedBillboardBatch[] {
    return [
      {
        id: 'sw.vfx.bank.additive',
        instanceData: this.prewarmBuf,
        instanceCount: 1,
        texture: this.atlasTex,
        tilesX: 4,
        tilesY: 4,
        blendMode: 'additive',
        shadingMode: 'standard',
      },
      {
        id: 'sw.vfx.bank.spark',
        instanceData: this.prewarmBuf,
        instanceCount: 1,
        blendMode: 'additive',
        shadingMode: 'spark',
        velocityData: this.prewarmVel,
        stretchFactor: 0.24,
      },
      {
        id: 'sw.vfx.bank.fire',
        instanceData: this.prewarmBuf,
        instanceCount: 1,
        blendMode: 'additive',
        shadingMode: 'fire',
      },
      {
        id: 'sw.vfx.bank.smoke',
        instanceData: this.prewarmBuf,
        instanceCount: 1,
        blendMode: 'alpha',
        shadingMode: 'smoke',
        halfRes: true,
      },
      {
        id: 'sw.vfx.bank.ground',
        instanceData: this.prewarmBuf,
        instanceCount: 1,
        texture: this.atlasTex,
        tilesX: 4,
        tilesY: 4,
        blendMode: 'additive',
        shadingMode: 'standard',
        surfaceAligned: true,
        velocityData: this.prewarmVel,
      },
    ];
  }

  public spawn(opts: SpawnVfxParticleOptions): void {
    if (!opts.alwaysSpawn && this.particleScale < 0.99 && this.rand() > this.particleScale) {
      return;
    }
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_TOTAL_POOL;
    if (!p) return;
    p.active = true;
    p.channel = opts.channel ?? 'additive';
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx ?? 0;
    p.vy = opts.vy ?? 0;
    p.vz = opts.vz ?? 0;
    p.drag = opts.drag ?? 0;
    p.gravity = opts.gravity ?? 0;
    p.elapsed = 0;
    p.duration = Math.max(0.05, opts.duration);
    p.size0 = opts.size0;
    p.size1 = opts.size1;
    p.r = opts.r;
    p.g = opts.g;
    p.b = opts.b;
    p.a = opts.a;
    p.rot = opts.rot ?? 0;
    p.rotSpeed = opts.rotSpeed ?? 0;
    p.frame = opts.frame ?? VFX_FRAME.GLOW;
  }

  /** Write a transient frame-only additive billboard directly (e.g. projectile coronas / beam flares). */
  public pushFrameAdditive(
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
    if (this.additiveCount >= MAX_ADDITIVE) return;
    this.writeBillboard(
      this.additiveBuf,
      this.additiveCount++,
      x,
      y,
      z,
      size,
      r,
      g,
      b,
      a,
      rot,
      frame,
    );
  }

  public beginFrame(): void {
    this.additiveCount = 0;
    this.frameGroundCount = 0;
  }

  /** Write a transient frame-only ground-aligned ring/decal directly into the `ground` channel. */
  public pushFrameGround(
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
    if (this.frameGroundCount >= MAX_GROUND) return;
    const no = this.frameGroundCount * 3;
    let gy = y;
    if (this.map) {
      const slope = sampleTerrainNormal(this.map, x, z, this.groundNorBuf, no);
      gy += slope * size * 0.14;
    } else {
      this.groundNorBuf[no] = 0;
      this.groundNorBuf[no + 1] = 1;
      this.groundNorBuf[no + 2] = 0;
    }
    this.writeBillboard(
      this.groundBuf,
      this.frameGroundCount++,
      x,
      gy,
      z,
      size,
      r,
      g,
      b,
      a,
      rot,
      frame,
    );
  }

  public spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    r: number,
    g: number,
    b: number,
    speed: number,
    frame: number,
    channel: VfxParticleChannel = 'additive',
  ): void {
    const scaled = Math.max(1, Math.round(count * this.particleScale));
    for (let k = 0; k < scaled; k++) {
      const ang = this.rand() * Math.PI * 2;
      const spd = (1.6 + this.rand() * 4.2) * speed;
      this.spawn({
        channel,
        x,
        y,
        z,
        vx: Math.cos(ang) * spd,
        vy: (2.0 + this.rand() * 4.5) * speed,
        vz: Math.sin(ang) * spd,
        drag: channel === 'spark' ? 1.8 : 1.6,
        gravity: channel === 'smoke' ? -0.45 : channel === 'fire' ? -0.8 : 9.5,
        duration: channel === 'smoke' ? 0.85 + this.rand() * 0.55 : 0.28 + this.rand() * 0.28,
        size0: channel === 'smoke' ? 0.55 + this.rand() * 0.3 : 0.34 + this.rand() * 0.2,
        size1: channel === 'smoke' ? 1.45 + this.rand() * 0.65 : 0.04,
        r,
        g,
        b,
        a: channel === 'smoke' ? 0.42 : 0.95,
        rot: this.rand() * 6.28,
        rotSpeed: (this.rand() - 0.5) * 4,
        frame,
        alwaysSpawn: true,
      });
    }
  }

  public spawnGroundRing(
    x: number,
    y: number,
    z: number,
    size0: number,
    size1: number,
    duration: number,
    r: number,
    g: number,
    b: number,
    a = 0.88,
    frame: number = VFX_FRAME.SHOCK_RING,
  ): void {
    this.spawn({
      channel: 'ground',
      x,
      y,
      z,
      duration,
      size0,
      size1,
      r,
      g,
      b,
      a,
      frame,
      rot: this.rand() * 6.28,
      rotSpeed: frame === VFX_FRAME.ARCANE_RUNE ? 1.15 : 0,
      alwaysSpawn: true,
    });
  }

  public stepAndPack(
    dt: number,
    simTimeSec: number,
    camTargetX: number | undefined,
    outBillboards: InstancedBillboardBatch[],
  ): number {
    let addC = this.additiveCount;
    let spkC = 0;
    let fireC = 0;
    let smkC = 0;
    let gndC = this.frameGroundCount;
    const maxSpan = this.cullHalfSpan;

    for (let i = 0; i < MAX_TOTAL_POOL; i++) {
      const p = this.pool[i];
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

      if (camTargetX !== undefined && Math.abs(p.x - camTargetX) > maxSpan) {
        continue;
      }

      const t = p.elapsed / p.duration;
      const alphaEnv = t < 0.16 ? t / 0.16 : 1 - (t - 0.16) / 0.84;
      const size = p.size0 + (p.size1 - p.size0) * t;
      const alpha = p.a * Math.max(0, alphaEnv);

      if (p.channel === 'additive') {
        if (addC < MAX_ADDITIVE) {
          this.writeBillboard(
            this.additiveBuf,
            addC++,
            p.x,
            p.y,
            p.z,
            size,
            p.r,
            p.g,
            p.b,
            alpha,
            p.rot,
            p.frame,
          );
        }
      } else if (p.channel === 'spark') {
        if (spkC < MAX_SPARK) {
          const vo = spkC * 3;
          this.sparkVelBuf[vo] = p.vx;
          this.sparkVelBuf[vo + 1] = p.vy;
          this.sparkVelBuf[vo + 2] = p.vz;
          this.writeBillboard(
            this.sparkBuf,
            spkC++,
            p.x,
            p.y,
            p.z,
            size,
            p.r,
            p.g,
            p.b,
            alpha,
            0,
            t,
          );
        }
      } else if (p.channel === 'fire') {
        if (fireC < MAX_FIRE) {
          this.writeBillboard(
            this.fireBuf,
            fireC++,
            p.x,
            p.y,
            p.z,
            size,
            p.r,
            p.g,
            p.b,
            alpha,
            p.rot,
            t,
          );
        }
      } else if (p.channel === 'smoke') {
        if (smkC < MAX_SMOKE) {
          this.writeBillboard(
            this.smokeBuf,
            smkC++,
            p.x,
            p.y,
            p.z,
            size,
            p.r,
            p.g,
            p.b,
            alpha,
            p.rot,
            t,
          );
        }
      } else if (gndC < MAX_GROUND) {
        const no = gndC * 3;
        let gy = p.y;
        if (this.map) {
          const slope = sampleTerrainNormal(this.map, p.x, p.z, this.groundNorBuf, no);
          gy += slope * size * 0.14;
        } else {
          this.groundNorBuf[no] = 0;
          this.groundNorBuf[no + 1] = 1;
          this.groundNorBuf[no + 2] = 0;
        }
        this.writeBillboard(
          this.groundBuf,
          gndC++,
          p.x,
          gy,
          p.z,
          size,
          p.r,
          p.g,
          p.b,
          alpha,
          p.rot,
          p.frame,
        );
      }
    }

    const soft = this.softFade ? 0.55 : 0;
    if (addC > 0) {
      outBillboards.push({
        id: 'sw.vfx.bank.additive',
        instanceData: this.additiveBuf,
        instanceCount: addC,
        texture: this.atlasTex,
        tilesX: 4,
        tilesY: 4,
        blendMode: 'additive',
        shadingMode: 'standard',
        softFadeDistance: soft,
      });
    }
    if (spkC > 0) {
      outBillboards.push({
        id: 'sw.vfx.bank.spark',
        instanceData: this.sparkBuf,
        instanceCount: spkC,
        blendMode: 'additive',
        shadingMode: 'spark',
        velocityData: this.sparkVelBuf,
        stretchFactor: 0.24,
        time: simTimeSec,
      });
    }
    if (fireC > 0) {
      outBillboards.push({
        id: 'sw.vfx.bank.fire',
        instanceData: this.fireBuf,
        instanceCount: fireC,
        blendMode: 'additive',
        shadingMode: 'fire',
        time: simTimeSec,
        softFadeDistance: soft,
      });
    }
    if (smkC > 0) {
      outBillboards.push({
        id: 'sw.vfx.bank.smoke',
        instanceData: this.smokeBuf,
        instanceCount: smkC,
        blendMode: 'alpha',
        shadingMode: 'smoke',
        time: simTimeSec,
        softFadeDistance: this.softFade ? 0.8 : 0,
        halfRes: true,
      });
    }
    if (gndC > 0) {
      outBillboards.push({
        id: 'sw.vfx.bank.ground',
        instanceData: this.groundBuf,
        instanceCount: gndC,
        texture: this.atlasTex,
        tilesX: 4,
        tilesY: 4,
        blendMode: 'additive',
        shadingMode: 'standard',
        surfaceAligned: true,
        velocityData: this.groundNorBuf,
      });
    }

    return addC + spkC + fireC + smkC + gndC;
  }

  private writeBillboard(
    buf: Float32Array,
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
    buf[o] = x;
    buf[o + 1] = y;
    buf[o + 2] = z;
    buf[o + 3] = size;
    buf[o + 4] = r;
    buf[o + 5] = g;
    buf[o + 6] = b;
    buf[o + 7] = a;
    buf[o + 8] = rot;
    buf[o + 9] = frame;
    buf[o + 10] = 1;
    buf[o + 11] = 1;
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
