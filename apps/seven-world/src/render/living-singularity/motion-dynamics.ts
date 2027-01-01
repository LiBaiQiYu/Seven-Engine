/**
 * Unified fixed-timestep world & local kinematics tracker for Living Singularity V3.
 * Keeps hero world Transform ownership strictly outside the fluid simulation while
 * extracting smooth velocity, acceleration, angular dynamics, history ring peak drop,
 * and continuous motion state classification (zero per-frame heap allocations).
 */

export const LIVING_SINGULARITY_FIXED_DT = 1 / 60;
export const LIVING_SINGULARITY_MAX_SUBSTEPS = 4;

export type MotionStateKind =
  | 'Idle'
  | 'Accelerating'
  | 'Cruising'
  | 'Decelerating'
  | 'SuddenStop'
  | 'Turning'
  | 'SharpTurning'
  | 'SkillCasting'
  | 'Recovering';

export interface MotionKinematicsSnapshot {
  worldX: number;
  worldY: number;
  worldZ: number;
  prevWorldX: number;
  prevWorldY: number;
  prevWorldZ: number;
  worldVx: number;
  worldVy: number;
  worldVz: number;
  worldAx: number;
  worldAy: number;
  worldAz: number;
  speed: number;
  accelMag: number;
  moveDirX: number;
  moveDirZ: number;
  yaw: number;
  prevYaw: number;
  angularVel: number;
  angularAccel: number;
  turnDir: number;
  localVelX: number;
  localVelY: number;
  localVelZ: number;
  localAccX: number;
  localAccY: number;
  localAccZ: number;
  localMoveDirX: number;
  localMoveDirZ: number;
  peakRecentSpeed: number;
  speedDrop: number;
  decelImpulse: number;
  state: MotionStateKind;
}

const SPEED_HISTORY_LEN = 16;
const TELEPORT_DIST_SQ = 16;
const MAX_SPEED_CLAMP = 28;
const MAX_ACCEL_CLAMP = 110;
const MAX_ANG_VEL_CLAMP = 12;

