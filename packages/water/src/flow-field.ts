import { clamp, smoothstep } from '@ure/math';

export interface WaterFlowObstacle {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly strength?: number | undefined;
}

export interface WaterFlowSample {
  vx: number;
  vz: number;
  speed: number;
  relief: number;
}

export interface WaterFlowFieldOptions {
  /** Grid resolution per side (`16..256`, default `96`). */
  readonly resolution?: number | undefined;
  readonly minX: number;
  readonly minZ: number;
  readonly sizeX: number;
  readonly sizeZ: number;
  /** Base downstream flow direction X (default `0`). */
  readonly flowDirX?: number | undefined;
  /** Base downstream flow direction Z (default `1`). */
  readonly flowDirZ?: number | undefined;
  /** Normalized base current speed multiplier (`0..1`, default `1`). */
  readonly baseSpeed?: number | undefined;
  /** Water depth over which current slows down along shallow banks (meters, default `2.4`). */
  readonly bankSlowWidth?: number | undefined;
  /** Tangential deflection strength around banks and obstacles (`[0, 1]`, default `0.85`). */
  readonly deflectionStrength?: number | undefined;
}

/**
 * Deterministic 2D bank- and obstacle-deflected river flow field (ADR-0136).
 * Bakes tangent-wrapped stream velocity vectors (`vx, vz`), speed attenuation (`speedMask`),
 * and optional submerged bed relief (`bedRelief`) into a reusable RGBA8 flow map for
 * Vlachos dual-phase shader advection and CPU floating-prop drift.
 */
export class WaterFlowField {
  public readonly resolution: number;
  public readonly minX: number;
  public readonly minZ: number;
  public readonly sizeX: number;
  public readonly sizeZ: number;

  private readonly baseDirX: number;
  private readonly baseDirZ: number;
  private readonly baseSpeed: number;
  private readonly bankSlowWidth: number;
  private readonly deflectionStrength: number;

  private readonly rawDepth: Float32Array;
  private readonly effDepth: Float32Array;
  private readonly vx: Float32Array;
  private readonly vz: Float32Array;
  private readonly speedMask: Float32Array;
  private readonly bedRelief: Float32Array;
  private readonly scratchX: Float32Array;
  private readonly scratchZ: Float32Array;

  public constructor(options: WaterFlowFieldOptions) {
    this.resolution = Math.max(16, Math.min(256, Math.round(options.resolution ?? 96)));
    this.minX = options.minX;
    this.minZ = options.minZ;
    this.sizeX = Math.max(1, options.sizeX);
    this.sizeZ = Math.max(1, options.sizeZ);

    const dx = options.flowDirX ?? 0;
    const dz = options.flowDirZ ?? 1;
    const dLen = Math.hypot(dx, dz) || 1;
    this.baseDirX = dx / dLen;
    this.baseDirZ = dz / dLen;
    this.baseSpeed = clamp(options.baseSpeed ?? 1, 0, 1);
    this.bankSlowWidth = Math.max(0.1, options.bankSlowWidth ?? 2.4);
    this.deflectionStrength = clamp(options.deflectionStrength ?? 0.85, 0, 1);

    const count = this.resolution * this.resolution;
    this.rawDepth = new Float32Array(count);
    this.effDepth = new Float32Array(count);
    this.vx = new Float32Array(count);
    this.vz = new Float32Array(count);
    this.speedMask = new Float32Array(count);
    this.bedRelief = new Float32Array(count);
    this.bedRelief.fill(0.5);
    this.scratchX = new Float32Array(count);
    this.scratchZ = new Float32Array(count);
  }

