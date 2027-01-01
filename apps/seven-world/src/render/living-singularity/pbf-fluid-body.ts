import type { GravityField } from './gravity-field';
import type { RestFieldEvalOut, RestStateMorphology } from './rest-state-morphology';
import { SINGULARITY_CHEST_LOCAL, type SingularityVec3Out } from './singularity-types';

/**
 * Zero-GC World-Space Position Based Fluids (PBF, Macklin & Müller 2013) solver (Living Singularity V6).
 *
 * Particles live strictly in world space with ZERO hero `yaw` rotation coupling and ZERO fixed
 * outer box walls. Gravitational capture, quadrupole tidal stretching, and differential Keplerian
 * angular momentum arrive exclusively as external accelerations from `GravityField`.
 */

export const MAX_PBF_PARTICLES = 72;
export const PBF_SMOOTHING_H = 0.44;
const POLY6_FACTOR = 315 / (64 * Math.PI * Math.pow(PBF_SMOOTHING_H, 9));
const SPIKY_GRAD_FACTOR = -45 / (Math.PI * Math.pow(PBF_SMOOTHING_H, 6));
const H2 = PBF_SMOOTHING_H * PBF_SMOOTHING_H;
const SELF_DENSITY = POLY6_FACTOR * H2 * H2 * H2;
const PBF_REST_DENSITY = SELF_DENSITY * 2.2;
const PBF_EPSILON = 28.0;
const PBF_SCORR_K = 0.007;
const PBF_SCORR_N = 4;
const PBF_VISCOSITY_C = 0.14;
const PBF_VORTICITY_EPS = 0.24;
const HASH_BUCKETS = 512;
const HASH_MASK = HASH_BUCKETS - 1;
const MAX_NEIGHBORS = 18;
const MAX_SPEED = 24.0;
const HORIZON_CAVITY_R = 0.34;
const Q_H = 0.3 * PBF_SMOOTHING_H;
const W_Q = POLY6_FACTOR * Math.pow(Math.max(0, H2 - Q_H * Q_H), 3);

export interface PbfStepOptions {
  readonly dt: number;
  readonly simTimeSec: number;
  readonly activeCount: number;
  readonly enableBlackHole: boolean;
  readonly castEnergy: number;
  readonly channelEnergy: number;
  readonly gravity: GravityField;
  readonly restMorphology?: RestStateMorphology | undefined;
}

