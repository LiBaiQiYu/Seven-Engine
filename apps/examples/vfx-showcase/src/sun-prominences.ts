import { SeededRandom, clamp } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  type InstancedBillboardBatch,
  RIBBON_VERTEX_FLOATS,
  type RibbonBatch,
  type TextureHandle,
} from '@ure/renderer-core';

type ArchKind = 'closed' | 'giant' | 'eruptive';

interface MagneticArch {
  active: boolean;
  kind: ArchKind;
  age: number;
  lifetime: number;
  /** Anchor center normal on the rotating sun (unit vector in solar local space). */
  nx: number;
  ny: number;
  nz: number;
  /** Orthonormal tangent frame at anchor. */
  tx: number;
  ty: number;
  tz: number;
  bx: number;
  by: number;
  bz: number;
  spanHalfRad: number;
  archHeight: number;
  leanRad: number;
  skew: number;
  strandCount: number;
  twistTurns: number;
  bundleRadius: number;
  swayAmp: number;
  flowSpeed: number;
  flowDir: number;
  burstPower: number;
  fastGrow: boolean;
  seed: number;
}

export interface ProminenceRenderOutput {
  readonly ribbons: readonly RibbonBatch[];
  readonly billboards: readonly InstancedBillboardBatch[];
  readonly activeArchCount: number;
  readonly activeParticleCount: number;
}

const MAX_ARCHES = 10;
const SEGMENTS = 28;
const MAX_STRANDS_PER_ARCH = 6;
const FLOW_PER_ARCH = 6;
const PUFFS_PER_ARCH = 5;

const MAX_VEIL_VERTS = MAX_ARCHES * SEGMENTS * 6;
const MAX_FILAMENT_VERTS = MAX_ARCHES * MAX_STRANDS_PER_ARCH * SEGMENTS * 6;
const MAX_FLOW_INSTANCES = MAX_ARCHES * FLOW_PER_ARCH;
const MAX_PUFF_INSTANCES = MAX_ARCHES * PUFFS_PER_ARCH;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function writeRibbonVert(
  buf: Float32Array,
  idx: number,
  px: number,
  py: number,
  pz: number,
  signedHalfW: number,
  tx: number,
  ty: number,
  tz: number,
  u: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const o = idx * RIBBON_VERTEX_FLOATS;
  buf[o] = px;
  buf[o + 1] = py;
  buf[o + 2] = pz;
  buf[o + 3] = signedHalfW;
  buf[o + 4] = tx;
  buf[o + 5] = ty;
  buf[o + 6] = tz;
  buf[o + 7] = u;
  buf[o + 8] = r;
  buf[o + 9] = g;
  buf[o + 10] = b;
  buf[o + 11] = a;
}

/**
 * Zero-GC 3D dipolar magnetic solar prominence system (NASA SDO 304A-inspired):
 * - Broad fiery plasma scattering veil (`coreIntensity: 0.04` -> rich glowing orange-crimson haze)
 * - Concentric nested + softly twisted fine magnetic field filaments (`coreIntensity: 0.16`)
 * - Tangent-stretched glowing plasma droplets / coronal rain (`billboardMode: stretched`)
 * - Volumetric plasma haze puffs enveloping the arch crests and roots
 */
export class SolarProminenceSystem {
  private readonly rng = new SeededRandom(202612187);
  private readonly arches: MagneticArch[] = [];
  private readonly veilVerts = new Float32Array(MAX_VEIL_VERTS * RIBBON_VERTEX_FLOATS);
  private readonly filamentVerts = new Float32Array(MAX_FILAMENT_VERTS * RIBBON_VERTEX_FLOATS);
  private readonly flowInstances = new Float32Array(MAX_FLOW_INSTANCES * BILLBOARD_INSTANCE_FLOATS);
  private readonly flowVelocities = new Float32Array(MAX_FLOW_INSTANCES * 3);
  private readonly puffInstances = new Float32Array(MAX_PUFF_INSTANCES * BILLBOARD_INSTANCE_FLOATS);

  // Scratch polyline arrays (SEGMENTS + 1 points) for zero per-frame allocations
  private readonly ptsX = new Float32Array(SEGMENTS + 1);
  private readonly ptsY = new Float32Array(SEGMENTS + 1);
  private readonly ptsZ = new Float32Array(SEGMENTS + 1);
  private readonly tanX = new Float32Array(SEGMENTS + 1);
  private readonly tanY = new Float32Array(SEGMENTS + 1);
  private readonly tanZ = new Float32Array(SEGMENTS + 1);
  private readonly strandX = new Float32Array(SEGMENTS + 1);
  private readonly strandY = new Float32Array(SEGMENTS + 1);
  private readonly strandZ = new Float32Array(SEGMENTS + 1);
  private readonly sTanX = new Float32Array(SEGMENTS + 1);
  private readonly sTanY = new Float32Array(SEGMENTS + 1);
  private readonly sTanZ = new Float32Array(SEGMENTS + 1);

  private readonly radius: number;
  private activityScale = 0.65;
  private spawnTimer = 0;

