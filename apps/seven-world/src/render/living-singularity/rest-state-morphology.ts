import type { GravitySource } from './gravity-field';
import type { PbfFluidBody } from './pbf-fluid-body';
import {
  ENIGMA_LIVING_SINGULARITY_PROFILE,
  type MorphologyProfile,
  type MorphologyRibbonSpec,
} from './rest-morphology-profile';
import { NODES_PER_TENDRIL, type VolumetricTendrilSystem } from './volumetric-tendrils';

/**
 * World-Space Rest-State Morphology Attractor (Living Singularity V8).
 *
 * Drives soft, living, profile-configured 3D sculptural self-organization with subtle
 * deterministic per-rest-episode organic variation — zero fixed models, zero skeletons,
 * zero per-particle slot lerping, and zero `hero.yaw` coupling.
 */

export type RestMorphologyStage = 'free' | 'settling' | 'reorganizing' | 'emergent' | 'living-rest';

export interface RestFieldEvalOut {
  sdf: number;
  gradX: number;
  gradY: number;
  gradZ: number;
  flowX: number;
  flowY: number;
  flowZ: number;
}

export interface RibbonPointOut {
  x: number;
  y: number;
  z: number;
}

export interface SilhouetteMetricsOut {
  totalHeight: number;
  totalWidth: number;
  heightToWidthRatio: number;
  coreWidthFraction: number;
  lowerTaperRatio: number;
  waistPinchRatio: number;
  groundWaveSpread: number;
  groundContactGap: number;
  armWaveReach: number;
  armAsymmetry: number;
}

export const REST_RIBBON_COUNT = 8;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function xorshift32(state: { s: number }): number {
  let x = state.s | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.s = x;
  return (x >>> 0) / 4294967296 - 0.5;
}

export class RestStateMorphology {
  public readonly profile: MorphologyProfile;
  public weight = 0;
  public stage: RestMorphologyStage = 'free';
  public restElapsedSec = 0;
  public frameAngle = 0.18;
  public episodeIndex = 0;

  private cosF = Math.cos(0.18);
  private sinF = Math.sin(0.18);
  private readonly episodeRng = { s: 0x3b72e19d };
  private readonly segCount: number;
  private readonly ribbonCount: number;

  // Pre-allocated animated segment buffers (zero per-frame allocations)
  private readonly ax: Float32Array;
  private readonly ay: Float32Array;
  private readonly az: Float32Array;
  private readonly bx: Float32Array;
  private readonly by: Float32Array;
  private readonly bz: Float32Array;
  private readonly rA: Float32Array;
  private readonly rB: Float32Array;
  private readonly fx: Float32Array;
  private readonly fy: Float32Array;
  private readonly fz: Float32Array;

  // Per-episode smooth organic variation targets & current values
  private readonly segJitX: Float32Array;
  private readonly segJitY: Float32Array;
  private readonly segJitZ: Float32Array;
  private readonly segJitTargetX: Float32Array;
  private readonly segJitTargetY: Float32Array;
  private readonly segJitTargetZ: Float32Array;
  private readonly ribbonScale: Float32Array;
  private readonly ribbonScaleTarget: Float32Array;
  private readonly ribbonTwist: Float32Array;
  private readonly ribbonTwistTarget: Float32Array;

  // Scratch buffers for log-sum-exp smooth-min SDF evaluation
  private readonly segDist: Float32Array;
  private readonly segGx: Float32Array;
  private readonly segGy: Float32Array;
  private readonly segGz: Float32Array;
  private readonly evalScratch: RestFieldEvalOut = {
    sdf: 0,
    gradX: 0,
    gradY: 1,
    gradZ: 0,
    flowX: 0,
    flowY: 0,
    flowZ: 0,
  };

