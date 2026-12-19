import { SeededRandom, clamp } from '@ure/math';
import {
  BILLBOARD_INSTANCE_FLOATS,
  DEBUG_LINE_FLOATS,
  type DebugLinesBatch,
  type InstancedBillboardBatch,
  RIBBON_VERTEX_FLOATS,
  type RibbonBatch,
  type TextureHandle,
} from '@ure/renderer-core';
import { BODY_COUNT, PLANET_INDEX, STAR_COUNT, type ThreeBodySimulation } from './simulation';

const TRAIL_CAPACITY = 280;
const GHOST_TRAIL_CAPACITY = 180;
const BG_STAR_COUNT = 2200;
const OPTICAL_HALO_COUNT = STAR_COUNT * 2;
const MAX_BRIDGE_VERTS = 3 * 22 * 6;
const COMET_SEGS = 18;
const MAX_COMET_VERTS = 2 * COMET_SEGS * 6;
const MAX_DEBUG_VERTS = 2400;

function writeRibbonVert(
  buf: Float32Array,
  vertIdx: number,
  px: number,
  py: number,
  pz: number,
  halfW: number,
  tx: number,
  ty: number,
  tz: number,
  u: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const o = vertIdx * RIBBON_VERTEX_FLOATS;
  buf[o] = px;
  buf[o + 1] = py;
  buf[o + 2] = pz;
  buf[o + 3] = halfW;
  buf[o + 4] = tx;
  buf[o + 5] = ty;
  buf[o + 6] = tz;
  buf[o + 7] = u;
  buf[o + 8] = r;
  buf[o + 9] = g;
  buf[o + 10] = b;
  buf[o + 11] = a;
}

function writeDebugLine(
  buf: Float32Array,
  vertCursor: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  r: number,
  g: number,
  b: number,
  a: number,
): number {
  if (vertCursor + 2 > MAX_DEBUG_VERTS) return vertCursor;
  let o = vertCursor * DEBUG_LINE_FLOATS;
  buf[o++] = x0;
  buf[o++] = y0;
  buf[o++] = z0;
  buf[o++] = r;
  buf[o++] = g;
  buf[o++] = b;
  buf[o++] = a;
  buf[o++] = x1;
  buf[o++] = y1;
  buf[o++] = z1;
  buf[o++] = r;
  buf[o++] = g;
  buf[o++] = b;
  buf[o++] = a;
  return vertCursor + 2;
}

/**
 * High-performance artistic visual assembly for the standalone Three-Body Observatory:
 * - Zero per-frame star-surface billboard loops (all photospheres rendered via PBR/emissive meshes)
 * - Ultra-lean 6-instance `halfRes` astronomical optical halo & diffraction flare batch
 * - Static zero-CPU-cost 1,500-star razor-sharp pinpoint starfield (layered over procedural Milky Way sky dome)
 * - Jewel-tone 3D HDR orbital ribbons, precision astrolabe rings, gravity vectors & ghost orbit
 */
export class ThreeBodySystemVisuals {
  private readonly opticalHaloData = new Float32Array(
    OPTICAL_HALO_COUNT * BILLBOARD_INSTANCE_FLOATS,
  );
  private readonly bgStarsData = new Float32Array(BG_STAR_COUNT * BILLBOARD_INSTANCE_FLOATS);
  private readonly bgStarsBaseAlpha = new Float32Array(BG_STAR_COUNT);
  private lastStarVis = -1;
  private readonly trailVerts = new Float32Array(
    (BODY_COUNT * (TRAIL_CAPACITY - 1) * 6 + MAX_BRIDGE_VERTS) * RIBBON_VERTEX_FLOATS,
  );
  private readonly cometVerts = new Float32Array(MAX_COMET_VERTS * RIBBON_VERTEX_FLOATS);
  private readonly cometSpineX = new Float32Array(COMET_SEGS + 1);
  private readonly cometSpineY = new Float32Array(COMET_SEGS + 1);
  private readonly cometSpineZ = new Float32Array(COMET_SEGS + 1);
  private readonly cometTanX = new Float32Array(COMET_SEGS + 1);
  private readonly cometTanY = new Float32Array(COMET_SEGS + 1);
  private readonly cometTanZ = new Float32Array(COMET_SEGS + 1);
  private readonly debugVerts = new Float32Array(MAX_DEBUG_VERTS * DEBUG_LINE_FLOATS);

  private readonly trailPos = new Float32Array(BODY_COUNT * TRAIL_CAPACITY * 3);
  private readonly trailSpeed = new Float32Array(BODY_COUNT * TRAIL_CAPACITY);
  private readonly trailHead = new Int32Array(BODY_COUNT);
  private readonly trailLen = new Int32Array(BODY_COUNT);
  private readonly ghostTrailPos = new Float32Array(GHOST_TRAIL_CAPACITY * 3);
  private ghostTrailHead = 0;
  private ghostTrailLen = 0;

  constructor() {
    const rng = new SeededRandom(42071);
    this.initCosmicStarfield(rng);
  }

  resetTrails(sim: ThreeBodySimulation): void {
    this.trailHead.fill(0);
    this.trailLen.fill(0);
    this.resetGhostTrail();
    for (let b = 0; b < BODY_COUNT; b++) {
      const spd = Math.hypot(sim.vel[b * 3] ?? 0, sim.vel[b * 3 + 1] ?? 0, sim.vel[b * 3 + 2] ?? 0);
      this.pushTrailPoint(
        b,
        sim.pos[b * 3] ?? 0,
        sim.pos[b * 3 + 1] ?? 0,
        sim.pos[b * 3 + 2] ?? 0,
        spd,
      );
    }
  }

  resetGhostTrail(ghostSim?: ThreeBodySimulation | null): void {
    this.ghostTrailHead = 0;
    this.ghostTrailLen = 0;
    if (ghostSim) {
      this.pushGhostPoint(
        ghostSim.pos[PLANET_INDEX * 3] ?? 0,
        ghostSim.pos[PLANET_INDEX * 3 + 1] ?? 0,
        ghostSim.pos[PLANET_INDEX * 3 + 2] ?? 0,
      );
    }
  }