function wrapAngleDelta(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Tracks world/local motion kinematics with a preallocated speed-history ring buffer. */
export class MotionDynamics {
  public readonly snapshot: MotionKinematicsSnapshot;
  private readonly speedHistory = new Float32Array(SPEED_HISTORY_LEN);
  private historyIdx = 0;
  private initialized = false;
  private rawPrevVx = 0;
  private rawPrevVy = 0;
  private rawPrevVz = 0;
  private rawPrevAngVel = 0;
  private suddenStopTimer = 0;
  private recoveringTimer = 0;
  private lastEnergyHint = 0;

  public constructor() {
    this.snapshot = {
      worldX: 0,
      worldY: 0,
      worldZ: 0,
      prevWorldX: 0,
      prevWorldY: 0,
      prevWorldZ: 0,
      worldVx: 0,
      worldVy: 0,
      worldVz: 0,
      worldAx: 0,
      worldAy: 0,
      worldAz: 0,
      speed: 0,
      accelMag: 0,
      moveDirX: 0,
      moveDirZ: 1,
      yaw: 0,
      prevYaw: 0,
      angularVel: 0,
      angularAccel: 0,
      turnDir: 0,
      localVelX: 0,
      localVelY: 0,
      localVelZ: 0,
      localAccX: 0,
      localAccY: 0,
      localAccZ: 0,
      localMoveDirX: 0,
      localMoveDirZ: 1,
      peakRecentSpeed: 0,
      speedDrop: 0,
      decelImpulse: 0,
      state: 'Idle',
    };
  }

  public reset(worldX: number, worldY: number, worldZ: number, yaw: number): void {
    const s = this.snapshot;
    s.worldX = worldX;
    s.worldY = worldY;
    s.worldZ = worldZ;
    s.prevWorldX = worldX;
    s.prevWorldY = worldY;
    s.prevWorldZ = worldZ;
    s.worldVx = 0;
    s.worldVy = 0;
    s.worldVz = 0;
    s.worldAx = 0;
    s.worldAy = 0;
    s.worldAz = 0;
    s.speed = 0;
    s.accelMag = 0;
    s.moveDirX = Math.sin(yaw);
    s.moveDirZ = Math.cos(yaw);
    s.yaw = yaw;
    s.prevYaw = yaw;
    s.angularVel = 0;
    s.angularAccel = 0;
    s.turnDir = 0;
    s.localVelX = 0;
    s.localVelY = 0;
    s.localVelZ = 0;
    s.localAccX = 0;
    s.localAccY = 0;
    s.localAccZ = 0;
    s.localMoveDirX = 0;
    s.localMoveDirZ = 1;
    s.peakRecentSpeed = 0;
    s.speedDrop = 0;
    s.decelImpulse = 0;
    s.state = 'Idle';
    this.speedHistory.fill(0);
    this.historyIdx = 0;
    this.rawPrevVx = 0;
    this.rawPrevVy = 0;
    this.rawPrevVz = 0;
    this.rawPrevAngVel = 0;
    this.suddenStopTimer = 0;
    this.recoveringTimer = 0;
    this.lastEnergyHint = 0;
    this.initialized = true;
  }

  /**
   * Advance kinematics by one fixed step (`dt = LIVING_SINGULARITY_FIXED_DT`).
   * Optional `hintVx/hintVz` lets the caller blend authoritative sim velocity when available.
   */
  public step(
    worldX: number,
    worldY: number,
    worldZ: number,
    yaw: number,
    dt: number,
    isCasting: boolean,
    isChanneling: boolean,
    inertiaEnergyHint = 0,
    hintVx?: number,
    hintVz?: number,
    hintYawRate?: number,
  ): MotionKinematicsSnapshot {
    const s = this.snapshot;
    if (!this.initialized) {
      this.reset(worldX, worldY, worldZ, yaw);
      return s;
    }

    const dx = worldX - s.worldX;
    const dy = worldY - s.worldY;
    const dz = worldZ - s.worldZ;
    if (dx * dx + dy * dy + dz * dz > TELEPORT_DIST_SQ) {
      this.reset(worldX, worldY, worldZ, yaw);
      return s;
    }

    const safeDt = dt > 1e-5 ? dt : LIVING_SINGULARITY_FIXED_DT;
    const invDt = 1 / safeDt;

    s.prevWorldX = s.worldX;
    s.prevWorldY = s.worldY;
    s.prevWorldZ = s.worldZ;
    s.worldX = worldX;
    s.worldY = worldY;
    s.worldZ = worldZ;
    s.prevYaw = s.yaw;
    s.yaw = yaw;

    // Derive velocities from displacement (blending hint only when displacement is zeroed at start)
    const rawVx = clamp(
      hintVx !== undefined ? hintVx : dx * invDt,
      -MAX_SPEED_CLAMP,
      MAX_SPEED_CLAMP,
    );
    const rawVy = clamp(dy * invDt, -MAX_SPEED_CLAMP, MAX_SPEED_CLAMP);
    const rawVz = clamp(
      hintVz !== undefined ? hintVz : dz * invDt,
      -MAX_SPEED_CLAMP,
      MAX_SPEED_CLAMP,
    );
    const dYaw = wrapAngleDelta(yaw - s.prevYaw);
    const rawAngVel = clamp(
      hintYawRate !== undefined ? hintYawRate : dYaw * invDt,
      -MAX_ANG_VEL_CLAMP,
      MAX_ANG_VEL_CLAMP,
    );

    const rawAx = clamp((rawVx - this.rawPrevVx) * invDt, -MAX_ACCEL_CLAMP, MAX_ACCEL_CLAMP);
    const rawAy = clamp((rawVy - this.rawPrevVy) * invDt, -MAX_ACCEL_CLAMP, MAX_ACCEL_CLAMP);
    const rawAz = clamp((rawVz - this.rawPrevVz) * invDt, -MAX_ACCEL_CLAMP, MAX_ACCEL_CLAMP);
    const rawAngAcc = clamp((rawAngVel - this.rawPrevAngVel) * invDt, -48, 48);

    this.rawPrevVx = rawVx;
    this.rawPrevVy = rawVy;
    this.rawPrevVz = rawVz;
    this.rawPrevAngVel = rawAngVel;

    const velSmooth = 1 - Math.exp(-safeDt * 24);
    const accSmooth = 1 - Math.exp(-safeDt * 18);
    s.worldVx += (rawVx - s.worldVx) * velSmooth;
    s.worldVy += (rawVy - s.worldVy) * velSmooth;
    s.worldVz += (rawVz - s.worldVz) * velSmooth;
    s.worldAx += (rawAx - s.worldAx) * accSmooth;
    s.worldAy += (rawAy - s.worldAy) * accSmooth;
    s.worldAz += (rawAz - s.worldAz) * accSmooth;
    s.angularVel += (rawAngVel - s.angularVel) * velSmooth;
    s.angularAccel += (rawAngAcc - s.angularAccel) * accSmooth;

    const speed = Math.hypot(s.worldVx, s.worldVz);
    s.speed = speed;
    s.accelMag = Math.hypot(s.worldAx, s.worldAz);
    s.turnDir = clamp(s.angularVel / 3.5, -1, 1);

    // Preserve last meaningful world travel direction so SuddenStop remembers pre-stop heading!
    if (speed > 0.35) {
      s.moveDirX = s.worldVx / speed;
      s.moveDirZ = s.worldVz / speed;
    }

    // History ring buffer for peak recent speed & sudden-stop impulse detection
    this.speedHistory[this.historyIdx] = speed;
    this.historyIdx = (this.historyIdx + 1) % SPEED_HISTORY_LEN;
    let peak = speed;
    for (let i = 0; i < SPEED_HISTORY_LEN; i++) {
      const h = this.speedHistory[i] ?? 0;
      if (h > peak) peak = h;
    }
    s.peakRecentSpeed = peak;
    s.speedDrop = Math.max(0, peak - speed);

    // World -> Local hero frame (RH Y-up, local forward +Z)
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    s.localVelX = s.worldVx * cosY - s.worldVz * sinY;
    s.localVelY = s.worldVy;
    s.localVelZ = s.worldVx * sinY + s.worldVz * cosY;
    s.localAccX = s.worldAx * cosY - s.worldAz * sinY;
    s.localAccY = s.worldAy;
    s.localAccZ = s.worldAx * sinY + s.worldAz * cosY;
    s.localMoveDirX = s.moveDirX * cosY - s.moveDirZ * sinY;
    s.localMoveDirZ = s.moveDirX * sinY + s.moveDirZ * cosY;

    // Continuous deceleration impulse: spikes smoothly on rapid braking / SuddenStop
    const alongAccel = s.worldAx * s.moveDirX + s.worldAz * s.moveDirZ;
    const rawDropSpike =
      s.speedDrop > 2.4 && alongAccel < -7.5 && speed < peak * 0.58
        ? clamp((s.speedDrop - 2.0) / 7.0, 0, 1.45)
        : 0;
    s.decelImpulse = Math.max(s.decelImpulse * Math.exp(-safeDt * 4.2), rawDropSpike);
    if (rawDropSpike > 0.35) {
      this.suddenStopTimer = 0.42;
    } else if (this.suddenStopTimer > 0) {
      this.suddenStopTimer = Math.max(0, this.suddenStopTimer - safeDt);
    }

    const energy = Math.max(inertiaEnergyHint, this.lastEnergyHint * 0.9);
    this.lastEnergyHint = inertiaEnergyHint;
    if (speed < 0.45 && Math.abs(s.angularVel) < 0.35 && energy > 0.08) {
      this.recoveringTimer = 0.28;
    } else if (this.recoveringTimer > 0) {
      this.recoveringTimer = Math.max(0, this.recoveringTimer - safeDt);
    }

    // Continuous-friendly state classification with hysteresis (visual telemetry only; forces never snap)
    const absAng = Math.abs(s.angularVel);
    if (isCasting || isChanneling) {
      s.state = 'SkillCasting';
    } else if (this.suddenStopTimer > 0 || (s.decelImpulse > 0.32 && speed < 4.5)) {
      s.state = 'SuddenStop';
    } else if (absAng > 2.95) {
      s.state = 'SharpTurning';
    } else if (absAng > 1.15 && speed < 2.2) {
      s.state = 'Turning';
    } else if (speed > 0.5 && alongAccel > 3.2) {
      s.state = 'Accelerating';
    } else if (speed > 0.5 && alongAccel < -3.2) {
      s.state = 'Decelerating';
    } else if (absAng > 1.15) {
      s.state = 'Turning';
    } else if (speed > 0.65) {
      s.state = 'Cruising';
    } else if (this.recoveringTimer > 0 || energy > 0.065) {
      s.state = 'Recovering';
    } else {
      s.state = 'Idle';
    }
    return s;
  }
}