  public constructor(profile: MorphologyProfile = ENIGMA_LIVING_SINGULARITY_PROFILE) {
    this.profile = profile;
    this.segCount = profile.segments.length;
    this.ribbonCount = profile.ribbons.length;

    this.ax = new Float32Array(this.segCount);
    this.ay = new Float32Array(this.segCount);
    this.az = new Float32Array(this.segCount);
    this.bx = new Float32Array(this.segCount);
    this.by = new Float32Array(this.segCount);
    this.bz = new Float32Array(this.segCount);
    this.rA = new Float32Array(this.segCount);
    this.rB = new Float32Array(this.segCount);
    this.fx = new Float32Array(this.segCount);
    this.fy = new Float32Array(this.segCount);
    this.fz = new Float32Array(this.segCount);

    this.segJitX = new Float32Array(this.segCount);
    this.segJitY = new Float32Array(this.segCount);
    this.segJitZ = new Float32Array(this.segCount);
    this.segJitTargetX = new Float32Array(this.segCount);
    this.segJitTargetY = new Float32Array(this.segCount);
    this.segJitTargetZ = new Float32Array(this.segCount);

    this.ribbonScale = new Float32Array(this.ribbonCount);
    this.ribbonScaleTarget = new Float32Array(this.ribbonCount);
    this.ribbonTwist = new Float32Array(this.ribbonCount);
    this.ribbonTwistTarget = new Float32Array(this.ribbonCount);
    this.ribbonScale.fill(1);
    this.ribbonScaleTarget.fill(1);

    this.segDist = new Float32Array(this.segCount);
    this.segGx = new Float32Array(this.segCount);
    this.segGy = new Float32Array(this.segCount);
    this.segGz = new Float32Array(this.segCount);

    this.updateSegments(0);
  }

  public reset(): void {
    this.weight = 0;
    this.stage = 'free';
    this.restElapsedSec = 0;
    this.frameAngle = 0.18;
    this.cosF = Math.cos(0.18);
    this.sinF = Math.sin(0.18);
    this.episodeIndex = 0;
    this.episodeRng.s = 0x3b72e19d;
    this.segJitX.fill(0);
    this.segJitY.fill(0);
    this.segJitZ.fill(0);
    this.segJitTargetX.fill(0);
    this.segJitTargetY.fill(0);
    this.segJitTargetZ.fill(0);
    this.ribbonScale.fill(1);
    this.ribbonScaleTarget.fill(1);
    this.ribbonTwist.fill(0);
    this.ribbonTwistTarget.fill(0);
    this.updateSegments(0);
  }

  public getFrameCos(): number {
    return this.cosF;
  }

  public getFrameSin(): number {
    return this.sinF;
  }

  public getRibbonSpec(ribbonIdx: number): MorphologyRibbonSpec | undefined {
    return this.profile.ribbons[ribbonIdx];
  }

  public getRibbonScale(ribbonIdx: number): number {
    return this.ribbonScale[ribbonIdx] ?? 1;
  }

  public getRibbonJitterMagnitude(): number {
    let sum = 0;
    for (let i = 0; i < this.segCount; i++) {
      sum += Math.hypot(this.segJitX[i] ?? 0, this.segJitY[i] ?? 0, this.segJitZ[i] ?? 0);
    }
    return this.segCount > 0 ? sum / this.segCount : 0;
  }

  private rollEpisodeVariation(): void {
    this.episodeIndex++;
    const amp = this.profile.episodeJitterScale;
    for (let i = 0; i < this.segCount; i++) {
      const s = this.profile.segments[i];
      const zoneGain = s?.zone === 'core-body' ? 0.25 : 0.85;
      this.segJitTargetX[i] = xorshift32(this.episodeRng) * amp * zoneGain;
      this.segJitTargetY[i] = xorshift32(this.episodeRng) * amp * zoneGain * 0.65;
      this.segJitTargetZ[i] = xorshift32(this.episodeRng) * amp * zoneGain;
    }
    for (let r = 0; r < this.ribbonCount; r++) {
      this.ribbonScaleTarget[r] = 1 + xorshift32(this.episodeRng) * (amp * 1.4);
      this.ribbonTwistTarget[r] = xorshift32(this.episodeRng) * (amp * 1.5);
    }
  }

