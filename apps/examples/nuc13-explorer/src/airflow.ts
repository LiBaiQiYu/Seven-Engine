import {
  DEBUG_LINE_FLOATS,
  type DebugLinesBatch,
  RIBBON_VERTEX_FLOATS,
  type RibbonBatch,
} from '@ure/renderer-core';
import { AIRFLOW, type Vec3Tuple } from './data';
import { D, H, W, sampleAirflowPath } from './geo';

const SPACING = 54;
const STREAK_MIN = 28;
const STREAK_MAX = 44;
const SEGMENTS_PER_STREAK = 8;
const GHOST_STRANDS = 5; // center + symmetric perpendicular offsets for crisp flow width through metal
const CHEVRON_SEGMENTS = 2;
const GHOST_LINES_PER_STREAK = SEGMENTS_PER_STREAK * GHOST_STRANDS + CHEVRON_SEGMENTS;

interface SampledPath {
  readonly table: readonly Vec3Tuple[];
  readonly length: number;
  readonly weight: number;
  readonly count: number;
  readonly base: number;
}

function samplePointAndTangent(
  table: readonly Vec3Tuple[],
  u: number,
  outP: [number, number, number],
  outT: [number, number, number],
): void {
  const maxIdx = table.length - 1;
  const f = Math.min(0.9999, Math.max(0, u)) * maxIdx;
  const i = Math.floor(f);
  const t = f - i;
  const a = table[i] ?? [0, 0, 0];
  const b = table[Math.min(maxIdx, i + 1)] ?? a;
  outP[0] = a[0] + (b[0] - a[0]) * t + W * 0.5;
  outP[1] = a[1] + (b[1] - a[1]) * t - H * 0.5;
  outP[2] = a[2] + (b[2] - a[2]) * t - D * 0.5;
  const tx = b[0] - a[0];
  const ty = b[1] - a[1];
  const tz = b[2] - a[2];
  const len = Math.hypot(tx, ty, tz) || 1;
  outT[0] = tx / len;
  outT[1] = ty / len;
  outT[2] = tz / len;
}

/** Smooth 3-stop thermal gradient: intake cyan-blue -> warm mid -> exhaust amber-orange (linear HDR-safe). */
function evalThermalColor(u: number, out: [number, number, number]): void {
  const t = Math.min(1, Math.max(0, u));
  if (t < 0.5) {
    const k = t * 2;
    out[0] = 0.06 + (0.28 - 0.06) * k;
    out[1] = 0.56 + (0.86 - 0.56) * k;
    out[2] = 1.15 + (0.92 - 1.15) * k;
  } else {
    const k = (t - 0.5) * 2;
    out[0] = 0.28 + (1.28 - 0.28) * k;
    out[1] = 0.86 + (0.36 - 0.86) * k;
    out[2] = 0.92 + (0.06 - 0.92) * k;
  }
}

/**
 * Dual-channel airflow visualisation (illustrative schematic, not CFD):
 * - Sleek HDR camera-facing `RibbonBatch` streaks with tapered comet profile and saturated thermal gradient
 * - Curved multi-strand `DebugLinesBatch` (`depthTest: false`) with directional V-chevrons so flow
 *   paths and intake->exhaust direction remain crisp even inside occluded chassis walls.
 */
export class AirflowVisual {
  public visible = false;
  private readonly paths: SampledPath[] = [];
  private readonly phase: Float32Array;
  private readonly rate: Float32Array;
  private readonly span: Float32Array;
  private readonly ribbonVerts: Float32Array;
  private readonly guideVerts: Float32Array;
  private readonly dynamicGuideOffset: number;
  private travel = 0;

  private readonly tmpP0: [number, number, number] = [0, 0, 0];
  private readonly tmpP1: [number, number, number] = [0, 0, 0];
  private readonly tmpT0: [number, number, number] = [0, 0, 1];
  private readonly tmpT1: [number, number, number] = [0, 0, 1];
  private readonly tmpC0: [number, number, number] = [0, 0, 0];
  private readonly tmpC1: [number, number, number] = [0, 0, 0];
  private readonly tmpSide: [number, number, number] = [1, 0, 0];