export interface PbfMetrics {
  meanSpeed: number;
  meanDensity: number;
  swirlSpeed: number;
  meanVelX: number;
  meanVelY: number;
  meanVelZ: number;
  centroidX: number;
  centroidY: number;
  centroidZ: number;
  spreadX: number;
  spreadY: number;
  spreadZ: number;
  coreLagDist: number;
  detachedCount: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hashCell(ix: number, iy: number, iz: number): number {
  return ((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) & HASH_MASK;
}

function seededRand(state: { s: number }): number {
  let x = state.s | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.s = x;
  return (x >>> 0) / 4294967296;
}

export class PbfFluidBody {
  public readonly posX = new Float32Array(MAX_PBF_PARTICLES);
  public readonly posY = new Float32Array(MAX_PBF_PARTICLES);
  public readonly posZ = new Float32Array(MAX_PBF_PARTICLES);
  public readonly prevX = new Float32Array(MAX_PBF_PARTICLES);
  public readonly prevY = new Float32Array(MAX_PBF_PARTICLES);
  public readonly prevZ = new Float32Array(MAX_PBF_PARTICLES);
  public readonly predX = new Float32Array(MAX_PBF_PARTICLES);
  public readonly predY = new Float32Array(MAX_PBF_PARTICLES);
  public readonly predZ = new Float32Array(MAX_PBF_PARTICLES);
  public readonly velX = new Float32Array(MAX_PBF_PARTICLES);
  public readonly velY = new Float32Array(MAX_PBF_PARTICLES);
  public readonly velZ = new Float32Array(MAX_PBF_PARTICLES);
  public readonly radius = new Float32Array(MAX_PBF_PARTICLES);
  public readonly mass = new Float32Array(MAX_PBF_PARTICLES);
  public readonly density = new Float32Array(MAX_PBF_PARTICLES);
  public readonly lambda = new Float32Array(MAX_PBF_PARTICLES);
  public readonly phase = new Float32Array(MAX_PBF_PARTICLES);
  public readonly role = new Uint8Array(MAX_PBF_PARTICLES);

  private readonly dpX = new Float32Array(MAX_PBF_PARTICLES);
  private readonly dpY = new Float32Array(MAX_PBF_PARTICLES);
  private readonly dpZ = new Float32Array(MAX_PBF_PARTICLES);
  private readonly omegaX = new Float32Array(MAX_PBF_PARTICLES);
  private readonly omegaY = new Float32Array(MAX_PBF_PARTICLES);
  private readonly omegaZ = new Float32Array(MAX_PBF_PARTICLES);
  private readonly bucketHead = new Int32Array(HASH_BUCKETS);
  private readonly nextNode = new Int32Array(MAX_PBF_PARTICLES);
  private readonly neighbors = new Int32Array(MAX_PBF_PARTICLES * MAX_NEIGHBORS);
  private readonly neighborCount = new Uint8Array(MAX_PBF_PARTICLES);
  private readonly scratchAcc: SingularityVec3Out = { x: 0, y: 0, z: 0 };
  private readonly scratchMorph: RestFieldEvalOut = {
    sdf: 0,
    gradX: 0,
    gradY: 1,
    gradZ: 0,
    flowX: 0,
    flowY: 0,
    flowZ: 0,
  };
  private readonly seed: number;
  private initialized = false;

  public constructor(seed = 0x51a7c3f1) {
    this.seed = seed;
    this.reset(0, SINGULARITY_CHEST_LOCAL[1], 0);
  }

  public get isInitialized(): boolean {
    return this.initialized;
  }

  /** Seed all 72 particles directly in world space around `(coreX, coreY, coreZ)`. */
  public reset(coreX = 0, coreY: number = SINGULARITY_CHEST_LOCAL[1], coreZ = 0): void {
    const rng = { s: this.seed | 0 || 1 };
    const golden = Math.PI * (3 - Math.sqrt(5));
    const axLen = Math.hypot(0.14, 0.93, 0.34);
    const lx = 0.14 / axLen;
    const ly = 0.93 / axLen;
    const lz = 0.34 / axLen;

    for (let i = 0; i < MAX_PBF_PARTICLES; i++) {
      const f = (i + 0.5) / MAX_PBF_PARTICLES;
      const band = i < 24 ? 0 : i < 52 ? 1 : 2;
      const theta = golden * i + (seededRand(rng) - 0.5) * 0.25;
      let ox = 0;
      let oy = 0;
      let oz = 0;
      if (band === 0) {
        const r = 0.39 + seededRand(rng) * 0.09;
        ox = Math.cos(theta) * r;
        oy = (seededRand(rng) - 0.5) * 0.44;
        oz = Math.sin(theta) * r;
      } else if (band === 1) {
        const vOff = -1.05 + ((i - 24) / 28) * 1.95;
        const baseR =
          vOff < -0.55
            ? 0.48 - (vOff + 1.05) * 0.24
            : vOff < -0.15
              ? 0.36 + (vOff + 0.55) * 0.42
              : vOff < 0.45
                ? 0.54 + Math.sin((vOff + 0.15) * 4.8) * 0.08
                : Math.max(0.22, 0.48 - (vOff - 0.45) * 0.52);
        const r = Math.max(0.2, baseR + (seededRand(rng) - 0.5) * 0.07);
        ox = Math.cos(theta) * r;
        oy = vOff;
        oz = Math.sin(theta) * r;
      } else {
        const yCos = 1 - 2 * f;
        const sinPhi = Math.sqrt(Math.max(0, 1 - yCos * yCos));
        const r = 0.58 + seededRand(rng) * 0.2;
        ox = Math.cos(theta) * sinPhi * r;
        oy = yCos * 0.82;
        oz = Math.sin(theta) * sinPhi * r;
      }

      const px = coreX + ox;
      const py = coreY + oy;
      const pz = coreZ + oz;
      this.posX[i] = px;
      this.posY[i] = py;
      this.posZ[i] = pz;
      this.prevX[i] = px;
      this.prevY[i] = py;
      this.prevZ[i] = pz;
      this.predX[i] = px;
      this.predY[i] = py;
      this.predZ[i] = pz;

      // Seed Keplerian tangential velocity around independent spin axis
      const tx = ly * oz - lz * oy;
      const ty = lz * ox - lx * oz;
      const tz = lx * oy - ly * ox;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      const v0 = 2.4 / Math.sqrt(Math.hypot(ox, oy, oz) + 0.35);
      this.velX[i] = (tx / tLen) * v0;
      this.velY[i] = (ty / tLen) * v0;
      this.velZ[i] = (tz / tLen) * v0;
      this.radius[i] = band === 0 ? 0.31 : band === 1 ? 0.27 : 0.22;
      this.mass[i] = band === 0 ? 1.2 : band === 1 ? 1.0 : 0.82;
      this.density[i] = PBF_REST_DENSITY;
      this.lambda[i] = 0;
      this.phase[i] = seededRand(rng) * Math.PI * 2;
      this.role[i] = band;
    }
    this.initialized = true;
  }

  /** Shift all particles uniformly ONLY on a true world-space teleport (`dist > 12 m`). */
  public rebaseWorldOffset(dx: number, dy: number, dz: number): void {
    for (let i = 0; i < MAX_PBF_PARTICLES; i++) {
      this.posX[i] = (this.posX[i] ?? 0) + dx;
      this.posY[i] = (this.posY[i] ?? 0) + dy;
      this.posZ[i] = (this.posZ[i] ?? 0) + dz;
      this.prevX[i] = (this.prevX[i] ?? 0) + dx;
      this.prevY[i] = (this.prevY[i] ?? 0) + dy;
      this.prevZ[i] = (this.prevZ[i] ?? 0) + dz;
      this.predX[i] = (this.predX[i] ?? 0) + dx;
      this.predY[i] = (this.predY[i] ?? 0) + dy;
      this.predZ[i] = (this.predZ[i] ?? 0) + dz;
    }
  }

  public step(opts: PbfStepOptions): void {
    const dt = clamp(opts.dt, 0.002, 0.033);
    const n = Math.min(MAX_PBF_PARTICLES, Math.max(8, opts.activeCount));
    const gSrc = opts.gravity.source;

    // Save render-interpolation base once per fixed step
    for (let i = 0; i < n; i++) {
      this.prevX[i] = this.posX[i] ?? gSrc.x;
      this.prevY[i] = this.posY[i] ?? gSrc.y;
      this.prevZ[i] = this.posZ[i] ?? gSrc.z;
    }

    // Adaptive substepping: double substeps during sharp reversal or high relative velocity
    let sumVx = 0;
    let sumVz = 0;
    for (let i = 0; i < n; i++) {
      sumVx += this.velX[i] ?? 0;
      sumVz += this.velZ[i] ?? 0;
    }
    const relSpeed = Math.hypot(sumVx / n - gSrc.vx, sumVz / n - gSrc.vz);
    const coreAccel = Math.hypot(gSrc.ax, gSrc.az);
    const substeps = relSpeed > 8.0 || coreAccel > 25.0 ? 2 : 1;
    const subDt = dt / substeps;

    for (let s = 0; s < substeps; s++) {
      this.runSubstep(opts, n, subDt, opts.simTimeSec + s * subDt);
    }
  }

  private runSubstep(opts: PbfStepOptions, n: number, dt: number, t: number): void {
    const gSrc = opts.gravity.source;
    const damp = Math.exp(-dt * (opts.enableBlackHole ? 1.05 : 1.65));
    const accOut = this.scratchAcc;

    // 1. Apply pure external world-space accelerations (GravityField + curl + fission)
    for (let i = 0; i < n; i++) {
      const px = this.posX[i] ?? gSrc.x;
      const py = this.posY[i] ?? gSrc.y;
      const pz = this.posZ[i] ?? gSrc.z;
      let vx = this.velX[i] ?? 0;
      let vy = this.velY[i] ?? 0;
      let vz = this.velZ[i] ?? 0;
      const ph = this.phase[i] ?? 0;
      const rl = this.role[i] ?? 1;
      const rx = px - gSrc.x;
      const ry = py - gSrc.y;
      const rz = pz - gSrc.z;
      const dist = Math.sqrt(rx * rx + ry * ry + rz * rz + 0.02);
      const invD = 1 / dist;

      // World-space divergence-free curl shimmer so idle fluid never freezes
      const fxCurl =
        (Math.cos(py * 2.1 + t * 0.92 + ph * 0.4) - Math.sin(pz * 2.3 - t * 0.78)) *
        (rl === 2 ? 2.2 : 1.45);
      const fyCurl =
        (Math.cos(pz * 2.0 + t * 1.15 - ph * 0.3) - Math.sin(px * 2.2 + t * 0.84)) *
        (rl === 2 ? 1.9 : 1.3);
      const fzCurl =
        (Math.cos(px * 1.9 - t * 0.96 + ph * 0.5) - Math.sin(py * 2.4 + t * 1.07)) *
        (rl === 2 ? 2.2 : 1.45);
      let fx = fxCurl;
      let fy = fyCurl;
      let fz = fzCurl;

      if (opts.enableBlackHole) {
        const restMorph = opts.restMorphology;
        const wRest = restMorph ? restMorph.weight : 0;
        const prof = restMorph?.profile;
        opts.gravity.evaluateParticleAcceleration(
          px,
          py,
          pz,
          vx,
          vy,
          vz,
          rl,
          ph,
          t,
          true,
          accOut,
          wRest,
          prof?.gravityReliefRadius,
          prof?.gravityRadialRelief,
          prof?.gravityVerticalRelief,
          prof?.gravitySwirlRestScale,
        );
        fx += accOut.x;
        fy += accOut.y;
        fz += accOut.z;

        // V9 Profile-Driven Wave Morphology Attractor + Ground-Contact Surge Physics
        if (restMorph && prof && wRest > 0.005) {
          const m = restMorph.evaluateField(
            px,
            py,
            pz,
            gSrc.x,
            gSrc.y,
            gSrc.z,
            this.scratchMorph,
            gSrc.groundY,
          );
          const roleFactor = rl === 2 ? 0.16 : rl === 1 ? 1.0 : 0.92;
          if (m.sdf > 0) {
            const pullMag = prof.sdfRestoreAccel * wRest * roleFactor * (m.sdf / (m.sdf + 0.34));
            fx -= m.gradX * pullMag;
            fy -= m.gradY * pullMag;
            fz -= m.gradZ * pullMag;
            if (m.sdf > 0.06) {
              const vDotG = vx * m.gradX + vy * m.gradY + vz * m.gradZ;
              if (vDotG > 0) {
                const dampG = vDotG * prof.sdfDampOutward * wRest * roleFactor;
                fx -= m.gradX * dampG;
                fy -= m.gradY * dampG;
                fz -= m.gradZ * dampG;
              }
            }
          }
          if (m.sdf < 0.28) {
            const insideFactor =
              clamp(1 - Math.max(0, m.sdf) / 0.28, 0, 1) * wRest * (rl === 2 ? 0.42 : 1.0);
            fx += (m.flowX - vx) * prof.interiorFlowGain * insideFactor;
            fy += (m.flowY - vy) * prof.interiorFlowGain * insideFactor;
            fz += (m.flowZ - vz) * prof.interiorFlowGain * insideFactor;
          }
          // Profile-driven vertical buoyancy tiers keep crown crest, pinched waist & waterfall trunk populated
          if (rl !== 2 && prof.tierOffsetsY.length > 0) {
            const tierOffset = prof.tierOffsetsY[i % prof.tierOffsetsY.length] ?? 0;
            const targetY =
              tierOffset < -1.45
                ? Math.max(gSrc.groundY + 0.1, gSrc.y + tierOffset)
                : gSrc.y + tierOffset;
            const dyTier = targetY - py;
            fy +=
              clamp(dyTier * prof.tierBuoyancyGain, -prof.tierBuoyancyCap, prof.tierBuoyancyCap) *
              wRest;
          }
          // Ground-contact surge deflection & outer breaking-wave upward curl
          const floorDist = py - gSrc.groundY;
          if (floorDist < 0.52) {
            const rXZ = Math.hypot(rx, rz);
            if (floorDist < 0.36 && vy < 0) {
              const hInv = 1 / (rXZ + 0.12);
              const surgePush = -vy * 3.0 * wRest;
              fx += rx * hInv * surgePush - rz * hInv * surgePush * 0.22;
              fz += rz * hInv * surgePush + rx * hInv * surgePush * 0.22;
            }
            if (floorDist < 0.09) {
              fy += (0.09 - floorDist) * 18.0 * wRest;
            }
            if (rXZ > 0.52 && rXZ < 1.18) {
              const u = (rXZ - 0.52) / 0.66;
              const curlBell = Math.sin(u * Math.PI);
              fy += 3.8 * wRest * curlBell;
            }
          }
          // Smooth radial hourglass vortex pinch funnel below the black hole collar
          if (rl !== 2 && ry < -0.4 && ry > -0.88) {
            const rXZw = Math.hypot(rx, rz);
            if (rXZw > 0.15) {
              const bell = Math.sin(((ry + 0.88) / 0.48) * Math.PI);
              const pinchMag = Math.min(26.0, (rXZw - 0.15) * 42.0 * bell * wRest);
              const pinch = pinchMag / rXZw;
              fx -= rx * pinch;
              fz -= rz * pinch;
            }
          }
        }
      } else {
        // Stage 1 standalone morphing fluid blob (no black hole cavity, no outer air wall)
        const stretchOsc = Math.sin(t * 1.15);
        const axisRot = t * 0.38;
        const axX = Math.cos(axisRot);
        const axZ = Math.sin(axisRot);
        const dotAx = rx * axX + rz * axZ;
        const pull = (dist - (0.34 + (rl === 2 ? 0.14 : 0))) * (rl === 2 ? 4.8 : 7.8);
        fx -= rx * invD * pull;
        fy -= ry * (rl === 2 ? 2.8 : 5.2);
        fz -= rz * invD * pull;
        const tidal = stretchOsc * (rl === 2 ? 6.2 : 3.0);
        fx += axX * dotAx * tidal - rz * 1.4;
        fz += axZ * dotAx * tidal + rx * 1.4;
        fy += ry * -0.9 * stretchOsc;
      }

      // Periodic outer filament fission / pinch-off burst (wall-free)
      if (rl === 2) {
        const burst = Math.sin(t * 1.35 + ph);
        const thresh = opts.enableBlackHole ? 0.68 : 0.66;
        if (burst > thresh) {
          const pulse = (burst - thresh) * (opts.enableBlackHole ? 9.5 : 11.5);
          fx += rx * invD * pulse;
          fy += ry * invD * pulse * 0.65;
          fz += rz * invD * pulse;
        }
      }

      vx = (vx + fx * dt) * damp;
      vy = (vy + fy * dt) * damp;
      vz = (vz + fz * dt) * damp;
      const spd = Math.hypot(vx, vy, vz);
      if (spd > MAX_SPEED) {
        const sc = MAX_SPEED / spd;
        vx *= sc;
        vy *= sc;
        vz *= sc;
      }
      this.velX[i] = vx;
      this.velY[i] = vy;
      this.velZ[i] = vz;
      this.predX[i] = px + vx * dt;
      this.predY[i] = py + vy * dt;
      this.predZ[i] = pz + vz * dt;
    }

    // 2. World-space spatial hash & neighbor search
    this.buildNeighbors(n);

    // 3. Two PBF incompressibility iterations (NO outer box clamping!)
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < n; i++) {
        const px = this.predX[i] ?? 0;
        const py = this.predY[i] ?? 0;
        const pz = this.predZ[i] ?? 0;
        let rho = (this.mass[i] ?? 1) * SELF_DENSITY;
        let gradSumSq = 0;
        let gix = 0;
        let giy = 0;
        let giz = 0;
        const nbCount = this.neighborCount[i] ?? 0;
        const nbOff = i * MAX_NEIGHBORS;
        for (let k = 0; k < nbCount; k++) {
          const j = this.neighbors[nbOff + k] ?? 0;
          const dx = px - (this.predX[j] ?? 0);
          const dy = py - (this.predY[j] ?? 0);
          const dz = pz - (this.predZ[j] ?? 0);
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= H2 || r2 < 1e-8) continue;
          const mj = this.mass[j] ?? 1;
          const diff = H2 - r2;
          rho += mj * POLY6_FACTOR * diff * diff * diff;
          const r = Math.sqrt(r2);
          const hr = PBF_SMOOTHING_H - r;
          const gf = (SPIKY_GRAD_FACTOR * hr * hr * mj) / (r * PBF_REST_DENSITY);
          const gx = dx * gf;
          const gy = dy * gf;
          const gz = dz * gf;
          gradSumSq += gx * gx + gy * gy + gz * gz;
          gix += gx;
          giy += gy;
          giz += gz;
        }
        gradSumSq += gix * gix + giy * giy + giz * giz;
        const ci = clamp(rho / PBF_REST_DENSITY - 1, 0, 1.8);
        this.density[i] = rho;
        this.lambda[i] = -ci / (gradSumSq + PBF_EPSILON);
      }

      for (let i = 0; i < n; i++) {
        const px = this.predX[i] ?? 0;
        const py = this.predY[i] ?? 0;
        const pz = this.predZ[i] ?? 0;
        const lamI = this.lambda[i] ?? 0;
        let dxSum = 0;
        let dySum = 0;
        let dzSum = 0;
        const nbCount = this.neighborCount[i] ?? 0;
        const nbOff = i * MAX_NEIGHBORS;
        for (let k = 0; k < nbCount; k++) {
          const j = this.neighbors[nbOff + k] ?? 0;
          const dx = px - (this.predX[j] ?? 0);
          const dy = py - (this.predY[j] ?? 0);
          const dz = pz - (this.predZ[j] ?? 0);
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 >= H2 || r2 < 1e-8) continue;
          const diff = H2 - r2;
          const wRatio = W_Q > 1e-6 ? (POLY6_FACTOR * diff * diff * diff) / W_Q : 0;
          const r2q = wRatio * wRatio;
          const sCorr =
            -PBF_SCORR_K * (PBF_SCORR_N === 4 ? r2q * r2q : Math.pow(wRatio, PBF_SCORR_N));
          const r = Math.sqrt(r2);
          const hr = PBF_SMOOTHING_H - r;
          const gf = (SPIKY_GRAD_FACTOR * hr * hr) / (r * PBF_REST_DENSITY);
          const wLam = lamI + (this.lambda[j] ?? 0) + sCorr;
          dxSum += wLam * dx * gf;
          dySum += wLam * dy * gf;
          dzSum += wLam * dz * gf;
        }
        this.dpX[i] = clamp(dxSum, -0.16, 0.16);
        this.dpY[i] = clamp(dySum, -0.16, 0.16);
        this.dpZ[i] = clamp(dzSum, -0.16, 0.16);
      }

