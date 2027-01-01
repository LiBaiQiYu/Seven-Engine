import { deformLocalPoint } from './body-deformation';
import type { InterpolatedInertiaState } from './inertia-controller';
import type { MotionKinematicsSnapshot } from './motion-dynamics';
import { SINGULARITY_CHEST_LOCAL, type SingularityVec3Out } from './singularity-types';

export const ORBIT_DEBRIS_PER_UNIT = 12;
export const ORBIT_DROPLETS_PER_UNIT = 20;
export const ORBIT_MOTES_PER_UNIT = 18;

export interface OrbitingDebrisBody {
  baseRadius: number;
  radius: number;
  theta: number;
  omega: number;
  inclination: number;
  ascNode: number;
  verticalOffset: number;
  bobPhase: number;
  scale: number;
  tumbleX: number;
  tumbleY: number;
  tumbleZ: number;
  tumbleSpeedX: number;
  tumbleSpeedY: number;
  tumbleSpeedZ: number;
  localX: number;
  localY: number;
  localZ: number;
}

export interface RayleighDropletBody {
  cyclePhase: number;
  cycleSpeed: number;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  orbitRadius: number;
  orbitOmega: number;
  orbitTilt: number;
  baseScale: number;
  stretchY: number;
  scale: number;
  localX: number;
  localY: number;
  localZ: number;
  dirX: number;
  dirY: number;
  dirZ: number;
}

export interface OrbitingMoteBody {
  baseRadius: number;
  radius: number;
  theta: number;
  omega: number;
  yOffset: number;
  bobAmp: number;
  bobFreq: number;
  phase: number;
  size: number;
  tintMix: number;
  localX: number;
  localY: number;
  localZ: number;
}

function nextSeed(state: { s: number }): number {
  let x = state.s | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.s = x;
  return (x >>> 0) / 4294967296;
}

const DROPLET_ANCHORS: readonly (readonly [number, number, number])[] = [
  [0.88, 1.05, 0.42], // Left claw tips
  [-1.24, 1.06, 0.34], // Right elongated claw tips
  [0.54, 2.9, -0.22], // Scythe head crest tip
  [1.12, 2.42, -0.34], // Left shoulder crest wisp
  [-1.22, 1.88, -0.32], // Right shoulder shear fin
  [-0.88, 0.36, 0.24], // Curled pierced lower tail hook
  [0.98, 0.24, -0.18], // Left rear skirt whip
];

/**
 * Deterministic zero-GC local gravitational & Kerr frame-dragging field centered on
 * Enigma's chest singularity. Drives:
 * - 12 matte orbiting dark-rock meteoroids in open negative space (hard-vs-wet contrast)
 * - 20 Rayleigh-Plateau pinch-off fluid droplets (bud -> neck -> detach -> orbit -> re-merge)
 * - 18 sparse pinpoint cosmic motes
 */
export class GravitationalField {
  public readonly debris: OrbitingDebrisBody[] = [];
  public readonly droplets: RayleighDropletBody[] = [];
  public readonly motes: OrbitingMoteBody[] = [];
  private readonly cx = SINGULARITY_CHEST_LOCAL[0];
  private readonly cy = SINGULARITY_CHEST_LOCAL[1];
  private readonly cz = SINGULARITY_CHEST_LOCAL[2];
  private lagX = 0;
  private lagY = 0;
  private lagZ = 0;
  private readonly anchorLocal: SingularityVec3Out = { x: 0, y: 0, z: 0 };