  /**
   * Advance continuous rest weight, stage classification, slow world-space rest frame rotation,
   * episode variation, and organic capsule breathing. Deliberately takes NO `hero.yaw` argument!
   */
  public step(
    gSrc: GravitySource,
    dt: number,
    simTimeSec: number,
    castEnergy: number,
    channelEnergy: number,
  ): void {
    const safeDt = clamp(dt, 0.002, 0.033);
    this.frameAngle += safeDt * 0.035;
    this.cosF = Math.cos(this.frameAngle);
    this.sinF = Math.sin(this.frameAngle);

    const prevStage = this.stage;
    const coreSpeed = Math.hypot(gSrc.vx, gSrc.vy, gSrc.vz);
    const coreAccel = Math.hypot(gSrc.ax, gSrc.ay, gSrc.az);
    const penalty = clamp(channelEnergy * 0.45 + castEnergy * 0.15, 0, 0.65);

    if (coreSpeed < 0.45 && coreAccel < 3.5) {
      this.restElapsedSec += safeDt;
      const onset = smoothstep(0.0, 0.45, this.restElapsedSec);
      const targetW = Math.max(0.25, 1.0 - penalty);
      const rate = 0.45 + 1.05 * onset;
      this.weight += (targetW - this.weight) * (1 - Math.exp(-safeDt * rate));
    } else {
      this.restElapsedSec = Math.max(0, this.restElapsedSec - safeDt * 5.5);
      const moveFactor = clamp(
        (coreSpeed - 0.35) / 2.2 + Math.max(0, coreAccel - 3.5) / 14.0,
        0,
        1,
      );
      this.weight *= Math.exp(-safeDt * (2.5 + 5.5 * moveFactor));
    }
    this.weight = clamp(this.weight, 0, 1);

    if (this.weight < 0.08) this.stage = 'free';
    else if (this.weight < 0.28) this.stage = 'settling';
    else if (this.weight < 0.65) this.stage = 'reorganizing';
    else if (this.weight < 0.88) this.stage = 'emergent';
    else this.stage = 'living-rest';

    if (prevStage === 'free' && this.stage !== 'free') {
      this.rollEpisodeVariation();
    }

    const epLerp = 1 - Math.exp(-safeDt * 1.4);
    for (let i = 0; i < this.segCount; i++) {
      this.segJitX[i] =
        (this.segJitX[i] ?? 0) + ((this.segJitTargetX[i] ?? 0) - (this.segJitX[i] ?? 0)) * epLerp;
      this.segJitY[i] =
        (this.segJitY[i] ?? 0) + ((this.segJitTargetY[i] ?? 0) - (this.segJitY[i] ?? 0)) * epLerp;
      this.segJitZ[i] =
        (this.segJitZ[i] ?? 0) + ((this.segJitTargetZ[i] ?? 0) - (this.segJitZ[i] ?? 0)) * epLerp;
    }
    for (let r = 0; r < this.ribbonCount; r++) {
      this.ribbonScale[r] =
        (this.ribbonScale[r] ?? 1) +
        ((this.ribbonScaleTarget[r] ?? 1) - (this.ribbonScale[r] ?? 1)) * epLerp;
      this.ribbonTwist[r] =
        (this.ribbonTwist[r] ?? 0) +
        ((this.ribbonTwistTarget[r] ?? 0) - (this.ribbonTwist[r] ?? 0)) * epLerp;
    }

    this.updateSegments(simTimeSec);
  }

  public getRibbonChordSegLen(ribbonIdx: number): number {
    const spec = this.profile.ribbons[ribbonIdx];
    const scale = this.ribbonScale[ribbonIdx] ?? 1;
    return (spec?.chordSegLen ?? 0.125) * scale;
  }

  public updateSegments(simTimeSec: number): void {
    const segs = this.profile.segments;
    for (let i = 0; i < this.segCount; i++) {
      const s = segs[i];
      if (!s) continue;
      const w1 = Math.sin(simTimeSec * s.breathFreq + s.phase);
      const w2 = Math.cos(simTimeSec * (s.breathFreq * 1.23) + s.phase * 1.7);
      const w3 = Math.sin(simTimeSec * (s.breathFreq * 0.81) - s.phase * 0.9);
      const ampA = s.breathAmp * 0.42;
      const ampB = s.breathAmp;
      const jx = this.segJitX[i] ?? 0;
      const jy = this.segJitY[i] ?? 0;
      const jz = this.segJitZ[i] ?? 0;

      this.ax[i] = s.ax + w2 * ampA + jx * 0.35;
      this.ay[i] = s.ay + w1 * ampA * 0.7 + jy * 0.35;
      this.az[i] = s.az + w3 * ampA + jz * 0.35;
      this.bx[i] = s.bx + w1 * ampB + jx;
      this.by[i] = s.by + w3 * ampB * 0.65 + jy;
      this.bz[i] = s.bz + w2 * ampB + jz;

      const pulse = 1 + w1 * 0.07;
      this.rA[i] = s.rA * pulse;
      this.rB[i] = s.rB * (1 + w2 * 0.08);
      this.fx[i] = s.fx + w2 * 0.24;
      this.fy[i] = s.fy + w1 * 0.2;
      this.fz[i] = s.fz + w3 * 0.24;
    }
  }