  recordTrails(sim: ThreeBodySimulation): void {
    for (let b = 0; b < BODY_COUNT; b++) {
      const px = sim.pos[b * 3] ?? 0;
      const py = sim.pos[b * 3 + 1] ?? 0;
      const pz = sim.pos[b * 3 + 2] ?? 0;
      const spd = Math.hypot(sim.vel[b * 3] ?? 0, sim.vel[b * 3 + 1] ?? 0, sim.vel[b * 3 + 2] ?? 0);
      const len = this.trailLen[b] ?? 0;
      if (len > 0) {
        const lastSlot = ((this.trailHead[b] ?? 0) - 1 + TRAIL_CAPACITY) % TRAIL_CAPACITY;
        const base = (b * TRAIL_CAPACITY + lastSlot) * 3;
        const dx = px - (this.trailPos[base] ?? 0);
        const dy = py - (this.trailPos[base + 1] ?? 0);
        const dz = pz - (this.trailPos[base + 2] ?? 0);
        // Adaptive tighter sampling at high orbital speeds for silky slingshot hairpins
        const speedScale = clamp(1.0 - (spd - 1.5) * 0.14, 0.55, 1.0);
        const minDist = (b === PLANET_INDEX ? 0.11 : 0.15) * speedScale;
        if (dx * dx + dy * dy + dz * dz < minDist * minDist) continue;
      }
      this.pushTrailPoint(b, px, py, pz, spd);
    }
  }

  recordGhostTrail(ghostSim: ThreeBodySimulation): void {
    const px = ghostSim.pos[PLANET_INDEX * 3] ?? 0;
    const py = ghostSim.pos[PLANET_INDEX * 3 + 1] ?? 0;
    const pz = ghostSim.pos[PLANET_INDEX * 3 + 2] ?? 0;
    if (this.ghostTrailLen > 0) {
      const lastSlot = (this.ghostTrailHead - 1 + GHOST_TRAIL_CAPACITY) % GHOST_TRAIL_CAPACITY;
      const base = lastSlot * 3;
      const dx = px - (this.ghostTrailPos[base] ?? 0);
      const dy = py - (this.ghostTrailPos[base + 1] ?? 0);
      const dz = pz - (this.ghostTrailPos[base + 2] ?? 0);
      if (dx * dx + dy * dy + dz * dz < 0.22 * 0.22) return;
    }
    this.pushGhostPoint(px, py, pz);
  }

  appendCosmicBackdrop(
    out: InstancedBillboardBatch[],
    pinpointStarTex: TextureHandle,
    starVisibility = 1,
  ): void {
    const vis = clamp(starVisibility, 0, 1);
    if (Math.abs(vis - this.lastStarVis) > 0.015) {
      this.lastStarVis = vis;
      for (let i = 0; i < BG_STAR_COUNT; i++) {
        this.bgStarsData[i * BILLBOARD_INSTANCE_FLOATS + 7] =
          (this.bgStarsBaseAlpha[i] ?? 0.5) * vis;
      }
    }
    if (vis > 0.03) {
      out.push({
        id: 'tb-cosmic-starfield',
        instanceData: this.bgStarsData,
        instanceCount: BG_STAR_COUNT,
        texture: pinpointStarTex,
        blendMode: 'additive',
        shadingMode: 'standard',
      });
    }
  }

  /**
   * 6-instance ultra-lean `halfRes` astronomical optical glow & diffraction flare batch
   * (2 layers per star: atmospheric inner glow + delicate 4-point telescope diffraction star-cross).
   */
  buildOpticalHaloBatch(
    sim: ThreeBodySimulation,
    elapsed: number,
    camX: number,
    camY: number,
    camZ: number,
    reconnection: number,
    flareTex: TextureHandle,
  ): InstancedBillboardBatch {
    const stars = sim.currentPreset.stars;
    let cursor = 0;

    for (let i = 0; i < STAR_COUNT; i++) {
      const star = stars[i];
      if (!star) continue;
      const sx = sim.pos[i * 3] ?? 0;
      const sy = sim.pos[i * 3 + 1] ?? 0;
      const sz = sim.pos[i * 3 + 2] ?? 0;
      const rad = sim.radii[i] ?? star.radius;

      let vx = sx - camX;
      let vy = sy - camY;
      let vz = sz - camZ;
      const vLen = Math.hypot(vx, vy, vz) || 1;
      vx /= vLen;
      vy /= vLen;
      vz /= vLen;

      const breath = 0.94 + 0.08 * Math.sin(elapsed * 1.1 + i * 2.1) + reconnection * 0.2;
      // Flying-Star optical evolution: when a star is far away (angular radius < 0.032),
      // tighten its halo into a razor-sharp piercing 1st-magnitude diamond Flying Star!
      const angRad = rad / vLen;
      const flyingStarT = clamp((0.038 - angRad) / 0.025, 0, 1);
      const minPiercingSize = vLen * 0.042;
      const innerSize = Math.max(rad * 3.85 * breath * (1 - flyingStarT * 0.35), minPiercingSize);
      const outerSize = Math.max(
        rad * 7.6 * breath * (1 - flyingStarT * 0.25),
        minPiercingSize * 2.35,
      );

      // Layer 0: Tight luminous chromosphere halo directly behind star disk
      const o0 = cursor++ * BILLBOARD_INSTANCE_FLOATS;
      const push0 = rad * 0.65;
      this.opticalHaloData[o0] = sx + vx * push0;
      this.opticalHaloData[o0 + 1] = sy + vy * push0;
      this.opticalHaloData[o0 + 2] = sz + vz * push0;
      this.opticalHaloData[o0 + 3] = innerSize;
      this.opticalHaloData[o0 + 4] = star.glowColor.r * (1.15 + flyingStarT * 0.65);
      this.opticalHaloData[o0 + 5] = star.glowColor.g * (1.15 + flyingStarT * 0.65);
      this.opticalHaloData[o0 + 6] = star.glowColor.b * (1.15 + flyingStarT * 0.65);
      this.opticalHaloData[o0 + 7] = 0.64 + flyingStarT * 0.28;
      this.opticalHaloData[o0 + 8] = 0.06 * i;
      this.opticalHaloData[o0 + 9] = 0;
      this.opticalHaloData[o0 + 10] = 1;
      this.opticalHaloData[o0 + 11] = 1;

      // Layer 1: Wide airy optical diffraction cross & outer coronal bloom
      const o1 = cursor++ * BILLBOARD_INSTANCE_FLOATS;
      const push1 = rad * 1.15;
      this.opticalHaloData[o1] = sx + vx * push1;
      this.opticalHaloData[o1 + 1] = sy + vy * push1;
      this.opticalHaloData[o1 + 2] = sz + vz * push1;
      this.opticalHaloData[o1 + 3] = outerSize;
      this.opticalHaloData[o1 + 4] = star.glowColor.r * (0.85 + flyingStarT * 0.55);
      this.opticalHaloData[o1 + 5] = star.glowColor.g * (0.85 + flyingStarT * 0.55);
      this.opticalHaloData[o1 + 6] = star.glowColor.b * (0.85 + flyingStarT * 0.55);
      this.opticalHaloData[o1 + 7] = 0.34 + flyingStarT * 0.22;
      this.opticalHaloData[o1 + 8] = 0.06 * i + Math.PI * 0.25;
      this.opticalHaloData[o1 + 9] = 0;
      this.opticalHaloData[o1 + 10] = 1;
      this.opticalHaloData[o1 + 11] = 1;
    }

    return {
      id: 'tb-optical-halos',
      instanceData: this.opticalHaloData,
      instanceCount: OPTICAL_HALO_COUNT,
      texture: flareTex,
      blendMode: 'additive',
      shadingMode: 'standard',
      halfRes: true,
    };
  }