  public constructor(seed = 0x9e3779b9) {
    const rng = { s: seed | 0 || 1 };
    for (let i = 0; i < ORBIT_DEBRIS_PER_UNIT; i++) {
      // Strictly keep asteroids outside torso negative space (radius >= 0.96)
      const isHeroRock = i < 4;
      const isLower = i >= 7;
      const baseRadius = isHeroRock
        ? 1.08 + nextSeed(rng) * 0.56
        : isLower
          ? 1.02 + nextSeed(rng) * 0.68
          : 1.0 + nextSeed(rng) * 0.72;
      const yBase = isLower ? -1.56 + nextSeed(rng) * 0.85 : -0.45 + nextSeed(rng) * 1.25;
      const scale = isHeroRock ? 0.095 + nextSeed(rng) * 0.035 : 0.038 + nextSeed(rng) * 0.034;
      this.debris.push({
        baseRadius,
        radius: baseRadius,
        theta: (i / ORBIT_DEBRIS_PER_UNIT) * Math.PI * 2 + nextSeed(rng) * 0.42,
        omega: (0.32 + nextSeed(rng) * 0.52) * (i % 3 === 0 ? -1 : 1),
        inclination: (nextSeed(rng) - 0.5) * 0.76,
        ascNode: nextSeed(rng) * Math.PI * 2,
        verticalOffset: yBase,
        bobPhase: nextSeed(rng) * Math.PI * 2,
        scale,
        tumbleX: nextSeed(rng) * Math.PI * 2,
        tumbleY: nextSeed(rng) * Math.PI * 2,
        tumbleZ: nextSeed(rng) * Math.PI * 2,
        tumbleSpeedX: (nextSeed(rng) - 0.5) * 1.1,
        tumbleSpeedY: 0.25 + nextSeed(rng) * 0.95,
        tumbleSpeedZ: (nextSeed(rng) - 0.5) * 0.9,
        localX: 0,
        localY: 0,
        localZ: 0,
      });
    }

    for (let i = 0; i < ORBIT_DROPLETS_PER_UNIT; i++) {
      const anchor = DROPLET_ANCHORS[i % DROPLET_ANCHORS.length] ?? [0.8, 1.1, 0.3];
      this.droplets.push({
        cyclePhase: (i / ORBIT_DROPLETS_PER_UNIT) * Math.PI * 2 + nextSeed(rng) * 0.5,
        cycleSpeed: 0.58 + nextSeed(rng) * 0.75,
        anchorX: anchor[0] + (nextSeed(rng) - 0.5) * 0.22,
        anchorY: anchor[1] + (nextSeed(rng) - 0.5) * 0.24,
        anchorZ: anchor[2] + (nextSeed(rng) - 0.5) * 0.2,
        orbitRadius: 0.24 + nextSeed(rng) * 0.42,
        orbitOmega: (0.9 + nextSeed(rng) * 1.2) * (i % 2 === 0 ? 1 : -1),
        orbitTilt: (nextSeed(rng) - 0.5) * 0.9,
        baseScale: 0.045 + nextSeed(rng) * 0.055,
        stretchY: 1,
        scale: 0.05,
        localX: anchor[0],
        localY: anchor[1],
        localZ: anchor[2],
        dirX: 0,
        dirY: 1,
        dirZ: 0,
      });
    }

    for (let i = 0; i < ORBIT_MOTES_PER_UNIT; i++) {
      const baseRadius = 0.8 + nextSeed(rng) * 0.92;
      this.motes.push({
        baseRadius,
        radius: baseRadius,
        theta: (i / ORBIT_MOTES_PER_UNIT) * Math.PI * 2 + nextSeed(rng) * 0.5,
        omega: 0.55 + nextSeed(rng) * 0.88,
        yOffset: -1.65 + nextSeed(rng) * 2.65,
        bobAmp: 0.06 + nextSeed(rng) * 0.14,
        bobFreq: 0.8 + nextSeed(rng) * 1.4,
        phase: nextSeed(rng) * Math.PI * 2,
        size: 0.036 + nextSeed(rng) * 0.048,
        tintMix: nextSeed(rng),
        localX: 0,
        localY: 0,
        localZ: 0,
      });
    }
    this.update(0, 0, 0, 0, 0, 0, 0);
  }

