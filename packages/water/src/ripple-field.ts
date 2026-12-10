import { clamp } from '@ure/math';
import {
  type WaterBodyInteraction,
  type WaterDisturbanceResult,
  evaluateWaterBodyDisturbance,
} from './body-interaction';

export interface WaterRippleFieldOptions {
  /** Grid resolution per side (default `96`, producing crisp non-blobby wave rings). */
  readonly resolution?: number | undefined;
  readonly minX: number;
  readonly minZ: number;
  readonly sizeX: number;
  readonly sizeZ: number;
  /** Wave propagation stiffness in `[0.06, 0.24]` (default `0.21` for crisp water speed). */
  readonly waveStiffness?: number | undefined;
  /** Per-step energy retention in `[0.9, 0.992]` (default `0.955` to prevent jelly wobbling). */
  readonly damping?: number | undefined;
  /** Foam decay rate per second (default `1.8`). */
  readonly foamDecay?: number | undefined;
}

/**
 * Interactive 2D damped wave equation & shoreline boundary mask (ADR-0017).
 * Supports physically scaled body volume/motion wakes (`applyBodyInteraction`),
 * radial impacts (`addImpulse`), shoreline reflection, and zero-GC RGBA8 packing.
 */
export class WaterRippleField {
  public readonly resolution: number;
  public readonly minX: number;
  public readonly minZ: number;
  public readonly sizeX: number;
  public readonly sizeZ: number;

  private readonly waveStiffness: number;
  private readonly damping: number;
  private readonly foamDecay: number;

  private prevHeight: Float32Array;
  private currHeight: Float32Array;
  private nextHeight: Float32Array;
  private readonly foam: Float32Array;
  /** Normalized shoreline depth factor in `[0, 1]` (`0` = dry land/cliff, `1` = open water). */
  private readonly shoreMask: Float32Array;
  private stepAccum = 0;

  public constructor(options: WaterRippleFieldOptions) {
    this.resolution = Math.max(16, Math.min(256, Math.round(options.resolution ?? 96)));
    this.minX = options.minX;
    this.minZ = options.minZ;
    this.sizeX = Math.max(1, options.sizeX);
    this.sizeZ = Math.max(1, options.sizeZ);
    this.waveStiffness = clamp(options.waveStiffness ?? 0.21, 0.06, 0.24);
    this.damping = clamp(options.damping ?? 0.955, 0.9, 0.992);
    this.foamDecay = clamp(options.foamDecay ?? 1.8, 0.1, 6.0);

    const count = this.resolution * this.resolution;
    this.prevHeight = new Float32Array(count);
    this.currHeight = new Float32Array(count);
    this.nextHeight = new Float32Array(count);
    this.foam = new Float32Array(count);
    this.shoreMask = new Float32Array(count);
    this.shoreMask.fill(1);
  }

  /** Bake normalized shoreline depth `[0, 1]` from any terrain/seabed height callback. */
  public bakeShorelineFromHeightmap(
    getTerrainHeight: (worldX: number, worldZ: number) => number,
    waterLevel: number,
    maxShoreDepth: number = 2.6,
  ): void {
    const n = this.resolution;
    const invMax = 1 / Math.max(0.1, maxShoreDepth);
    for (let gz = 0; gz < n; gz++) {
      const wz = this.minZ + ((gz + 0.5) / n) * this.sizeZ;
      for (let gx = 0; gx < n; gx++) {
        const wx = this.minX + ((gx + 0.5) / n) * this.sizeX;
        const depth = waterLevel - getTerrainHeight(wx, wz);
        const mask = clamp(depth * invMax, 0, 1);
        const idx = gz * n + gx;
        this.shoreMask[idx] = mask;
        if (mask <= 0.01) {
          this.currHeight[idx] = 0;
          this.prevHeight[idx] = 0;
        }
      }
    }
  }

  /** Inject physically scaled wakes, micro-ripples, or splashes from body volume & velocity. */
  public applyBodyInteraction(body: WaterBodyInteraction): WaterDisturbanceResult {
    const ev = evaluateWaterBodyDisturbance(body);
    if (ev.tier === 'calm') return ev;

    if (ev.isDirectionalWake) {
      this.stampKernel(
        body.x,
        body.z,
        ev.waveRadius,
        ev.waveAmplitude,
        ev.foamAmount,
        'dipole',
        ev.dirX,
        ev.dirZ,
      );
    } else {
      this.stampKernel(
        body.x,
        body.z,
        ev.waveRadius,
        ev.waveAmplitude,
        ev.foamAmount,
        'ring',
        0,
        0,
      );
    }
    return ev;
  }