  buildTrailRibbonBatch(
    sim: ThreeBodySimulation,
    planetTempK: number,
    elapsed: number,
  ): RibbonBatch | null {
    const stars = sim.currentPreset.stars;
    let vertCursor = 0;

    const heat = clamp((planetTempK - 350) / 260, 0, 1);
    const cold = clamp((238 - planetTempK) / 110, 0, 1);

    for (let b = 0; b < BODY_COUNT; b++) {
      const len = this.trailLen[b] ?? 0;
      if (len < 2) continue;

      const isPlanet = b === PLANET_INDEX;
      const starCol = stars[b]?.trailColor;
      const midR = isPlanet ? 0.28 + heat * 1.15 + cold * 0.38 : (starCol?.r ?? 1);
      const midG = isPlanet ? 0.96 - heat * 0.48 + cold * 0.04 : (starCol?.g ?? 1);
      const midB = isPlanet ? 0.86 - heat * 0.7 + cold * 0.32 : (starCol?.b ?? 1);
      const baseHalfW = isPlanet ? 0.052 : 0.07;
      const oldestSlot = ((this.trailHead[b] ?? 0) - len + TRAIL_CAPACITY) % TRAIL_CAPACITY;

      for (let i = 0; i < len - 1; i++) {
        const s0 = (oldestSlot + i) % TRAIL_CAPACITY;
        const s1 = (oldestSlot + i + 1) % TRAIL_CAPACITY;
        const idx0 = b * TRAIL_CAPACITY + s0;
        const idx1 = b * TRAIL_CAPACITY + s1;
        const o0 = idx0 * 3;
        const o1 = idx1 * 3;
        const x0 = this.trailPos[o0] ?? 0;
        const y0 = this.trailPos[o0 + 1] ?? 0;
        const z0 = this.trailPos[o0 + 2] ?? 0;
        const x1 = this.trailPos[o1] ?? 0;
        const y1 = this.trailPos[o1 + 1] ?? 0;
        const z1 = this.trailPos[o1 + 2] ?? 0;

        let tx = x1 - x0;
        let ty = y1 - y0;
        let tz = z1 - z0;
        const tLen = Math.hypot(tx, ty, tz);
        if (tLen < 1e-5) continue;
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;

        const u0 = i / (len - 1);
        const u1 = (i + 1) / (len - 1);
        const spd0 = clamp(((this.trailSpeed[idx0] ?? 1.2) - 0.8) / 2.6, 0, 1);
        const spd1 = clamp(((this.trailSpeed[idx1] ?? 1.2) - 0.8) / 2.6, 0, 1);

        // Graceful head feathering so ribbon merges cleanly into the star/planet disk instead of stabbing core
        const headSoft0 = u0 > 0.95 ? 1 - (u0 - 0.95) * 14 : 1;
        const headSoft1 = u1 > 0.95 ? 1 - (u1 - 0.95) * 14 : 1;

        const a0 =
          Math.pow(u0, 2.0) *
          (isPlanet ? 0.85 : 0.65) *
          (0.72 + spd0 * 0.52) *
          clamp(headSoft0, 0.15, 1);
        const a1 =
          Math.pow(u1, 2.0) *
          (isPlanet ? 0.85 : 0.65) *
          (0.72 + spd1 * 0.52) *
          clamp(headSoft1, 0.15, 1);
        const w0 = baseHalfW * (0.14 + 0.86 * u0) * (0.85 + spd0 * 0.25);
        const w1 = baseHalfW * (0.14 + 0.86 * u1) * (0.85 + spd1 * 0.25);

        // 3-stage chromatic gradient: cool shadowy tail -> jewel-tone mid -> white-hot incandescent head
        const hot0 = Math.pow(u0, 4.2) * (0.35 + spd0 * 0.35);
        const hot1 = Math.pow(u1, 4.2) * (0.35 + spd1 * 0.35);
        const tailCool0 = (1 - u0) * 0.38;
        const tailCool1 = (1 - u1) * 0.38;

        const r0 = midR * (1 - tailCool0) + hot0 * 0.85;
        const g0 = midG * (1 - tailCool0 * 1.15) + hot0 * 0.82;
        const b0 = midB * (1 - tailCool0 * 0.45) + tailCool0 * 0.35 + hot0 * 0.78;
        const r1 = midR * (1 - tailCool1) + hot1 * 0.85;
        const g1 = midG * (1 - tailCool1 * 1.15) + hot1 * 0.82;
        const b1 = midB * (1 - tailCool1 * 0.45) + tailCool1 * 0.35 + hot1 * 0.78;

        writeRibbonVert(
          this.trailVerts,
          vertCursor++,
          x0,
          y0,
          z0,
          -w0,
          tx,
          ty,
          tz,
          u0,
          r0,
          g0,
          b0,
          a0,
        );
        writeRibbonVert(
          this.trailVerts,
          vertCursor++,
          x0,
          y0,
          z0,
          w0,
          tx,
          ty,
          tz,
          u0,
          r0,
          g0,
          b0,
          a0,
        );
        writeRibbonVert(
          this.trailVerts,
          vertCursor++,
          x1,
          y1,
          z1,
          w1,
          tx,
          ty,
          tz,
          u1,
          r1,
          g1,
          b1,
          a1,
        );
        writeRibbonVert(
          this.trailVerts,
          vertCursor++,
          x0,
          y0,
          z0,
          -w0,
          tx,
          ty,
          tz,
          u0,
          r0,
          g0,
          b0,
          a0,
        );
        writeRibbonVert(
          this.trailVerts,
          vertCursor++,
          x1,
          y1,
          z1,
          w1,
          tx,
          ty,
          tz,
          u1,
          r1,
          g1,
          b1,
          a1,
        );
        writeRibbonVert(
          this.trailVerts,
          vertCursor++,
          x1,
          y1,
          z1,
          -w1,
          tx,
          ty,
          tz,
          u1,
          r1,
          g1,
          b1,
          a1,
        );
      }
    }

    // Binary close-encounter Tidal Plasma Bridges (zero extra DrawCalls, packed into same HDR ribbon batch)
    const bridgeSegs = 20;
    for (let i = 0; i < STAR_COUNT; i++) {
      const si = stars[i];
      if (!si) continue;
      const ri = sim.radii[i] ?? si.radius;
      const xi = sim.pos[i * 3] ?? 0;
      const yi = sim.pos[i * 3 + 1] ?? 0;
      const zi = sim.pos[i * 3 + 2] ?? 0;

      for (let j = i + 1; j < STAR_COUNT; j++) {
        const sj = stars[j];
        if (!sj) continue;
        const rj = sim.radii[j] ?? sj.radius;
        const xj = sim.pos[j * 3] ?? 0;
        const yj = sim.pos[j * 3 + 1] ?? 0;
        const zj = sim.pos[j * 3 + 2] ?? 0;

        const dx = xj - xi;
        const dy = yj - yi;
        const dz = zj - zi;
        const dist = Math.hypot(dx, dy, dz);
        const threshold = (ri + rj) * 4.4;
        if (dist >= threshold || dist < ri + rj * 0.5) continue;

        const strength = Math.pow(clamp(1 - dist / threshold, 0, 1), 1.35);
        const invD = 1 / Math.max(1e-4, dist);
        const ux = dx * invD;
        const uy = dy * invD;
        const uz = dz * invD;

        // Lateral Coriolis bow vector perpendicular to separation axis
        let bx = -uz;
        let by = 0.25 * Math.sin(elapsed * 1.4 + i + j);
        let bz = ux;
        const bLen = Math.hypot(bx, by, bz) || 1;
        bx /= bLen;
        by /= bLen;
        bz /= bLen;
        const bowAmp = dist * 0.14 * (0.75 + 0.25 * Math.sin(elapsed * 2.2 + i * 2));

        const ax = xi + ux * (ri * 0.92);
        const ay = yi + uy * (ri * 0.92);
        const az = zi + uz * (ri * 0.92);
        const ex = xj - ux * (rj * 0.92);
        const ey = yj - uy * (rj * 0.92);
        const ez = zj - uz * (rj * 0.92);

        for (let k = 0; k < bridgeSegs; k++) {
          const t0 = k / bridgeSegs;
          const t1 = (k + 1) / bridgeSegs;
          const sBow0 = Math.sin(t0 * Math.PI) * bowAmp;
          const sBow1 = Math.sin(t1 * Math.PI) * bowAmp;
          const p0x = ax + (ex - ax) * t0 + bx * sBow0;
          const p0y = ay + (ey - ay) * t0 + by * sBow0;
          const p0z = az + (ez - az) * t0 + bz * sBow0;
          const p1x = ax + (ex - ax) * t1 + bx * sBow1;
          const p1y = ay + (ey - ay) * t1 + by * sBow1;
          const p1z = az + (ez - az) * t1 + bz * sBow1;

          let ttx = p1x - p0x;
          let tty = p1y - p0y;
          let ttz = p1z - p0z;
          const tl = Math.hypot(ttx, tty, ttz) || 1;
          ttx /= tl;
          tty /= tl;
          ttz /= tl;

          // Pinch waist at L1 saddle (t = 0.5), flare softly at stellar surfaces
          const pinch0 = 0.42 + 0.58 * Math.pow(Math.abs(t0 - 0.5) * 2, 1.4);
          const pinch1 = 0.42 + 0.58 * Math.pow(Math.abs(t1 - 0.5) * 2, 1.4);
          const w0 = (0.045 + strength * 0.14) * pinch0;
          const w1 = (0.045 + strength * 0.14) * pinch1;
          const env0 = Math.sin(t0 * Math.PI) * strength * 0.85;
          const env1 = Math.sin(t1 * Math.PI) * strength * 0.85;

          const cr0 = si.glowColor.r * (1 - t0) + sj.glowColor.r * t0 + 0.22;
          const cg0 = si.glowColor.g * (1 - t0) + sj.glowColor.g * t0 + 0.18;
          const cb0 = si.glowColor.b * (1 - t0) + sj.glowColor.b * t0 + 0.16;
          const cr1 = si.glowColor.r * (1 - t1) + sj.glowColor.r * t1 + 0.22;
          const cg1 = si.glowColor.g * (1 - t1) + sj.glowColor.g * t1 + 0.18;
          const cb1 = si.glowColor.b * (1 - t1) + sj.glowColor.b * t1 + 0.16;

          writeRibbonVert(
            this.trailVerts,
            vertCursor++,
            p0x,
            p0y,
            p0z,
            -w0,
            ttx,
            tty,
            ttz,
            t0,
            cr0,
            cg0,
            cb0,
            env0,
          );
          writeRibbonVert(
            this.trailVerts,
            vertCursor++,
            p0x,
            p0y,
            p0z,
            w0,
            ttx,
            tty,
            ttz,
            t0,
            cr0,
            cg0,
            cb0,
            env0,
          );
          writeRibbonVert(
            this.trailVerts,
            vertCursor++,
            p1x,
            p1y,
            p1z,
            w1,
            ttx,
            tty,
            ttz,
            t1,
            cr1,
            cg1,
            cb1,
            env1,
          );
          writeRibbonVert(
            this.trailVerts,
            vertCursor++,
            p0x,
            p0y,
            p0z,
            -w0,
            ttx,
            tty,
            ttz,
            t0,
            cr0,
            cg0,
            cb0,
            env0,
          );
          writeRibbonVert(
            this.trailVerts,
            vertCursor++,
            p1x,
            p1y,
            p1z,
            w1,
            ttx,
            tty,
            ttz,
            t1,
            cr1,
            cg1,
            cb1,
            env1,
          );
          writeRibbonVert(
            this.trailVerts,
            vertCursor++,
            p1x,
            p1y,
            p1z,
            -w1,
            ttx,
            tty,
            ttz,
            t1,
            cr1,
            cg1,
            cb1,
            env1,
          );
        }
      }
    }

    if (vertCursor === 0) return null;
    return {
      id: 'tb-orbital-trails',
      vertices: this.trailVerts,
      vertexCount: vertCursor,
      blendMode: 'additive',
      coreSharpness: 4.8,
      coreIntensity: 0.72,
      time: elapsed,
    };
  }