  /**
   * Evaluate local gravitational acceleration + Kerr frame-dragging swirl + soft core repulsion.
   * Zero allocations; writes into `out`.
   */
  public sampleLocalAcceleration(
    lx: number,
    ly: number,
    lz: number,
    vx: number,
    vy: number,
    vz: number,
    intensity: number,
    swirlGain: number,
    out: SingularityVec3Out,
  ): void {
    const dx = this.cx - lx;
    const dy = this.cy - ly;
    const dz = this.cz - lz;
    const distSq = dx * dx + dy * dy + dz * dz + 0.04;
    const dist = Math.sqrt(distSq);
    const invD = 1 / dist;
    const rMin = 0.42;
    const attract = (intensity * 2.4) / distSq;
    const repel = dist < rMin ? (rMin - dist) * 12.0 * intensity : 0;
    const radial = attract - repel;
    const tx = -dz * invD;
    const tz = dx * invD;
    const swirl = (swirlGain * 1.35) / (0.35 + dist);
    const lift = ly < 1.1 ? (1.1 - ly) * 0.55 * intensity : 0;
    out.x = dx * invD * radial + tx * swirl - vx * 1.15;
    out.y = dy * invD * radial + lift - vy * 1.15;
    out.z = dz * invD * radial + tz * swirl - vz * 1.15;
  }

