import type { FluidVolumeField } from './fluid-volume-field';
import type { GravityField } from './gravity-field';
import type { PbfFluidBody } from './pbf-fluid-body';
import type { RestStateMorphology } from './rest-state-morphology';

/**
 * World-Space 3D Hierarchical Breaking-Wave Chain System (Living Singularity V9).
 *
 * Strictly decoupled from hero `yaw` and free of outer air-wall clamping:
 * - Chains 0..5 are root wave anatomy structures (left/right wave arms, ground C-hook barrel
 *   wave, left ground surge wave, flame crown crest, upper-left windswept spray).
 * - Chains 6 & 7 are hierarchical branching claw-wisp forks dynamically anchored to live forearm
 *   nodes on Chains 0 & 1 (`parentRibbonIdx`, `parentNodeIdx = 6`).
 * - Splats oriented anisotropic curved wave sheets (`splatAnisotropicEllipsoid`) instead of
 *   isotropic spheres so arms, claws, and ground waves read as razor-edged cosmic water waves.
 */

export const VOL_TENDRIL_COUNT = 8;
export const NODES_PER_TENDRIL = 11;

interface TendrilSpec {
  readonly rootParticleIdx: number;
  readonly radialWeight: number;
  readonly tangentWeight: number;
  readonly biasY: number;
  readonly baseSegLen: number;
  readonly baseRadius: number;
  readonly tipRadius: number;
  readonly mass: number;
  readonly stiffness: number;
  readonly damping: number;
  readonly cycleSpeed: number;
  readonly phase: number;
}

const TENDRIL_SPECS: readonly TendrilSpec[] = [
  // 0: Left broad breaking-wave arm
  {
    rootParticleIdx: 52,
    radialWeight: 0.72,
    tangentWeight: 0.62,
    biasY: -0.18,
    baseSegLen: 0.145,
    baseRadius: 0.24,
    tipRadius: 0.11,
    mass: 0.85,
    stiffness: 12.2,
    damping: 0.945,
    cycleSpeed: 0.72,
    phase: 0.0,
  },
  // 1: Right sleek rolling-wave arm
  {
    rootParticleIdx: 55,
    radialWeight: 0.72,
    tangentWeight: -0.58,
    biasY: -0.22,
    baseSegLen: 0.148,
    baseRadius: 0.23,
    tipRadius: 0.1,
    mass: 0.9,
    stiffness: 11.6,
    damping: 0.94,
    cycleSpeed: 0.84,
    phase: 1.15,
  },
  // 2: Right breaking barrel wave C-hook (ground-hugging at rest)
  {
    rootParticleIdx: 66,
    radialWeight: 0.6,
    tangentWeight: 0.52,
    biasY: -0.68,
    baseSegLen: 0.155,
    baseRadius: 0.25,
    tipRadius: 0.095,
    mass: 0.92,
    stiffness: 12.8,
    damping: 0.95,
    cycleSpeed: 0.62,
    phase: 2.2,
  },
  // 3: Left ground sweeping surge wave (ground-hugging at rest)
  {
    rootParticleIdx: 69,
    radialWeight: 0.6,
    tangentWeight: -0.52,
    biasY: -0.66,
    baseSegLen: 0.142,
    baseRadius: 0.24,
    tipRadius: 0.095,
    mass: 0.88,
    stiffness: 12.4,
    damping: 0.952,
    cycleSpeed: 0.7,
    phase: 3.3,
  },
  // 4: Sharp blade-thin curling flame crown wave crest
  {
    rootParticleIdx: 59,
    radialWeight: 0.58,
    tangentWeight: 0.44,
    biasY: 0.62,
    baseSegLen: 0.125,
    baseRadius: 0.19,
    tipRadius: 0.075,
    mass: 0.78,
    stiffness: 11.8,
    damping: 0.95,
    cycleSpeed: 0.66,
    phase: 4.1,
  },
  // 5: Upper-left windswept liquid spray filament
  {
    rootParticleIdx: 62,
    radialWeight: 0.64,
    tangentWeight: -0.42,
    biasY: 0.5,
    baseSegLen: 0.115,
    baseRadius: 0.16,
    tipRadius: 0.068,
    mass: 0.72,
    stiffness: 10.6,
    damping: 0.955,
    cycleSpeed: 0.84,
    phase: 4.9,
  },
  // 6: Left arm branching claw-wisp fork (parent = 0, node 6)
  {
    rootParticleIdx: 53,
    radialWeight: 0.68,
    tangentWeight: 0.55,
    biasY: -0.35,
    baseSegLen: 0.09,
    baseRadius: 0.135,
    tipRadius: 0.06,
    mass: 0.64,
    stiffness: 14.5,
    damping: 0.942,
    cycleSpeed: 0.88,
    phase: 5.4,
  },
  // 7: Right arm multi-prong claw fork (parent = 1, node 6)
  {
    rootParticleIdx: 56,
    radialWeight: 0.68,
    tangentWeight: -0.55,
    biasY: -0.38,
    baseSegLen: 0.085,
    baseRadius: 0.13,
    tipRadius: 0.058,
    mass: 0.62,
    stiffness: 14.8,
    damping: 0.94,
    cycleSpeed: 0.94,
    phase: 6.0,
  },
];

