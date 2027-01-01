import type { SingularityVec3Out } from './singularity-types';

/**
 * Independent World-Space Gravity Field & Differential Angular Momentum System (Living Singularity V6).
 *
 * Strictly decoupled from hero `yaw` and local transform:
 * - Black hole core translates directly with the hero's world position.
 * - Softened Newtonian gravity `-GM r / (|r|^2 + eps^2)^(3/2)` + smooth wall-free long-range
 *   capture tail attract surrounding PBF fluid particles purely as external accelerations.
 * - Quadrupole tidal force gradient stretches/shears fluid along the core-trail axis.
 * - Independent world-space spin axis `L_hat` + Keplerian angular momentum keep fluid orbiting
 *   without collapsing or snapping when the hero reverses or spins in place.
 * - Differential translational & rotational inertia layers for inner & outer accretion disks.
 */

export interface GravitySource {
  x: number;
  y: number;
  z: number;
  groundY: number;
  vx: number;
  vy: number;
  vz: number;
  ax: number;
  ay: number;
  az: number;
  gm: number;
  softening: number;
  longRangePull: number;
  tidalStrength: number;
  horizonRadius: number;
  spinAxisX: number;
  spinAxisY: number;
  spinAxisZ: number;
  spinRate: number;
}

export interface DiskInertiaLayer {
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  axisX: number;
  axisY: number;
  axisZ: number;
  spinAngle: number;
  spinSpeed: number;
}

const DEFAULT_AXIS_LEN = Math.hypot(0.14, 0.93, 0.34);
const DEFAULT_AXIS_X = 0.14 / DEFAULT_AXIS_LEN;
const DEFAULT_AXIS_Y = 0.93 / DEFAULT_AXIS_LEN;
const DEFAULT_AXIS_Z = 0.34 / DEFAULT_AXIS_LEN;

const TELEPORT_DIST_SQ = 144; // > 12 m
const MAX_CORE_SPEED = 30;
const MAX_CORE_ACCEL = 120;
const MAX_TIDAL_COMP = 14;
const MAX_PARTICLE_ACCEL = 58;
const CAVITY_MIN_R = 0.36;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeAxis(
  x: number,
  y: number,
  z: number,
  target: { axisX: number; axisY: number; axisZ: number },
): void {
  const len = Math.hypot(x, y, z);
  if (len > 1e-5) {
    const inv = 1 / len;
    target.axisX = x * inv;
    target.axisY = y * inv;
    target.axisZ = z * inv;
  } else {
    target.axisX = DEFAULT_AXIS_X;
    target.axisY = DEFAULT_AXIS_Y;
    target.axisZ = DEFAULT_AXIS_Z;
  }
}

export class GravityField {
  public readonly source: GravitySource;
  public readonly innerDisk: DiskInertiaLayer;
  public readonly outerDisk: DiskInertiaLayer;

  private initialized = false;
  private rawPrevVx = 0;
  private rawPrevVy = 0;
  private rawPrevVz = 0;

  public constructor() {
    this.source = {
      x: 0,
      y: 1.78,
      z: 0,
      groundY: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      ax: 0,
      ay: 0,
      az: 0,
      gm: 21.0,
      softening: 0.42,
      longRangePull: 28.5,
      tidalStrength: 1.35,
      horizonRadius: 0.165,
      spinAxisX: DEFAULT_AXIS_X,
      spinAxisY: DEFAULT_AXIS_Y,
      spinAxisZ: DEFAULT_AXIS_Z,
      spinRate: 2.2,
    };
    this.innerDisk = {
      posX: 0,
      posY: 1.78,
      posZ: 0,
      velX: 0,
      velY: 0,
      velZ: 0,
      axisX: DEFAULT_AXIS_X,
      axisY: DEFAULT_AXIS_Y,
      axisZ: DEFAULT_AXIS_Z,
      spinAngle: 0,
      spinSpeed: 4.4,
    };
    this.outerDisk = {
      posX: 0,
      posY: 1.78,
      posZ: 0,
      velX: 0,
      velY: 0,
      velZ: 0,
      axisX: DEFAULT_AXIS_X,
      axisY: DEFAULT_AXIS_Y,
      axisZ: DEFAULT_AXIS_Z,
      spinAngle: 0,
      spinSpeed: 1.7,
    };
  }

