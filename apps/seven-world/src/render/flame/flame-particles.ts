import {
  BILLBOARD_INSTANCE_FLOATS,
  type BillboardShadingMode,
  type InstancedBillboardBatch,
} from '@ure/renderer-core';
import {
  FLAME_LOD_FAR_METERS,
  FLAME_LOD_NEAR_METERS,
  type FlameProfile,
  type ResolvedFlameAnchor,
} from './flame-profile';

const MAX_SPARKS = 192;
const MAX_SMOKE = 64;

interface MutableBillboardBatch {
  readonly id: string;
  readonly instanceData: Float32Array;
  instanceCount: number;
  readonly texture?: null | undefined;
  readonly tilesX?: number | undefined;
  readonly tilesY?: number | undefined;
  readonly blendMode?: 'additive' | 'alpha' | 'premultiplied' | undefined;
  readonly shadingMode?: BillboardShadingMode | undefined;
  readonly velocityData?: Float32Array | null | undefined;
  readonly stretchFactor?: number | undefined;
  time?: number | undefined;
}

export interface FlameParticleStats {
  readonly sparkCount: number;
  readonly sparkCapacity: number;
  readonly smokeCount: number;
  readonly smokeCapacity: number;
}

/**
 * Zero-GC pooled ember + smoke particle layer for environment flames.
 *
 * Reuses the engine's existing instanced billboard pipeline (`shadingMode: 'spark'` with
 * velocity-stretched HDR needles; `'smoke'` with procedural sun-lit FBM puffs) and a compact SoA
 * pool. Emission fades smoothly with camera distance/visibility (LOD1 ~45% and LOD2 off) so
 * off-screen or distant campfires cost no particle work.
 */
export class FlameParticles {
  private readonly sparkActive = new Uint8Array(MAX_SPARKS);
  private readonly sparkX = new Float32Array(MAX_SPARKS);
  private readonly sparkY = new Float32Array(MAX_SPARKS);
  private readonly sparkZ = new Float32Array(MAX_SPARKS);
  private readonly sparkVx = new Float32Array(MAX_SPARKS);
  private readonly sparkVy = new Float32Array(MAX_SPARKS);
  private readonly sparkVz = new Float32Array(MAX_SPARKS);
  private readonly sparkAge = new Float32Array(MAX_SPARKS);
  private readonly sparkLife = new Float32Array(MAX_SPARKS);
  private readonly sparkSize0 = new Float32Array(MAX_SPARKS);
  private readonly sparkSeed = new Float32Array(MAX_SPARKS);

  private readonly smokeActive = new Uint8Array(MAX_SMOKE);
  private readonly smokeX = new Float32Array(MAX_SMOKE);
  private readonly smokeY = new Float32Array(MAX_SMOKE);
  private readonly smokeZ = new Float32Array(MAX_SMOKE);
  private readonly smokeVx = new Float32Array(MAX_SMOKE);
  private readonly smokeVy = new Float32Array(MAX_SMOKE);
  private readonly smokeVz = new Float32Array(MAX_SMOKE);
  private readonly smokeAge = new Float32Array(MAX_SMOKE);
  private readonly smokeLife = new Float32Array(MAX_SMOKE);
  private readonly smokeSize0 = new Float32Array(MAX_SMOKE);
  private readonly smokeSize1 = new Float32Array(MAX_SMOKE);
  private readonly smokeSeed = new Float32Array(MAX_SMOKE);
  private readonly smokeRot = new Float32Array(MAX_SMOKE);
  private readonly smokeRotSpeed = new Float32Array(MAX_SMOKE);

  private readonly sparkOut = new Float32Array(MAX_SPARKS * BILLBOARD_INSTANCE_FLOATS);
  private readonly sparkVelOut = new Float32Array(MAX_SPARKS * 3);
  private readonly smokeOut = new Float32Array(MAX_SMOKE * BILLBOARD_INSTANCE_FLOATS);

  private readonly sparkAccum: Float32Array;
  private readonly smokeAccum: Float32Array;
  private readonly outBatches: InstancedBillboardBatch[] = [];
  private readonly prewarmBatches: InstancedBillboardBatch[];
  private readonly sparkBatch: MutableBillboardBatch;
  private readonly smokeBatch: MutableBillboardBatch;

  private sparkCursor = 0;
  private smokeCursor = 0;
  private sparkCount = 0;
  private smokeCount = 0;
  private rngState = 0x9e3779b9;

