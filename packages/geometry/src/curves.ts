/**
 * Lightweight 3D curve sampling and arc-length parameterization utilities (ADR-0099).
 * Zero external dependencies and zero global mutable state.
 */

export type Vec3Point = readonly [number, number, number];

export interface ArcLengthSamples {
  readonly points: Vec3Point[];
  readonly length: number;
}

const ZERO_V3: Vec3Point = [0, 0, 0];

/** Round interior corners of a 3D polyline using quadratic Bézier fillets clamped to half segment length. */
export function sampleFilletPolyline(
  pts: readonly Vec3Point[],
  radius: number,
  arcSteps: number = 6,
): Vec3Point[] {
  if (pts.length <= 2) return [...pts];
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last) return [];
  const steps = Math.max(1, Math.round(arcSteps));
  const out: Vec3Point[] = [first];

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1] ?? ZERO_V3;
    const cur = pts[i] ?? ZERO_V3;
    const next = pts[i + 1] ?? ZERO_V3;

    let d1x = cur[0] - prev[0];
    let d1y = cur[1] - prev[1];
    let d1z = cur[2] - prev[2];
    let d2x = next[0] - cur[0];
    let d2y = next[1] - cur[1];
    let d2z = next[2] - cur[2];
    const l1 = Math.hypot(d1x, d1y, d1z);
    const l2 = Math.hypot(d2x, d2y, d2z);
    const rr = Math.min(Math.max(0, radius), l1 * 0.5, l2 * 0.5);
    if (l1 > 1e-6) {
      d1x /= l1;
      d1y /= l1;
      d1z /= l1;
    }
    if (l2 > 1e-6) {
      d2x /= l2;
      d2y /= l2;
      d2z /= l2;
    }
    const ax = cur[0] - d1x * rr;
    const ay = cur[1] - d1y * rr;
    const az = cur[2] - d1z * rr;
    const bx = cur[0] + d2x * rr;
    const by = cur[1] + d2y * rr;
    const bz = cur[2] + d2z * rr;

    out.push([ax, ay, az]);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const omt = 1 - t;
      out.push([
        omt * omt * ax + 2 * omt * t * cur[0] + t * t * bx,
        omt * omt * ay + 2 * omt * t * cur[1] + t * t * by,
        omt * omt * az + 2 * omt * t * cur[2] + t * t * bz,
      ]);
    }
    out.push([bx, by, bz]);
  }
  out.push(last);
  return out;
}

/** Sample a 3D quadratic Bézier curve `(p0, p1, p2)` into `segments + 1` points. */
export function sampleQuadraticBezier3(
  p0: Vec3Point,
  p1: Vec3Point,
  p2: Vec3Point,
  segments: number = 16,
): Vec3Point[] {
  const n = Math.max(1, Math.round(segments));
  const out: Vec3Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const omt = 1 - t;
    out.push([
      omt * omt * p0[0] + 2 * omt * t * p1[0] + t * t * p2[0],
      omt * omt * p0[1] + 2 * omt * t * p1[1] + t * t * p2[1],
      omt * omt * p0[2] + 2 * omt * t * p1[2] + t * t * p2[2],
    ]);
  }
  return out;
}

/** Sample a centripetal/uniform Catmull-Rom 3D spline passing through all control points. */
export function sampleCatmullRom3(
  pts: readonly Vec3Point[],
  samplesPerSegment: number = 8,
  closed: boolean = false,
): Vec3Point[] {
  const count = pts.length;
  if (count < 2) return [...pts];
  const steps = Math.max(1, Math.round(samplesPerSegment));
  const segCount = closed ? count : count - 1;
  const get = (idx: number): Vec3Point => {
    if (closed) return pts[((idx % count) + count) % count] ?? ZERO_V3;
    return pts[Math.max(0, Math.min(count - 1, idx))] ?? ZERO_V3;
  };
  const out: Vec3Point[] = [];
  for (let s = 0; s < segCount; s++) {
    const p0 = get(s - 1);
    const p1 = get(s);
    const p2 = get(s + 1);
    const p3 = get(s + 2);
    const end = s === segCount - 1 ? steps : steps - 1;
    for (let i = 0; i <= end; i++) {
      const t = i / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const interp = (c0: number, c1: number, c2: number, c3: number): number =>
        0.5 *
        (2 * c1 +
          (-c0 + c2) * t +
          (2 * c0 - 5 * c1 + 4 * c2 - c3) * t2 +
          (-c0 + 3 * c1 - 3 * c2 + c3) * t3);
      out.push([
        interp(p0[0], p1[0], p2[0], p3[0]),
        interp(p0[1], p1[1], p2[1], p3[1]),
        interp(p0[2], p1[2], p2[2], p3[2]),
      ]);
    }
  }
  return out;
}

/** Resample any 3D polyline uniformly by cumulative arc length into `samples + 1` points. */
export function resamplePolylineUniform(
  pts: readonly Vec3Point[],
  samples: number,
): ArcLengthSamples {
  if (pts.length === 0) return { points: [], length: 0 };
  if (pts.length === 1) {
    const only = pts[0] ?? ZERO_V3;
    return { points: [only], length: 0 };
  }
  const n = Math.max(1, Math.round(samples));
  const arc: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] ?? ZERO_V3;
    const b = pts[i] ?? ZERO_V3;
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    arc.push(total);
  }
  const points: Vec3Point[] = [];
  let seg = 0;
  for (let i = 0; i <= n; i++) {
    const d = (i / n) * total;
    while (seg < arc.length - 2 && (arc[seg + 1] ?? 0) < d) seg++;
    const a = pts[seg] ?? ZERO_V3;
    const b = pts[seg + 1] ?? a;
    const a0 = arc[seg] ?? 0;
    const span = (arc[seg + 1] ?? a0) - a0;
    const t = span > 1e-6 ? Math.min(1, Math.max(0, (d - a0) / span)) : 0;
    points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }
  return { points, length: total };
}