  public constructor(radius: number) {
    this.radius = radius;
    for (let i = 0; i < MAX_ARCHES; i++) {
      this.arches.push({
        active: false,
        kind: 'closed',
        age: 0,
        lifetime: 16,
        nx: 1,
        ny: 0,
        nz: 0,
        tx: 0,
        ty: 1,
        tz: 0,
        bx: 0,
        by: 0,
        bz: 1,
        spanHalfRad: 0.26,
        archHeight: 0.34 * radius,
        leanRad: 0,
        skew: 0,
        strandCount: 5,
        twistTurns: 0.65,
        bundleRadius: 0.06 * radius,
        swayAmp: 0.025 * radius,
        flowSpeed: 0.2,
        flowDir: 1,
        burstPower: 1.0,
        fastGrow: false,
        seed: i * 19.7,
      });
    }
    this.prewarm();
  }

  public setActivityScale(scale: number): void {
    this.activityScale = clamp(scale, 0.2, 2.5);
  }

  /**
   * Spawns 3 high-energy, limb-tangent eruptive magnetic arches right on the viewer's visible
   * solar horizon so prominence pulses produce an unmistakable, fast eruption within < 0.8s.
   */
  public triggerBurst(camX: number, camY: number, camZ: number, solarYaw: number): void {
    const cLen = Math.hypot(camX, camY, camZ) || 1;
    const vx = camX / cLen;
    const vy = camY / cLen;
    const vz = camZ / cLen;
    const refY = Math.abs(vy) < 0.9 ? 1 : 0;
    const refX = Math.abs(vy) < 0.9 ? 0 : 1;
    let rx = refY * vz;
    let ry = -refX * vz;
    let rz = refX * vy - refY * vx;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;
    const ux = vy * rz - vz * ry;
    const uy = vz * rx - vx * rz;
    const uz = vx * ry - vy * rx;

    const cosY = Math.cos(-solarYaw);
    const sinY = Math.sin(-solarYaw);
    const phiBase = this.rng.nextRange(0, Math.PI * 2);

    for (let k = 0; k < 3; k++) {
      const slot = this.acquireSlot();
      const phi = phiBase + k * ((Math.PI * 2) / 3) + this.rng.nextRange(-0.35, 0.35);
      const cPhi = Math.cos(phi);
      const sPhi = Math.sin(phi);
      // Place directly on the visible limb silhouette (very slight forward tilt)
      const limbTilt = this.rng.nextRange(-0.08, 0.14);
      const cTilt = Math.cos(limbTilt);
      const sTilt = Math.sin(limbTilt);
      const wx = (rx * cPhi + ux * sPhi) * cTilt + vx * sTilt;
      const wy = (ry * cPhi + uy * sPhi) * cTilt + vy * sTilt;
      const wz = (rz * cPhi + uz * sPhi) * cTilt + vz * sTilt;

      // Align arch bridge tangent along the limb silhouette so the full 3D loop profile is clearly visible
      const limbTanX = -rx * sPhi + ux * cPhi;
      const limbTanY = -ry * sPhi + uy * cPhi;
      const limbTanZ = -rz * sPhi + uz * cPhi;

      const lx = wx * cosY + wz * sinY;
      const ly = wy;
      const lz = -wx * sinY + wz * cosY;
      const ltx = limbTanX * cosY + limbTanZ * sinY;
      const lty = limbTanY;
      const ltz = -limbTanX * sinY + limbTanZ * cosY;

      const kind: ArchKind = k === 0 ? 'giant' : k === 1 ? 'eruptive' : 'closed';
      this.initArch(slot, lx, ly, lz, kind, 0.04, { tx: ltx, ty: lty, tz: ltz });
      slot.fastGrow = true;
      slot.burstPower = k === 0 ? 2.15 : 1.75;
      slot.archHeight *= 1.32;
      slot.spanHalfRad *= 1.15;
    }
  }

  public update(dt: number, swirlScale: number): void {
    const step = dt * (0.75 + 0.25 * swirlScale);
    let activeCount = 0;
    for (let i = 0; i < MAX_ARCHES; i++) {
      const a = this.arches[i];
      if (!a || !a.active) continue;
      a.age += step;
      if (a.age >= a.lifetime) {
        a.active = false;
      } else {
        activeCount++;
      }
    }

    // Calm realistic solar activity: ~3-4 prominences at default 0.65x, up to 10 at 2.5x storm
    const targetArches = Math.round(clamp(1.5 + 3.4 * this.activityScale, 2, MAX_ARCHES));
    this.spawnTimer -= step;
    if (activeCount < targetArches && this.spawnTimer <= 0) {
      const slot = this.acquireSlot();
      this.spawnRandomArch(slot, 0);
      this.spawnTimer = this.rng.nextRange(1.8, 3.6) / Math.max(0.4, this.activityScale);
    }
  }