  /**
   * Evaluate smooth-min analytic SDF, unit outward gradient, and continuous living circulation
   * flow vector in world space around `(coreX, coreY, coreZ)`. Segments tagged `groundAnchored`
   * measure their Y coordinates upward from `groundY` so ground waves hug terrain seamlessly.
   */
  public evaluateField(
    px: number,
    py: number,
    pz: number,
    coreX: number,
    coreY: number,
    coreZ: number,
    out: RestFieldEvalOut,
    groundY?: number,
  ): RestFieldEvalOut {
    const dxW = px - coreX;
    const dyW = py - coreY;
    const dzW = pz - coreZ;
    const gRelY = (groundY ?? coreY - 2.02) - coreY;
    const c = this.cosF;
    const sn = this.sinF;
    const qx = dxW * c + dzW * sn;
    const qy = dyW;
    const qz = -dxW * sn + dzW * c;
    const beta = this.profile.smoothMinBeta;
    const segs = this.profile.segments;

    let minD = Infinity;
    for (let i = 0; i < this.segCount; i++) {
      const yOff = segs[i]?.groundAnchored ? gRelY : 0;
      const ax = this.ax[i] ?? 0;
      const ay = (this.ay[i] ?? 0) + yOff;
      const az = this.az[i] ?? 0;
      const abx = (this.bx[i] ?? 0) - ax;
      const aby = (this.by[i] ?? 0) + yOff - ay;
      const abz = (this.bz[i] ?? 0) - az;
      const pax = qx - ax;
      const pay = qy - ay;
      const paz = qz - az;
      const ab2 = abx * abx + aby * aby + abz * abz;
      const h = ab2 > 1e-6 ? clamp((pax * abx + pay * aby + paz * abz) / ab2, 0, 1) : 0;
      const vx = pax - abx * h;
      const vy = pay - aby * h;
      const vz = paz - abz * h;
      const len = Math.sqrt(vx * vx + vy * vy + vz * vz + 1e-6);
      const r = (this.rA[i] ?? 0.14) + ((this.rB[i] ?? 0.14) - (this.rA[i] ?? 0.14)) * h;
      const d = len - r;
      this.segDist[i] = d;
      const invLen = 1 / len;
      this.segGx[i] = vx * invLen;
      this.segGy[i] = vy * invLen;
      this.segGz[i] = vz * invLen;
      if (d < minD) minD = d;
    }

    let wSum = 0;
    let gxL = 0;
    let gyL = 0;
    let gzL = 0;
    let flxL = 0;
    let flyL = 0;
    let flzL = 0;
    for (let i = 0; i < this.segCount; i++) {
      const w = Math.exp(-beta * ((this.segDist[i] ?? minD) - minD));
      wSum += w;
      gxL += (this.segGx[i] ?? 0) * w;
      gyL += (this.segGy[i] ?? 0) * w;
      gzL += (this.segGz[i] ?? 0) * w;
      flxL += (this.fx[i] ?? 0) * w;
      flyL += (this.fy[i] ?? 0) * w;
      flzL += (this.fz[i] ?? 0) * w;
    }
    const invW = wSum > 1e-8 ? 1 / wSum : 1;
    out.sdf = minD - Math.log(Math.max(wSum, 1e-8)) / beta;

    const gxN = gxL * invW;
    const gyN = gyL * invW;
    const gzN = gzL * invW;
    const gLen = Math.hypot(gxN, gyN, gzN) || 1;
    const ugx = gxN / gLen;
    const ugy = gyN / gLen;
    const ugz = gzN / gLen;

    const ufx = flxL * invW;
    const ufy = flyL * invW;
    const ufz = flzL * invW;

    out.gradX = ugx * c - ugz * sn;
    out.gradY = ugy;
    out.gradZ = ugx * sn + ugz * c;
    out.flowX = ufx * c - ufz * sn;
    out.flowY = ufy;
    out.flowZ = ufx * sn + ufz * c;
    return out;
  }

  public sampleRibbonRoot(
    ribbonIdx: number,
    coreX: number,
    coreY: number,
    coreZ: number,
    out: RibbonPointOut,
    groundY?: number,
  ): RibbonPointOut {
    const r = this.profile.ribbons[ribbonIdx] ?? this.profile.ribbons[0];
    if (!r) {
      out.x = coreX;
      out.y = coreY;
      out.z = coreZ;
      return out;
    }
    const c = this.cosF;
    const sn = this.sinF;
    const baseY = r.groundHug ? (groundY ?? coreY - 2.02) : coreY;
    out.x = coreX + r.p0x * c - r.p0z * sn;
    out.y = baseY + r.p0y;
    out.z = coreZ + r.p0x * sn + r.p0z * c;
    return out;
  }

