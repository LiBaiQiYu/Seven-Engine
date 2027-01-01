import type { MotionKinematicsSnapshot } from './motion-dynamics';

/**
 * 4-zone coupled second-order spring-damper inertia controller in local hero space.
 * Core stays stiff around the mass center while Inner, Outer, and Tip zones exhibit
 * progressive inertial lag, acceleration stretch, sudden-stop forward overshoot,
 * damped elastic rebound, angular twist lag, and centrifugal turning asymmetry.
 */

export interface ZoneSpringParams {
  readonly omega0: number;
  readonly zeta: number;
  readonly maxOffset: number;
  readonly velDrag: number;
  readonly accelDrag: number;
  readonly stopImpulse: number;
  readonly verticalLift: number;
}

export const ZONE_SPRING_CONFIG: Readonly<{
  core: ZoneSpringParams;
  inner: ZoneSpringParams;
  outer: ZoneSpringParams;
  tips: ZoneSpringParams;
}> = {
  core: {
    omega0: 17.5,
    zeta: 0.78,
    maxOffset: 0.09,
    velDrag: 0.004,
    accelDrag: 0.0018,
    stopImpulse: 0.045,
    verticalLift: 0.015,
  },
  inner: {
    omega0: 10.5,
    zeta: 0.52,
    maxOffset: 0.38,
    velDrag: 0.022,
    accelDrag: 0.0085,
    stopImpulse: 0.24,
    verticalLift: 0.08,
  },
  outer: {
    omega0: 6.8,
    zeta: 0.38,
    maxOffset: 0.72,
    velDrag: 0.046,
    accelDrag: 0.0165,
    stopImpulse: 0.56,
    verticalLift: 0.16,
  },
  tips: {
    omega0: 4.6,
    zeta: 0.32,
    maxOffset: 1.08,
    velDrag: 0.068,
    accelDrag: 0.024,
    stopImpulse: 0.86,
    verticalLift: 0.22,
  },
};

export interface InterpolatedInertiaState {
  coreX: number;
  coreY: number;
  coreZ: number;
  innerX: number;
  innerY: number;
  innerZ: number;
  outerX: number;
  outerY: number;
  outerZ: number;
  tipsX: number;
  tipsY: number;
  tipsZ: number;
  angLagRad: number;
  turnBank: number;
  stretchDirX: number;
  stretchDirZ: number;
  stretchAmount: number;
  inertiaEnergy: number;
}

interface Vec3Spring {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  prevX: number;
  prevY: number;
  prevZ: number;
}

interface ScalarSpring {
  v: number;
  vel: number;
  prevV: number;
}

function createVec3Spring(): Vec3Spring {
  return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, prevX: 0, prevY: 0, prevZ: 0 };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function softSaturate(v: number, maxVal: number): number {
  return maxVal * Math.tanh(v / Math.max(maxVal, 1e-4));
}

function stepVec3Spring(
  sp: Vec3Spring,
  tx: number,
  ty: number,
  tz: number,
  omega0: number,
  zeta: number,
  maxOffset: number,
  dt: number,
): void {
  sp.prevX = sp.x;
  sp.prevY = sp.y;
  sp.prevZ = sp.z;

  const k = omega0 * omega0;
  const c = 2 * zeta * omega0;
  // Semi-implicit Euler (unconditionally well-behaved at fixed 1/60s for omega0 <= 18)
  sp.vx += (k * (tx - sp.x) - c * sp.vx) * dt;
  sp.vy += (k * (ty - sp.y) - c * sp.vy) * dt;
  sp.vz += (k * (tz - sp.z) - c * sp.vz) * dt;

  sp.x = softSaturate(sp.x + sp.vx * dt, maxOffset);
  sp.y = softSaturate(sp.y + sp.vy * dt, maxOffset * 0.55);
  sp.z = softSaturate(sp.z + sp.vz * dt, maxOffset);
}

function stepScalarSpring(
  sp: ScalarSpring,
  target: number,
  omega0: number,
  zeta: number,
  maxAbs: number,
  dt: number,
): void {
  sp.prevV = sp.v;
  const k = omega0 * omega0;
  const c = 2 * zeta * omega0;
  sp.vel += (k * (target - sp.v) - c * sp.vel) * dt;
  sp.v = softSaturate(sp.v + sp.vel * dt, maxAbs);
}

/** Coupled 4-zone spring-damper inertia solver with render interpolation and zero allocations. */
export class InertiaController {
  private readonly core = createVec3Spring();
  private readonly inner = createVec3Spring();
  private readonly outer = createVec3Spring();
  private readonly tips = createVec3Spring();
  private readonly angLag: ScalarSpring = { v: 0, vel: 0, prevV: 0 };
  private readonly turnBank: ScalarSpring = { v: 0, vel: 0, prevV: 0 };
  private lastDirX = 0;
  private lastDirZ = 1;

  public reset(): void {
    const clear = (sp: Vec3Spring): void => {
      sp.x = 0;
      sp.y = 0;
      sp.z = 0;
      sp.vx = 0;
      sp.vy = 0;
      sp.vz = 0;
      sp.prevX = 0;
      sp.prevY = 0;
      sp.prevZ = 0;
    };
    clear(this.core);
    clear(this.inner);
    clear(this.outer);
    clear(this.tips);
    this.angLag.v = 0;
    this.angLag.vel = 0;
    this.angLag.prevV = 0;
    this.turnBank.v = 0;
    this.turnBank.vel = 0;
    this.turnBank.prevV = 0;
    this.lastDirX = 0;
    this.lastDirZ = 1;
  }