  public constructor(private readonly anchors: readonly ResolvedFlameAnchor[]) {
    this.sparkAccum = new Float32Array(anchors.length);
    this.smokeAccum = new Float32Array(anchors.length);
    this.sparkBatch = {
      id: 'sw.flame.sparks',
      instanceData: this.sparkOut,
      instanceCount: 0,
      texture: null,
      tilesX: 1,
      tilesY: 1,
      blendMode: 'additive',
      shadingMode: 'spark',
      velocityData: this.sparkVelOut,
      stretchFactor: 0.2,
      time: 0,
    };
    this.smokeBatch = {
      id: 'sw.flame.smoke',
      instanceData: this.smokeOut,
      instanceCount: 0,
      texture: null,
      tilesX: 1,
      tilesY: 1,
      blendMode: 'premultiplied',
      shadingMode: 'smoke',
      time: 0,
    };
    this.prewarmBatches = [
      {
        id: 'sw.flame.smoke',
        instanceData: new Float32Array(BILLBOARD_INSTANCE_FLOATS),
        instanceCount: 1,
        texture: null,
        tilesX: 1,
        tilesY: 1,
        blendMode: 'premultiplied',
        shadingMode: 'smoke',
      },
      {
        id: 'sw.flame.sparks',
        instanceData: new Float32Array(BILLBOARD_INSTANCE_FLOATS),
        instanceCount: 1,
        texture: null,
        tilesX: 1,
        tilesY: 1,
        blendMode: 'additive',
        shadingMode: 'spark',
        velocityData: new Float32Array(3),
        stretchFactor: 0.2,
      },
    ];
  }

  public update(
    dt: number,
    timeSec: number,
    cameraX: number,
    cameraY: number,
    cameraZ: number,
    focusX: number,
    focusY: number,
    focusZ: number,
    nightFactor: number,
  ): void {
    const step = Math.min(Math.max(dt, 0), 0.05);
    const fwdX = focusX - cameraX;
    const fwdY = focusY - cameraY;
    const fwdZ = focusZ - cameraZ;
    const fwdLen = Math.hypot(fwdX, fwdY, fwdZ) || 1;
    const nx = fwdX / fwdLen;
    const ny = fwdY / fwdLen;
    const nz = fwdZ / fwdLen;

    if (step > 0) {
      this.emitAlongAnchors(step, cameraX, cameraY, cameraZ, nx, ny, nz);
    }
    this.updateSparks(step, timeSec, nightFactor);
    this.updateSmoke(step);
    this.sparkBatch.instanceCount = this.sparkCount;
    this.sparkBatch.time = timeSec;
    this.smokeBatch.instanceCount = this.smokeCount;
    this.smokeBatch.time = timeSec;

    this.outBatches.length = 0;
    if (this.smokeCount > 0) this.outBatches.push(this.smokeBatch);
    if (this.sparkCount > 0) this.outBatches.push(this.sparkBatch);
  }

  public getBatches(): readonly InstancedBillboardBatch[] {
    return this.outBatches;
  }

  public getPrewarmBatches(): readonly InstancedBillboardBatch[] {
    return this.prewarmBatches;
  }

  public getStats(): FlameParticleStats {
    return {
      sparkCount: this.sparkCount,
      sparkCapacity: MAX_SPARKS,
      smokeCount: this.smokeCount,
      smokeCapacity: MAX_SMOKE,
    };
  }