  /**
   * Dedicated wide, soft dual-layer curved planetary atmospheric comet tail (`coreSharpness: 1.15`).
   * Separated from the sharp orbital trails batch so the tail wraps around Trisolaris's full
   * atmosphere and fans out gracefully along the radiation-pressure -> orbital-wake curve.
   */
  buildCometTailBatch(
    sim: ThreeBodySimulation,
    planetTempK: number,
    tidalStress: number,
    nearestStarIdx: number,
    elapsed: number,
  ): RibbonBatch | null {
    const heat = clamp((planetTempK - 335) / 250, 0, 1);
    const cometStrength = clamp(Math.max(heat * 0.95, tidalStress * 1.15), 0, 1);
    if (cometStrength <= 0.08) return null;

    const px = sim.pos[PLANET_INDEX * 3] ?? 0;
    const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
    const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;
    const ns = clamp(nearestStarIdx, 0, STAR_COUNT - 1);
    const sx = sim.pos[ns * 3] ?? 0;
    const sy = sim.pos[ns * 3 + 1] ?? 0;
    const sz = sim.pos[ns * 3 + 2] ?? 0;

    // Anti-stellar radiation pressure axis (a) and retrograde orbital wake axis (v)
    let ax = px - sx;
    let ay = py - sy;
    let az = pz - sz;
    const aLen = Math.hypot(ax, ay, az) || 1;
    ax /= aLen;
    ay /= aLen;
    az /= aLen;

    const pvx = sim.vel[PLANET_INDEX * 3] ?? 0;
    const pvy = sim.vel[PLANET_INDEX * 3 + 1] ?? 0;
    const pvz = sim.vel[PLANET_INDEX * 3 + 2] ?? 0;
    const pvLen = Math.hypot(pvx, pvy, pvz) || 1;
    const vx = -pvx / pvLen;
    const vy = -pvy / pvLen;
    const vz = -pvz / pvLen;

    let vertCursor = 0;
    const spineX = this.cometSpineX;
    const spineY = this.cometSpineY;
    const spineZ = this.cometSpineZ;
    const tanX = this.cometTanX;
    const tanY = this.cometTanY;
    const tanZ = this.cometTanZ;

    // Two seamless continuous-tangent layers: 0 = Wide ionized atmosphere veil, 1 = Inner warm dust core
    for (let layer = 0; layer < 2; layer++) {
      const isOuter = layer === 0;
      const tailLen = (isOuter ? 2.8 : 2.0) + cometStrength * (isOuter ? 3.4 : 2.3);
      const startW = isOuter ? 0.4 : 0.22;
      const endW = (isOuter ? 1.28 : 0.62) * (0.78 + cometStrength * 0.32);
      const wakeBend = isOuter ? 0.32 : 0.56;
      const baseAlpha = (isOuter ? 0.24 : 0.34) * cometStrength;

      const rCol = isOuter ? 0.38 + heat * 0.48 : 0.86 + heat * 0.48;
      const gCol = isOuter ? 0.72 - heat * 0.1 : 0.7 - heat * 0.16;
      const bCol = isOuter ? 1.22 - heat * 0.28 : 0.66 - heat * 0.38;

      spineX[0] = px + ax * 0.16;
      spineY[0] = py + ay * 0.16;
      spineZ[0] = pz + az * 0.16;
      const stepLen = tailLen / COMET_SEGS;

      for (let k = 0; k < COMET_SEGS; k++) {
        const tMid = (k + 0.5) / COMET_SEGS;
        const bend = Math.pow(tMid, 1.45) * wakeBend;
        let dx = ax * (1 - bend) + vx * bend;
        let dy = ay * (1 - bend) + vy * bend;
        let dz = az * (1 - bend) + vz * bend;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl;
        dy /= dl;
        dz /= dl;
        spineX[k + 1] = (spineX[k] ?? 0) + dx * stepLen;
        spineY[k + 1] = (spineY[k] ?? 0) + dy * stepLen;
        spineZ[k + 1] = (spineZ[k] ?? 0) + dz * stepLen;
      }

      // Compute smooth shared per-vertex tangents so adjacent quads meet seamlessly (zero strip seams!)
      for (let k = 0; k <= COMET_SEGS; k++) {
        const i0 = Math.max(0, k - 1);
        const i1 = Math.min(COMET_SEGS, k + 1);
        const dx = (spineX[i1] ?? 0) - (spineX[i0] ?? 0);
        const dy = (spineY[i1] ?? 0) - (spineY[i0] ?? 0);
        const dz = (spineZ[i1] ?? 0) - (spineZ[i0] ?? 0);
        const dl = Math.hypot(dx, dy, dz) || 1;
        tanX[k] = dx / dl;
        tanY[k] = dy / dl;
        tanZ[k] = dz / dl;
      }

      for (let k = 0; k < COMET_SEGS; k++) {
        const t0 = k / COMET_SEGS;
        const t1 = (k + 1) / COMET_SEGS;
        const p0x = spineX[k] ?? 0;
        const p0y = spineY[k] ?? 0;
        const p0z = spineZ[k] ?? 0;
        const p1x = spineX[k + 1] ?? 0;
        const p1y = spineY[k + 1] ?? 0;
        const p1z = spineZ[k + 1] ?? 0;
        const t0x = tanX[k] ?? ax;
        const t0y = tanY[k] ?? ay;
        const t0z = tanZ[k] ?? az;
        const t1x = tanX[k + 1] ?? ax;
        const t1y = tanY[k + 1] ?? ay;
        const t1z = tanZ[k + 1] ?? az;

        const w0 = startW + (endW - startW) * Math.pow(t0, 0.85);
        const w1 = startW + (endW - startW) * Math.pow(t1, 0.85);
        const env0 = Math.pow(1 - t0, 1.65) * clamp(t0 * 6.5, 0.12, 1) * baseAlpha;
        const env1 = Math.pow(1 - t1, 1.65) * clamp(t1 * 6.5, 0.12, 1) * baseAlpha;

        writeRibbonVert(
          this.cometVerts,
          vertCursor++,
          p0x,
          p0y,
          p0z,
          -w0,
          t0x,
          t0y,
          t0z,
          1 - t0,
          rCol,
          gCol,
          bCol,
          env0,
        );
        writeRibbonVert(
          this.cometVerts,
          vertCursor++,
          p0x,
          p0y,
          p0z,
          w0,
          t0x,
          t0y,
          t0z,
          1 - t0,
          rCol,
          gCol,
          bCol,
          env0,
        );
        writeRibbonVert(
          this.cometVerts,
          vertCursor++,
          p1x,
          p1y,
          p1z,
          w1,
          t1x,
          t1y,
          t1z,
          1 - t1,
          rCol,
          gCol,
          bCol,
          env1,
        );
        writeRibbonVert(
          this.cometVerts,
          vertCursor++,
          p0x,
          p0y,
          p0z,
          -w0,
          t0x,
          t0y,
          t0z,
          1 - t0,
          rCol,
          gCol,
          bCol,
          env0,
        );
        writeRibbonVert(
          this.cometVerts,
          vertCursor++,
          p1x,
          p1y,
          p1z,
          w1,
          t1x,
          t1y,
          t1z,
          1 - t1,
          rCol,
          gCol,
          bCol,
          env1,
        );
        writeRibbonVert(
          this.cometVerts,
          vertCursor++,
          p1x,
          p1y,
          p1z,
          -w1,
          t1x,
          t1y,
          t1z,
          1 - t1,
          rCol,
          gCol,
          bCol,
          env1,
        );
      }
    }

    if (vertCursor === 0) return null;
    return {
      id: 'tb-planet-comet-tail',
      vertices: this.cometVerts,
      vertexCount: vertCursor,
      blendMode: 'additive',
      coreSharpness: 1.15,
      coreIntensity: 0.44,
      time: elapsed,
    };
  }

