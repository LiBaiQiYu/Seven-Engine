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
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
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