  public buildRenderBatches(
    elapsed: number,
    solarYaw: number,
    camX: number,
    camY: number,
    camZ: number,
    flareTex: TextureHandle | null,
    coronaTex: TextureHandle | null,
    pulseShock: number = 0,
  ): ProminenceRenderOutput {
    const cosY = Math.cos(solarYaw);
    const sinY = Math.sin(solarYaw);
    const cLen = Math.hypot(camX, camY, camZ) || 1;
    const viewX = camX / cLen;
    const viewY = camY / cLen;
    const viewZ = camZ / cLen;
    const R = this.radius;

    let veilVertCount = 0;
    let filVertCount = 0;
    let flowCount = 0;
    let puffCount = 0;
    let activeArchCount = 0;

    for (let aIdx = 0; aIdx < MAX_ARCHES; aIdx++) {
      const a = this.arches[aIdx];
      if (!a || !a.active) continue;
      activeArchCount++;

      const lifeT = clamp(a.age / a.lifetime, 0, 1);
      const growSpan = a.fastGrow ? smoothstep(0.0, 0.075, lifeT) : smoothstep(0.0, 0.24, lifeT);
      const fadeIn = a.fastGrow ? smoothstep(0.0, 0.035, lifeT) : smoothstep(0.0, 0.14, lifeT);
      const fadeOut = 1 - smoothstep(0.68, 1.0, lifeT);
      const burstFlash = a.fastGrow
        ? 1 + (a.burstPower - 1) * (1 - smoothstep(0.06, 0.45, lifeT))
        : 1;
      const baseIntensity =
        fadeIn *
        fadeOut *
        (0.82 + 0.24 * clamp(this.activityScale, 0.4, 1.8)) *
        burstFlash *
        (1 + pulseShock * 0.35);
      if (baseIntensity < 0.008) continue;

      // Rotate solar-local basis into world space so arches remain locked to the rotating star
      const nx = a.nx * cosY + a.nz * sinY;
      const ny = a.ny;
      const nz = -a.nx * sinY + a.nz * cosY;
      const tx = a.tx * cosY + a.tz * sinY;
      const ty = a.ty;
      const tz = -a.tx * sinY + a.tz * cosY;
      const bx = a.bx * cosY + a.bz * sinY;
      const by = a.by;
      const bz = -a.bx * sinY + a.bz * cosY;

      // Softly attenuate arches directly facing the front solar disk so they blend organically
      // as subtle 3D glowing filaments over the bright chromosphere rather than harsh white streaks
      const frontDot = nx * viewX + ny * viewY + nz * viewZ;
      const frontSoften = 1 - 0.52 * smoothstep(0.42, 0.85, frontDot);
      const intensity = baseIntensity * frontSoften;

      // Rich fiery H-alpha / SDO 304A chromospheric plasma palette (hotter gold during burst eruption)
      const cool = smoothstep(0.22, 0.92, lifeT);
      const burstHeat = a.fastGrow ? 1 - smoothstep(0.04, 0.32, lifeT) : 0;
      const filR = 1.0;
      const filG = clamp(0.34 * (1 - cool) + 0.08 * cool + burstHeat * 0.34, 0, 1);
      const filB = clamp(0.018 * (1 - cool) + 0.002 * cool + burstHeat * 0.12, 0, 1);
      const veilR = 0.98;
      const veilG = clamp(0.18 * (1 - cool) + 0.045 * cool + burstHeat * 0.2, 0, 1);
      const veilB = clamp(0.006 * (1 - cool) + 0.001 * cool + burstHeat * 0.04, 0, 1);

      const heightGrow =
        a.archHeight *
        (a.fastGrow
          ? 0.42 + 0.72 * smoothstep(0.0, 0.14, lifeT)
          : 0.62 + 0.48 * smoothstep(0.0, 0.78, lifeT));
      const cosH = Math.cos(a.spanHalfRad);
      const sinH = Math.sin(a.spanHalfRad);

      // Footpoint unit directions A & B
      const ax = nx * cosH - tx * sinH;
      const ay = ny * cosH - ty * sinH;
      const az = nz * cosH - tz * sinH;
      const ex = nx * cosH + tx * sinH;
      const ey = ny * cosH + ty * sinH;
      const ez = nz * cosH + tz * sinH;

      const cLean = Math.cos(a.leanRad);
      const sLean = Math.sin(a.leanRad);
      const upX = nx * cLean + bx * sLean;
      const upY = ny * cLean + by * sLean;
      const upZ = nz * cLean + bz * sLean;

      // True dipole horseshoe arch: footpoints exit nearly radially from photosphere then round smoothly over crest
      const rootR = R * 0.968;
      const p0x = ax * rootR;
      const p0y = ay * rootR;
      const p0z = az * rootR;
      const chord = 2 * R * sinH;

      let p1x: number;
      let p1y: number;
      let p1z: number;
      let p2x: number;
      let p2y: number;
      let p2z: number;
      let p3x: number;
      let p3y: number;
      let p3z: number;

      if (a.kind === 'eruptive') {
        // Graceful curling breakout prominence hook (curves back like a broken magnetic loop, not a stiff spike)
        p1x = ax * (R + heightGrow * 0.95) + upX * (heightGrow * 0.45);
        p1y = ay * (R + heightGrow * 0.95) + upY * (heightGrow * 0.45);
        p1z = az * (R + heightGrow * 0.95) + upZ * (heightGrow * 0.45);
        p2x = nx * (R + heightGrow * 1.22) + tx * (chord * 0.55) + bx * (heightGrow * 0.2);
        p2y = ny * (R + heightGrow * 1.22) + ty * (chord * 0.55) + by * (heightGrow * 0.2);
        p2z = nz * (R + heightGrow * 1.22) + tz * (chord * 0.55) + bz * (heightGrow * 0.2);
        p3x = ex * (R + heightGrow * 0.62) + tx * (chord * 0.52) - upX * (heightGrow * 0.12);
        p3y = ey * (R + heightGrow * 0.62) + ty * (chord * 0.52) - upY * (heightGrow * 0.12);
        p3z = ez * (R + heightGrow * 0.62) + tz * (chord * 0.52) - upZ * (heightGrow * 0.12);
      } else {
        // Smooth rounded bipolar arch (radial foot exits + broad sweeping magnetic dome)
        const h1 = heightGrow * (1.32 + a.skew);
        const h2 = heightGrow * (1.32 - a.skew);
        p1x = ax * (R + h1 * 0.52) + upX * (h1 * 0.85) - tx * (chord * 0.08);
        p1y = ay * (R + h1 * 0.52) + upY * (h1 * 0.85) - ty * (chord * 0.08);
        p1z = az * (R + h1 * 0.52) + upZ * (h1 * 0.85) - tz * (chord * 0.08);
        p2x = ex * (R + h2 * 0.52) + upX * (h2 * 0.85) + tx * (chord * 0.08);
        p2y = ey * (R + h2 * 0.52) + upY * (h2 * 0.85) + ty * (chord * 0.08);
        p2z = ez * (R + h2 * 0.52) + upZ * (h2 * 0.85) + tz * (chord * 0.08);
        p3x = ex * rootR;
        p3y = ey * rootR;
        p3z = ez * rootR;
      }

      // 1. Sample smooth 28-segment centerline polyline with gentle MHD drift
      const uMax = a.kind === 'eruptive' ? 0.25 + 0.75 * growSpan : 1.0;
      for (let i = 0; i <= SEGMENTS; i++) {
        const u = (i / SEGMENTS) * uMax;
        const inv = 1 - u;
        const b0 = inv * inv * inv;
        const b1 = 3 * inv * inv * u;
        const b2 = 3 * inv * u * u;
        const b3 = u * u * u;

        const archEnv = Math.sin(Math.PI * u);
        const sway =
          Math.sin(u * 4.6 + a.seed + elapsed * 0.52) * a.swayAmp * archEnv +
          Math.cos(u * 8.2 - elapsed * 0.36 + a.seed * 1.7) * (a.swayAmp * 0.35) * archEnv;

        this.ptsX[i] = b0 * p0x + b1 * p1x + b2 * p2x + b3 * p3x + bx * sway;
        this.ptsY[i] = b0 * p0y + b1 * p1y + b2 * p2y + b3 * p3y + by * sway;
        this.ptsZ[i] = b0 * p0z + b1 * p1z + b2 * p2z + b3 * p3z + bz * sway;
      }
      this.computeSmoothTangents(this.ptsX, this.ptsY, this.ptsZ, this.tanX, this.tanY, this.tanZ);

      // 2. Broad, airy fiery orange-crimson scattering curtain (scaled proportionally to compact arches)
      const veilBaseW = R * (a.kind === 'giant' ? 0.068 : 0.048);
      veilVertCount = this.emitArchRibbon(
        this.ptsX,
        this.ptsY,
        this.ptsZ,
        this.tanX,
        this.tanY,
        this.tanZ,
        veilBaseW,
        veilR,
        veilG,
        veilB,
        0.24 * intensity,
        growSpan,
        a.kind === 'eruptive',
        elapsed,
        a.seed,
        this.veilVerts,
        veilVertCount,
        MAX_VEIL_VERTS,
      );

      // 3. Concentric nested magnetic shell filaments + subtle loose helical twist
      for (let s = 0; s < a.strandCount; s++) {
        const fracS = a.strandCount > 1 ? s / (a.strandCount - 1) : 0.5;
        // Nested dipole radial offset: inner loops lower, outer loops fanning gracefully higher
        const shellRadial = (fracS - 0.45) * a.bundleRadius * 2.1;
        const lateralBias = Math.sin(s * 2.3 + a.seed) * a.bundleRadius * 0.85;
        const sPhase = s * 1.9 + a.seed;
        const sWidth = R * (0.0048 + 0.0058 * (1 - Math.abs(fracS - 0.45) * 1.4));
        const twistSpeed = 0.18 * a.flowDir;

        for (let i = 0; i <= SEGMENTS; i++) {
          const u = i / SEGMENTS;
          const cx = this.ptsX[i] ?? 0;
          const cy = this.ptsY[i] ?? 0;
          const cz = this.ptsZ[i] ?? 0;
          const tgx = this.tanX[i] ?? 0;
          const tgy = this.tanY[i] ?? 1;
          const tgz = this.tanZ[i] ?? 0;

          let pxAxis = upY * tgz - upZ * tgy;
          let pyAxis = upZ * tgx - upX * tgz;
          let pzAxis = upX * tgy - upY * tgx;
          const pLen = Math.hypot(pxAxis, pyAxis, pzAxis);
          if (pLen > 1e-4) {
            pxAxis /= pLen;
            pyAxis /= pLen;
            pzAxis /= pLen;
          } else {
            pxAxis = bx;
            pyAxis = by;
            pzAxis = bz;
          }
          const qxAxis = tgy * pzAxis - tgz * pyAxis;
          const qyAxis = tgz * pxAxis - tgx * pzAxis;
          const qzAxis = tgx * pyAxis - tgy * pxAxis;

          const archSin = Math.sin(Math.PI * u);
          const fanEnv = a.kind === 'eruptive' ? Math.pow(u, 0.72) * 1.3 : Math.pow(archSin, 0.68);
          // Combine nested magnetic dome offset (along archUp) with loose helical weave
          const phi = u * Math.PI * 2 * a.twistTurns + sPhase + elapsed * twistSpeed;
          const weaveR = a.bundleRadius * 0.42 * fanEnv;
          const cPhi = Math.cos(phi);
          const sPhi = Math.sin(phi);

          this.strandX[i] =
            cx +
            upX * (shellRadial * fanEnv) +
            pxAxis * (lateralBias * fanEnv + cPhi * weaveR) +
            qxAxis * (sPhi * weaveR);
          this.strandY[i] =
            cy +
            upY * (shellRadial * fanEnv) +
            pyAxis * (lateralBias * fanEnv + cPhi * weaveR) +
            qyAxis * (sPhi * weaveR);
          this.strandZ[i] =
            cz +
            upZ * (shellRadial * fanEnv) +
            pzAxis * (lateralBias * fanEnv + cPhi * weaveR) +
            qzAxis * (sPhi * weaveR);
        }
        this.computeSmoothTangents(
          this.strandX,
          this.strandY,
          this.strandZ,
          this.sTanX,
          this.sTanY,
          this.sTanZ,
        );

        // Hotter inner strands (gold-orange), cooler outer strands (deep fiery orange-red)
        const heat = 1 - fracS * 0.52;
        const strandAlpha = (0.3 + 0.16 * heat) * intensity;
        filVertCount = this.emitArchRibbon(
          this.strandX,
          this.strandY,
          this.strandZ,
          this.sTanX,
          this.sTanY,
          this.sTanZ,
          sWidth,
          filR,
          filG * (0.65 + 0.6 * heat),
          filB * (0.4 + 0.9 * heat),
          strandAlpha,
          growSpan,
          a.kind === 'eruptive',
          elapsed * (0.85 + s * 0.12),
          a.seed + s * 3.7,
          this.filamentVerts,
          filVertCount,
          MAX_FILAMENT_VERTS,
        );
      }

      // 4. Tangent-stretched glowing plasma droplets & coronal rain flowing along the arch
      for (let f = 0; f < FLOW_PER_ARCH && flowCount < MAX_FLOW_INSTANCES; f++) {
        let u = (f / FLOW_PER_ARCH + elapsed * a.flowSpeed * a.flowDir + a.seed * 0.13) % 1;
        if (u < 0) u += 1;
        if (a.kind !== 'eruptive' && 1 - Math.abs(u - 0.5) * 2 > growSpan) continue;
        const fIdx = u * SEGMENTS;
        const i0 = Math.min(SEGMENTS - 1, Math.floor(fIdx));
        const frac = fIdx - i0;
        const x = (this.ptsX[i0] ?? 0) * (1 - frac) + (this.ptsX[i0 + 1] ?? 0) * frac;
        const y = (this.ptsY[i0] ?? 0) * (1 - frac) + (this.ptsY[i0 + 1] ?? 0) * frac;
        const z = (this.ptsZ[i0] ?? 0) * (1 - frac) + (this.ptsZ[i0 + 1] ?? 0) * frac;
        const vx =
          ((this.tanX[i0] ?? 0) * (1 - frac) + (this.tanX[i0 + 1] ?? 0) * frac) * a.flowDir * 1.4;
        const vy =
          ((this.tanY[i0] ?? 0) * (1 - frac) + (this.tanY[i0 + 1] ?? 0) * frac) * a.flowDir * 1.4;
        const vz =
          ((this.tanZ[i0] ?? 0) * (1 - frac) + (this.tanZ[i0 + 1] ?? 0) * frac) * a.flowDir * 1.4;

        const env = Math.sin(Math.PI * u);
        const offset = Math.sin(u * 10 + f * 2.5) * a.bundleRadius * 0.7;
        const dst = flowCount * BILLBOARD_INSTANCE_FLOATS;
        this.flowInstances[dst] = x + upX * offset * 0.5 + bx * offset * 0.5;
        this.flowInstances[dst + 1] = y + upY * offset * 0.5 + by * offset * 0.5;
        this.flowInstances[dst + 2] = z + upZ * offset * 0.5 + bz * offset * 0.5;
        this.flowInstances[dst + 3] = R * (0.028 + 0.018 * (f % 3));
        this.flowInstances[dst + 4] = 1.0;
        this.flowInstances[dst + 5] = clamp(filG * 1.35, 0, 1);
        this.flowInstances[dst + 6] = 0.04;
        this.flowInstances[dst + 7] = 0.36 * env * intensity;
        this.flowInstances[dst + 8] = 0;
        this.flowInstances[dst + 9] = 0;
        this.flowInstances[dst + 10] = 0.38;
        this.flowInstances[dst + 11] = 1.5;

        const vDst = flowCount * 3;
        this.flowVelocities[vDst] = vx;
        this.flowVelocities[vDst + 1] = vy;
        this.flowVelocities[vDst + 2] = vz;
        flowCount++;
      }

      // 5. Soft gaseous plasma haze puffs enveloping the arch crest for rich optical light scattering
      for (let p = 0; p < PUFFS_PER_ARCH && puffCount < MAX_PUFF_INSTANCES; p++) {
        const u = 0.16 + (p / (PUFFS_PER_ARCH - 1)) * 0.68;
        if (a.kind !== 'eruptive' && 1 - Math.abs(u - 0.5) * 2 > growSpan) continue;
        const fIdx = u * SEGMENTS;
        const i0 = Math.min(SEGMENTS - 1, Math.floor(fIdx));
        const frac = fIdx - i0;
        const x = (this.ptsX[i0] ?? 0) * (1 - frac) + (this.ptsX[i0 + 1] ?? 0) * frac;
        const y = (this.ptsY[i0] ?? 0) * (1 - frac) + (this.ptsY[i0 + 1] ?? 0) * frac;
        const z = (this.ptsZ[i0] ?? 0) * (1 - frac) + (this.ptsZ[i0 + 1] ?? 0) * frac;

        const dst = puffCount * BILLBOARD_INSTANCE_FLOATS;
        const env = Math.sin(Math.PI * u);
        this.puffInstances[dst] = x;
        this.puffInstances[dst + 1] = y;
        this.puffInstances[dst + 2] = z;
        this.puffInstances[dst + 3] = R * (a.kind === 'giant' ? 0.24 : 0.16) * (0.78 + 0.32 * env);
        this.puffInstances[dst + 4] = 1.0;
        this.puffInstances[dst + 5] = veilG * 1.15;
        this.puffInstances[dst + 6] = 0.008;
        this.puffInstances[dst + 7] = 0.2 * env * intensity;
        this.puffInstances[dst + 8] = a.seed + p * 1.4 + elapsed * (p % 2 === 0 ? 0.1 : -0.08);
        this.puffInstances[dst + 9] = 0;
        this.puffInstances[dst + 10] = 1.1;
        this.puffInstances[dst + 11] = 0.88;
        puffCount++;
      }
    }

    const ribbons: RibbonBatch[] = [];
    if (veilVertCount >= 3) {
      ribbons.push({
        id: 'sol-prominence-veil',
        vertices: this.veilVerts.subarray(0, veilVertCount * RIBBON_VERTEX_FLOATS),
        vertexCount: veilVertCount,
        blendMode: 'additive',
        coreSharpness: 1.25,
        coreIntensity: 0.04,
        time: elapsed * 0.05,
      });
    }
    if (filVertCount >= 3) {
      ribbons.push({
        id: 'sol-prominence-filaments',
        vertices: this.filamentVerts.subarray(0, filVertCount * RIBBON_VERTEX_FLOATS),
        vertexCount: filVertCount,
        blendMode: 'additive',
        coreSharpness: 3.4,
        coreIntensity: 0.16,
        time: elapsed * 0.08,
      });
    }

    const billboards: InstancedBillboardBatch[] = [];
    if (puffCount > 0) {
      billboards.push({
        id: 'sol-prominence-haze',
        instanceData: this.puffInstances.subarray(0, puffCount * BILLBOARD_INSTANCE_FLOATS),
        instanceCount: puffCount,
        texture: flareTex,
        blendMode: 'additive',
        shadingMode: 'standard',
        halfRes: true,
        time: elapsed,
      });
    }
    if (flowCount > 0) {
      billboards.push({
        id: 'sol-prominence-flow',
        instanceData: this.flowInstances.subarray(0, flowCount * BILLBOARD_INSTANCE_FLOATS),
        instanceCount: flowCount,
        texture: coronaTex,
        blendMode: 'additive',
        shadingMode: 'standard',
        velocityData: this.flowVelocities.subarray(0, flowCount * 3),
        stretchFactor: 0.32,
        time: elapsed,
      });
    }

    return {
      ribbons,
      billboards,
      activeArchCount,
      activeParticleCount: flowCount + puffCount,
    };
  }