      for (let i = 0; i < n; i++) {
        let nx = (this.predX[i] ?? 0) + (this.dpX[i] ?? 0);
        let ny = (this.predY[i] ?? 0) + (this.dpY[i] ?? 0);
        let nz = (this.predZ[i] ?? 0) + (this.dpZ[i] ?? 0);
        if (opts.enableBlackHole) {
          const rx = nx - gSrc.x;
          const ry = ny - gSrc.y;
          const rz = nz - gSrc.z;
          const d = Math.hypot(rx, ry, rz);
          if (d < HORIZON_CAVITY_R && d > 1e-4) {
            const sc = HORIZON_CAVITY_R / d;
            nx = gSrc.x + rx * sc;
            ny = gSrc.y + ry * sc;
            nz = gSrc.z + rz * sc;
          }
          const minFloorY = gSrc.groundY + 0.05;
          if (ny < minFloorY) {
            ny = minFloorY;
          }
        }
        this.predX[i] = nx;
        this.predY[i] = ny;
        this.predZ[i] = nz;
      }
    }

    // 4. Commit velocities from corrected positions
    const invDt = 1 / dt;
    for (let i = 0; i < n; i++) {
      const ox = this.posX[i] ?? 0;
      const oy = this.posY[i] ?? 0;
      const oz = this.posZ[i] ?? 0;
      const nx = this.predX[i] ?? ox;
      const ny = this.predY[i] ?? oy;
      const nz = this.predZ[i] ?? oz;
      this.posX[i] = nx;
      this.posY[i] = ny;
      this.posZ[i] = nz;
      this.velX[i] = clamp((nx - ox) * invDt, -MAX_SPEED, MAX_SPEED);
      this.velY[i] = clamp((ny - oy) * invDt, -MAX_SPEED, MAX_SPEED);
      this.velZ[i] = clamp((nz - oz) * invDt, -MAX_SPEED, MAX_SPEED);
    }

    // 5. Density-normalized XSPH viscosity + vorticity confinement
    for (let i = 0; i < n; i++) {
      const vx = this.velX[i] ?? 0;
      const vy = this.velY[i] ?? 0;
      const vz = this.velZ[i] ?? 0;
      const px = this.posX[i] ?? 0;
      const py = this.posY[i] ?? 0;
      const pz = this.posZ[i] ?? 0;
      let xsX = 0;
      let xsY = 0;
      let xsZ = 0;
      let wx = 0;
      let wy = 0;
      let wz = 0;
      const nbCount = this.neighborCount[i] ?? 0;
      const nbOff = i * MAX_NEIGHBORS;
      for (let k = 0; k < nbCount; k++) {
        const j = this.neighbors[nbOff + k] ?? 0;
        const dx = px - (this.posX[j] ?? 0);
        const dy = py - (this.posY[j] ?? 0);
        const dz = pz - (this.posZ[j] ?? 0);
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 >= H2 || r2 < 1e-8) continue;
        const diff = H2 - r2;
        const w = POLY6_FACTOR * diff * diff * diff;
        const dvx = (this.velX[j] ?? 0) - vx;
        const dvy = (this.velY[j] ?? 0) - vy;
        const dvz = (this.velZ[j] ?? 0) - vz;
        xsX += dvx * w;
        xsY += dvy * w;
        xsZ += dvz * w;
        const r = Math.sqrt(r2);
        const hr = PBF_SMOOTHING_H - r;
        const gf = (SPIKY_GRAD_FACTOR * hr * hr) / r;
        wx += dvy * dz * gf - dvz * dy * gf;
        wy += dvz * dx * gf - dvx * dz * gf;
        wz += dvx * dy * gf - dvy * dx * gf;
      }
      this.omegaX[i] = wx;
      this.omegaY[i] = wy;
      this.omegaZ[i] = wz;
      const xsphScale =
        PBF_VISCOSITY_C / Math.max(this.density[i] ?? PBF_REST_DENSITY, PBF_REST_DENSITY);
      this.dpX[i] = vx + xsX * xsphScale;
      this.dpY[i] = vy + xsY * xsphScale;
      this.dpZ[i] = vz + xsZ * xsphScale;
    }

    for (let i = 0; i < n; i++) {
      const ox = this.omegaX[i] ?? 0;
      const oy = this.omegaY[i] ?? 0;
      const oz = this.omegaZ[i] ?? 0;
      const oLen = Math.hypot(ox, oy, oz) + 1e-4;
      const rx = (this.posX[i] ?? gSrc.x) - gSrc.x;
      const ry = (this.posY[i] ?? gSrc.y) - gSrc.y;
      const rz = (this.posZ[i] ?? gSrc.z) - gSrc.z;
      const rn = Math.hypot(rx, ry, rz) + 1e-3;
      const nx = -rx / rn;
      const ny = -ry / rn;
      const nz = -rz / rn;
      const curlScale = (PBF_VORTICITY_EPS * dt) / oLen;
      this.velX[i] = clamp(
        (this.dpX[i] ?? 0) + (ny * oz - nz * oy) * curlScale,
        -MAX_SPEED,
        MAX_SPEED,
      );
      this.velY[i] = clamp(
        (this.dpY[i] ?? 0) + (nz * ox - nx * oz) * curlScale,
        -MAX_SPEED,
        MAX_SPEED,
      );
      this.velZ[i] = clamp(
        (this.dpZ[i] ?? 0) + (nx * oy - ny * ox) * curlScale,
        -MAX_SPEED,
        MAX_SPEED,
      );
    }
  }

  public sampleVelocityField(
    wx: number,
    wy: number,
    wz: number,
    activeCount: number,
    out: SingularityVec3Out,
  ): SingularityVec3Out {
    const n = Math.min(MAX_PBF_PARTICLES, activeCount);
    let wSum = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    const radSq = (PBF_SMOOTHING_H * 1.45) ** 2;
    for (let i = 0; i < n; i++) {
      const dx = wx - (this.posX[i] ?? 0);
      const dy = wy - (this.posY[i] ?? 0);
      const dz = wz - (this.posZ[i] ?? 0);
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= radSq) continue;
      const w = 1 - d2 / radSq;
      const w2 = w * w;
      wSum += w2;
      vx += (this.velX[i] ?? 0) * w2;
      vy += (this.velY[i] ?? 0) * w2;
      vz += (this.velZ[i] ?? 0) * w2;
    }
    if (wSum > 1e-5) {
      out.x = vx / wSum;
      out.y = vy / wSum;
      out.z = vz / wSum;
    } else {
      out.x = 0;
      out.y = 0;
      out.z = 0;
    }
    return out;
  }

  public computeMetrics(
    activeCount: number,
    coreX: number,
    coreY: number,
    coreZ: number,
    out: PbfMetrics,
  ): PbfMetrics {
    const n = Math.min(MAX_PBF_PARTICLES, Math.max(1, activeCount));
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let sumVx = 0;
    let sumVy = 0;
    let sumVz = 0;
    let sumSpd = 0;
    let sumRho = 0;
    let sumSwirl = 0;
    let detached = 0;

    for (let i = 0; i < n; i++) {
      const px = this.posX[i] ?? coreX;
      const py = this.posY[i] ?? coreY;
      const pz = this.posZ[i] ?? coreZ;
      const vx = this.velX[i] ?? 0;
      const vy = this.velY[i] ?? 0;
      const vz = this.velZ[i] ?? 0;
      sumX += px;
      sumY += py;
      sumZ += pz;
      sumVx += vx;
      sumVy += vy;
      sumVz += vz;
      sumSpd += Math.hypot(vx, vy, vz);
      sumRho += this.density[i] ?? 0;
      const rx = px - coreX;
      const rz = pz - coreZ;
      const hr = Math.hypot(rx, rz) + 0.08;
      sumSwirl += Math.abs((-rz * vx + rx * vz) / hr);
      if (Math.hypot(rx, py - coreY, rz) > 0.95) detached++;
    }
    const inv = 1 / n;
    const mX = sumX * inv;
    const mY = sumY * inv;
    const mZ = sumZ * inv;
    let varX = 0;
    let varY = 0;
    let varZ = 0;
    for (let i = 0; i < n; i++) {
      const dx = (this.posX[i] ?? mX) - mX;
      const dy = (this.posY[i] ?? mY) - mY;
      const dz = (this.posZ[i] ?? mZ) - mZ;
      varX += dx * dx;
      varY += dy * dy;
      varZ += dz * dz;
    }
    out.centroidX = mX - coreX;
    out.centroidY = mY - coreY;
    out.centroidZ = mZ - coreZ;
    out.meanVelX = sumVx * inv;
    out.meanVelY = sumVy * inv;
    out.meanVelZ = sumVz * inv;
    out.meanSpeed = sumSpd * inv;
    out.meanDensity = sumRho * inv;
    out.swirlSpeed = sumSwirl * inv;
    out.spreadX = Math.sqrt(varX * inv);
    out.spreadY = Math.sqrt(varY * inv);
    out.spreadZ = Math.sqrt(varZ * inv);
    out.coreLagDist = Math.hypot(out.centroidX, out.centroidY, out.centroidZ);
    out.detachedCount = detached;
    return out;
  }

  private buildNeighbors(n: number): void {
    this.bucketHead.fill(-1);
    const invH = 1 / PBF_SMOOTHING_H;
    for (let i = 0; i < n; i++) {
      const b = hashCell(
        Math.floor((this.predX[i] ?? 0) * invH),
        Math.floor((this.predY[i] ?? 0) * invH),
        Math.floor((this.predZ[i] ?? 0) * invH),
      );
      this.nextNode[i] = this.bucketHead[b] ?? -1;
      this.bucketHead[b] = i;
    }
    for (let i = 0; i < n; i++) {
      const px = this.predX[i] ?? 0;
      const py = this.predY[i] ?? 0;
      const pz = this.predZ[i] ?? 0;
      const cx0 = Math.floor(px * invH);
      const cy0 = Math.floor(py * invH);
      const cz0 = Math.floor(pz * invH);
      const nbOff = i * MAX_NEIGHBORS;
      let count = 0;
      for (let dz = -1; dz <= 1 && count < MAX_NEIGHBORS; dz++) {
        for (let dy = -1; dy <= 1 && count < MAX_NEIGHBORS; dy++) {
          for (let dx = -1; dx <= 1 && count < MAX_NEIGHBORS; dx++) {
            let j = this.bucketHead[hashCell(cx0 + dx, cy0 + dy, cz0 + dz)] ?? -1;
            while (j !== -1 && count < MAX_NEIGHBORS) {
              if (j !== i) {
                const ddx = px - (this.predX[j] ?? 0);
                const ddy = py - (this.predY[j] ?? 0);
                const ddz = pz - (this.predZ[j] ?? 0);
                if (ddx * ddx + ddy * ddy + ddz * ddz < H2) {
                  this.neighbors[nbOff + count++] = j;
                }
              }
              j = this.nextNode[j] ?? -1;
            }
          }
        }
      }
      this.neighborCount[i] = count;
    }
  }
}