  public constructor() {
    let total = 0;
    let guideSegments = 0;
    for (const def of AIRFLOW) {
      const sampled = sampleAirflowPath(def, 160);
      const count = Math.max(3, Math.round(sampled.length / SPACING));
      this.paths.push({
        table: sampled.table,
        length: sampled.length,
        weight: def.weight,
        count,
        base: total,
      });
      total += count;
      guideSegments += sampled.table.length - 1;
    }

    let seed = 12345;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    this.phase = new Float32Array(total);
    this.rate = new Float32Array(total);
    this.span = new Float32Array(total);
    for (const p of this.paths) {
      const r = 0.88 + rnd() * 0.24;
      for (let k = 0; k < p.count; k++) {
        const i = p.base + k;
        this.phase[i] = (k + rnd() * 0.45) / p.count;
        this.rate[i] = r;
        this.span[i] = STREAK_MIN + rnd() * (STREAK_MAX - STREAK_MIN);
      }
    }

    this.ribbonVerts = new Float32Array(total * SEGMENTS_PER_STREAK * 6 * RIBBON_VERTEX_FLOATS);
    const dynamicLines = total * GHOST_LINES_PER_STREAK;
    this.dynamicGuideOffset = guideSegments * 2 * DEBUG_LINE_FLOATS;
    this.guideVerts = new Float32Array((guideSegments + dynamicLines) * 2 * DEBUG_LINE_FLOATS);

    // Subtle static thermal guide rails showing full intake->exhaust topology
    let gOff = 0;
    for (const p of this.paths) {
      const denom = Math.max(1, p.table.length - 1);
      for (let i = 0; i < denom; i++) {
        const a = p.table[i];
        const b = p.table[i + 1];
        if (!a || !b) continue;
        evalThermalColor(i / denom, this.tmpC0);
        evalThermalColor((i + 1) / denom, this.tmpC1);
        this.writeLine(
          gOff,
          a[0] + W * 0.5,
          a[1] - H * 0.5,
          a[2] - D * 0.5,
          b[0] + W * 0.5,
          b[1] - H * 0.5,
          b[2] - D * 0.5,
          Math.min(1, this.tmpC0[0] * 0.55),
          Math.min(1, this.tmpC0[1] * 0.55),
          Math.min(1, this.tmpC0[2] * 0.55),
          0.22,
          Math.min(1, this.tmpC1[0] * 0.55),
          Math.min(1, this.tmpC1[1] * 0.55),
          Math.min(1, this.tmpC1[2] * 0.55),
          0.22,
        );
        gOff += 2 * DEBUG_LINE_FLOATS;
      }
    }
    this.update(0, 0);
  }

  private writeLine(
    off: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ar: number,
    ag: number,
    ab: number,
    aa: number,
    br: number,
    bg: number,
    bb: number,
    ba: number,
  ): void {
    const v = this.guideVerts;
    v[off] = ax;
    v[off + 1] = ay;
    v[off + 2] = az;
    v[off + 3] = ar;
    v[off + 4] = ag;
    v[off + 5] = ab;
    v[off + 6] = aa;
    v[off + 7] = bx;
    v[off + 8] = by;
    v[off + 9] = bz;
    v[off + 10] = br;
    v[off + 11] = bg;
    v[off + 12] = bb;
    v[off + 13] = ba;
  }

  private writeRibbonVert(
    off: number,
    p: [number, number, number],
    t: [number, number, number],
    halfW: number,
    u: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): void {
    const v = this.ribbonVerts;
    v[off] = p[0];
    v[off + 1] = p[1];
    v[off + 2] = p[2];
    v[off + 3] = halfW;
    v[off + 4] = t[0];
    v[off + 5] = t[1];
    v[off + 6] = t[2];
    v[off + 7] = u;
    v[off + 8] = r;
    v[off + 9] = g;
    v[off + 10] = b;
    v[off + 11] = a;
  }