  public reset(coreX: number, coreY: number, coreZ: number, groundY?: number): void {
    const s = this.source;
    s.x = coreX;
    s.y = coreY;
    s.z = coreZ;
    s.groundY = groundY ?? coreY - 2.02;
    s.vx = 0;
    s.vy = 0;
    s.vz = 0;
    s.ax = 0;
    s.ay = 0;
    s.az = 0;
    s.gm = 21.0;
    s.horizonRadius = 0.165;
    s.spinAxisX = DEFAULT_AXIS_X;
    s.spinAxisY = DEFAULT_AXIS_Y;
    s.spinAxisZ = DEFAULT_AXIS_Z;
    s.spinRate = 2.2;

    this.rawPrevVx = 0;
    this.rawPrevVy = 0;
    this.rawPrevVz = 0;

    this.resetDiskLayer(this.innerDisk, coreX, coreY, coreZ, 4.4);
    this.resetDiskLayer(this.outerDisk, coreX, coreY, coreZ, 1.7);
    this.initialized = true;
  }

  private resetDiskLayer(
    layer: DiskInertiaLayer,
    x: number,
    y: number,
    z: number,
    speed: number,
  ): void {
    layer.posX = x;
    layer.posY = y;
    layer.posZ = z;
    layer.velX = 0;
    layer.velY = 0;
    layer.velZ = 0;
    layer.axisX = DEFAULT_AXIS_X;
    layer.axisY = DEFAULT_AXIS_Y;
    layer.axisZ = DEFAULT_AXIS_Z;
    layer.spinAngle = 0;
    layer.spinSpeed = speed;
  }

  /**
   * Advance the gravity source and inner/outer accretion disk inertia layers.
   * Deliberately accepts NO `yaw` parameter so black hole physics stay strictly world-space.
   * Returns `true` when a teleport (`dist > 12 m`) triggered a clean reset.
   */
  public stepSource(
    coreX: number,
    coreY: number,
    coreZ: number,
    dt: number,
    castEnergy: number,
    channelEnergy: number,
    fluidSwirlSpeed: number,
    groundY?: number,
  ): boolean {
    if (!this.initialized) {
      this.reset(coreX, coreY, coreZ, groundY);
      return true;
    }

    const s = this.source;
    const dx = coreX - s.x;
    const dy = coreY - s.y;
    const dz = coreZ - s.z;
    if (dx * dx + dy * dy + dz * dz > TELEPORT_DIST_SQ) {
      this.reset(coreX, coreY, coreZ, groundY);
      return true;
    }
    s.groundY = groundY ?? coreY - 2.02;

    const safeDt = clamp(dt, 0.002, 0.033);
    const invDt = 1 / safeDt;

    const rawVx = clamp(dx * invDt, -MAX_CORE_SPEED, MAX_CORE_SPEED);
    const rawVy = clamp(dy * invDt, -MAX_CORE_SPEED, MAX_CORE_SPEED);
    const rawVz = clamp(dz * invDt, -MAX_CORE_SPEED, MAX_CORE_SPEED);
    const rawAx = clamp((rawVx - this.rawPrevVx) * invDt, -MAX_CORE_ACCEL, MAX_CORE_ACCEL);
    const rawAy = clamp((rawVy - this.rawPrevVy) * invDt, -MAX_CORE_ACCEL, MAX_CORE_ACCEL);
    const rawAz = clamp((rawVz - this.rawPrevVz) * invDt, -MAX_CORE_ACCEL, MAX_CORE_ACCEL);
    this.rawPrevVx = rawVx;
    this.rawPrevVy = rawVy;
    this.rawPrevVz = rawVz;

    const velSmooth = 1 - Math.exp(-safeDt * 28);
    const accSmooth = 1 - Math.exp(-safeDt * 18);
    s.x = coreX;
    s.y = coreY;
    s.z = coreZ;
    s.vx += (rawVx - s.vx) * velSmooth;
    s.vy += (rawVy - s.vy) * velSmooth;
    s.vz += (rawVz - s.vz) * velSmooth;
    s.ax += (rawAx - s.ax) * accSmooth;
    s.ay += (rawAy - s.ay) * accSmooth;
    s.az += (rawAz - s.az) * accSmooth;

    s.gm = 21.0 + castEnergy * 4.5 + channelEnergy * 11.0;
    s.horizonRadius = 0.165 + castEnergy * 0.025 + channelEnergy * 0.085;
    s.spinRate = 2.0 + fluidSwirlSpeed * 0.55 + castEnergy * 1.4 + channelEnergy * 4.2;

    // Independent slow cosmic precession around world Y-up (~0.08 rad/s; immune to hero yaw)
    const pAng = safeDt * 0.08;
    const cp = Math.cos(pAng);
    const sp = Math.sin(pAng);
    const nx = s.spinAxisX * cp + s.spinAxisZ * sp;
    const nz = -s.spinAxisX * sp + s.spinAxisZ * cp;
    const nLen = Math.hypot(nx, s.spinAxisY, nz) || 1;
    s.spinAxisX = nx / nLen;
    s.spinAxisY /= nLen;
    s.spinAxisZ = nz / nLen;

    // Inner accretion disk: high angular speed, crisp light lag
    this.stepDiskLayer(
      this.innerDisk,
      safeDt,
      85,
      15.0,
      0.92,
      4.4 + fluidSwirlSpeed * 0.65 + channelEnergy * 4.5,
      3.0,
      0.015,
    );
    // Outer accretion disk: slower angular speed, heavy momentum & orbital plane lag
    this.stepDiskLayer(
      this.outerDisk,
      safeDt,
      46,
      11.0,
      0.86,
      1.7 + fluidSwirlSpeed * 0.42 + channelEnergy * 2.4,
      0.72,
      0.042,
    );
    return false;
  }