interface ChainState {
  readonly posX: Float32Array;
  readonly posY: Float32Array;
  readonly posZ: Float32Array;
  readonly prevX: Float32Array;
  readonly prevY: Float32Array;
  readonly prevZ: Float32Array;
  readonly prevRenderX: Float32Array;
  readonly prevRenderY: Float32Array;
  readonly prevRenderZ: Float32Array;
  initialized: boolean;
  cycleExtend: number;
}

const TELEPORT_DIST_SQ = 144; // > 12 m

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class VolumetricTendrilSystem {
  public readonly chains: ChainState[] = [];
  private readonly sampledVel = { x: 0, y: 0, z: 0 };
  private readonly scratchRoot = { x: 0, y: 0, z: 0 };
  private readonly scratchTarget = { x: 0, y: 0, z: 0 };

  public constructor() {
    for (let s = 0; s < VOL_TENDRIL_COUNT; s++) {
      this.chains.push({
        posX: new Float32Array(NODES_PER_TENDRIL),
        posY: new Float32Array(NODES_PER_TENDRIL),
        posZ: new Float32Array(NODES_PER_TENDRIL),
        prevX: new Float32Array(NODES_PER_TENDRIL),
        prevY: new Float32Array(NODES_PER_TENDRIL),
        prevZ: new Float32Array(NODES_PER_TENDRIL),
        prevRenderX: new Float32Array(NODES_PER_TENDRIL),
        prevRenderY: new Float32Array(NODES_PER_TENDRIL),
        prevRenderZ: new Float32Array(NODES_PER_TENDRIL),
        initialized: false,
        cycleExtend: 1,
      });
    }
  }

  public reset(): void {
    for (let s = 0; s < this.chains.length; s++) {
      const c = this.chains[s];
      if (c) c.initialized = false;
    }
  }

  /** Step 8 hierarchical world-space Verlet wave chains (zero `hero.yaw`). */
  public stepFixed(
    pbf: PbfFluidBody,
    gravity: GravityField,
    activeParticles: number,
    activeTendrils: number,
    dt: number,
    simTimeSec: number,
    channelEnergy: number,
    restMorphology?: RestStateMorphology,
  ): void {
    const safeDt = clamp(dt, 0.002, 0.033);
    const dt2 = safeDt * safeDt;
    const gSrc = gravity.source;
    const lx = gSrc.spinAxisX;
    const ly = gSrc.spinAxisY;
    const lz = gSrc.spinAxisZ;
    const wR = restMorphology ? restMorphology.weight : 0;
    const gY = gSrc.groundY;

    for (let s = 0; s < Math.min(VOL_TENDRIL_COUNT, activeTendrils); s++) {
      const spec = TENDRIL_SPECS[s];
      const ch = this.chains[s];
      if (!spec || !ch) continue;

      const rSpec = restMorphology?.getRibbonSpec(s);
      const parentIdx = rSpec?.parentRibbonIdx;
      const hasParent =
        parentIdx !== undefined &&
        parentIdx >= 0 &&
        parentIdx < s &&
        this.chains[parentIdx]?.initialized === true;
      const parentChain = hasParent ? this.chains[parentIdx] : undefined;
      const parentNode = Math.min(NODES_PER_TENDRIL - 1, Math.max(0, rSpec?.parentNodeIdx ?? 6));

      let ax = gSrc.x;
      let ay = gSrc.y;
      let az = gSrc.z;
      let rootOffX = 0;
      let rootOffY = 0;
      let rootOffZ = 0;

      if (parentChain) {
        // Branching claw fork locks directly onto the live moving/swaying parent forearm joint
        ax = parentChain.posX[parentNode] ?? gSrc.x;
        ay = parentChain.posY[parentNode] ?? gSrc.y;
        az = parentChain.posZ[parentNode] ?? gSrc.z;
        if (restMorphology) {
          const rr = restMorphology.sampleRibbonRoot(
            s,
            gSrc.x,
            gSrc.y,
            gSrc.z,
            this.scratchRoot,
            gY,
          );
          rootOffX = ax - rr.x;
          rootOffY = ay - rr.y;
          rootOffZ = az - rr.z;
        }
      } else {
        const rootIdx = Math.min(Math.max(0, activeParticles - 1), spec.rootParticleIdx);
        ax = pbf.posX[rootIdx] ?? gSrc.x;
        ay = pbf.posY[rootIdx] ?? gSrc.y;
        az = pbf.posZ[rootIdx] ?? gSrc.z;

        if (restMorphology && wR > 0.01) {
          const rr = restMorphology.sampleRibbonRoot(
            s,
            gSrc.x,
            gSrc.y,
            gSrc.z,
            this.scratchRoot,
            gY,
          );
          if (rSpec?.groundHug) {
            // Ground waves stay anchored solidly at the waterfall floor impact point while resting
            const gBlend = wR * 0.94;
            ax += (rr.x - ax) * gBlend;
            ay += (rr.y - ay) * gBlend;
            az += (rr.z - az) * gBlend;
          } else {
            let cw = 0;
            let cx = 0;
            let cy = 0;
            let cz = 0;
            const maxR2 = 0.72 * 0.72;
            const pCount = Math.min(pbf.posX.length, activeParticles);
            for (let i = 0; i < pCount; i++) {
              const px = pbf.posX[i] ?? gSrc.x;
              const py = pbf.posY[i] ?? gSrc.y;
              const pz = pbf.posZ[i] ?? gSrc.z;
              const dx = px - rr.x;
              const dy = py - rr.y;
              const dz = pz - rr.z;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 >= maxR2) continue;
              const k = 1 - d2 / maxR2;
              const w = k * k;
              cw += w;
              cx += px * w;
              cy += py * w;
              cz += pz * w;
            }
            if (cw > 1e-4) {
              const blend = wR * 0.86;
              ax += (cx / cw - ax) * blend;
              ay += (cy / cw - ay) * blend;
              az += (cz / cw - az) * blend;
            } else {
              const blend = wR * 0.65;
              ax += (rr.x - ax) * blend;
              ay += (rr.y - ay) * blend;
              az += (rr.z - az) * blend;
            }
          }
        }
      }

      // World-space extension basis from radial (root - core) + tangent cross(spinAxis, r)
      const rdx = ax - gSrc.x;
      const rdy = ay - gSrc.y;
      const rdz = az - gSrc.z;
      const rLen = Math.hypot(rdx, rdy, rdz) || 1;
      const radX = rdx / rLen;
      const radY = rdy / rLen;
      const radZ = rdz / rLen;
      const tanRawX = ly * rdz - lz * rdy;
      const tanRawY = lz * rdx - lx * rdz;
      const tanRawZ = lx * rdy - ly * rdx;
      const tanLen = Math.hypot(tanRawX, tanRawY, tanRawZ) || 1;
      const tanX = tanRawX / tanLen;
      const tanY = tanRawY / tanLen;
      const tanZ = tanRawZ / tanLen;

      const dirRawX = radX * spec.radialWeight + tanX * spec.tangentWeight;
      const dirRawY = radY * spec.radialWeight + tanY * spec.tangentWeight + spec.biasY;
      const dirRawZ = radZ * spec.radialWeight + tanZ * spec.tangentWeight;
      const dirLen = Math.hypot(dirRawX, dirRawY, dirRawZ) || 1;
      const dirX = dirRawX / dirLen;
      const dirY = dirRawY / dirLen;
      const dirZ = dirRawZ / dirLen;

      const cycleWave = 0.5 + 0.5 * Math.sin(simTimeSec * spec.cycleSpeed + spec.phase);
      ch.cycleExtend = 0.65 + cycleWave * 0.55 + channelEnergy * 0.35;
      const freeSegLen = ((spec.baseSegLen * 6) / (NODES_PER_TENDRIL - 1)) * ch.cycleExtend;
      const restSegLen = restMorphology
        ? restMorphology.getRibbonChordSegLen(s) * (0.95 + 0.08 * cycleWave)
        : freeSegLen;
      const segLen = freeSegLen + (restSegLen - freeSegLen) * wR;

      // Re-init only when uninitialized or after a true teleport (> 12 m)
      const jdx = ax - (ch.posX[0] ?? ax);
      const jdy = ay - (ch.posY[0] ?? ay);
      const jdz = az - (ch.posZ[0] ?? az);
      if (!ch.initialized || jdx * jdx + jdy * jdy + jdz * jdz > TELEPORT_DIST_SQ) {
        ch.initialized = true;
        for (let n = 0; n < NODES_PER_TENDRIL; n++) {
          let px = ax + dirX * segLen * n;
          let py = ay + dirY * segLen * n;
          let pz = az + dirZ * segLen * n;
          if (restMorphology && wR > 0.2) {
            const rt = restMorphology.sampleRibbonTarget(
              s,
              n / (NODES_PER_TENDRIL - 1),
              gSrc.x,
              gSrc.y,
              gSrc.z,
              simTimeSec,
              this.scratchTarget,
              gY,
            );
            px = rt.x + rootOffX;
            py = rt.y + rootOffY;
            pz = rt.z + rootOffZ;
          }
          ch.posX[n] = px;
          ch.posY[n] = py;
          ch.posZ[n] = pz;
          ch.prevX[n] = px;
          ch.prevY[n] = py;
          ch.prevZ[n] = pz;
          ch.prevRenderX[n] = px;
          ch.prevRenderY[n] = py;
          ch.prevRenderZ[n] = pz;
        }
        continue;
      }

      ch.prevRenderX.set(ch.posX);
      ch.prevRenderY.set(ch.posY);
      ch.prevRenderZ.set(ch.posZ);
      const rootSmooth = hasParent
        ? 1
        : restMorphology && wR > 0.01
          ? 1 - Math.exp(-safeDt * 20)
          : 1;
      const curAx = (ch.posX[0] ?? ax) + (ax - (ch.posX[0] ?? ax)) * rootSmooth;
      const curAy = (ch.posY[0] ?? ay) + (ay - (ch.posY[0] ?? ay)) * rootSmooth;
      const curAz = (ch.posZ[0] ?? az) + (az - (ch.posZ[0] ?? az)) * rootSmooth;
      ch.posX[0] = curAx;
      ch.posY[0] = curAy;
      ch.posZ[0] = curAz;
      ch.prevX[0] = curAx;
      ch.prevY[0] = curAy;
      ch.prevZ[0] = curAz;

      const invMass = 1 / spec.mass;
      const minWorldY = gY + 0.05;
      const isGroundHug = rSpec?.groundHug === true;

      for (let n = 1; n < NODES_PER_TENDRIL; n++) {
        const px = ch.posX[n] ?? ax;
        const py = ch.posY[n] ?? ay;
        const pz = ch.posZ[n] ?? az;
        const dampFloor = isGroundHug && wR > 0.25 && py < gY + 0.22 ? 0.88 : spec.damping;
        const vx = (px - (ch.prevX[n] ?? px)) * dampFloor;
        const vy = (py - (ch.prevY[n] ?? py)) * dampFloor;
        const vz = (pz - (ch.prevZ[n] ?? pz)) * dampFloor;
        ch.prevX[n] = px;
        ch.prevY[n] = py;
        ch.prevZ[n] = pz;

        pbf.sampleVelocityField(px, py, pz, activeParticles, this.sampledVel);
        const frac = n / (NODES_PER_TENDRIL - 1);
        let tx = ax + dirX * segLen * n;
        let ty = ay + dirY * segLen * n;
        let tz = az + dirZ * segLen * n;
        if (restMorphology && wR > 0.01) {
          const rt = restMorphology.sampleRibbonTarget(
            s,
            frac,
            gSrc.x,
            gSrc.y,
            gSrc.z,
            simTimeSec,
            this.scratchTarget,
            gY,
          );
          const goalX = rt.x + rootOffX;
          const goalY = rt.y + rootOffY;
          const goalZ = rt.z + rootOffZ;
          tx += (goalX - tx) * wR;
          ty += (goalY - ty) * wR;
          tz += (goalZ - tz) * wR;
        }

        // Attenuated gravity (0.20x) lets distal wave tips trail dramatically behind moving core
        const gdx = gSrc.x - px;
        const gdy = gSrc.y - py;
        const gdz = gSrc.z - pz;
        const gd2 = gdx * gdx + gdy * gdy + gdz * gdz + 0.45;
        const gPull = (gSrc.gm * 0.2 * (1 - wR * 0.62)) / (gd2 * Math.sqrt(gd2));

        const shimmerScale = isGroundHug ? 0.45 : 0.85;
        const shimmer =
          Math.sin(simTimeSec * 2.0 + spec.phase + n * 0.72) * (shimmerScale + channelEnergy * 1.4);
        const rootStiff =
          spec.stiffness * (1 + (isGroundHug ? 1.45 : 1.05) * wR) * (1 - frac * (0.42 - 0.24 * wR));
        const advScale = 1 - 0.48 * wR;
        const fx =
          (tx - px) * rootStiff + this.sampledVel.x * 2.0 * advScale + gdx * gPull + shimmer;
        const fy =
          (ty - py) * rootStiff +
          this.sampledVel.y * 1.8 * advScale +
          gdy * gPull +
          Math.cos(simTimeSec * 1.7 + n) * 0.55 * shimmerScale;
        const fz =
          (tz - pz) * rootStiff +
          this.sampledVel.z * 2.0 * advScale +
          gdz * gPull +
          Math.cos(simTimeSec * 1.9 + spec.phase + n * 0.6) * 0.7 * shimmerScale;

        const nx = px + vx + fx * invMass * dt2;
        let ny = py + vy + fy * invMass * dt2;
        const nz = pz + vz + fz * invMass * dt2;
        if (ny < minWorldY) ny = minWorldY + (ny - minWorldY) * 0.14;
        ch.posX[n] = nx;
        ch.posY[n] = ny;
        ch.posZ[n] = nz;
      }

      // 3 XPBD distance + gentle bend constraints (continuous sheets with zero outer air wall)
      for (let iter = 0; iter < 3; iter++) {
        for (let n = 1; n < NODES_PER_TENDRIL; n++) {
          const dx = (ch.posX[n] ?? 0) - (ch.posX[n - 1] ?? 0);
          const dy = (ch.posY[n] ?? 0) - (ch.posY[n - 1] ?? 0);
          const dz = (ch.posZ[n] ?? 0) - (ch.posZ[n - 1] ?? 0);
          const len = Math.hypot(dx, dy, dz);
          if (len > 1e-5) {
            const diff = ((len - segLen) / len) * 0.92;
            ch.posX[n] = (ch.posX[n] ?? 0) - dx * diff;
            ch.posY[n] = (ch.posY[n] ?? 0) - dy * diff;
            ch.posZ[n] = (ch.posZ[n] ?? 0) - dz * diff;
          }
          if (n >= 2) {
            const bdx = (ch.posX[n] ?? 0) - (ch.posX[n - 2] ?? 0);
            const bdy = (ch.posY[n] ?? 0) - (ch.posY[n - 2] ?? 0);
            const bdz = (ch.posZ[n] ?? 0) - (ch.posZ[n - 2] ?? 0);
            const bLen = Math.hypot(bdx, bdy, bdz);
            const minBend = segLen * 1.38;
            if (bLen > 1e-5 && bLen < minBend) {
              const push = ((minBend - bLen) / bLen) * 0.2;
              ch.posX[n] = (ch.posX[n] ?? 0) + bdx * push;
              ch.posY[n] = (ch.posY[n] ?? 0) + bdy * push;
              ch.posZ[n] = (ch.posZ[n] ?? 0) + bdz * push;
            }
          }
          if ((ch.posY[n] ?? minWorldY) < minWorldY) {
            ch.posY[n] = minWorldY;
          }
        }
      }
    }
  }

  /**
   * Splat curved, thin anisotropic wave-sheet ellipsoids aligned to each chain's live tangent
   * and world-rotated curl reference direction (`crestBias` stored in alpha channel).
   */
  public splatIntoVolume(
    volume: FluidVolumeField,
    alpha: number,
    activeTendrils: number,
    restWeight = 0,
    restMorphology?: RestStateMorphology,
  ): void {
    const t = clamp(alpha, 0, 1);
    const wR = clamp(restWeight, 0, 1);
    const fc = restMorphology ? restMorphology.getFrameCos() : 1;
    const fs = restMorphology ? restMorphology.getFrameSin() : 0;

    for (let s = 0; s < Math.min(VOL_TENDRIL_COUNT, activeTendrils); s++) {
      const spec = TENDRIL_SPECS[s];
      const ch = this.chains[s];
      if (!spec || !ch || !ch.initialized) continue;

      const rSpec = restMorphology?.getRibbonSpec(s);
      const baseR = rSpec
        ? spec.baseRadius + (rSpec.baseRadius - spec.baseRadius) * wR
        : spec.baseRadius;
      const tipR = rSpec
        ? spec.tipRadius + (rSpec.tipRadius - spec.tipRadius) * wR
        : spec.tipRadius;
      const widthScale = rSpec ? 1 + (rSpec.sheetWidthScale - 1) * wR : 1.18;
      const thinScale = rSpec ? 1 + (rSpec.sheetThinScale - 1) * wR : 0.78;
      const crestBias = rSpec ? rSpec.crestBias : 0.75;

      // Rotate curl reference into intrinsic rest frame
      const cdxL = rSpec?.curlDirX ?? 0;
      const cdyL = rSpec?.curlDirY ?? 0.2;
      const cdzL = rSpec?.curlDirZ ?? 0.98;
      const cdx = cdxL * fc - cdzL * fs;
      const cdy = cdyL;
      const cdz = cdxL * fs + cdzL * fc;

      for (let n = 0; n < NODES_PER_TENDRIL; n++) {
        const px = (ch.prevRenderX[n] ?? 0) + ((ch.posX[n] ?? 0) - (ch.prevRenderX[n] ?? 0)) * t;
        const py = (ch.prevRenderY[n] ?? 0) + ((ch.posY[n] ?? 0) - (ch.prevRenderY[n] ?? 0)) * t;
        const pz = (ch.prevRenderZ[n] ?? 0) + ((ch.posZ[n] ?? 0) - (ch.prevRenderZ[n] ?? 0)) * t;
        const frac = n / (NODES_PER_TENDRIL - 1);
        const rad = baseR * (1 - frac) + tipR * frac;
        const pinch = n === NODES_PER_TENDRIL - 2 && ch.cycleExtend > 1.04 ? 0.68 : 1.0;

        const nPrev = n > 0 ? n - 1 : 0;
        const nNext = n < NODES_PER_TENDRIL - 1 ? n + 1 : NODES_PER_TENDRIL - 1;
        const prevX =
          (ch.prevRenderX[nPrev] ?? px) +
          ((ch.posX[nPrev] ?? px) - (ch.prevRenderX[nPrev] ?? px)) * t;
        const prevY =
          (ch.prevRenderY[nPrev] ?? py) +
          ((ch.posY[nPrev] ?? py) - (ch.prevRenderY[nPrev] ?? py)) * t;
        const prevZ =
          (ch.prevRenderZ[nPrev] ?? pz) +
          ((ch.posZ[nPrev] ?? pz) - (ch.prevRenderZ[nPrev] ?? pz)) * t;
        const nextX =
          (ch.prevRenderX[nNext] ?? px) +
          ((ch.posX[nNext] ?? px) - (ch.prevRenderX[nNext] ?? px)) * t;
        const nextY =
          (ch.prevRenderY[nNext] ?? py) +
          ((ch.posY[nNext] ?? py) - (ch.prevRenderY[nNext] ?? py)) * t;
        const nextZ =
          (ch.prevRenderZ[nNext] ?? pz) +
          ((ch.posZ[nNext] ?? pz) - (ch.prevRenderZ[nNext] ?? pz)) * t;

        const rawTx = nextX - prevX;
        const rawTy = nextY - prevY;
        const rawTz = nextZ - prevZ;
        const segLenSpan = Math.hypot(rawTx, rawTy, rawTz) / (nNext - nPrev || 1);
        const tLen = Math.hypot(rawTx, rawTy, rawTz);
        const tx = tLen > 1e-4 ? rawTx / tLen : 0;
        const ty = tLen > 1e-4 ? rawTy / tLen : 1;
        const tz = tLen > 1e-4 ? rawTz / tLen : 0;

        // B = normalize(T x ref) lies along the broad wave-blade silhouette width;
        // N = normalize(B x T) is the sleek wave-sheet thickness normal.
        let refX = cdx;
        let refY = cdy;
        let refZ = cdz;
        if (Math.abs(tx * refX + ty * refY + tz * refZ) > 0.88) {
          refX = Math.abs(ty) > 0.82 ? 1 : 0;
          refY = Math.abs(ty) > 0.82 ? 0 : 1;
          refZ = 0;
        }
        const bxRaw = ty * refZ - tz * refY;
        const byRaw = tz * refX - tx * refZ;
        const bzRaw = tx * refY - ty * refX;
        const bLen = Math.hypot(bxRaw, byRaw, bzRaw) || 1;
        const bx = bxRaw / bLen;
        const by = byRaw / bLen;
        const bz = bzRaw / bLen;
        const nx = by * tz - bz * ty;
        const ny = bz * tx - bx * tz;
        const nz = bx * ty - by * tx;

        // Broad breaking-wave crest mid-limb, with Nyquist-safe minimum radii for 36x48x36 grid
        const sheetProfile = 0.86 + 0.34 * Math.sin(frac * Math.PI);
        const rT = Math.max(0.14, Math.max(rad * 0.9, segLenSpan * 0.82));
        const rN = Math.max(0.115, rad * pinch * thinScale);
        const rB = Math.max(0.14, rad * pinch * widthScale * sheetProfile);

        const vx = ((ch.posX[n] ?? px) - (ch.prevRenderX[n] ?? px)) * 60;
        const vy = ((ch.posY[n] ?? py) - (ch.prevRenderY[n] ?? py)) * 60;
        const vz = ((ch.posZ[n] ?? pz) - (ch.prevRenderZ[n] ?? pz)) * 60;
        const speed = Math.hypot(vx, vy, vz);
        const crestEnergy = Math.min(
          3.2,
          speed * 0.4 + (0.25 + 1.85 * Math.pow(frac, 1.35)) * crestBias * Math.max(0.2, wR),
        );

        volume.splatAnisotropicEllipsoid(
          px,
          py,
          pz,
          tx,
          ty,
          tz,
          nx,
          ny,
          nz,
          bx,
          by,
          bz,
          rT,
          rN,
          rB,
          2.45 * (1 - frac * 0.15),
          vx,
          vy,
          vz,
          crestEnergy,
        );
      }
    }
  }

  public getTipWorldPosition(tendrilIndex: number): { x: number; y: number; z: number } | null {
    const ch = this.chains[tendrilIndex];
    if (!ch || !ch.initialized) return null;
    const last = NODES_PER_TENDRIL - 1;
    return {
      x: ch.posX[last] ?? 0,
      y: ch.posY[last] ?? 0,
      z: ch.posZ[last] ?? 0,
    };
  }
}