  public getCurrentEnergy(): number {
    const mag =
      Math.hypot(this.outer.x, this.outer.z) +
      Math.hypot(this.outer.vx, this.outer.vz) * 0.14 +
      Math.abs(this.angLag.v) * 0.45 +
      Math.abs(this.turnBank.v) * 0.35;
    return clamp(mag, 0, 2);
  }

  public step(
    kin: MotionKinematicsSnapshot,
    dt: number,
    castEnergy: number,
    channelEnergy: number,
  ): void {
    const speedNorm = clamp(kin.speed / 9.0, 0, 1.5);
    const skillCalm = clamp(1 - channelEnergy * 0.55, 0.35, 1);

    // Positive localAccZ accelerates forward (+Z) -> fluid lags backward (-Z)
    // Negative localAccZ decelerates / brakes -> fluid surges forward (+Z)
    const solveZone = (sp: Vec3Spring, cfg: ZoneSpringParams, swayScale: number): void => {
      const tx =
        (-kin.localVelX * cfg.velDrag -
          kin.localAccX * cfg.accelDrag +
          kin.localMoveDirX * kin.decelImpulse * cfg.stopImpulse) *
        skillCalm;
      const tz =
        (-kin.localVelZ * cfg.velDrag -
          kin.localAccZ * cfg.accelDrag +
          kin.localMoveDirZ * kin.decelImpulse * cfg.stopImpulse) *
        skillCalm;
      const ty =
        (speedNorm * cfg.verticalLift * 0.35 -
          kin.decelImpulse * cfg.verticalLift * 0.9 +
          castEnergy * cfg.verticalLift * 0.45 -
          kin.localVelY * cfg.velDrag * 0.7) *
        swayScale;
      stepVec3Spring(sp, tx, ty, tz, cfg.omega0, cfg.zeta, cfg.maxOffset, dt);
    };

    solveZone(this.core, ZONE_SPRING_CONFIG.core, 0.5);
    solveZone(this.inner, ZONE_SPRING_CONFIG.inner, 0.85);
    solveZone(this.outer, ZONE_SPRING_CONFIG.outer, 1.0);
    solveZone(this.tips, ZONE_SPRING_CONFIG.tips, 1.15);

    // RH Y-up: +angularVel turns left (+Z -> +X), so fluid lags CW (-angLag) & centrifugal outer pushes -X (-turnBank)
    const targetAngLag = (-kin.angularVel * 0.145 - kin.angularAccel * 0.014) * skillCalm;
    stepScalarSpring(this.angLag, targetAngLag, 6.2, 0.4, 0.78, dt);

    const targetTurnBank = -kin.turnDir * (0.45 + speedNorm * 0.75) * 0.56 * skillCalm;
    stepScalarSpring(this.turnBank, targetTurnBank, 7.4, 0.46, 0.65, dt);

    if (kin.speed > 0.35) {
      this.lastDirX = kin.localMoveDirX;
      this.lastDirZ = kin.localMoveDirZ;
    }
  }

  public interpolate(alpha: number, out: InterpolatedInertiaState): InterpolatedInertiaState {
    const t = clamp(alpha, 0, 1);
    const lerp = (a: number, b: number): number => a + (b - a) * t;

    out.coreX = lerp(this.core.prevX, this.core.x);
    out.coreY = lerp(this.core.prevY, this.core.y);
    out.coreZ = lerp(this.core.prevZ, this.core.z);
    out.innerX = lerp(this.inner.prevX, this.inner.x);
    out.innerY = lerp(this.inner.prevY, this.inner.y);
    out.innerZ = lerp(this.inner.prevZ, this.inner.z);
    out.outerX = lerp(this.outer.prevX, this.outer.x);
    out.outerY = lerp(this.outer.prevY, this.outer.y);
    out.outerZ = lerp(this.outer.prevZ, this.outer.z);
    out.tipsX = lerp(this.tips.prevX, this.tips.x);
    out.tipsY = lerp(this.tips.prevY, this.tips.y);
    out.tipsZ = lerp(this.tips.prevZ, this.tips.z);
    out.angLagRad = lerp(this.angLag.prevV, this.angLag.v);
    out.turnBank = lerp(this.turnBank.prevV, this.turnBank.v);

    const relX = out.outerX - out.coreX;
    const relZ = out.outerZ - out.coreZ;
    const relMag = Math.hypot(relX, relZ);
    if (relMag > 0.015) {
      out.stretchDirX = relX / relMag;
      out.stretchDirZ = relZ / relMag;
    } else {
      out.stretchDirX = this.lastDirX;
      out.stretchDirZ = this.lastDirZ;
    }
    out.stretchAmount = clamp(relMag * 0.62, 0, 0.52);
    out.inertiaEnergy = clamp(
      relMag + Math.abs(out.angLagRad) * 0.45 + Math.abs(out.turnBank) * 0.35,
      0,
      2,
    );
    return out;
  }
}

export function createInterpolatedInertiaState(): InterpolatedInertiaState {
  return {
    coreX: 0,
    coreY: 0,
    coreZ: 0,
    innerX: 0,
    innerY: 0,
    innerZ: 0,
    outerX: 0,
    outerY: 0,
    outerZ: 0,
    tipsX: 0,
    tipsY: 0,
    tipsZ: 0,
    angLagRad: 0,
    turnBank: 0,
    stretchDirX: 0,
    stretchDirZ: 1,
    stretchAmount: 0,
    inertiaEnergy: 0,
  };
}