  public sampleRibbonTarget(
    ribbonIdx: number,
    frac: number,
    coreX: number,
    coreY: number,
    coreZ: number,
    simTimeSec: number,
    out: RibbonPointOut,
    groundY?: number,
  ): RibbonPointOut {
    const r = this.profile.ribbons[ribbonIdx] ?? this.profile.ribbons[0];
    if (!r) {
      out.x = coreX;
      out.y = coreY;
      out.z = coreZ;
      return out;
    }
    const t = clamp(frac, 0, 1);
    const mt = 1 - t;
    const b0 = mt * mt * mt;
    const b1 = 3 * mt * mt * t;
    const b2 = 3 * mt * t * t;
    const b3 = t * t * t;

    const scale = this.ribbonScale[ribbonIdx] ?? 1;
    const twist = (this.ribbonTwist[ribbonIdx] ?? 0) * t;
    const tipWave = t * t;
    const sw1 = Math.sin(simTimeSec * r.swayFreq + r.phase + t * 2.1) * r.swayAmp * tipWave;
    const sw2 =
      Math.cos(simTimeSec * (r.swayFreq * 1.18) + r.phase * 1.4 - t * 1.8) * r.swayAmp * tipWave;

    const rawX = b0 * r.p0x + b1 * r.p1x + b2 * r.p2x + b3 * r.p3x;
    const rawY = b0 * r.p0y + b1 * r.p1y + b2 * r.p2y + b3 * r.p3y;
    const rawZ = b0 * r.p0z + b1 * r.p1z + b2 * r.p2z + b3 * r.p3z;
    const dx = (rawX - r.p0x) * scale;
    const dy = (rawY - r.p0y) * scale;
    const dz = (rawZ - r.p0z) * scale;
    const ct = Math.cos(twist);
    const st = Math.sin(twist);

    const qx = r.p0x + dx * ct - dz * st + sw1;
    const qy = r.p0y + dy + sw2 * 0.5;
    const qz = r.p0z + dx * st + dz * ct + sw2;

    const c = this.cosF;
    const sn = this.sinF;
    const baseY = r.groundHug ? (groundY ?? coreY - 2.02) : coreY;
    out.x = coreX + qx * c - qz * sn;
    out.y = baseY + qy;
    out.z = coreZ + qx * sn + qz * c;
    return out;
  }

  public computeMorphologyFit(
    pbf: PbfFluidBody,
    activeCount: number,
    coreX: number,
    coreY: number,
    coreZ: number,
    groundY?: number,
  ): number {
    const n = Math.min(pbf.posX.length, activeCount);
    let sum = 0;
    let count = 0;
    const sc = this.evalScratch;
    for (let i = 0; i < n; i++) {
      if ((pbf.role[i] ?? 1) === 2) continue;
      this.evaluateField(
        pbf.posX[i] ?? coreX,
        pbf.posY[i] ?? coreY,
        pbf.posZ[i] ?? coreZ,
        coreX,
        coreY,
        coreZ,
        sc,
        groundY,
      );
      sum += Math.exp(-Math.max(0, sc.sdf) * 2.4);
      count++;
    }
    return count > 0 ? sum / count : 0;
  }