  /**
   * Bake river velocity, bank slowdown, and obstacle deflection from any terrain height callback.
   * Obstacles attenuate effective depth smoothly so streamlines curve tangentially around piers,
   * river stairs, boulders, and pools without hard seams.
   */
  public bakeFromHeightmap(
    getTerrainHeight: (worldX: number, worldZ: number) => number,
    waterLevel: number,
    obstacles: readonly WaterFlowObstacle[] = [],
    evaluateBedRelief?: (worldX: number, worldZ: number, depth: number) => number,
  ): void {
    const n = this.resolution;
    const cellX = this.sizeX / n;
    const cellZ = this.sizeZ / n;

    // 1. Sample terrain depth & apply smooth obstacle falloffs.
    for (let gz = 0; gz < n; gz++) {
      const wz = this.minZ + ((gz + 0.5) / n) * this.sizeZ;
      for (let gx = 0; gx < n; gx++) {
        const wx = this.minX + ((gx + 0.5) / n) * this.sizeX;
        const idx = gz * n + gx;
        const depth = Math.max(0, waterLevel - getTerrainHeight(wx, wz));
        this.rawDepth[idx] = depth;

        let eff = depth;
        if (eff > 0.005 && obstacles.length > 0) {
          for (let i = 0; i < obstacles.length; i++) {
            const obs = obstacles[i];
            if (!obs) continue;
            const r = Math.max(0.1, obs.radius);
            const dist = Math.hypot(wx - obs.x, wz - obs.z);
            const falloff = smoothstep(0.0, r, dist - r * 0.35);
            const str = clamp(obs.strength ?? 1, 0, 1);
            eff *= 1 - (1 - falloff) * str;
          }
        }
        this.effDepth[idx] = eff;
        this.bedRelief[idx] = clamp(
          evaluateBedRelief ? evaluateBedRelief(wx, wz, depth) : 0.5,
          0,
          1,
        );
      }
    }

    // 2. Compute central-difference depth gradient & bend flow along bank/obstacle tangents.
    for (let gz = 0; gz < n; gz++) {
      const zm = Math.max(0, gz - 1);
      const zp = Math.min(n - 1, gz + 1);
      for (let gx = 0; gx < n; gx++) {
        const xm = Math.max(0, gx - 1);
        const xp = Math.min(n - 1, gx + 1);
        const idx = gz * n + gx;
        const d = this.effDepth[idx] ?? 0;
        if (d <= 0.005) {
          this.vx[idx] = 0;
          this.vz[idx] = 0;
          this.speedMask[idx] = 0;
          continue;
        }

        const gxD =
          ((this.effDepth[gz * n + xp] ?? d) - (this.effDepth[gz * n + xm] ?? d)) / (2 * cellX);
        const gzD =
          ((this.effDepth[zp * n + gx] ?? d) - (this.effDepth[zm * n + gx] ?? d)) / (2 * cellZ);
        const bankT = smoothstep(0.01, this.bankSlowWidth, d);
        const speed = 0.14 + 0.86 * bankT;

        let dirX = this.baseDirX;
        let dirZ = this.baseDirZ;
        const gLen = Math.hypot(gxD, gzD);
        if (gLen > 1e-4) {
          // Unit inward normal points toward deeper water; tangent is orthogonal to gradient.
          const nx = gxD / gLen;
          const nz = gzD / gLen;
          let tx = -nz;
          let tz = nx;
          if (tx * this.baseDirX + tz * this.baseDirZ < 0) {
            tx = -tx;
            tz = -tz;
          }
          const blend = (1 - bankT) * this.deflectionStrength;
          const mx = dirX + (tx - dirX) * blend;
          const mz = dirZ + (tz - dirZ) * blend;
          const mLen = Math.hypot(mx, mz);
          if (mLen > 1e-5) {
            dirX = mx / mLen;
            dirZ = mz / mLen;
          }
        }

        this.vx[idx] = dirX * speed * this.baseSpeed;
        this.vz[idx] = dirZ * speed * this.baseSpeed;
        this.speedMask[idx] = speed;
      }
    }

    // 3. Single 3×3 neighbor smoothing pass over wet cells for silky curved streamlines.
    this.scratchX.set(this.vx);
    this.scratchZ.set(this.vz);
    for (let gz = 0; gz < n; gz++) {
      for (let gx = 0; gx < n; gx++) {
        const idx = gz * n + gx;
        if ((this.effDepth[idx] ?? 0) <= 0.005) continue;
        let sx = 0;
        let sz = 0;
        let wSum = 0;
        for (let oz = -1; oz <= 1; oz++) {
          const nz = gz + oz;
          if (nz < 0 || nz >= n) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = gx + ox;
            if (nx < 0 || nx >= n) continue;
            const nIdx = nz * n + nx;
            if ((this.effDepth[nIdx] ?? 0) <= 0.005) continue;
            const w = ox === 0 && oz === 0 ? 4 : ox === 0 || oz === 0 ? 2 : 1;
            sx += (this.scratchX[nIdx] ?? 0) * w;
            sz += (this.scratchZ[nIdx] ?? 0) * w;
            wSum += w;
          }
        }
        if (wSum > 0) {
          this.vx[idx] = sx / wSum;
          this.vz[idx] = sz / wSum;
        }
      }
    }
  }

  /** Zero-GC bilinear sample of velocity, speed mask, and bed relief at world `(worldX, worldZ)`. */
  public sampleFlow(worldX: number, worldZ: number, out: WaterFlowSample): WaterFlowSample {
    const n = this.resolution;
    const fx = clamp(((worldX - this.minX) / this.sizeX) * n - 0.5, 0, n - 1);
    const fz = clamp(((worldZ - this.minZ) / this.sizeZ) * n - 0.5, 0, n - 1);
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(n - 1, x0 + 1);
    const z1 = Math.min(n - 1, z0 + 1);
    const tx = fx - x0;
    const tz = fz - z0;

    const i00 = z0 * n + x0;
    const i10 = z0 * n + x1;
    const i01 = z1 * n + x0;
    const i11 = z1 * n + x1;

    const bilerp = (arr: Float32Array): number => {
      const a = (arr[i00] ?? 0) + ((arr[i10] ?? 0) - (arr[i00] ?? 0)) * tx;
      const b = (arr[i01] ?? 0) + ((arr[i11] ?? 0) - (arr[i01] ?? 0)) * tx;
      return a + (b - a) * tz;
    };

    out.vx = bilerp(this.vx);
    out.vz = bilerp(this.vz);
    out.speed = bilerp(this.speedMask);
    out.relief = bilerp(this.bedRelief);
    return out;
  }

  /** Pack flow map into `RGBA8` (`R=vx, G=vz, B=speedMask, A=bedRelief`, zero allocation). */
  public packFlowTexture(outRgba8: Uint8Array): Uint8Array {
    const count = this.resolution * this.resolution;
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      outRgba8[p] = Math.round(clamp((this.vx[i] ?? 0) * 0.5 + 0.5, 0, 1) * 255);
      outRgba8[p + 1] = Math.round(clamp((this.vz[i] ?? 0) * 0.5 + 0.5, 0, 1) * 255);
      outRgba8[p + 2] = Math.round(clamp(this.speedMask[i] ?? 0, 0, 1) * 255);
      outRgba8[p + 3] = Math.round(clamp(this.bedRelief[i] ?? 0.5, 0, 1) * 255);
    }
    return outRgba8;
  }
}