  /** Advance asteroids, Rayleigh-Plateau pinch-off droplets, and motes (zero GC). */
  public update(
    dt: number,
    simTimeSec: number,
    localVelX: number,
    localVelZ: number,
    castEnergy: number,
    channelEnergy: number,
    turnRate: number,
    kin: MotionKinematicsSnapshot | null = null,
    inertia: InterpolatedInertiaState | null = null,
    tipLagFactor = 1.0,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const damp = 1 - Math.exp(-safeDt * 6.5);
    const decelImpulse = kin?.decelImpulse ?? 0;
    const alongAccel = kin
      ? kin.localAccZ * kin.localMoveDirZ + kin.localAccX * kin.localMoveDirX
      : 0;
    const accelBoost = alongAccel > 2.5 ? Math.min(1, (alongAccel - 2.5) / 10) : 0;

    // Combine velocity drag, inertia zone lag & sudden-stop forward swing
    const targetLagX = inertia
      ? inertia.outerX * 0.65
      : Math.max(-0.36, Math.min(0.36, -localVelX * 0.055));
    const targetLagZ = inertia
      ? inertia.outerZ * 0.65
      : Math.max(-0.36, Math.min(0.36, -localVelZ * 0.055));
    const targetLagY = castEnergy * 0.08 + channelEnergy * 0.14 - decelImpulse * 0.08;
    this.lagX += (targetLagX - this.lagX) * (safeDt > 0 ? damp : 1);
    this.lagY += (targetLagY - this.lagY) * (safeDt > 0 ? damp : 1);
    this.lagZ += (targetLagZ - this.lagZ) * (safeDt > 0 ? damp : 1);

    const speedBoost =
      1 + castEnergy * 1.35 + channelEnergy * 3.4 + Math.abs(turnRate) * 0.18 + accelBoost * 0.45;
    const centrifugalFlare = Math.min(0.28, Math.abs(turnRate) * 0.048);
    // SuddenStop pulls droplets inward (re-absorption); accelerating lets outer droplets detach farther!
    const radialScale = Math.max(
      0.66,
      1 - castEnergy * 0.12 - channelEnergy * 0.24 + centrifugalFlare - decelImpulse * 0.14,
    );
    const dropletDetachScale = Math.max(
      0.42,
      1 + channelEnergy * 0.65 + accelBoost * 0.48 - decelImpulse * 0.35 + centrifugalFlare * 0.7,
    );

    for (let i = 0; i < this.debris.length; i++) {
      const d = this.debris[i];
      if (!d) continue;
      d.theta += d.omega * speedBoost * safeDt;
      d.tumbleX += d.tumbleSpeedX * speedBoost * safeDt;
      d.tumbleY += d.tumbleSpeedY * speedBoost * safeDt;
      d.tumbleZ += d.tumbleSpeedZ * speedBoost * safeDt;
      d.radius = d.baseRadius * radialScale;

      const cosA = Math.cos(d.ascNode);
      const sinA = Math.sin(d.ascNode);
      const cosT = Math.cos(d.theta);
      const sinT = Math.sin(d.theta);
      const ox = d.radius * cosT;
      const oz = d.radius * sinT;
      const oy = Math.sin(d.theta) * d.radius * Math.sin(d.inclination);
      const rx = ox * cosA - oz * sinA;
      const rz = ox * sinA + oz * cosA;
      const bob = Math.sin(simTimeSec * 1.35 + d.bobPhase) * 0.07;

      d.localX = this.cx + rx + this.lagX * (0.45 + d.baseRadius * 0.3);
      d.localY = Math.max(0.18, this.cy + d.verticalOffset + oy + bob + this.lagY * 0.3);
      d.localZ = this.cz + rz + this.lagZ * (0.45 + d.baseRadius * 0.3);
    }

    // 5-stage Rayleigh-Plateau droplet lifecycle locked to deformed body anchors!
    for (let i = 0; i < this.droplets.length; i++) {
      const dr = this.droplets[i];
      if (!dr) continue;
      dr.cyclePhase += dr.cycleSpeed * speedBoost * safeDt;
      const raw = (Math.sin(dr.cyclePhase) + 1) * 0.5;
      const detach = Math.pow(raw, 0.72);
      const orbitA = dr.cyclePhase * dr.orbitOmega;
      const r = dr.orbitRadius * detach * dropletDetachScale;

      if (inertia) {
        deformLocalPoint(
          dr.anchorX,
          dr.anchorY,
          dr.anchorZ,
          0.32,
          0.9,
          inertia,
          tipLagFactor,
          this.anchorLocal,
        );
      } else {
        this.anchorLocal.x = dr.anchorX;
        this.anchorLocal.y = dr.anchorY;
        this.anchorLocal.z = dr.anchorZ;
      }

      const ox = Math.cos(orbitA) * r;
      const oz = Math.sin(orbitA) * r;
      const oy = Math.sin(orbitA * 1.3 + dr.orbitTilt) * r * 0.65 - (1 - raw) * 0.08;
      const nx = this.anchorLocal.x + ox + this.lagX * (0.25 + detach * 0.75);
      const ny = Math.max(0.14, this.anchorLocal.y + oy + this.lagY * 0.45);
      const nz = this.anchorLocal.z + oz + this.lagZ * (0.25 + detach * 0.75);

      const dx = nx - dr.localX;
      const dy = ny - dr.localY;
      const dz = nz - dr.localZ;
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen > 1e-4) {
        dr.dirX = dx / dLen;
        dr.dirY = dy / dLen;
        dr.dirZ = dz / dLen;
      } else {
        dr.dirX = -Math.sin(orbitA);
        dr.dirY = 0.35;
        dr.dirZ = Math.cos(orbitA);
      }
      dr.localX = nx;
      dr.localY = ny;
      dr.localZ = nz;
      // Necking stretch peaks near detach ~ 0.3..0.55 and relaxes into round bead while orbiting
      const neckPeak = Math.exp(-Math.pow((detach - 0.35) * 4.5, 2));
      dr.stretchY = 1.0 + neckPeak * 1.35 + channelEnergy * 0.55;
      dr.scale = dr.baseScale * (0.55 + 0.55 * Math.sin(raw * Math.PI));
    }

    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      if (!m) continue;
      m.theta += m.omega * speedBoost * safeDt;
      m.radius = m.baseRadius * (1 - channelEnergy * 0.28);
      const bob = Math.sin(simTimeSec * m.bobFreq + m.phase) * m.bobAmp;
      m.localX = this.cx + Math.cos(m.theta) * m.radius + this.lagX * 0.5;
      m.localY = Math.max(0.16, this.cy + m.yOffset + bob);
      m.localZ = this.cz + Math.sin(m.theta) * m.radius + this.lagZ * 0.5;
    }
  }
}