  private computeSide(t: [number, number, number], out: [number, number, number]): void {
    // Orthogonal basis perpendicular to flow tangent for parallel ghost strands & chevrons
    const refY = Math.abs(t[1]) < 0.85 ? 1 : 0;
    const refZ = refY === 1 ? 0 : 1;
    const sx = refY * t[2] - refZ * t[1];
    const sy = refZ * t[0];
    const sz = -refY * t[0];
    const len = Math.hypot(sx, sy, sz) || 1;
    out[0] = sx / len;
    out[1] = sy / len;
    out[2] = sz / len;
  }

  public update(dt: number, speed: number): void {
    this.travel += dt * (40 + 280 * speed);
    let rOff = 0;
    let gOff = this.dynamicGuideOffset;
    const lineStride = 2 * DEBUG_LINE_FLOATS;

    for (const p of this.paths) {
      for (let k = 0; k < p.count; k++) {
        const idx = p.base + k;
        const head =
          ((this.phase[idx] ?? 0) * p.length + this.travel * (this.rate[idx] ?? 1) * p.weight) %
          p.length;
        const span = this.span[idx] ?? 32;
        const tail = Math.max(0, head - span);
        const uHead = head / p.length;
        const uTail = tail / p.length;
        const segLen = Math.max(0, uHead - uTail);
        const visFade =
          Math.min(1, head / Math.max(12, span * 0.6)) * Math.min(1, (p.length - head) / 14 + 0.25);

        for (let s = 0; s < SEGMENTS_PER_STREAK; s++) {
          const t0 = s / SEGMENTS_PER_STREAK;
          const t1 = (s + 1) / SEGMENTS_PER_STREAK;
          const u0 = uTail + segLen * t0;
          const u1 = uTail + segLen * t1;
          samplePointAndTangent(p.table, u0, this.tmpP0, this.tmpT0);
          samplePointAndTangent(p.table, u1, this.tmpP1, this.tmpT1);
          evalThermalColor(u0, this.tmpC0);
          evalThermalColor(u1, this.tmpC1);

          // Sleek tapered comet width (max ~2.8mm half-width, zero chunky arrowheads)
          const w0 =
            (0.6 + 2.35 * Math.pow(t0, 0.7) * (1 - 0.35 * Math.pow(t0, 6))) * (0.75 + 0.25 * speed);
          const w1 =
            (0.6 + 2.35 * Math.pow(t1, 0.7) * (1 - 0.35 * Math.pow(t1, 6))) * (0.75 + 0.25 * speed);
          const a0 = Math.pow(t0, 1.15) * visFade * 0.96;
          const a1 = Math.pow(t1, 1.15) * visFade * 0.96;

          this.writeRibbonVert(
            rOff,
            this.tmpP0,
            this.tmpT0,
            -w0,
            t0,
            this.tmpC0[0],
            this.tmpC0[1],
            this.tmpC0[2],
            a0,
          );
          rOff += RIBBON_VERTEX_FLOATS;
          this.writeRibbonVert(
            rOff,
            this.tmpP0,
            this.tmpT0,
            w0,
            t0,
            this.tmpC0[0],
            this.tmpC0[1],
            this.tmpC0[2],
            a0,
          );
          rOff += RIBBON_VERTEX_FLOATS;
          this.writeRibbonVert(
            rOff,
            this.tmpP1,
            this.tmpT1,
            w1,
            t1,
            this.tmpC1[0],
            this.tmpC1[1],
            this.tmpC1[2],
            a1,
          );
          rOff += RIBBON_VERTEX_FLOATS;

          this.writeRibbonVert(
            rOff,
            this.tmpP0,
            this.tmpT0,
            -w0,
            t0,
            this.tmpC0[0],
            this.tmpC0[1],
            this.tmpC0[2],
            a0,
          );
          rOff += RIBBON_VERTEX_FLOATS;
          this.writeRibbonVert(
            rOff,
            this.tmpP1,
            this.tmpT1,
            w1,
            t1,
            this.tmpC1[0],
            this.tmpC1[1],
            this.tmpC1[2],
            a1,
          );
          rOff += RIBBON_VERTEX_FLOATS;
          this.writeRibbonVert(
            rOff,
            this.tmpP1,
            this.tmpT1,
            -w1,
            t1,
            this.tmpC1[0],
            this.tmpC1[1],
            this.tmpC1[2],
            a1,
          );
          rOff += RIBBON_VERTEX_FLOATS;

          // Curved multi-strand ghost streaks inside occluded chassis walls
          this.computeSide(this.tmpT0, this.tmpSide);
          const c0r = Math.min(1, this.tmpC0[0]);
          const c0g = Math.min(1, this.tmpC0[1]);
          const c0b = Math.min(1, this.tmpC0[2]);
          const c1r = Math.min(1, this.tmpC1[0]);
          const c1g = Math.min(1, this.tmpC1[1]);
          const c1b = Math.min(1, this.tmpC1[2]);
          const ga0 = a0 * 0.92;
          const ga1 = a1 * 0.92;
          for (let st = -2; st <= 2; st++) {
            const offAmt = st * 0.55;
            const ox = this.tmpSide[0] * offAmt;
            const oy = this.tmpSide[1] * offAmt;
            const oz = this.tmpSide[2] * offAmt;
            const alphaMul = st === 0 ? 1.0 : Math.abs(st) === 1 ? 0.65 : 0.32;
            this.writeLine(
              gOff,
              this.tmpP0[0] + ox,
              this.tmpP0[1] + oy,
              this.tmpP0[2] + oz,
              this.tmpP1[0] + ox,
              this.tmpP1[1] + oy,
              this.tmpP1[2] + oz,
              c0r,
              c0g,
              c0b,
              ga0 * alphaMul,
              c1r,
              c1g,
              c1b,
              ga1 * alphaMul,
            );
            gOff += lineStride;
          }
        }

        // Crisp V-chevron arrowhead at each streak nose for unambiguous flow direction
        samplePointAndTangent(p.table, uHead, this.tmpP1, this.tmpT1);
        evalThermalColor(uHead, this.tmpC1);
        this.computeSide(this.tmpT1, this.tmpSide);
        const wingBack = 7.5;
        const wingSpan = 4.2;
        const cr = Math.min(1, this.tmpC1[0] * 1.15);
        const cg = Math.min(1, this.tmpC1[1] * 1.15);
        const cb = Math.min(1, this.tmpC1[2] * 1.15);
        const ca = 0.96 * visFade;
        for (const sgn of [-1, 1] as const) {
          this.writeLine(
            gOff,
            this.tmpP1[0],
            this.tmpP1[1],
            this.tmpP1[2],
            this.tmpP1[0] - this.tmpT1[0] * wingBack + this.tmpSide[0] * wingSpan * sgn,
            this.tmpP1[1] - this.tmpT1[1] * wingBack + this.tmpSide[1] * wingSpan * sgn,
            this.tmpP1[2] - this.tmpT1[2] * wingBack + this.tmpSide[2] * wingSpan * sgn,
            cr,
            cg,
            cb,
            ca,
            cr,
            cg,
            cb,
            ca * 0.25,
          );
          gOff += lineStride;
        }
      }
    }
  }

  public getRibbonBatch(): RibbonBatch | null {
    if (!this.visible) return null;
    return {
      id: 'nuc13_airflow_ribbons',
      vertices: this.ribbonVerts,
      vertexCount: this.ribbonVerts.length / RIBBON_VERTEX_FLOATS,
      blendMode: 'additive',
      coreSharpness: 4.5,
      coreIntensity: 0.78,
      time: this.travel * 0.015,
      softFadeDistance: 0,
    };
  }

  public getGuideLines(): DebugLinesBatch | null {
    if (!this.visible) return null;
    return {
      vertices: this.guideVerts,
      vertexCount: this.guideVerts.length / DEBUG_LINE_FLOATS,
      depthTest: false,
    };
  }
}
