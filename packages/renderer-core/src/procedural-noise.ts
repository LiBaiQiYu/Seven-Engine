/**
 * Strictly periodic 2D hash, value noise, FBM, and Voronoi cellular helpers (`[0, 1]` UV repeat)
 * shared by built-in procedural PBR material & terrain atlas generators (ADR-0025).
 */

export const PROC_TWO_PI = Math.PI * 2;

export interface ProceduralSurfaceSample {
  r: number;
  g: number;
  b: number;
  metallic: number;
  roughness: number;
  height: number;
}

export function hash2Periodic(
  ix: number,
  iy: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const x = ((ix % periodX) + periodX) % periodX;
  const y = ((iy % periodY) + periodY) % periodY;
  const s = Math.round(seed * 1000) | 0;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise strictly periodic over `[0, periodX) × [0, periodY)`. */
export function valueNoisePeriodic(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const gx = (((u % 1) + 1) % 1) * periodX;
  const gy = (((v % 1) + 1) % 1) * periodY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2Periodic(ix, iy, periodX, periodY, seed);
  const b = hash2Periodic(ix + 1, iy, periodX, periodY, seed);
  const c = hash2Periodic(ix, iy + 1, periodX, periodY, seed);
  const d = hash2Periodic(ix + 1, iy + 1, periodX, periodY, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

/** 3-octave seamless periodic FBM returning `[0, 1]`. */
export function fbmPeriodic(u: number, v: number, baseFreq: number, seed: number): number {
  const f1 = valueNoisePeriodic(u, v, baseFreq, baseFreq, seed);
  const f2 = valueNoisePeriodic(u, v, baseFreq * 2, baseFreq * 2, seed + 13.7);
  const f3 = valueNoisePeriodic(u, v, baseFreq * 4, baseFreq * 4, seed + 29.3);
  return f1 * 0.56 + f2 * 0.3 + f3 * 0.14;
}

/** Seamless Voronoi pebble/cell distance returning `{ d1, d2, id }` over `cells × cells` grid. */
export function voronoiPeriodic(
  u: number,
  v: number,
  cells: number,
  seed: number,
): { readonly d1: number; readonly d2: number; readonly id: number } {
  const gx = (((u % 1) + 1) % 1) * cells;
  const gy = (((v % 1) + 1) % 1) * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  let d1 = 9;
  let d2 = 9;
  let bestId = 0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const rx = hash2Periodic(cx, cy, cells, cells, seed);
      const ry = hash2Periodic(cx, cy, cells, cells, seed + 41.1);
      const dx = cx + 0.15 + rx * 0.7 - gx;
      const dy = cy + 0.15 + ry * 0.7 - gy;
      const d = Math.hypot(dx, dy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestId = hash2Periodic(cx, cy, cells, cells, seed + 97.3);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { d1, d2, id: bestId };
}

/** 3-octave strictly periodic ridged multifractal noise returning `[0, 1]` (sharp cracks/strata). */
export function ridgedFbmPeriodic(u: number, v: number, baseFreq: number, seed: number): number {
  const r1 = 1 - Math.abs(valueNoisePeriodic(u, v, baseFreq, baseFreq, seed) * 2 - 1);
  const r2 =
    1 - Math.abs(valueNoisePeriodic(u, v, baseFreq * 2, baseFreq * 2, seed + 17.3) * 2 - 1);
  const r3 =
    1 - Math.abs(valueNoisePeriodic(u, v, baseFreq * 4, baseFreq * 4, seed + 37.9) * 2 - 1);
  return r1 * r1 * 0.56 + r2 * r2 * 0.3 + r3 * r3 * 0.14;
}

/**
 * Seamless Voronoi returning true Euclidean distance (`edge`) to the nearest cell bisector,
 * producing uniform-width polygonal stone joints instead of pinched `d2 - d1` corners.
 */
export function voronoiCellPeriodic(
  u: number,
  v: number,
  cells: number,
  jitter: number,
  seed: number,
): {
  readonly d1: number;
  readonly d2: number;
  readonly edge: number;
  readonly id: number;
  readonly id2: number;
} {
  const gx = (((u % 1) + 1) % 1) * cells;
  const gy = (((v % 1) + 1) % 1) * cells;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const j = Math.max(0, Math.min(0.95, jitter));
  const halfOffset = (1 - j) * 0.5;

  let d1 = 9;
  let d2 = 9;
  let bx1 = 0;
  let by1 = 0;
  let cx1 = 0;
  let cy1 = 0;
  let id1 = 0;
  let id2 = 0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const rx = hash2Periodic(cx, cy, cells, cells, seed);
      const ry = hash2Periodic(cx, cy, cells, cells, seed + 41.1);
      const vx = cx + halfOffset + rx * j - gx;
      const vy = cy + halfOffset + ry * j - gy;
      const d = Math.hypot(vx, vy);
      if (d < d1) {
        d2 = d1;
        id2 = id1;
        d1 = d;
        bx1 = vx;
        by1 = vy;
        cx1 = cx;
        cy1 = cy;
        id1 = hash2Periodic(cx, cy, cells, cells, seed + 97.3);
      } else if (d < d2) {
        d2 = d;
        id2 = hash2Periodic(cx, cy, cells, cells, seed + 97.3);
      }
    }
  }

  let edge = 9;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oy === 0) continue;
      const cx = cx1 + ox;
      const cy = cy1 + oy;
      const rx = hash2Periodic(cx, cy, cells, cells, seed);
      const ry = hash2Periodic(cx, cy, cells, cells, seed + 41.1);
      const vx = cx + halfOffset + rx * j - gx;
      const vy = cy + halfOffset + ry * j - gy;
      const dx = vx - bx1;
      const dy = vy - by1;
      const len = Math.hypot(dx, dy);
      if (len > 1e-5) {
        const dist = (0.5 * (bx1 + vx) * dx + 0.5 * (by1 + vy) * dy) / len;
        if (dist < edge) edge = dist;
      }
    }
  }

  return { d1, d2, edge: Math.max(0, edge), id: id1, id2 };
}