  private stepDiskLayer(
    layer: DiskInertiaLayer,
    dt: number,
    stiffness: number,
    damping: number,
    velFeedforward: number,
    targetSpin: number,
    axisRate: number,
    tiltGain: number,
  ): void {
    const s = this.source;
    const ex = s.x - layer.posX;
    const ey = s.y - layer.posY;
    const ez = s.z - layer.posZ;
    const ax = ex * stiffness - (layer.velX - s.vx * velFeedforward) * damping;
    const ay = ey * stiffness - (layer.velY - s.vy * velFeedforward) * damping;
    const az = ez * stiffness - (layer.velZ - s.vz * velFeedforward) * damping;
    layer.velX += ax * dt;
    layer.velY += ay * dt;
    layer.velZ += az * dt;
    layer.posX += layer.velX * dt;
    layer.posY += layer.velY * dt;
    layer.posZ += layer.velZ * dt;

    layer.spinSpeed += (targetSpin - layer.spinSpeed) * (1 - Math.exp(-dt * 4.5));
    layer.spinAngle += layer.spinSpeed * dt;

    // Tilt orbital plane gently into relative displacement & velocity lag on reversal
    const relVx = s.vx - layer.velX;
    const relVz = s.vz - layer.velZ;
    const tAx = s.spinAxisX + (relVx * tiltGain - ex * 0.55) * 0.5;
    const tAy = s.spinAxisY;
    const tAz = s.spinAxisZ + (relVz * tiltGain - ez * 0.55) * 0.5;
    const blend = 1 - Math.exp(-dt * axisRate);
    normalizeAxis(
      layer.axisX + (tAx - layer.axisX) * blend,
      layer.axisY + (tAy - layer.axisY) * blend,
      layer.axisZ + (tAz - layer.axisZ) * blend,
      layer,
    );
  }