  buildAstrolabeBatch(
    sim: ThreeBodySimulation,
    showVectors: boolean,
    ghostSim: ThreeBodySimulation | null,
    selectedStarIdx: number,
    tidalStress: number,
    elapsed: number,
  ): DebugLinesBatch | null {
    let cursor = 0;

    if (showVectors) {
      // Swiss-observatory precision astrolabe rings expanded to match grand novel-scale orbits
      const ringSegs = 72;
      for (const radius of [8, 16, 26]) {
        const ringAlpha = radius === 26 ? 0.1 : radius === 16 ? 0.2 : 0.15;
        for (let i = 0; i < ringSegs; i++) {
          const a0 = (i / ringSegs) * Math.PI * 2;
          const a1 = ((i + 1) / ringSegs) * Math.PI * 2;
          cursor = writeDebugLine(
            this.debugVerts,
            cursor,
            Math.cos(a0) * radius,
            0,
            Math.sin(a0) * radius,
            Math.cos(a1) * radius,
            0,
            Math.sin(a1) * radius,
            0.48,
            0.62,
            0.84,
            ringAlpha,
          );
        }
      }

      // 36 fine vernier graduation ticks on the primary 16-unit celestial circle
      for (let t = 0; t < 36; t++) {
        const ang = (t / 36) * Math.PI * 2;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const isCardinal = t % 9 === 0;
        const isMajor = t % 3 === 0;
        const inner = isCardinal ? 15.0 : isMajor ? 15.48 : 15.76;
        const outer = isCardinal ? 16.8 : isMajor ? 16.36 : 16.18;
        const alpha = isCardinal ? 0.42 : isMajor ? 0.26 : 0.14;
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          c * inner,
          0,
          s * inner,
          c * outer,
          0,
          s * outer,
          0.66,
          0.78,
          0.98,
          alpha,
        );
      }

      // Subtle radial cardinal azimuth hairlines from inner ring (8) to outer ring (26)
      for (let q = 0; q < 4; q++) {
        const ang = (q / 4) * Math.PI * 2;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          c * 8.0,
          0,
          s * 8.0,
          c * 26.0,
          0,
          s * 26.0,
          0.45,
          0.58,
          0.78,
          0.08,
        );
      }