  private emitAlongAnchors(
    step: number,
    camX: number,
    camY: number,
    camZ: number,
    fwdX: number,
    fwdY: number,
    fwdZ: number,
  ): void {
    for (let i = 0; i < this.anchors.length; i++) {
      const a = this.anchors[i];
      if (!a || !a.enabled) continue;
      const dx = a.x - camX;
      const dy = a.y - camY;
      const dz = a.z - camZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > FLAME_LOD_FAR_METERS + 10) continue;
      const facing = dx * fwdX + dy * fwdY + dz * fwdZ;
      if (facing < -6) continue;

      let lodFactor = 1;
      if (dist > FLAME_LOD_NEAR_METERS) {
        lodFactor -= Math.min(1, (dist - FLAME_LOD_NEAR_METERS) / 10) * 0.55;
      }
      if (dist >= FLAME_LOD_FAR_METERS) {
        lodFactor = 0;
      } else if (dist > FLAME_LOD_FAR_METERS - 8) {
        lodFactor *= (FLAME_LOD_FAR_METERS - dist) / 8;
      }
      if (lodFactor <= 0.001) continue;

      const profile = a.profile;
      if (profile.sparkRate > 0) {
        const next = (this.sparkAccum[i] ?? 0) + step * profile.sparkRate * lodFactor;
        let count = Math.min(2, Math.floor(next));
        this.sparkAccum[i] = next - Math.floor(next);
        while (count-- > 0) this.spawnSpark(a, profile);
      }
      if (profile.smokeEnabled && profile.smokeRate > 0) {
        const next = (this.smokeAccum[i] ?? 0) + step * profile.smokeRate * lodFactor;
        let count = Math.min(2, Math.floor(next));
        this.smokeAccum[i] = next - Math.floor(next);
        while (count-- > 0) this.spawnSmoke(a, profile);
      }
    }
  }

  private spawnSpark(a: ResolvedFlameAnchor, profile: FlameProfile): void {
    const slot = this.findFreeSpark();
    if (slot < 0) return;
    const r1 = this.rand();
    const r2 = this.rand();
    const r3 = this.rand();
    const r4 = this.rand();
    const width = profile.width * a.scale;
    const height = profile.height * a.scale;
    this.sparkActive[slot] = 1;
    this.sparkX[slot] = a.x + (r1 - 0.5) * width * 0.52;
    this.sparkY[slot] = a.y + height * (0.16 + r2 * 0.42);
    this.sparkZ[slot] = a.z + (r3 - 0.5) * width * 0.52;
    const lateral = 0.18 + height * 0.18;
    this.sparkVx[slot] = (r4 - 0.5) * lateral * 1.7;
    this.sparkVy[slot] = (0.85 + r1 * 0.95) * (0.72 + height * 0.55);
    this.sparkVz[slot] = (r2 - 0.5) * lateral * 1.7;
    this.sparkAge[slot] = 0;
    this.sparkLife[slot] =
      profile.sparkLifeMin + r3 * (profile.sparkLifeMax - profile.sparkLifeMin);
    this.sparkSize0[slot] = profile.sparkSize * a.scale * (0.68 + r4 * 0.72);
    this.sparkSeed[slot] = r4;
  }

  private spawnSmoke(a: ResolvedFlameAnchor, profile: FlameProfile): void {
    const slot = this.findFreeSmoke();
    if (slot < 0) return;
    const r1 = this.rand();
    const r2 = this.rand();
    const r3 = this.rand();
    const r4 = this.rand();
    const width = profile.width * a.scale * profile.smokeSizeScale;
    const height = profile.height * a.scale;
    this.smokeActive[slot] = 1;
    this.smokeX[slot] = a.x + (r1 - 0.5) * width * 0.32;
    this.smokeY[slot] = a.y + height * (0.84 + r2 * 0.14);
    this.smokeZ[slot] = a.z + (r3 - 0.5) * width * 0.32;
    this.smokeVx[slot] = (r4 - 0.5) * 0.16;
    this.smokeVy[slot] = 0.26 + r1 * 0.22;
    this.smokeVz[slot] = (r2 - 0.5) * 0.16;
    this.smokeAge[slot] = 0;
    this.smokeLife[slot] = profile.smokeLife * (0.82 + r3 * 0.36);
    this.smokeSize0[slot] = width * (0.68 + r4 * 0.26);
    this.smokeSize1[slot] = width * (2.05 + r1 * 0.65);
    this.smokeSeed[slot] = r2;
    this.smokeRot[slot] = r3 * Math.PI * 2;
    this.smokeRotSpeed[slot] = (r4 - 0.5) * 0.28;
  }

  private updateSparks(step: number, timeSec: number, nightFactor: number): void {
    let outCount = 0;
    const boost = 1 + nightFactor * 0.2;
    for (let i = 0; i < MAX_SPARKS; i++) {
      if ((this.sparkActive[i] ?? 0) === 0) continue;
      const age = (this.sparkAge[i] ?? 0) + step;
      const life = this.sparkLife[i] ?? 0.001;
      if (age >= life) {
        this.sparkActive[i] = 0;
        continue;
      }
      this.sparkAge[i] = age;
      const t = age / life;
      const seed = this.sparkSeed[i] ?? 0;
      let vx = this.sparkVx[i] ?? 0;
      let vy = this.sparkVy[i] ?? 0;
      let vz = this.sparkVz[i] ?? 0;
      const drag = Math.max(0, 1 - 0.72 * step);
      vx = (vx + Math.sin(timeSec * 2.7 + seed * 17.0) * 0.32 * step) * drag;
      vy = vy * Math.max(0, 1 - 0.18 * step) + 0.2 * step;
      vz = (vz + Math.cos(timeSec * 2.3 + seed * 13.0) * 0.32 * step) * drag;
      const x = (this.sparkX[i] ?? 0) + vx * step;
      const y = (this.sparkY[i] ?? 0) + vy * step;
      const z = (this.sparkZ[i] ?? 0) + vz * step;
      this.sparkX[i] = x;
      this.sparkY[i] = y;
      this.sparkZ[i] = z;
      this.sparkVx[i] = vx;
      this.sparkVy[i] = vy;
      this.sparkVz[i] = vz;

      const size0 = this.sparkSize0[i] ?? 0.08;
      const size = Math.max(0.012, size0 * (1 - t * 0.72));
      const fade = Math.pow(1 - t, 1.2) * Math.min(1, t * 9 + 0.35);
      const flicker = 0.84 + 0.16 * Math.sin(timeSec * 26 + seed * 31);
      const o = outCount * BILLBOARD_INSTANCE_FLOATS;
      this.sparkOut[o] = x;
      this.sparkOut[o + 1] = y;
      this.sparkOut[o + 2] = z;
      this.sparkOut[o + 3] = size;
      this.sparkOut[o + 4] = 3.0 * boost * flicker;
      this.sparkOut[o + 5] = 1.18 * boost * flicker;
      this.sparkOut[o + 6] = 0.2;
      this.sparkOut[o + 7] = fade;
      this.sparkOut[o + 8] = seed * Math.PI * 2;
      this.sparkOut[o + 9] = t;
      this.sparkOut[o + 10] = 1.25;
      this.sparkOut[o + 11] = 1.0;
      const vo = outCount * 3;
      this.sparkVelOut[vo] = vx;
      this.sparkVelOut[vo + 1] = vy;
      this.sparkVelOut[vo + 2] = vz;
      outCount++;
    }
    this.sparkCount = outCount;
  }

  private updateSmoke(step: number): void {
    let outCount = 0;
    for (let i = 0; i < MAX_SMOKE; i++) {
      if ((this.smokeActive[i] ?? 0) === 0) continue;
      const age = (this.smokeAge[i] ?? 0) + step;
      const life = this.smokeLife[i] ?? 0.001;
      if (age >= life) {
        this.smokeActive[i] = 0;
        continue;
      }
      this.smokeAge[i] = age;
      const t = age / life;
      const seed = this.smokeSeed[i] ?? 0;
      let vx = this.smokeVx[i] ?? 0;
      let vy = this.smokeVy[i] ?? 0;
      let vz = this.smokeVz[i] ?? 0;
      const drag = Math.max(0, 1 - 0.34 * step);
      vx = (vx + Math.sin(age * 1.3 + seed * 12.0) * 0.06 * step) * drag;
      vz = (vz + Math.cos(age * 1.1 + seed * 9.0) * 0.06 * step) * drag;
      vy *= Math.max(0, 1 - 0.12 * step);
      const x = (this.smokeX[i] ?? 0) + vx * step;
      const y = (this.smokeY[i] ?? 0) + vy * step;
      const z = (this.smokeZ[i] ?? 0) + vz * step;
      this.smokeX[i] = x;
      this.smokeY[i] = y;
      this.smokeZ[i] = z;
      this.smokeVx[i] = vx;
      this.smokeVy[i] = vy;
      this.smokeVz[i] = vz;
      let rot = (this.smokeRot[i] ?? 0) + (this.smokeRotSpeed[i] ?? 0) * step;
      if (rot > Math.PI * 2) rot -= Math.PI * 2;
      this.smokeRot[i] = rot;

      const size0 = this.smokeSize0[i] ?? 0.3;
      const size1 = this.smokeSize1[i] ?? 0.7;
      const size = size0 + (size1 - size0) * Math.sqrt(t);
      const fadeIn = Math.min(1, t / 0.16);
      const fadeOut = 1 - Math.max(0, (t - 0.4) / 0.6);
      const alpha = 0.2 * fadeIn * fadeOut * fadeOut;
      const o = outCount * BILLBOARD_INSTANCE_FLOATS;
      this.smokeOut[o] = x;
      this.smokeOut[o + 1] = y;
      this.smokeOut[o + 2] = z;
      this.smokeOut[o + 3] = size;
      this.smokeOut[o + 4] = 0.2;
      this.smokeOut[o + 5] = 0.18;
      this.smokeOut[o + 6] = 0.17;
      this.smokeOut[o + 7] = alpha;
      this.smokeOut[o + 8] = rot;
      this.smokeOut[o + 9] = t;
      this.smokeOut[o + 10] = 1;
      this.smokeOut[o + 11] = 1;
      outCount++;
    }
    this.smokeCount = outCount;
  }

  private findFreeSpark(): number {
    for (let k = 0; k < MAX_SPARKS; k++) {
      const idx = (this.sparkCursor + k) % MAX_SPARKS;
      if ((this.sparkActive[idx] ?? 0) === 0) {
        this.sparkCursor = (idx + 1) % MAX_SPARKS;
        return idx;
      }
    }
    return -1;
  }

  private findFreeSmoke(): number {
    for (let k = 0; k < MAX_SMOKE; k++) {
      const idx = (this.smokeCursor + k) % MAX_SMOKE;
      if ((this.smokeActive[idx] ?? 0) === 0) {
        this.smokeCursor = (idx + 1) % MAX_SMOKE;
        return idx;
      }
    }
    return -1;
  }

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState >>> 8) / 16777216;
  }
}