  /**
   * Evaluate softened Newtonian gravity, wall-free capture tail, quadrupole tidal gradient,
   * angular-momentum swirl, and inner event-horizon repulsion as pure world-space acceleration.
   */
  public evaluateParticleAcceleration(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    role: number,
    phase: number,
    simTimeSec: number,
    enableBlackHole: boolean,
    outAcc: SingularityVec3Out,
    restWeight = 0,
    reliefRadius = 2.15,
    radialReliefScale = 0.78,
    verticalReliefScale = 0.85,
    swirlRestScale = 0.72,
  ): void {
    const s = this.source;
    const rx = px - s.x;
    const ry = py - s.y;
    const rz = pz - s.z;
    const r2 = rx * rx + ry * ry + rz * rz;
    const r = Math.sqrt(r2 + 1e-6);
    const invR = 1 / r;

    // 1. Softened Newtonian gravity + smooth wall-free long-range capture tail
    //    At rest inside r < reliefRadius, ease inward contraction so slender form holds without ball-collapse
    const roleMass = role === 0 ? 1.15 : role === 1 ? 0.95 : 0.72;
    const soft = r2 + s.softening * s.softening;
    const softInv = 1 / (soft * Math.sqrt(soft));
    const newt = s.gm * roleMass * softInv;
    const tailMass = role === 0 ? 1.25 : role === 1 ? 0.94 : 0.7;
    const tail = (s.longRangePull * tailMass) / Math.sqrt(r2 + 1.45 * 1.45);
    let radialRelief = 1;
    let yRelief = 1;
    if (restWeight > 0.001 && r < reliefRadius) {
      const tRel = clamp((reliefRadius - r) / Math.max(0.2, reliefRadius - 0.45), 0, 1);
      const sm = tRel * tRel * (3 - 2 * tRel);
      radialRelief = 1 - restWeight * radialReliefScale * sm;
      yRelief = 1 - restWeight * verticalReliefScale * sm;
    }
    const gravMag = (newt + tail) * radialRelief;
    let ax = -gravMag * rx;
    let ay = -gravMag * ry * (0.82 * yRelief);
    let az = -gravMag * rz;

    if (enableBlackHole && r > CAVITY_MIN_R) {
      // 2. Quadrupole tidal stretching & transverse compression along trail/core velocity axis
      const vCore = Math.hypot(s.vx, s.vz);
      let ux = rx * invR;
      let uy = ry * invR;
      let uz = rz * invR;
      if (vCore > 0.4) {
        const invV = 1 / vCore;
        const bx = ux * 0.35 + s.vx * invV * 0.65;
        const by = uy * 0.35;
        const bz = uz * 0.35 + s.vz * invV * 0.65;
        const bLen = Math.hypot(bx, by, bz) || 1;
        ux = bx / bLen;
        uy = by / bLen;
        uz = bz / bLen;
      }
      const tScale = (s.tidalStrength * 1.6) / (soft * Math.sqrt(soft) + 0.35);
      const dotRU = rx * ux + ry * uy + rz * uz;
      ax += clamp(tScale * (3 * dotRU * ux - rx), -MAX_TIDAL_COMP, MAX_TIDAL_COMP);
      ay += clamp(tScale * (3 * dotRU * uy - ry), -MAX_TIDAL_COMP, MAX_TIDAL_COMP);
      az += clamp(tScale * (3 * dotRU * uz - rz), -MAX_TIDAL_COMP, MAX_TIDAL_COMP);

      // 3. Independent angular momentum & differential Keplerian swirl around L_hat
      const lx = s.spinAxisX;
      const ly = s.spinAxisY;
      const lz = s.spinAxisZ;
      const tRawX = ly * rz - lz * ry;
      const tRawY = lz * rx - lx * rz;
      const tRawZ = lx * ry - ly * rx;
      const tLen = Math.hypot(tRawX, tRawY, tRawZ);
      if (tLen > 1e-4) {
        const invT = 1 / tLen;
        const tx = tRawX * invT;
        const ty = tRawY * invT;
        const tz = tRawZ * invT;
        const rXZ = Math.hypot(rx, rz);
        const rankine =
          restWeight > 0.001 && ry < -0.35
            ? 1 - restWeight + restWeight * (rXZ / Math.hypot(rXZ, 0.26))
            : 1;
        const vOrb =
          ((2.5 + s.spinRate * 0.35) / Math.sqrt(r + 0.32)) *
          (1 - restWeight * (1 - swirlRestScale)) *
          rankine;
        const vTan = vx * tx + vy * ty + vz * tz;
        const couple = (vOrb - vTan) * 2.55;
        ax += tx * couple;
        ay += ty * couple;
        az += tz * couple;
      }
      // Helical poloidal convection along spin axis preserves rich 3D volume around black hole
      const polo =
        Math.sin(Math.atan2(rz, rx) * 2 + simTimeSec * 1.15 + phase) * (role === 0 ? 1.2 : 1.75);
      ax += lx * polo;
      ay += ly * polo;
      az += lz * polo;
    }

    // 4. Smooth inner event-horizon repulsion (ONLY inner cavity; zero outer air wall!)
    if (enableBlackHole && r < CAVITY_MIN_R) {
      const push = (CAVITY_MIN_R - r) * 38.0 * invR;
      ax += rx * push;
      ay += ry * push;
      az += rz * push;
    }

    // Soft ground buoyancy so waterfall trunk & ground waves pour down onto terrain instead of floating
    const minWorldY = s.groundY + 0.06;
    if (py < minWorldY) {
      ay += (minWorldY - py) * 26.0;
    }

    // Smooth total acceleration cap to keep 180-degree reversals numerically stable
    const aMag = Math.hypot(ax, ay, az);
    if (aMag > MAX_PARTICLE_ACCEL) {
      const sc = MAX_PARTICLE_ACCEL / aMag;
      ax *= sc;
      ay *= sc;
      az *= sc;
    }
    outAcc.x = ax;
    outAcc.y = ay;
    outAcc.z = az;
  }
}
