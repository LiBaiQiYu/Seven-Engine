import type { MotionKinematicsSnapshot } from './motion-dynamics';

/**
 * Viscous internal fluid velocity & curl-advection integrator for Living Singularity V3.
 * Feeds shaders with smooth reverse-flow advection, acceleration surges, post-stop
 * coastal decay, and turning swirl (returning cleanly to Kerr idle circulation).
 */

export interface FluidFlowSnapshot {
  flowAdvX: number;
  flowAdvY: number;
  flowSwirl: number;
  flowEnergy: number;
}

const ADV_WRAP = 64;
const IDLE_SWIRL_RATE = 0.28;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapPeriodic(v: number, period: number): number {
  const m = v % period;
  return m < 0 ? m + period : m;
}

function lerpWrapped(prev: number, curr: number, alpha: number, period: number): number {
  let d = curr - prev;
  if (d > period * 0.5) d -= period;
  if (d < -period * 0.5) d += period;
  return wrapPeriodic(prev + d * alpha, period);
}

/** Zero-GC fixed-step viscous internal flow field integrator. */
export class FluidMotionField {
  private flowVelX = 0;
  private flowVelZ = 0;
  private flowSwirlVel = IDLE_SWIRL_RATE;

  private advX = 0;
  private advY = 0;
  private swirl = 0;
  private energy = 0.22;

  private prevAdvX = 0;
  private prevAdvY = 0;
  private prevSwirl = 0;
  private prevEnergy = 0.22;

  public reset(): void {
    this.flowVelX = 0;
    this.flowVelZ = 0;
    this.flowSwirlVel = IDLE_SWIRL_RATE;
    this.advX = 0;
    this.advY = 0;
    this.swirl = 0;
    this.energy = 0.22;
    this.prevAdvX = 0;
    this.prevAdvY = 0;
    this.prevSwirl = 0;
    this.prevEnergy = 0.22;
  }

  public step(
    kin: MotionKinematicsSnapshot,
    dt: number,
    castEnergy: number,
    channelEnergy: number,
  ): void {
    this.prevAdvX = this.advX;
    this.prevAdvY = this.advY;
    this.prevSwirl = this.swirl;
    this.prevEnergy = this.energy;

    // Reverse internal advection driven by velocity + acceleration surge; decays smoothly via viscosity!
    const decay = Math.exp(-dt * 2.1);
    const accelKickX = (-kin.localVelX * 0.42 - kin.localAccX * 0.08) * dt;
    const accelKickZ = (-kin.localVelZ * 0.42 - kin.localAccZ * 0.08) * dt;
    this.flowVelX = clamp(this.flowVelX * decay + accelKickX, -3.4, 3.4);
    this.flowVelZ = clamp(this.flowVelZ * decay + accelKickZ, -3.4, 3.4);

    // Turning induces opposing tangential swirl; settles smoothly back to Kerr idle circulation
    const targetSwirl =
      IDLE_SWIRL_RATE - kin.angularVel * 0.48 + castEnergy * 0.65 + channelEnergy * 1.95;
    const swirlBlend = 1 - Math.exp(-dt * 3.6);
    this.flowSwirlVel += (targetSwirl - this.flowSwirlVel) * swirlBlend;

    this.advX = wrapPeriodic(this.advX + this.flowVelX * dt * 0.55, ADV_WRAP);
    this.advY = wrapPeriodic(this.advY + (this.flowVelZ * 0.62 - 0.14) * dt, ADV_WRAP);
    this.swirl = wrapPeriodic(this.swirl + this.flowSwirlVel * dt, ADV_WRAP);

    const flowSpeed = Math.hypot(this.flowVelX, this.flowVelZ);
    const targetEnergy = clamp(
      0.18 +
        flowSpeed * 0.42 +
        Math.abs(this.flowSwirlVel - IDLE_SWIRL_RATE) * 0.28 +
        castEnergy * 0.5 +
        channelEnergy * 1.05,
      0.12,
      2.5,
    );
    this.energy += (targetEnergy - this.energy) * (1 - Math.exp(-dt * 6.0));
  }

  public interpolate(alpha: number, out: FluidFlowSnapshot): FluidFlowSnapshot {
    const t = clamp(alpha, 0, 1);
    out.flowAdvX = lerpWrapped(this.prevAdvX, this.advX, t, ADV_WRAP);
    out.flowAdvY = lerpWrapped(this.prevAdvY, this.advY, t, ADV_WRAP);
    out.flowSwirl = lerpWrapped(this.prevSwirl, this.swirl, t, ADV_WRAP);
    out.flowEnergy = this.prevEnergy + (this.energy - this.prevEnergy) * t;
    return out;
  }
}