  private computeSmoothTangents(
    px: Float32Array,
    py: Float32Array,
    pz: Float32Array,
    outX: Float32Array,
    outY: Float32Array,
    outZ: Float32Array,
  ): void {
    for (let i = 0; i <= SEGMENTS; i++) {
      const iPrev = Math.max(0, i - 1);
      const iNext = Math.min(SEGMENTS, i + 1);
      const dx = (px[iNext] ?? 0) - (px[iPrev] ?? 0);
      const dy = (py[iNext] ?? 0) - (py[iPrev] ?? 0);
      const dz = (pz[iNext] ?? 0) - (pz[iPrev] ?? 0);
      const len = Math.hypot(dx, dy, dz) || 1;
      outX[i] = dx / len;
      outY[i] = dy / len;
      outZ[i] = dz / len;
    }
  }

  private emitArchRibbon(
    px: Float32Array,
    py: Float32Array,
    pz: Float32Array,
    tx: Float32Array,
    ty: Float32Array,
    tz: Float32Array,
    baseHalfW: number,
    r: number,
    g: number,
    b: number,
    baseAlpha: number,
    growSpan: number,
    isEruptive: boolean,
    time: number,
    seed: number,
    buf: Float32Array,
    startVert: number,
    maxVerts: number,
  ): number {
    let v = startVert;
    for (let i = 0; i < SEGMENTS; i++) {
      if (v + 6 > maxVerts) break;
      const u0 = i / SEGMENTS;
      const u1 = (i + 1) / SEGMENTS;

      const w0 = this.sampleWidth(baseHalfW, u0, isEruptive);
      const w1 = this.sampleWidth(baseHalfW, u1, isEruptive);
      const a0 = this.sampleAlpha(baseAlpha, u0, growSpan, isEruptive, time, seed);
      const a1 = this.sampleAlpha(baseAlpha, u1, growSpan, isEruptive, time, seed);
      if (a0 < 0.004 && a1 < 0.004) continue;

      const x0 = px[i] ?? 0;
      const y0 = py[i] ?? 0;
      const z0 = pz[i] ?? 0;
      const x1 = px[i + 1] ?? 0;
      const y1 = py[i + 1] ?? 0;
      const z1 = pz[i + 1] ?? 0;
      const t0x = tx[i] ?? 0;
      const t0y = ty[i] ?? 1;
      const t0z = tz[i] ?? 0;
      const t1x = tx[i + 1] ?? 0;
      const t1y = ty[i + 1] ?? 1;
      const t1z = tz[i + 1] ?? 0;

      writeRibbonVert(buf, v, x0, y0, z0, -w0, t0x, t0y, t0z, u0, r, g, b, a0);
      writeRibbonVert(buf, v + 1, x0, y0, z0, w0, t0x, t0y, t0z, u0, r, g, b, a0);
      writeRibbonVert(buf, v + 2, x1, y1, z1, -w1, t1x, t1y, t1z, u1, r, g, b, a1);
      writeRibbonVert(buf, v + 3, x1, y1, z1, -w1, t1x, t1y, t1z, u1, r, g, b, a1);
      writeRibbonVert(buf, v + 4, x0, y0, z0, w0, t0x, t0y, t0z, u0, r, g, b, a0);
      writeRibbonVert(buf, v + 5, x1, y1, z1, w1, t1x, t1y, t1z, u1, r, g, b, a1);
      v += 6;
    }
    return v;
  }