      // Barycenter precision crosshair
      cursor = writeDebugLine(
        this.debugVerts,
        cursor,
        -0.55,
        0,
        0,
        0.55,
        0,
        0,
        0.78,
        0.88,
        1.0,
        0.48,
      );
      cursor = writeDebugLine(
        this.debugVerts,
        cursor,
        0,
        0,
        -0.55,
        0,
        0,
        0.55,
        0.78,
        0.88,
        1.0,
        0.48,
      );

      // 3D Vertical Drop Lines + Equatorial Diamond Reticles for all 4 bodies (reveals Y-axis depth!)
      const stars = sim.currentPreset.stars;
      for (let b = 0; b < BODY_COUNT; b++) {
        const bx = sim.pos[b * 3] ?? 0;
        const by = sim.pos[b * 3 + 1] ?? 0;
        const bz = sim.pos[b * 3 + 2] ?? 0;
        const isPlanet = b === PLANET_INDEX;
        const col = isPlanet
          ? { r: 0.48, g: 0.96, b: 0.88 }
          : (stars[b]?.trailColor ?? { r: 0.8, g: 0.88, b: 1 });

        if (Math.abs(by) > 0.12) {
          const dropSegs = 6;
          for (let d = 0; d < dropSegs; d += 2) {
            const f0 = d / dropSegs;
            const f1 = Math.min(1, (d + 1.15) / dropSegs);
            cursor = writeDebugLine(
              this.debugVerts,
              cursor,
              bx,
              by * f0,
              bz,
              bx,
              by * f1,
              bz,
              col.r,
              col.g,
              col.b,
              isPlanet ? 0.38 : 0.24,
            );
          }
        }
        // Crisp equatorial plane diamond anchor at (bx, 0, bz)
        const ds = isPlanet ? 0.26 : 0.2;
        const da = isPlanet ? 0.58 : 0.36;
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          bx - ds,
          0,
          bz,
          bx,
          0,
          bz + ds,
          col.r,
          col.g,
          col.b,
          da,
        );
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          bx,
          0,
          bz + ds,
          bx + ds,
          0,
          bz,
          col.r,
          col.g,
          col.b,
          da,
        );
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          bx + ds,
          0,
          bz,
          bx,
          0,
          bz - ds,
          col.r,
          col.g,
          col.b,
          da,
        );
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          bx,
          0,
          bz - ds,
          bx - ds,
          0,
          bz,
          col.r,
          col.g,
          col.b,
          da,
        );
      }

      // Live planetary gravitational force vectors with V-arrowheads + Net Resultant Gravity Vector
      const px = sim.pos[PLANET_INDEX * 3] ?? 0;
      const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
      const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;
      let netFx = 0;
      let netFy = 0;
      let netFz = 0;

      const appendArrowVector = (
        vx: number,
        vy: number,
        vz: number,
        len: number,
        r: number,
        g: number,
        b: number,
        a: number,
      ): void => {
        const mag = Math.hypot(vx, vy, vz);
        if (mag < 1e-4) return;
        const ux = vx / mag;
        const uy = vy / mag;
        const uz = vz / mag;
        const ex = px + ux * len;
        const ey = py + uy * len;
        const ez = pz + uz * len;
        cursor = writeDebugLine(this.debugVerts, cursor, px, py, pz, ex, ey, ez, r, g, b, a);
        // Perpendicular wing for crisp miniature V-arrowhead
        let wx = -uz;
        let wy = 0;
        let wz = ux;
        const wLen = Math.hypot(wx, wy, wz);
        if (wLen < 1e-3) {
          wx = 1;
          wy = 0;
          wz = 0;
        } else {
          wx /= wLen;
          wz /= wLen;
        }
        const headLen = Math.min(0.32, len * 0.24);
        const wingW = headLen * 0.52;
        const bx0 = ex - ux * headLen + wx * wingW;
        const by0 = ey - uy * headLen + wy * wingW;
        const bz0 = ez - uz * headLen + wz * wingW;
        const bx1 = ex - ux * headLen - wx * wingW;
        const by1 = ey - uy * headLen - wy * wingW;
        const bz1 = ez - uz * headLen - wz * wingW;
        cursor = writeDebugLine(this.debugVerts, cursor, ex, ey, ez, bx0, by0, bz0, r, g, b, a);
        cursor = writeDebugLine(this.debugVerts, cursor, ex, ey, ez, bx1, by1, bz1, r, g, b, a);
      };

      for (let i = 0; i < STAR_COUNT; i++) {
        const fx = sim.planetForces[i * 3] ?? 0;
        const fy = sim.planetForces[i * 3 + 1] ?? 0;
        const fz = sim.planetForces[i * 3 + 2] ?? 0;
        netFx += fx;
        netFy += fy;
        netFz += fz;
        const mag = Math.hypot(fx, fy, fz);
        if (mag < 1e-4) continue;
        const len = clamp(Math.log1p(mag * 1.35) * 1.35, 0.55, 4.0);
        const col = stars[i]?.trailColor;
        appendArrowVector(fx, fy, fz, len, col?.r ?? 1, col?.g ?? 1, col?.b ?? 1, 0.72);
      }

      // Luminous cyan-gold Net Resultant Gravity Vector
      const netMag = Math.hypot(netFx, netFy, netFz);
      if (netMag > 1e-4) {
        const netLen = clamp(Math.log1p(netMag * 1.45) * 1.55, 0.75, 4.6);
        appendArrowVector(netFx, netFy, netFz, netLen, 0.96, 0.98, 1.0, 0.95);
      }
    }

    // Pulsing Roche shockwave ring around Trisolaris during extreme tidal disruption
    if (tidalStress > 0.65) {
      const px = sim.pos[PLANET_INDEX * 3] ?? 0;
      const py = sim.pos[PLANET_INDEX * 3 + 1] ?? 0;
      const pz = sim.pos[PLANET_INDEX * 3 + 2] ?? 0;
      const pulse = (elapsed * 0.85) % 1;
      const ringR = 0.45 + pulse * 1.65;
      const ringA = (1 - pulse) * clamp((tidalStress - 0.65) / 0.35, 0, 1) * 0.78;
      const segs = 32;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          px + Math.cos(a0) * ringR,
          py,
          pz + Math.sin(a0) * ringR,
          px + Math.cos(a1) * ringR,
          py,
          pz + Math.sin(a1) * ringR,
          1.0,
          0.52,
          0.32,
          ringA,
        );
      }
    }

    // Selected star precision dual-ring Roche-limit warning reticle
    if (selectedStarIdx >= 0 && selectedStarIdx < STAR_COUNT) {
      const sx = sim.pos[selectedStarIdx * 3] ?? 0;
      const sy = sim.pos[selectedStarIdx * 3 + 1] ?? 0;
      const sz = sim.pos[selectedStarIdx * 3 + 2] ?? 0;
      const rocheR = sim.getRocheLimit(selectedStarIdx);
      const segs = 48;
      for (let i = 0; i < segs; i += 2) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          sx + Math.cos(a0) * rocheR,
          sy,
          sz + Math.sin(a0) * rocheR,
          sx + Math.cos(a1) * rocheR,
          sy,
          sz + Math.sin(a1) * rocheR,
          1.0,
          0.46,
          0.56,
          0.62,
        );
      }
    }

    // Butterfly Effect ghost reference orbit + divergence tether
    if (ghostSim && this.ghostTrailLen >= 2) {
      const oldest =
        (this.ghostTrailHead - this.ghostTrailLen + GHOST_TRAIL_CAPACITY) % GHOST_TRAIL_CAPACITY;
      for (let i = 0; i < this.ghostTrailLen - 1; i += 2) {
        const s0 = (oldest + i) % GHOST_TRAIL_CAPACITY;
        const s1 = (oldest + i + 1) % GHOST_TRAIL_CAPACITY;
        const o0 = s0 * 3;
        const o1 = s1 * 3;
        const alpha = (i / this.ghostTrailLen) * 0.72;
        cursor = writeDebugLine(
          this.debugVerts,
          cursor,
          this.ghostTrailPos[o0] ?? 0,
          this.ghostTrailPos[o0 + 1] ?? 0,
          this.ghostTrailPos[o0 + 2] ?? 0,
          this.ghostTrailPos[o1] ?? 0,
          this.ghostTrailPos[o1 + 1] ?? 0,
          this.ghostTrailPos[o1 + 2] ?? 0,
          0.8,
          0.74,
          1.0,
          alpha,
        );
      }
      cursor = writeDebugLine(
        this.debugVerts,
        cursor,
        sim.pos[PLANET_INDEX * 3] ?? 0,
        sim.pos[PLANET_INDEX * 3 + 1] ?? 0,
        sim.pos[PLANET_INDEX * 3 + 2] ?? 0,
        ghostSim.pos[PLANET_INDEX * 3] ?? 0,
        ghostSim.pos[PLANET_INDEX * 3 + 1] ?? 0,
        ghostSim.pos[PLANET_INDEX * 3 + 2] ?? 0,
        0.96,
        0.58,
        1.0,
        0.86,
      );
    }

    if (cursor === 0) return null;
    return {
      vertices: this.debugVerts,
      vertexCount: cursor,
      depthTest: true,
    };
  }

  private pushTrailPoint(bodyIdx: number, x: number, y: number, z: number, speed: number): void {
    const slot = this.trailHead[bodyIdx] ?? 0;
    const idx = bodyIdx * TRAIL_CAPACITY + slot;
    const base = idx * 3;
    this.trailPos[base] = x;
    this.trailPos[base + 1] = y;
    this.trailPos[base + 2] = z;
    this.trailSpeed[idx] = speed;
    this.trailHead[bodyIdx] = (slot + 1) % TRAIL_CAPACITY;
    const curLen = this.trailLen[bodyIdx] ?? 0;
    if (curLen < TRAIL_CAPACITY) this.trailLen[bodyIdx] = curLen + 1;
  }

  private pushGhostPoint(x: number, y: number, z: number): void {
    const base = this.ghostTrailHead * 3;
    this.ghostTrailPos[base] = x;
    this.ghostTrailPos[base + 1] = y;
    this.ghostTrailPos[base + 2] = z;
    this.ghostTrailHead = (this.ghostTrailHead + 1) % GHOST_TRAIL_CAPACITY;
    if (this.ghostTrailLen < GHOST_TRAIL_CAPACITY) this.ghostTrailLen += 1;
  }

  private initCosmicStarfield(rng: SeededRandom): void {
    // Realistic astronomical spectral distribution (blue-white B/A, warm F/G, pale amber K)
    const palette: readonly (readonly [number, number, number])[] = [
      [0.7, 0.84, 1.2],
      [0.98, 0.99, 1.04],
      [1.08, 0.95, 0.78],
      [0.84, 0.9, 1.12],
      [1.12, 0.82, 0.64],
    ];

    for (let i = 0; i < BG_STAR_COUNT; i++) {
      // Concentrate ~42% of stars softly near the tilted Milky Way galactic plane!
      const inBand = i < BG_STAR_COUNT * 0.42;
      const u = inBand ? rng.nextRange(-0.3, 0.3) * rng.nextRange(0.35, 1.0) : rng.nextRange(-1, 1);
      const theta = rng.nextRange(0, Math.PI * 2);
      const rxy = Math.sqrt(Math.max(0, 1 - u * u));
      let x = Math.cos(theta) * rxy;
      let y = u;
      let z = Math.sin(theta) * rxy;
      // Match celestial sky dome tilt (-0.34 rad around X and 0.46 rad around Z)
      const ct = Math.cos(-0.34);
      const st = Math.sin(-0.34);
      const ty = y * ct + z * st;
      const tz = -y * st + z * ct;
      const cz = Math.cos(0.46);
      const sz = Math.sin(0.46);
      const rx = x * cz + ty * sz;
      const ry = -x * sz + ty * cz;
      x = rx;
      y = ry;
      z = tz;

      const dist = rng.nextRange(170, 235);
      const tint = palette[i % palette.length] ?? [1, 1, 1];
      // Power-law magnitude distribution: crisp 1.5–4px sparkling diamond stars
      const mag = Math.pow(rng.nextRange(0, 1), 3.1);
      const bright = 0.52 + mag * 1.65;
      const size = 0.24 + mag * 0.42;

      const o = i * BILLBOARD_INSTANCE_FLOATS;
      this.bgStarsData[o] = x * dist;
      this.bgStarsData[o + 1] = y * dist;
      this.bgStarsData[o + 2] = z * dist;
      this.bgStarsData[o + 3] = size;
      this.bgStarsData[o + 4] = tint[0] * bright;
      this.bgStarsData[o + 5] = tint[1] * bright;
      this.bgStarsData[o + 6] = tint[2] * bright;
      const baseAlpha = clamp(bright, 0.2, 1.0);
      this.bgStarsBaseAlpha[i] = baseAlpha;
      this.bgStarsData[o + 7] = baseAlpha;
      this.bgStarsData[o + 8] = 0;
      this.bgStarsData[o + 9] = 0;
      this.bgStarsData[o + 10] = 1;
      this.bgStarsData[o + 11] = 1;
    }
  }
}