  /** Inject a radial water impulse at world `(worldX, worldZ)` with outward-traveling velocity. */
  public addImpulse(
    worldX: number,
    worldZ: number,
    radius: number = 1.4,
    strength: number = 0.6,
    foamAmount: number = 0.45,
  ): void {
    this.stampKernel(worldX, worldZ, radius, strength, foamAmount, 'bell', 0, 0);
  }

  /** Advance the 2D wave simulation using stable fixed 60 Hz substeps. */
  public step(deltaTime: number): void {
    const dt = clamp(deltaTime, 0, 0.05);
    this.stepAccum += dt;
    const fixedStep = 1 / 60;
    let steps = 0;
    while (this.stepAccum >= fixedStep && steps < 3) {
      this.stepAccum -= fixedStep;
      this.stepOnce(fixedStep);
      steps++;
    }
  }

  public sampleShoreDepthFactor(worldX: number, worldZ: number): number {
    return this.sampleFieldBilinear(this.shoreMask, worldX, worldZ, 1);
  }

  public sampleRippleHeight(worldX: number, worldZ: number): number {
    return this.sampleFieldBilinear(this.currHeight, worldX, worldZ, 0);
  }

  /** Pack GPU interaction texture (`R=nx, G=nz, B=foam, A=shoreDepth`, zero allocation). */
  public packInteractionTexture(outRgba8: Uint8Array): Uint8Array {
    const n = this.resolution;
    const curr = this.currHeight;
    const foam = this.foam;
    const shore = this.shoreMask;

    for (let gz = 0; gz < n; gz++) {
      const zm = Math.max(0, gz - 1);
      const zp = Math.min(n - 1, gz + 1);
      for (let gx = 0; gx < n; gx++) {
        const xm = Math.max(0, gx - 1);
        const xp = Math.min(n - 1, gx + 1);
        const idx = gz * n + gx;

        const dhx = ((curr[gz * n + xp] ?? 0) - (curr[gz * n + xm] ?? 0)) * 2.6;
        const dhz = ((curr[zp * n + gx] ?? 0) - (curr[zm * n + gx] ?? 0)) * 2.6;
        const nx = clamp(-dhx, -1, 1);
        const nz = clamp(-dhz, -1, 1);

        const p = idx * 4;
        outRgba8[p] = Math.round((nx * 0.5 + 0.5) * 255);
        outRgba8[p + 1] = Math.round((nz * 0.5 + 0.5) * 255);
        outRgba8[p + 2] = Math.round(clamp(foam[idx] ?? 0, 0, 1) * 255);
        outRgba8[p + 3] = Math.round(clamp(shore[idx] ?? 1, 0, 1) * 255);
      }
    }
    return outRgba8;
  }

  public clearRipples(): void {
    this.prevHeight.fill(0);
    this.currHeight.fill(0);
    this.nextHeight.fill(0);
    this.foam.fill(0);
  }

  private stampKernel(
    wx: number,
    wz: number,
    radius: number,
    amp: number,
    foamAmount: number,
    mode: 'bell' | 'dipole' | 'ring',
    dirX: number,
    dirZ: number,
  ): void {
    const n = this.resolution;
    const u = (wx - this.minX) / this.sizeX;
    const v = (wz - this.minZ) / this.sizeZ;
    if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) return;

    const cx = u * n - 0.5;
    const cz = v * n - 0.5;
    const radX = Math.max(1.2, (radius / this.sizeX) * n);
    const radZ = Math.max(1.2, (radius / this.sizeZ) * n);
    const x0 = Math.max(1, Math.floor(cx - radX));
    const x1 = Math.min(n - 2, Math.ceil(cx + radX));
    const z0 = Math.max(1, Math.floor(cz - radZ));
    const z1 = Math.min(n - 2, Math.ceil(cz + radZ));