  private sampleWidth(baseHalfW: number, u: number, isEruptive: boolean): number {
    if (isEruptive) {
      return baseHalfW * (0.7 + 0.5 * Math.sin(Math.PI * u)) * (1 - 0.65 * u * u);
    }
    return baseHalfW * (0.55 + 0.68 * Math.sin(Math.PI * u));
  }

  private sampleAlpha(
    baseAlpha: number,
    u: number,
    growSpan: number,
    isEruptive: boolean,
    time: number,
    seed: number,
  ): number {
    // Soft drifting plasma knots & gaps along the magnetic loop
    const knot =
      0.48 +
      0.36 * Math.sin(u * 9.5 - time * 1.2 + seed) +
      0.16 * Math.cos(u * 17.0 + time * 0.75 - seed * 1.3);
    if (isEruptive) {
      const rootFade = smoothstep(0.0, 0.1, u);
      const tipFade = 1 - smoothstep(0.45, 1.0, u);
      return baseAlpha * rootFade * tipFade * knot;
    }
    const distFromEnds = Math.min(u, 1 - u) * 2;
    const growMask = 1 - smoothstep(Math.max(0.01, growSpan - 0.18), growSpan + 0.02, distFromEnds);
    const rootFade = smoothstep(0.0, 0.12, u) * (1 - smoothstep(0.88, 1.0, u));
    return baseAlpha * rootFade * growMask * knot;
  }

