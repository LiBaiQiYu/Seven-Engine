import { RIBBON_VERTEX_FLOATS, type RibbonBatch } from '@ure/renderer-core';
import type { RgbColor } from './vfx-catalog';

const MAX_RIBBON_VERTS = 4800;

function hashStep(x: number, seed: number): number {
  const s = Math.sin(x * 127.1 + seed * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/**
 * Zero-GC camera-facing HDR ribbon bank supporting beams, spiraling arcane helixes,
 * 21 Hz stepped-seed fractal lightning arcs, projectile comet trails & curved slash arcs.
 */
export class VfxRibbonBank {
  private readonly buffer = new Float32Array(MAX_RIBBON_VERTS * RIBBON_VERTEX_FLOATS);
  private readonly prewarmBuffer = new Float32Array(6 * RIBBON_VERTEX_FLOATS);
  private readonly scratchXs = new Float32Array(25);
  private readonly scratchYs = new Float32Array(25);
  private readonly scratchZs = new Float32Array(25);
  private readonly forkXs = new Float32Array(6);
  private readonly forkYs = new Float32Array(6);
  private readonly forkZs = new Float32Array(6);
  private vertCount = 0;

  public constructor() {
    this.writeVert(this.prewarmBuffer, 0, 0, 0, 0, -0.1, 0, 1, 0, 0, 1, 1, 1, 0);
    this.writeVert(this.prewarmBuffer, 1, 0, 0, 0, 0.1, 0, 1, 0, 0, 1, 1, 1, 0);
    this.writeVert(this.prewarmBuffer, 2, 0, 1, 0, -0.1, 0, 1, 0, 1, 1, 1, 1, 0);
    this.writeVert(this.prewarmBuffer, 3, 0, 1, 0, -0.1, 0, 1, 0, 1, 1, 1, 1, 0);
    this.writeVert(this.prewarmBuffer, 4, 0, 0, 0, 0.1, 0, 1, 0, 0, 1, 1, 1, 0);
    this.writeVert(this.prewarmBuffer, 5, 0, 1, 0, 0.1, 0, 1, 0, 1, 1, 1, 1, 0);
  }

  public getPrewarmBatches(): readonly RibbonBatch[] {
    return [
      {
        id: 'sw.vfx.bank.ribbons',
        vertices: this.prewarmBuffer,
        vertexCount: 6,
        blendMode: 'additive',
        coreSharpness: 5.5,
        coreIntensity: 3.4,
      },
    ];
  }

  public beginFrame(): void {
    this.vertCount = 0;
  }

  public getVertexCount(): number {
    return this.vertCount;
  }

  /**
   * Subtle dashed aggro sightline flowing from a tower crystal toward its locked target.
   * Zero zigzags, forks, or heavy glow — keeps MOBA lanes crisp while communicating aggro.
   */
  public emitSubtleSightline(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    halfW: number,
    dashCount: number,
    phase: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
  ): void {
    const dashes = Math.max(2, Math.min(12, Math.floor(dashCount)));
    if (alpha <= 0.005 || this.vertCount + dashes * 6 > MAX_RIBBON_VERTS) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    if (Math.hypot(dx, dy, dz) < 0.25) return;

    const span = 1 / dashes;
    const frac = 0.42;
    const scroll = ((phase % 1) + 1) % 1;
    for (let i = 0; i < dashes; i++) {
      if (this.vertCount + 6 > MAX_RIBBON_VERTS) break;
      const t0 = ((i + scroll) / dashes) % 1;
      const t1 = Math.min(1, t0 + span * frac);
      if (t1 - t0 < 0.02) continue;
      const mid = (t0 + t1) * 0.5;
      const env = Math.sin(mid * Math.PI);
      const a = alpha * (0.28 + 0.72 * env);
      const w = halfW * (0.75 + 0.25 * env);
      const ax = x0 + dx * t0;
      const ay = y0 + dy * t0;
      const az = z0 + dz * t0;
      const bx = x0 + dx * t1;
      const by = y0 + dy * t1;
      const bz = z0 + dz * t1;
      const tx = bx - ax;
      const ty = by - ay;
      const tz = bz - az;
      const v = this.vertCount;
      this.writeVert(this.buffer, v, ax, ay, az, -w, tx, ty, tz, 0, r, g, b, a * 0.25);
      this.writeVert(this.buffer, v + 1, ax, ay, az, w, tx, ty, tz, 0, r, g, b, a * 0.25);
      this.writeVert(this.buffer, v + 2, bx, by, bz, -w, tx, ty, tz, 1, r, g, b, a);
      this.writeVert(this.buffer, v + 3, bx, by, bz, -w, tx, ty, tz, 1, r, g, b, a);
      this.writeVert(this.buffer, v + 4, ax, ay, az, w, tx, ty, tz, 0, r, g, b, a * 0.25);
      this.writeVert(this.buffer, v + 5, bx, by, bz, w, tx, ty, tz, 1, r, g, b, a);
      this.vertCount = v + 6;
    }
  }

  public emitBeam(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    w0: number,
    w1: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    if (this.vertCount + 6 > MAX_RIBBON_VERTS) return;
    const tx = x1 - x0;
    const ty = y1 - y0;
    const tz = z1 - z0;
    const v = this.vertCount;
    this.writeVert(this.buffer, v, x0, y0, z0, -w0, tx, ty, tz, 0, r, g, b, a);
    this.writeVert(this.buffer, v + 1, x0, y0, z0, w0, tx, ty, tz, 0, r, g, b, a);
    this.writeVert(this.buffer, v + 2, x1, y1, z1, -w1, tx, ty, tz, 1, r, g, b, a);
    this.writeVert(this.buffer, v + 3, x1, y1, z1, -w1, tx, ty, tz, 1, r, g, b, a);
    this.writeVert(this.buffer, v + 4, x0, y0, z0, w0, tx, ty, tz, 0, r, g, b, a);
    this.writeVert(this.buffer, v + 5, x1, y1, z1, w1, tx, ty, tz, 1, r, g, b, a);
    this.vertCount = v + 6;
  }

  public emitSpiralHelix(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    radius: number,
    turns: number,
    phase: number,
    halfW: number,
    r: number,
    g: number,
    b: number,
    a: number,
    segments = 16,
  ): void {
    const segs = Math.max(6, Math.min(24, segments));
    if (this.vertCount + segs * 6 > MAX_RIBBON_VERTS) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const fx = dx / len;
    const fy = dy / len;
    const fz = dz / len;
    const upX = Math.abs(fy) > 0.9 ? 1 : 0;
    const upY = Math.abs(fy) > 0.9 ? 0 : 1;
    let ux = upY * fz;
    let uy = -upX * fz;
    let uz = upX * fy - upY * fx;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
    const vx = fy * uz - fz * uy;
    const vy = fz * ux - fx * uz;
    const vz = fx * uy - fy * ux;

    let px = 0;
    let py = 0;
    let pz = 0;
    let pu = 0;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const env = Math.sin(u * Math.PI);
      const ang = u * Math.PI * 2 * turns + phase;
      const rr = radius * (0.28 + 0.72 * env);
      const ca = Math.cos(ang) * rr;
      const sa = Math.sin(ang) * rr;
      const wx = x0 + dx * u + ux * ca + vx * sa;
      const wy = y0 + dy * u + uy * ca + vy * sa;
      const wz = z0 + dz * u + uz * ca + vz * sa;
      if (i > 0) {
        const w0 = halfW * (0.35 + 0.65 * Math.sin(pu * Math.PI));
        const w1 = halfW * (0.35 + 0.65 * env);
        this.emitBeam(px, py, pz, wx, wy, wz, w0, w1, r, g, b, a * (0.45 + 0.55 * env));
      }
      px = wx;
      py = wy;
      pz = wz;
      pu = u;
    }
  }

  public emitFractalLightning(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    segments: number,
    strands: number,
    forks: number,
    jitterAmp: number,
    halfW: number,
    time: number,
    seed: number,
    coreColor: RgbColor,
    glowColor: RgbColor,
    alpha: number,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4 || alpha <= 0.01) return;

    const fx = dx / len;
    const fy = dy / len;
    const fz = dz / len;
    const upX = Math.abs(fy) > 0.9 ? 1 : 0;
    const upY = Math.abs(fy) > 0.9 ? 0 : 1;
    let ux = upY * fz;
    let uy = -upX * fz;
    let uz = upX * fy - upY * fx;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
    const vx = fy * uz - fz * uy;
    const vy = fz * ux - fx * uz;
    const vz = fx * uy - fy * ux;

    const tick = Math.floor(time * 21);
    const segs = Math.max(6, Math.min(20, Math.floor(segments)));
    const count = Math.max(1, Math.min(3, Math.floor(strands)));

    for (let s = 0; s < count; s++) {
      const isMain = s === 0;
      const amp = jitterAmp * (isMain ? 1.0 : 1.38);
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const env = Math.sin(t * Math.PI);
        const m1 = hashStep(i * 1.9 + tick * 7.3 + s * 29, seed);
        const m2 = hashStep(i * 3.1 - tick * 5.7 + s * 41, seed + 13);
        const sh1 = hashStep(i * 5.7 + tick * 11.1 + s * 17, seed + 3) * 0.42;
        const sh2 = hashStep(i * 6.3 - tick * 9.7 + s * 23, seed + 19) * 0.42;
        const ox = (m1 + sh1) * amp * env;
        const oy = (m2 + sh2) * amp * env;
        this.scratchXs[i] = x0 + dx * t + ux * ox + vx * oy;
        this.scratchYs[i] = y0 + dy * t + uy * ox + vy * oy;
        this.scratchZs[i] = z0 + dz * t + uz * ox + vz * oy;
      }

      const col = isMain ? coreColor : glowColor;
      const hw = halfW * (isMain ? 1.0 : 0.48);
      this.emitScratchPolyline(segs + 1, hw, hw * 0.65, col, alpha);

      if (isMain && forks > 0) {
        for (let f = 0; f < forks; f++) {
          const pIdx = Math.max(
            2,
            Math.min(
              segs - 2,
              Math.floor(segs * (0.2 + 0.58 * ((f + 0.35 + (tick % 3) * 0.12) / forks))),
            ),
          );
          const ppx = this.scratchXs[pIdx] ?? x0;
          const ppy = this.scratchYs[pIdx] ?? y0;
          const ppz = this.scratchZs[pIdx] ?? z0;
          const fAng = hashStep(f * 13.7 + tick * 4.1, seed + 55) * Math.PI;
          const bLen = len * (0.2 + 0.14 * Math.abs(hashStep(f * 7.1 + tick, seed + 71)));
          const dX = fx * 0.58 + (ux * Math.cos(fAng) + vx * Math.sin(fAng)) * 0.82;
          const dY = fy * 0.58 + (uy * Math.cos(fAng) + vy * Math.sin(fAng)) * 0.82;
          const dZ = fz * 0.58 + (uz * Math.cos(fAng) + vz * Math.sin(fAng)) * 0.82;
          this.forkXs[0] = ppx;
          this.forkYs[0] = ppy;
          this.forkZs[0] = ppz;
          for (let k = 1; k <= 5; k++) {
            const ft = k / 5;
            const fEnv = Math.sin(ft * Math.PI * 0.85);
            const j1 = hashStep(k * 4.3 + f * 19 + tick * 6.1, seed + 91) * amp * 0.55 * fEnv;
            const j2 = hashStep(k * 5.1 - f * 23 + tick * 8.3, seed + 107) * amp * 0.55 * fEnv;
            this.forkXs[k] = ppx + dX * bLen * ft + ux * j1 + vx * j2;
            this.forkYs[k] = ppy + dY * bLen * ft + uy * j1 + vy * j2;
            this.forkZs[k] = ppz + dZ * bLen * ft + uz * j1 + vz * j2;
          }
          this.emitArrayPolyline(
            this.forkXs,
            this.forkYs,
            this.forkZs,
            6,
            hw * 0.52,
            hw * 0.08,
            glowColor,
            alpha * 0.85,
          );
        }
      }
    }
  }

  public emitPolylineTrail(
    xs: Float32Array,
    ys: Float32Array,
    zs: Float32Array,
    head: number,
    count: number,
    cap: number,
    maxHalfW: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
  ): void {
    if (count < 2) return;
    const start = (head - count + cap) % cap;
    for (let k = 0; k < count - 1; k++) {
      if (this.vertCount + 6 > MAX_RIBBON_VERTS) break;
      const aIdx = (start + k) % cap;
      const bIdx = (start + k + 1) % cap;
      const x0 = xs[aIdx] ?? 0;
      const y0 = ys[aIdx] ?? 0;
      const z0 = zs[aIdx] ?? 0;
      const x1 = xs[bIdx] ?? 0;
      const y1 = ys[bIdx] ?? 0;
      const z1 = zs[bIdx] ?? 0;
      const u0 = k / (count - 1);
      const u1 = (k + 1) / (count - 1);
      const w0 = maxHalfW * u0;
      const w1 = maxHalfW * u1;
      const tx = x1 - x0;
      const ty = y1 - y0;
      const tz = z1 - z0;
      const v = this.vertCount;
      this.writeVert(this.buffer, v, x0, y0, z0, -w0, tx, ty, tz, u0, r, g, b, u0 * alpha);
      this.writeVert(this.buffer, v + 1, x0, y0, z0, w0, tx, ty, tz, u0, r, g, b, u0 * alpha);
      this.writeVert(this.buffer, v + 2, x1, y1, z1, -w1, tx, ty, tz, u1, r, g, b, u1 * alpha);
      this.writeVert(this.buffer, v + 3, x1, y1, z1, -w1, tx, ty, tz, u1, r, g, b, u1 * alpha);
      this.writeVert(this.buffer, v + 4, x0, y0, z0, w0, tx, ty, tz, u0, r, g, b, u0 * alpha);
      this.writeVert(this.buffer, v + 5, x1, y1, z1, w1, tx, ty, tz, u1, r, g, b, u1 * alpha);
      this.vertCount = v + 6;
    }
  }

  public emitSlashArc(
    x: number,
    y: number,
    z: number,
    yaw: number,
    radius: number,
    tiltRoll: number,
    swingSign: number,
    elapsed: number,
    duration: number,
    width: number,
    r: number,
    g: number,
    b: number,
    arcSpan: number,
  ): void {
    const segs = 6;
    if (this.vertCount + segs * 6 > MAX_RIBBON_VERTS) return;
    const t = elapsed / duration;
    const ease = 1 - (1 - t) * (1 - t);
    const rad = radius * (0.82 + ease * 0.34);
    const fade = Math.max(0, 1 - t * t);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosR = Math.cos(tiltRoll);
    const sinR = Math.sin(tiltRoll);
    const head = Math.min(1, ease * 1.15);
    const tail = Math.max(0, t * 0.62);
    const span = Math.max(0.18, head - tail);

    let prevX = 0;
    let prevY = 0;
    let prevZ = 0;
    let prevW = 0;
    let prevU = 0;
    for (let k = 0; k <= segs; k++) {
      const u = k / segs;
      const arcU = tail + span * u;
      const ang = (-0.5 + arcU) * arcSpan * swingSign;
      const lx = Math.sin(ang) * rad;
      const lz = Math.cos(ang) * rad;
      const rx = lx * cosR;
      const ry = lx * sinR;
      const wx = x + rx * cosY + lz * sinY;
      const wy = y + ry;
      const wz = z - rx * sinY + lz * cosY;
      const w = width * Math.sin(u * Math.PI) * (0.45 + 0.55 * fade);
      if (k > 0) {
        const tx = wx - prevX;
        const ty = wy - prevY;
        const tz = wz - prevZ;
        const a0 = fade * (0.35 + 0.65 * Math.sin(prevU * Math.PI));
        const a1 = fade * (0.35 + 0.65 * Math.sin(u * Math.PI));
        const v = this.vertCount;
        this.writeVert(this.buffer, v, prevX, prevY, prevZ, -prevW, tx, ty, tz, prevU, r, g, b, a0);
        this.writeVert(
          this.buffer,
          v + 1,
          prevX,
          prevY,
          prevZ,
          prevW,
          tx,
          ty,
          tz,
          prevU,
          r,
          g,
          b,
          a0,
        );
        this.writeVert(this.buffer, v + 2, wx, wy, wz, -w, tx, ty, tz, u, r, g, b, a1);
        this.writeVert(this.buffer, v + 3, wx, wy, wz, -w, tx, ty, tz, u, r, g, b, a1);
        this.writeVert(
          this.buffer,
          v + 4,
          prevX,
          prevY,
          prevZ,
          prevW,
          tx,
          ty,
          tz,
          prevU,
          r,
          g,
          b,
          a0,
        );
        this.writeVert(this.buffer, v + 5, wx, wy, wz, w, tx, ty, tz, u, r, g, b, a1);
        this.vertCount = v + 6;
      }
      prevX = wx;
      prevY = wy;
      prevZ = wz;
      prevW = w;
      prevU = u;
    }
  }

  public finalize(simTimeSec: number, softFadeDistance: number, out: RibbonBatch[]): void {
    if (this.vertCount >= 6) {
      out.push({
        id: 'sw.vfx.bank.ribbons',
        vertices: this.buffer,
        vertexCount: this.vertCount,
        blendMode: 'additive',
        coreSharpness: 5.5,
        coreIntensity: 3.4,
        time: simTimeSec,
        softFadeDistance,
      });
    }
  }

  private emitScratchPolyline(
    count: number,
    hw0: number,
    hw1: number,
    col: RgbColor,
    alpha: number,
  ): void {
    this.emitArrayPolyline(
      this.scratchXs,
      this.scratchYs,
      this.scratchZs,
      count,
      hw0,
      hw1,
      col,
      alpha,
    );
  }

  private emitArrayPolyline(
    xs: Float32Array,
    ys: Float32Array,
    zs: Float32Array,
    count: number,
    hw0: number,
    hw1: number,
    col: RgbColor,
    alpha: number,
  ): void {
    for (let i = 0; i < count - 1; i++) {
      if (this.vertCount + 6 > MAX_RIBBON_VERTS) break;
      const u0 = i / (count - 1);
      const u1 = (i + 1) / (count - 1);
      this.emitBeam(
        xs[i] ?? 0,
        ys[i] ?? 0,
        zs[i] ?? 0,
        xs[i + 1] ?? 0,
        ys[i + 1] ?? 0,
        zs[i + 1] ?? 0,
        hw0 + (hw1 - hw0) * u0,
        hw0 + (hw1 - hw0) * u1,
        col.r,
        col.g,
        col.b,
        alpha,
      );
    }
  }

  private writeVert(
    buf: Float32Array,
    idx: number,
    px: number,
    py: number,
    pz: number,
    hw: number,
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
    buf[o + 3] = hw;
    buf[o + 4] = tx;
    buf[o + 5] = ty;
    buf[o + 6] = tz;
    buf[o + 7] = u;
    buf[o + 8] = r;
    buf[o + 9] = g;
    buf[o + 10] = b;
    buf[o + 11] = a;
  }
}