  /**
   * Compute live 3D V9 wave anatomy & silhouette proportion metrics in the intrinsic rest frame
   * (zero allocations):
   * - `heightToWidthRatio`: full grounded figure vertical span divided by max lateral width
   * - `coreWidthFraction`: central collar (`|qy| <= 0.45 m`) width / total width
   * - `waistPinchRatio` (mirrored to `lowerTaperRatio`): pinched waist (`qy ∈ [-1.05, -0.45]`) / core width
   * - `groundWaveSpread`: lateral span inside floor zone (`py <= groundY + 0.65`)
   * - `groundContactGap`: `minWorldY - groundY`
   * - `armWaveReach` & `armAsymmetry`: wave-arm span and left-vs-right vertical/reach asymmetry
   */
  public computeSilhouetteMetrics(
    pbf: PbfFluidBody,
    tendrils: VolumetricTendrilSystem | null,
    activeParticles: number,
    activeTendrils: number,
    coreX: number,
    coreY: number,
    coreZ: number,
    out: SilhouetteMetricsOut,
    groundY?: number,
  ): SilhouetteMetricsOut {
    const gY = groundY ?? coreY - 2.02;
    const c = this.cosF;
    const sn = this.sinF;
    let minX = 0;
    let maxX = 0;
    let minY = Infinity;
    let maxY = -Infinity;
    let coreSumQx2 = 0;
    let coreCount = 0;
    let waistSumQx2 = 0;
    let waistCount = 0;
    let groundMinX = 0;
    let groundMaxX = 0;
    let armMinX = 0;
    let armMaxX = 0;
    let sawGround = false;
    let sawArm = false;

    const pCount = Math.min(pbf.posX.length, activeParticles);
    for (let i = 0; i < pCount; i++) {
      if ((pbf.role[i] ?? 1) === 2) continue;
      const wy = pbf.posY[i] ?? coreY;
      const dx = (pbf.posX[i] ?? coreX) - coreX;
      const dy = wy - coreY;
      const dz = (pbf.posZ[i] ?? coreZ) - coreZ;
      const qx = dx * c + dz * sn;
      if (qx < minX) minX = qx;
      if (qx > maxX) maxX = qx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
      if (Math.abs(dy) <= 0.45) {
        coreSumQx2 += qx * qx;
        coreCount++;
      }
      if (dy >= -0.86 && dy <= -0.44) {
        waistSumQx2 += qx * qx;
        waistCount++;
      }
      if (wy <= gY + 0.65) {
        if (!sawGround || qx < groundMinX) groundMinX = qx;
        if (!sawGround || qx > groundMaxX) groundMaxX = qx;
        sawGround = true;
      }
    }

    let leftReach = 0;
    let rightReach = 0;
    let leftTipY = coreY;
    let rightTipY = coreY;
    if (tendrils && activeTendrils > 0) {
      const tc = Math.min(tendrils.chains.length, activeTendrils);
      for (let s = 0; s < tc; s++) {
        const ch = tendrils.chains[s];
        const zone = this.profile.ribbons[s]?.zone;
        if (!ch || !ch.initialized) continue;
        const isArm = zone === 'wave-arm';
        for (let n = 0; n < NODES_PER_TENDRIL; n++) {
          const wy = ch.posY[n] ?? coreY;
          const dx = (ch.posX[n] ?? coreX) - coreX;
          const dz = (ch.posZ[n] ?? coreZ) - coreZ;
          const qx = dx * c + dz * sn;
          if (qx < minX) minX = qx;
          if (qx > maxX) maxX = qx;
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
          if (wy <= gY + 0.65) {
            if (!sawGround || qx < groundMinX) groundMinX = qx;
            if (!sawGround || qx > groundMaxX) groundMaxX = qx;
            sawGround = true;
          }
          if (isArm) {
            if (!sawArm || qx < armMinX) armMinX = qx;
            if (!sawArm || qx > armMaxX) armMaxX = qx;
            sawArm = true;
            if (s === 0 && Math.abs(qx) > leftReach) leftReach = Math.abs(qx);
            if (s === 1 && Math.abs(qx) > rightReach) rightReach = Math.abs(qx);
          }
        }
        if (s === 0) leftTipY = ch.posY[NODES_PER_TENDRIL - 1] ?? coreY;
        if (s === 1) rightTipY = ch.posY[NODES_PER_TENDRIL - 1] ?? coreY;
      }
    }

    if (minY === Infinity) minY = gY;
    if (maxY === -Infinity) maxY = coreY + 1.0;
    const totalH = Math.max(0.2, maxY - minY);
    const totalW = Math.max(0.2, maxX - minX);
    const coreW =
      coreCount > 0 ? Math.max(0.2, 3.464 * Math.sqrt(coreSumQx2 / coreCount)) : totalW * 0.4;
    const waistW =
      waistCount > 0 ? Math.max(0.05, 3.464 * Math.sqrt(waistSumQx2 / waistCount)) : coreW * 0.65;
    const waistPinch = waistW / Math.max(coreW, 0.2);

    out.totalHeight = totalH;
    out.totalWidth = totalW;
    out.heightToWidthRatio = totalH / totalW;
    out.coreWidthFraction = coreW / totalW;
    out.waistPinchRatio = waistPinch;
    out.lowerTaperRatio = waistPinch;
    out.groundWaveSpread = sawGround ? Math.max(0, groundMaxX - groundMinX) : 0;
    out.groundContactGap = minY - gY;
    out.armWaveReach = sawArm ? Math.max(0, armMaxX - armMinX) : 0;
    out.armAsymmetry =
      Math.abs(leftTipY - rightTipY) / totalH +
      Math.abs(leftReach - rightReach) / Math.max(totalW, 0.5);
    return out;
  }
}