  private prewarm(): void {
    // Realistic calm startup composition: 4 well-spaced, astronomically scaled prominences
    const anchors: readonly [number, number, number, ArchKind, number][] = [
      [0.95, 0.28, 0.14, 'giant', 0.36],
      [-0.88, 0.44, 0.16, 'closed', 0.48],
      [-0.76, -0.62, 0.2, 'eruptive', 0.32],
      [0.44, -0.86, -0.22, 'closed', 0.54],
    ];
    for (let i = 0; i < anchors.length; i++) {
      const item = anchors[i];
      const slot = this.arches[i];
      if (!item || !slot) continue;
      this.initArch(slot, item[0], item[1], item[2], item[3], item[4]);
    }
  }

  private acquireSlot(): MagneticArch {
    let oldest: MagneticArch | null = null;
    for (let i = 0; i < MAX_ARCHES; i++) {
      const a = this.arches[i];
      if (!a) continue;
      if (!a.active) return a;
      if (!oldest || a.age / a.lifetime > oldest.age / oldest.lifetime) oldest = a;
    }
    if (!oldest) throw new Error('SolarProminenceSystem has no arch slots.');
    return oldest;
  }

  private spawnRandomArch(slot: MagneticArch, initialLifeFraction: number): void {
    const lat = this.rng.nextRange(-1.05, 1.05);
    const lon = this.rng.nextRange(0, Math.PI * 2);
    const cl = Math.cos(lat);
    const nx = cl * Math.cos(lon);
    const ny = Math.sin(lat);
    const nz = cl * Math.sin(lon);
    const r = this.rng.nextRange(0, 1);
    const kind: ArchKind = r < 0.58 ? 'closed' : r < 0.84 ? 'giant' : 'eruptive';
    this.initArch(slot, nx, ny, nz, kind, initialLifeFraction);
  }