    for (let gz = z0; gz <= z1; gz++) {
      const dz = (gz - cz) / radZ;
      for (let gx = x0; gx <= x1; gx++) {
        const dx = (gx - cx) / radX;
        const r = Math.hypot(dx, dz);
        if (r >= 1) continue;
        const idx = gz * n + gx;
        const shore = this.shoreMask[idx] ?? 1;
        if (shore <= 0.01) continue;

        const env = 0.5 * (1 + Math.cos(r * Math.PI));
        let delta = 0;
        let prevWeight = 0;
        let fMask = 0;

        if (mode === 'dipole') {
          const along = dx * dirX + dz * dirZ;
          const q = (1 - r) * (1 - r);
          delta = along * q * amp * 1.45 * shore;
          fMask = along < 0.15 ? q : 0;
        } else if (mode === 'ring') {
          delta = -Math.cos(r * Math.PI * 1.65) * env * amp * shore;
          prevWeight = 0.25;
          fMask = Math.exp(-Math.pow((r - 0.52) * 3.6, 2));
        } else {
          delta = env * (1.0 - 0.35 * r * r) * amp * shore;
          prevWeight = 0.42;
          fMask = env * env;
        }

        this.currHeight[idx] = clamp((this.currHeight[idx] ?? 0) + delta, -1.4, 1.4);
        if (prevWeight > 0) {
          this.prevHeight[idx] = clamp((this.prevHeight[idx] ?? 0) + delta * prevWeight, -1.4, 1.4);
        }
        if (foamAmount > 0.001 && fMask > 0) {
          this.foam[idx] = clamp((this.foam[idx] ?? 0) + fMask * foamAmount * shore, 0, 1);
        }
      }
    }
  }

  private stepOnce(dt: number): void {
    const n = this.resolution;
    const prev = this.prevHeight;
    const curr = this.currHeight;
    const next = this.nextHeight;
    const shore = this.shoreMask;
    const foam = this.foam;
    const c2 = this.waveStiffness;
    const damp = this.damping;
    const fDecay = Math.max(0, 1 - this.foamDecay * dt);

    for (let gz = 1; gz < n - 1; gz++) {
      const row = gz * n;
      for (let gx = 1; gx < n - 1; gx++) {
        const idx = row + gx;
        const s = shore[idx] ?? 1;
        if (s <= 0.01) {
          next[idx] = 0;
          foam[idx] = (foam[idx] ?? 0) * fDecay;
          continue;
        }
        const center = curr[idx] ?? 0;
        const laplacian =
          (curr[idx - 1] ?? 0) +
          (curr[idx + 1] ?? 0) +
          (curr[idx - n] ?? 0) +
          (curr[idx + n] ?? 0) -
          4 * center;
        const hNext = (2 * center - (prev[idx] ?? 0) + c2 * laplacian) * damp;
        next[idx] = Math.abs(hNext) < 1e-4 ? 0 : clamp(hNext, -1.4, 1.4);
        const speed = Math.abs(hNext - center);
        const splashBoost = speed > 0.055 ? (speed - 0.055) * 0.42 : 0;
        foam[idx] = clamp((foam[idx] ?? 0) * fDecay + splashBoost, 0, 1);
      }
    }

    this.prevHeight = curr;
    this.currHeight = next;
    this.nextHeight = prev;
  }

  private sampleFieldBilinear(
    field: Float32Array,
    worldX: number,
    worldZ: number,
    fallback: number,
  ): number {
    const u = (worldX - this.minX) / this.sizeX;
    const v = (worldZ - this.minZ) / this.sizeZ;
    if (u < 0 || u > 1 || v < 0 || v > 1) return fallback;

    const n = this.resolution;
    const fx = clamp(u * n - 0.5, 0, n - 1.0001);
    const fz = clamp(v * n - 0.5, 0, n - 1.0001);
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(n - 1, x0 + 1);
    const z1 = Math.min(n - 1, z0 + 1);
    const tx = fx - x0;
    const tz = fz - z0;

    const v00 = field[z0 * n + x0] ?? fallback;
    const v10 = field[z0 * n + x1] ?? fallback;
    const v01 = field[z1 * n + x0] ?? fallback;
    const v11 = field[z1 * n + x1] ?? fallback;
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    return a + (b - a) * tz;
  }
}
