import { type Vec3Like, Vector3, clamp } from '@ure/math';

export interface WindFieldOptions {
  /** Primary horizontal wind direction (automatically normalized, default `(0.85, 0, 0.52)`). */
  readonly direction?: Vec3Like | undefined;
  /** Steady wind speed in m/s (`[0, 30]`, default `4.2`). */
  readonly speed?: number | undefined;
  /** Gust amplitude multiplier relative to base speed (`[0, 2]`, default `0.55`). */
  readonly gustStrength?: number | undefined;
  /** Gust wave frequency in Hz (`[0.05, 4]`, default `0.65`). */
  readonly gustFrequency?: number | undefined;
  /** High-frequency turbulence amplitude (`[0, 2]`, default `0.45`). */
  readonly turbulence?: number | undefined;
}

export interface WindImpulseInput {
  readonly position: Vec3Like;
  readonly radius: number;
  readonly strength: number;
  readonly duration: number;
}

export interface ActiveWindImpulse {
  readonly position: Vector3;
  readonly radius: number;
  readonly strength: number;
  readonly duration: number;
  age: number;
}

/**
 * Unified Global & Localized Wind Field (`@ure/dynamics`, ADR-0023).
 *
 * Drives CPU soft-body cloth aerodynamics and packs identical parameters for GPU instanced grass
 * and hierarchical wind-animated trees so every dynamic element responds in unison.
 */
export class WindField {
  public readonly direction = new Vector3(0.85, 0, 0.52).normalize();
  public speed: number;
  public gustStrength: number;
  public gustFrequency: number;
  public turbulence: number;
  public time = 0;

  private readonly impulses: ActiveWindImpulse[] = [];

  public constructor(options: WindFieldOptions = {}) {
    if (options.direction) {
      this.setDirection(options.direction);
    }
    this.speed = Math.max(0, options.speed ?? 4.2);
    this.gustStrength = clamp(options.gustStrength ?? 0.55, 0, 2.5);
    this.gustFrequency = clamp(options.gustFrequency ?? 0.65, 0.05, 5);
    this.turbulence = clamp(options.turbulence ?? 0.45, 0, 2.5);
  }

  public setDirection(dir: Vec3Like): void {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len > 1e-5) {
      this.direction.set(dir.x / len, dir.y / len, dir.z / len);
    }
  }

  public setDirectionAngle(azimuthRad: number): void {
    this.direction.set(Math.cos(azimuthRad), 0, Math.sin(azimuthRad));
  }

  /** Inject a transient radial shockwave wind burst (ripples grass, snaps cloth, shakes trees). */
  public addImpulse(input: WindImpulseInput): void {
    this.impulses.push({
      position: new Vector3(input.position.x, input.position.y, input.position.z),
      radius: Math.max(0.5, input.radius),
      strength: input.strength,
      duration: Math.max(0.1, input.duration),
      age: 0,
    });
    if (this.impulses.length > 6) {
      this.impulses.shift();
    }
  }

  public get activeImpulses(): readonly ActiveWindImpulse[] {
    return this.impulses;
  }

  public update(deltaTime: number): void {
    const dt = clamp(deltaTime, 0, 0.1);
    this.time += dt;
    for (let i = this.impulses.length - 1; i >= 0; i--) {
      const imp = this.impulses[i];
      if (!imp) continue;
      imp.age += dt;
      if (imp.age >= imp.duration) {
        this.impulses.splice(i, 1);
      }
    }
  }

  /**
   * Sample world-space wind velocity vector `(m/s)` at `(x, y, z)` into `out` (zero heap allocations).
   */
  public sampleWind(x: number, y: number, z: number, out: Vector3): Vector3 {
    const dx = this.direction.x;
    const dy = this.direction.y;
    const dz = this.direction.z;

    // Traveling primary gust wave moving along the wind direction
    const along = x * dx + z * dz;
    const cross = -x * dz + z * dx;
    const t = this.time;
    const wPhase = along * 0.22 - t * (1.8 + this.speed * 0.28) * this.gustFrequency;
    const gust = 0.5 + 0.5 * Math.sin(wPhase) * Math.cos(cross * 0.17 - t * 0.7);
    const speedMag = this.speed * (1 + (gust - 0.35) * this.gustStrength);

    // Multi-harmonic curl-like cross-breeze turbulence
    const turbA = Math.sin(x * 0.9 + t * 3.1 + y * 0.7) * Math.cos(z * 0.85 - t * 2.4);
    const turbB = Math.sin(z * 1.15 + t * 3.7 - x * 0.6) * Math.cos(y * 1.3 + t * 2.1);
    const turbScale = this.turbulence * (0.65 + this.speed * 0.22);

    let wx = dx * speedMag + (-dz * turbA + dx * turbB * 0.45) * turbScale;
    let wy = dy * speedMag + turbB * 0.38 * turbScale;
    let wz = dz * speedMag + (dx * turbA + dz * turbB * 0.45) * turbScale;

    // Accumulate decaying radial shockwave wind impulses
    for (let i = 0; i < this.impulses.length; i++) {
      const imp = this.impulses[i];
      if (!imp) continue;
      const rx = x - imp.position.x;
      const ry = y - imp.position.y;
      const rz = z - imp.position.z;
      const dist = Math.hypot(rx, ry, rz);
      if (dist >= imp.radius || dist < 1e-4) continue;
      const normT = clamp(imp.age / imp.duration, 0, 1);
      const waveFront = normT * imp.radius;
      const ringFalloff = Math.exp(-Math.pow((dist - waveFront) / (imp.radius * 0.28), 2));
      const env = (1 - normT) * (1 - dist / imp.radius);
      const push = imp.strength * (0.45 * env + 0.85 * ringFalloff * (1 - normT));
      const invD = 1 / dist;
      wx += rx * invD * push;
      wy += (ry * invD * 0.35 + 0.22) * push;
      wz += rz * invD * push;
    }

    return out.set(wx, wy, wz);
  }
}