  private initArch(
    slot: MagneticArch,
    rawNx: number,
    rawNy: number,
    rawNz: number,
    kind: ArchKind,
    initialLifeFraction: number,
    preferredTangent?: { readonly tx: number; readonly ty: number; readonly tz: number },
  ): void {
    const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;
    const nx = rawNx / nLen;
    const ny = rawNy / nLen;
    const nz = rawNz / nLen;

    slot.nx = nx;
    slot.ny = ny;
    slot.nz = nz;

    if (preferredTangent) {
      // Gram-Schmidt project preferred silhouette tangent orthogonal to surface normal N
      const dotNT = preferredTangent.tx * nx + preferredTangent.ty * ny + preferredTangent.tz * nz;
      let tx = preferredTangent.tx - dotNT * nx;
      let ty = preferredTangent.ty - dotNT * ny;
      let tz = preferredTangent.tz - dotNT * nz;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;
      const bx = ny * tz - nz * ty;
      const by = nz * tx - nx * tz;
      const bz = nx * ty - ny * tx;
      // Add slight natural variation (+-14 deg) so burst arches stay organic
      const jitter = this.rng.nextRange(-0.24, 0.24);
      const cj = Math.cos(jitter);
      const sj = Math.sin(jitter);
      slot.tx = tx * cj + bx * sj;
      slot.ty = ty * cj + by * sj;
      slot.tz = tz * cj + bz * sj;
      slot.bx = -tx * sj + bx * cj;
      slot.by = -ty * sj + by * cj;
      slot.bz = -tz * sj + bz * cj;
    } else {
      const refX = Math.abs(ny) < 0.9 ? 0 : 1;
      const refY = Math.abs(ny) < 0.9 ? 1 : 0;
      let ux = refY * nz;
      let uy = -refX * nz;
      let uz = refX * ny - refY * nx;
      const uLen = Math.hypot(ux, uy, uz) || 1;
      ux /= uLen;
      uy /= uLen;
      uz /= uLen;
      const vx = ny * uz - nz * uy;
      const vy = nz * ux - nx * uz;
      const vz = nx * uy - ny * ux;

      const az = this.rng.nextRange(0, Math.PI * 2);
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      slot.tx = ux * ca + vx * sa;
      slot.ty = uy * ca + vy * sa;
      slot.tz = uz * ca + vz * sa;
      slot.bx = -ux * sa + vx * ca;
      slot.by = -uy * sa + vy * ca;
      slot.bz = -uz * sa + vz * ca;
    }

    const R = this.radius;
    slot.active = true;
    slot.kind = kind;
    slot.burstPower = 1.0;
    slot.fastGrow = false;
    slot.lifetime =
      kind === 'giant'
        ? this.rng.nextRange(16, 24)
        : kind === 'eruptive'
          ? this.rng.nextRange(10, 15)
          : this.rng.nextRange(12, 19);
    slot.age = slot.lifetime * clamp(initialLifeFraction, 0, 0.85);
    slot.spanHalfRad =
      kind === 'giant'
        ? this.rng.nextRange(0.14, 0.23)
        : kind === 'eruptive'
          ? this.rng.nextRange(0.09, 0.16)
          : this.rng.nextRange(0.08, 0.16);
    // Astronomically proportional heights: typical quiescent 0.08R-0.16R, giant active 0.17R-0.26R
    slot.archHeight =
      R *
      (kind === 'giant'
        ? this.rng.nextRange(0.17, 0.26)
        : kind === 'eruptive'
          ? this.rng.nextRange(0.14, 0.24)
          : this.rng.nextRange(0.085, 0.165));
    slot.leanRad = this.rng.nextRange(-0.48, 0.48);
    slot.skew = this.rng.nextRange(-0.22, 0.22);
    slot.strandCount = kind === 'giant' ? 5 : this.rng.nextRange(0, 1) < 0.5 ? 4 : 3;
    // Subtle loose helical twist (0.45..1.1 turns) instead of tight rope braid
    slot.twistTurns = this.rng.nextRange(0.45, 1.1) * (this.rng.nextRange(0, 1) < 0.5 ? 1 : -1);
    slot.bundleRadius =
      R * (kind === 'giant' ? this.rng.nextRange(0.028, 0.044) : this.rng.nextRange(0.018, 0.032));
    slot.swayAmp = R * this.rng.nextRange(0.01, 0.022);
    slot.flowSpeed = this.rng.nextRange(0.14, 0.28);
    slot.flowDir = this.rng.nextRange(0, 1) < 0.5 ? 1 : -1;
    slot.seed = this.rng.nextRange(0, 1000);
  }
}
