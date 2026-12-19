import { Matrix4 } from '@ure/math';
import type { Vec2Point } from './earcut';

/** Sutherland–Hodgman clip of a 2D polygon against a convex CCW clip polygon. */
export function clipPolygon2D(
  subject: readonly Vec2Point[],
  clipCcw: readonly Vec2Point[],
): Vec2Point[] {
  let output: Vec2Point[] = subject.map((p) => [p[0], p[1]]);
  const cn = clipCcw.length;
  if (cn < 3) return [];
  for (let i = 0; i < cn && output.length > 0; i++) {
    const a = clipCcw[i] ?? [0, 0];
    const b = clipCcw[(i + 1) % cn] ?? [0, 0];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const input = output;
    output = [];
    const cross = (p: Vec2Point) => ex * (p[1] - a[1]) - ey * (p[0] - a[0]);
    for (let j = 0; j < input.length; j++) {
      const curr = input[j] ?? [0, 0];
      const prev = input[(j + input.length - 1) % input.length] ?? [0, 0];
      const cCurr = cross(curr);
      const cPrev = cross(prev);
      const inCurr = cCurr >= -1e-9;
      const inPrev = cPrev >= -1e-9;
      if (inCurr) {
        if (!inPrev) {
          const t = cPrev / (cPrev - cCurr);
          output.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
        }
        output.push([curr[0], curr[1]]);
      } else if (inPrev) {
        const t = cPrev / (cPrev - cCurr);
        output.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
      }
    }
  }
  return output;
}

/** Sample a circular arc in 2D. */
export function arcPoints2D(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
  segments: number = 12,
): Vec2Point[] {
  const n = Math.max(2, Math.floor(segments));
  const out: Vec2Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = startAngle + ((endAngle - startAngle) * i) / n;
    out.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return out;
}

/** Sample a 2D quadratic Bezier curve. */
export function quadraticBezier2D(
  p0: Vec2Point,
  p1: Vec2Point,
  p2: Vec2Point,
  segments: number = 12,
): Vec2Point[] {
  const n = Math.max(1, Math.floor(segments));
  const out: Vec2Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
      u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    ]);
  }
  return out;
}

/** Sample a 2D cubic Bezier curve. */
export function cubicBezier2D(
  p0: Vec2Point,
  p1: Vec2Point,
  p2: Vec2Point,
  p3: Vec2Point,
  segments: number = 16,
): Vec2Point[] {
  const n = Math.max(1, Math.floor(segments));
  const out: Vec2Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const u2 = u * u;
    const t2 = t * t;
    out.push([
      u2 * u * p0[0] + 3 * u2 * t * p1[0] + 3 * u * t2 * p2[0] + t2 * t * p3[0],
      u2 * u * p0[1] + 3 * u2 * t * p1[1] + 3 * u * t2 * p2[1] + t2 * t * p3[1],
    ]);
  }
  return out;
}

/** Parse basic SVG path commands (`M/m/L/l/H/h/V/v/Q/q/C/c/Z/z`) into 2D polygon loops. */
export function svgPathToLoops2D(path: string, curveSegments: number = 10): Vec2Point[][] {
  const tokens = path.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const loops: Vec2Point[][] = [];
  let cur: Vec2Point[] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let cmd = '';
  let i = 0;
  const num = () => Number(tokens[i++] ?? 0);
  const hasNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i] ?? '');
  const flush = () => {
    if (cur.length >= 2) loops.push(cur);
    cur = [];
  };

  while (i < tokens.length) {
    const tok = tokens[i] ?? '';
    if (/^[a-zA-Z]$/.test(tok)) {
      cmd = tok;
      i++;
    }
    if (cmd === 'Z' || cmd === 'z') {
      x = startX;
      y = startY;
      flush();
      cmd = '';
    } else if ((cmd === 'M' || cmd === 'm') && hasNum()) {
      flush();
      const nx = num();
      const ny = num();
      x = cmd === 'm' ? x + nx : nx;
      y = cmd === 'm' ? y + ny : ny;
      startX = x;
      startY = y;
      cur.push([x, y]);
      cmd = cmd === 'm' ? 'l' : 'L';
    } else if ((cmd === 'L' || cmd === 'l') && hasNum()) {
      const nx = num();
      const ny = num();
      x = cmd === 'l' ? x + nx : nx;
      y = cmd === 'l' ? y + ny : ny;
      cur.push([x, y]);
    } else if ((cmd === 'H' || cmd === 'h') && hasNum()) {
      const nx = num();
      x = cmd === 'h' ? x + nx : nx;
      cur.push([x, y]);
    } else if ((cmd === 'V' || cmd === 'v') && hasNum()) {
      const ny = num();
      y = cmd === 'v' ? y + ny : ny;
      cur.push([x, y]);
    } else if ((cmd === 'Q' || cmd === 'q') && hasNum()) {
      const cx = num();
      const cy = num();
      const ex = num();
      const ey = num();
      const p1: Vec2Point = cmd === 'q' ? [x + cx, y + cy] : [cx, cy];
      const p2: Vec2Point = cmd === 'q' ? [x + ex, y + ey] : [ex, ey];
      const pts = quadraticBezier2D([x, y], p1, p2, curveSegments);
      for (let k = 1; k < pts.length; k++) {
        const pt = pts[k];
        if (pt) cur.push(pt);
      }
      x = p2[0];
      y = p2[1];
    } else if ((cmd === 'C' || cmd === 'c') && hasNum()) {
      const c1x = num();
      const c1y = num();
      const c2x = num();
      const c2y = num();
      const ex = num();
      const ey = num();
      const p1: Vec2Point = cmd === 'c' ? [x + c1x, y + c1y] : [c1x, c1y];
      const p2: Vec2Point = cmd === 'c' ? [x + c2x, y + c2y] : [c2x, c2y];
      const p3: Vec2Point = cmd === 'c' ? [x + ex, y + ey] : [ex, ey];
      const pts = cubicBezier2D([x, y], p1, p2, p3, curveSegments);
      for (let k = 1; k < pts.length; k++) {
        const pt = pts[k];
        if (pt) cur.push(pt);
      }
      x = p3[0];
      y = p3[1];
    } else {
      i++;
    }
  }
  flush();
  return loops;
}

/** Generate evenly spaced translation matrices along a line (e.g. heatsink fin stack). */
export function generateLinearStackMatrices(
  count: number,
  origin: readonly [number, number, number],
  step: readonly [number, number, number],
): Matrix4[] {
  const n = Math.max(0, Math.floor(count));
  const out: Matrix4[] = [];
  for (let i = 0; i < n; i++) {
    out.push(
      new Matrix4().makeTranslation(
        origin[0] + step[0] * i,
        origin[1] + step[1] * i,
        origin[2] + step[2] * i,
      ),
    );
  }
  return out;
}

/** Generate a 2D grid of translation matrices on the XZ plane centered on `origin`. */
export function generateGridMatrices(
  cols: number,
  rows: number,
  spacingX: number,
  spacingZ: number,
  origin: readonly [number, number, number] = [0, 0, 0],
): Matrix4[] {
  const c = Math.max(0, Math.floor(cols));
  const r = Math.max(0, Math.floor(rows));
  const out: Matrix4[] = [];
  const offX = (c - 1) * spacingX * 0.5;
  const offZ = (r - 1) * spacingZ * 0.5;
  for (let iz = 0; iz < r; iz++) {
    for (let ix = 0; ix < c; ix++) {
      out.push(
        new Matrix4().makeTranslation(
          origin[0] + ix * spacingX - offX,
          origin[1],
          origin[2] + iz * spacingZ - offZ,
        ),
      );
    }
  }
  return out;
}
