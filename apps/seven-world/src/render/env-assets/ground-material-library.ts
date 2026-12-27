import { clamp, smoothstep } from '@ure/math';
import {
  evaluateProceduralMaterialSample,
  type ProceduralSurfaceSample,
  type TextureDesc,
} from '@ure/renderer-core';
import type { TerrainLayerQuad } from '@ure/renderer-core';

/**
 * P0 Refactored Dual-Biome Ground Material Library.
 *
 * Pure deterministic, strictly periodic `[0, 1]^2` procedural PBR samplers using fast integer-hash
 * noise (`Math.imul`, zero `Math.sin` in pixel loops) designed to match weathered ancient sanctuary
 * masonry, mossy highland turf, damp gravel loam, and fractured Dire basalt flagstones.
 */

export interface GroundSurfaceSample {
  r: number;
  g: number;
  b: number;
  roughness: number;
  height: number;
}

export interface RefactoredDualBiomeGroundAtlas {
  readonly tileSize: number;
  readonly biomeALayers: TerrainLayerQuad;
  readonly biomeBLayers: TerrainLayerQuad;
  readonly albedoAtlas: TextureDesc;
  readonly normalHeightAtlas: TextureDesc;
}

const COURSE_HEIGHTS: readonly number[] = [0.27, 0.22, 0.28, 0.23];
const COURSE_COLS: readonly number[] = [4, 3, 4, 3];
const COURSE_PHASES: readonly number[] = [0.0, 0.41, 0.72, 0.21];

interface CourseLayout {
  readonly starts: readonly number[];
  readonly widths: readonly number[];
  readonly phase: number;
  readonly y0: number;
  readonly y1: number;
  readonly height: number;
}

function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  let n = Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function wrap01(t: number): number {
  return ((t % 1) + 1) % 1;
}

function valueNoisePeriodic(u: number, v: number, fx: number, fy: number, seed: number): number {
  const x = u * fx;
  const y = v * fy;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fxf = x - ix;
  const fyf = y - iy;
  const ux = fxf * fxf * (3 - 2 * fxf);
  const uy = fyf * fyf * (3 - 2 * fyf);
  const a = hash2Periodic(ix, iy, fx, fy, seed);
  const b = hash2Periodic(ix + 1, iy, fx, fy, seed);
  const c = hash2Periodic(ix, iy + 1, fx, fy, seed);
  const d = hash2Periodic(ix + 1, iy + 1, fx, fy, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbmPeriodic(u: number, v: number, fx: number, fy: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let rx = fx;
  let ry = fy;
  for (let i = 0; i < 4; i++) {
    sum += valueNoisePeriodic(u, v, rx, ry, seed + i * 31) * amp;
    rx *= 2;
    ry *= 2;
    amp *= 0.5;
  }
  return sum;
}

function ridgedFbmPeriodic(u: number, v: number, fx: number, fy: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let rx = fx;
  let ry = fy;
  for (let i = 0; i < 3; i++) {
    const n = valueNoisePeriodic(u, v, rx, ry, seed + i * 37);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    rx *= 2;
    ry *= 2;
    amp *= 0.5;
  }
  return clamp(sum / 0.875, 0, 1);
}

function voronoiPeriodic(
  u: number,
  v: number,
  cellsX: number,
  cellsY: number,
  seed: number,
): { d1: number; edge: number; id: number } {
  const gx = u * cellsX;
  const gy = v * cellsY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  let d1 = 99;
  let d2 = 99;
  let id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const jx = 0.14 + hash2Periodic(cx, cy, cellsX, cellsY, seed) * 0.72;
      const jy = 0.14 + hash2Periodic(cx, cy, cellsX, cellsY, seed + 17) * 0.72;
      const dx = ox + jx - fx;
      const dy = oy + jy - fy;
      const dist = dx * dx + dy * dy;
      if (dist < d1) {
        d2 = d1;
        d1 = dist;
        id = hash2Periodic(cx, cy, cellsX, cellsY, seed + 43);
      } else if (dist < d2) {
        d2 = dist;
      }
    }
  }
  const sd1 = Math.sqrt(d1);
  return { d1: sd1, edge: Math.sqrt(d2) - sd1, id };
}

function buildCourses(seed: number): CourseLayout[] {
  const courses: CourseLayout[] = [];
  let yCursor = 0;
  for (let r = 0; r < COURSE_HEIGHTS.length; r++) {
    const h = COURSE_HEIGHTS[r] ?? 0.16;
    const cols = COURSE_COLS[r] ?? 5;
    const phase = wrap01((COURSE_PHASES[r] ?? 0) + hash2Periodic(r, 1, 8, 8, seed) * 0.14);
    const rawWidths: number[] = [];
    let sum = 0;
    for (let c = 0; c < cols; c++) {
      const jitter = (hash2Periodic(c, r, cols, COURSE_HEIGHTS.length, seed + 19) - 0.5) * 0.56;
      const w = Math.max(0.52, 1 + jitter);
      rawWidths.push(w);
      sum += w;
    }
    const starts: number[] = [];
    const widths: number[] = [];
    let acc = 0;
    for (let c = 0; c < cols; c++) {
      const w = (rawWidths[c] ?? 1) / sum;
      starts.push(acc);
      widths.push(w);
      acc += w;
    }
    courses.push({ starts, widths, phase, y0: yCursor, y1: yCursor + h, height: h });
    yCursor += h;
  }
  return courses;
}

const RADIANT_COURSES = buildCourses(1009);
const DIRE_COURSES = buildCourses(2029);

interface AshlarCell {
  readonly row: number;
  readonly col: number;
  readonly subId: number;
  readonly lu: number;
  readonly lv: number;
  readonly widthUV: number;
  readonly heightUV: number;
  readonly rawEdge: number;
  readonly idA: number;
  readonly idB: number;
}

function roundedBoxInteriorDist(dxMin: number, dyMin: number, cornerR: number): number {
  if (dxMin < cornerR && dyMin < cornerR) {
    return cornerR - Math.hypot(cornerR - dxMin, cornerR - dyMin);
  }
  return Math.min(dxMin, dyMin);
}

function evalIrregularAshlarCell(
  wu: number,
  wv: number,
  courses: readonly CourseLayout[],
  seed: number,
): AshlarCell {
  let row = courses.length - 1;
  for (let r = 0; r < courses.length; r++) {
    const c = courses[r];
    if (c && wv >= c.y0 && wv < c.y1) {
      row = r;
      break;
    }
  }
  const course = courses[row] ?? courses[0];
  const y0 = course?.y0 ?? 0;
  let heightUV = course?.height ?? 0.16;
  let lv = clamp((wv - y0) / Math.max(1e-4, heightUV), 0, 1);

  const starts = course?.starts ?? [0];
  const widths = course?.widths ?? [1];
  const su = wrap01(wu + (course?.phase ?? 0));
  let col = starts.length - 1;
  for (let c = 0; c < starts.length; c++) {
    const s0 = starts[c] ?? 0;
    const w = widths[c] ?? 1;
    if (su >= s0 && su < s0 + w) {
      col = c;
      break;
    }
  }
  const s0 = starts[col] ?? 0;
  let widthUV = widths[col] ?? 0.2;
  let lu = clamp((su - s0) / Math.max(1e-4, widthUV), 0, 1);
  let subId = 0;

  // Deterministically sub-split ~54% of wider stones for authentic irregular masonry.
  const splitRoll = hash2Periodic(col + 3, row + 5, 16, 16, seed + 59);
  if (widthUV > 0.2 && splitRoll > 0.46) {
    const splitPos = 0.36 + hash2Periodic(col, row + 2, 16, 16, seed + 71) * 0.28;
    const verticalSplit = hash2Periodic(col + 7, row, 16, 16, seed + 83) > 0.28;
    if (verticalSplit) {
      if (lu < splitPos) {
        lu = lu / splitPos;
        widthUV = widthUV * splitPos;
        subId = 1;
      } else {
        lu = (lu - splitPos) / (1 - splitPos);
        widthUV = widthUV * (1 - splitPos);
        subId = 2;
      }
    } else if (heightUV > 0.15) {
      const hSplit = 0.44 + hash2Periodic(col + 1, row + 9, 16, 16, seed + 97) * 0.14;
      if (lv < hSplit) {
        lv = lv / hSplit;
        heightUV = heightUV * hSplit;
        subId = 3;
      } else {
        lv = (lv - hSplit) / (1 - hSplit);
        heightUV = heightUV * (1 - hSplit);
        subId = 4;
      }
    }
  }

  const dxMin = Math.min(lu, 1 - lu) * widthUV;
  const dyMin = Math.min(lv, 1 - lv) * heightUV;
  const cornerR = Math.min(0.015, Math.min(widthUV, heightUV) * 0.22);
  const rawEdge = roundedBoxInteriorDist(dxMin, dyMin, cornerR);

  const idA = hash2Periodic(col * 3 + subId, row, 32, 12, seed + 113);
  const idB = hash2Periodic(col * 5 + 7, row * 2 + subId, 32, 16, seed + 137);
  return { row, col, subId, lu, lv, widthUV, heightUV, rawEdge, idA, idB };
}

/** Radiant Layer 2: weathered multi-size ancient limestone flagstones with dark mortar & selective moss. */
export function sampleAncientAshlarFlagstone(u: number, v: number, out: GroundSurfaceSample): void {
  const warpX =
    (fbmPeriodic(u, v, 3, 3, 11) - 0.5) * 0.048 + (fbmPeriodic(u, v, 8, 8, 23) - 0.5) * 0.016;
  const warpY =
    (fbmPeriodic(u + 0.31, v - 0.17, 3, 3, 37) - 0.5) * 0.048 +
    (fbmPeriodic(u + 0.13, v + 0.41, 8, 8, 49) - 0.5) * 0.016;
  const wu = wrap01(u + warpX);
  const wv = wrap01(v + warpY);
  const cell = evalIrregularAshlarCell(wu, wv, RADIANT_COURSES, 1009);

  const chip = valueNoisePeriodic(u, v, 20, 20, 29);
  const edgeChipNoise = fbmPeriodic(u + 0.17, v - 0.29, 14, 14, 317);
  const cornerDist = Math.hypot(
    Math.min(cell.lu, 1 - cell.lu) * cell.widthUV,
    Math.min(cell.lv, 1 - cell.lv) * cell.heightUV,
  );
  const chippedCorner =
    cell.idA > 0.55
      ? (1 - smoothstep(0.012, 0.042, cornerDist)) * smoothstep(0.52, 0.82, edgeChipNoise)
      : 0;
  const jointHalfW = Math.max(0.0024, 0.0044 + (chip - 0.5) * 0.0024 + chippedCorner * 0.0052);
  const bevelW = 0.022;
  const stoneMask = smoothstep(jointHalfW - 0.0016, jointHalfW + 0.0036, cell.rawEdge);
  const bevel = smoothstep(jointHalfW, jointHalfW + bevelW, cell.rawEdge);
  const bevelCrest =
    bevel * (1 - smoothstep(jointHalfW + bevelW * 0.72, jointHalfW + bevelW * 1.9, cell.rawEdge));

  // Calibrated weathered warm-grey / sandstone-beige limestone hues (desaturated natural PBR range).
  let baseR = 126;
  let baseG = 122;
  let baseB = 111;
  if (cell.idA < 0.24) {
    // Cool warm-slate (#6c6b64)
    baseR = 108;
    baseG = 107;
    baseB = 100;
  } else if (cell.idA < 0.55) {
    // Neutral warm limestone (#7e7a6f)
    baseR = 126;
    baseG = 122;
    baseB = 111;
  } else if (cell.idA < 0.82) {
    // Warm sandstone-beige (#8e8676)
    baseR = 142;
    baseG = 134;
    baseB = 118;
  } else {
    // Damp darker slab (#606159)
    baseR = 96;
    baseG = 97;
    baseB = 89;
  }

  const macroTone = fbmPeriodic(u, v, 5, 5, 163);
  const grain = fbmPeriodic(u, v, 14, 14, 191);
  const pit = valueNoisePeriodic(u, v, 48, 48, 223);
  const dampMask = smoothstep(0.58, 0.84, fbmPeriodic(u - 0.21, v + 0.13, 3, 3, 353));
  const slabShift = (cell.idB - 0.5) * 26;
  const stoneToneVar =
    slabShift + (macroTone - 0.5) * 20 + (grain - 0.5) * 14 + (pit - 0.5) * 9 - dampMask * 10;

  // Soft hairline fracture cracks on ~40% of flagstones
  let hairline = 0;
  if (cell.idB > 0.6) {
    const cu = wrap01(u + cell.idA * 0.37);
    const cv = wrap01(v - cell.idB * 0.29);
    const ridge = ridgedFbmPeriodic(cu, cv, 7, 7, 251);
    hairline = smoothstep(0.84, 0.94, ridge) * bevel * 0.8;
  }

  // Pale lichen speckles on ~25% of stones
  const lichenNoise = valueNoisePeriodic(u + 0.21, v + 0.09, 32, 32, 277);
  const lichen =
    cell.idA > 0.35 && cell.idA < 0.62 ? smoothstep(0.76, 0.88, lichenNoise) * bevel * 0.42 : 0;

  let sr = baseR + stoneToneVar + bevelCrest * 8;
  let sg = baseG + stoneToneVar * 0.96 + bevelCrest * 8;
  let sb = baseB + stoneToneVar * 0.9 + bevelCrest * 7;
  sr += (148 - sr) * lichen;
  sg += (150 - sg) * lichen;
  sb += (138 - sb) * lichen;
  sr *= 1 - hairline * 0.3;
  sg *= 1 - hairline * 0.3;
  sb *= 1 - hairline * 0.28;

  // Warm dusty earthy mortar base + muted olive moss in ~55% of damp seams/corners
  const mossPatch = smoothstep(0.42, 0.72, fbmPeriodic(u + 0.19, v - 0.23, 3, 3, 79));
  const cornerBias = clamp(1 - Math.min(cell.widthUV, cell.heightUV) * 2.8, 0, 1);
  const jointMoss = clamp(mossPatch * (0.72 + cornerBias * 0.28), 0, 1);
  const edgeCreep =
    mossPatch * (1 - bevel) * smoothstep(0.38, 0.82, fbmPeriodic(u - 0.11, v + 0.33, 9, 9, 307));

  const mortarNoise = valueNoisePeriodic(u, v, 36, 36, 331);
  let mr = 76 + (mortarNoise - 0.5) * 14;
  let mg = 78 + (mortarNoise - 0.5) * 14;
  let mb = 64 + (mortarNoise - 0.5) * 12;
  mr += (72 - mr) * jointMoss;
  mg += (86 - mg) * jointMoss;
  mb += (46 - mb) * jointMoss;

  let r = mr + (sr - mr) * stoneMask;
  let g = mg + (sg - mg) * stoneMask;
  let b = mb + (sb - mb) * stoneMask;
  r += (72 - r) * edgeCreep * 0.48;
  g += (86 - g) * edgeCreep * 0.48;
  b += (46 - b) * edgeCreep * 0.48;

  // Per-slab subtle planar tilt keeps large surfaces alive under directional sun shadows
  const tiltX = (cell.idA - 0.5) * 2;
  const tiltY = (cell.idB - 0.5) * 2;
  const tilt = ((cell.lu - 0.5) * tiltX + (cell.lv - 0.5) * tiltY) * 0.035;
  const stoneFaceH = clamp(
    0.79 +
      (cell.idA - 0.5) * 0.12 +
      tilt +
      (grain - 0.5) * 0.05 +
      (pit - 0.5) * 0.03 -
      hairline * 0.14,
    0.7,
    0.94,
  );
  const mortarH = 0.36 + mortarNoise * 0.06 + jointMoss * 0.04;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  const stoneRough = clamp(
    0.76 - dampMask * 0.16 + (grain - 0.5) * 0.1 + hairline * 0.1 + lichen * 0.08,
    0.58,
    0.84,
  );
  const mortarRough = 0.92 + mortarNoise * 0.03;
  out.roughness = clamp(
    mortarRough + (stoneRough - mortarRough) * stoneMask + edgeCreep * 0.08,
    0.58,
    0.96,
  );
  out.height = clamp(mortarH + (stoneFaceH - mortarH) * bevel - chippedCorner * 0.06, 0.34, 0.94);
}

/** Radiant Layer 0: desaturated mossy highland olive-green turf (`height 0.56..0.84` overlaps stone edges). */
export function sampleMossyHighlandTurf(u: number, v: number, out: GroundSurfaceSample): void {
  const macro = fbmPeriodic(u, v, 3, 3, 401);
  const patch = fbmPeriodic(u + 0.27, v - 0.19, 6, 6, 431);
  const warpX = (fbmPeriodic(u, v, 4, 4, 461) - 0.5) * 0.08;
  const warpY = (fbmPeriodic(u + 0.17, v + 0.37, 4, 4, 487) - 0.5) * 0.08;
  const sweepA = valueNoisePeriodic(wrap01(u + warpX), wrap01(v + warpY * 0.5), 18, 8, 509);
  const sweepB = valueNoisePeriodic(wrap01(u - warpX * 0.5), wrap01(v + warpY), 9, 20, 541);
  const blade = sweepA * 0.56 + sweepB * 0.44;
  const lit = smoothstep(0.35, 0.86, blade * 0.62 + macro * 0.38);

  // Subtle earthy loam pockets break up olive grass sweeps
  const loamMask = smoothstep(0.68, 0.88, patch) * 0.42;

  let r = 54 + (78 - 54) * macro + (102 - 78) * lit * 0.72;
  let g = 68 + (94 - 68) * macro + (114 - 94) * lit * 0.72;
  let b = 36 + (48 - 36) * macro + (58 - 48) * lit * 0.66;

  r += (67 - r) * loamMask;
  g += (62 - g) * loamMask;
  b += (44 - b) * loamMask;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.roughness = clamp(0.93 - lit * 0.08 + loamMask * 0.03, 0.84, 0.95);
  out.height = clamp(0.58 + macro * 0.14 + blade * 0.12 - loamMask * 0.06, 0.56, 0.84);
}

/** Radiant Layer 1: damp mountain loam & angular limestone grit (`height 0.52..0.78`). */
export function sampleWeatheredEarthGravel(u: number, v: number, out: GroundSurfaceSample): void {
  const loam = fbmPeriodic(u, v, 4, 4, 601);
  const grain = valueNoisePeriodic(u, v, 24, 24, 631);
  const pebbles = voronoiPeriodic(u, v, 10, 10, 659);
  const pebbleMask = pebbles.id > 0.58 ? 1 - smoothstep(0.11, 0.22, pebbles.d1) : 0;
  const mossSpot = smoothstep(0.72, 0.9, fbmPeriodic(u - 0.19, v + 0.29, 5, 5, 691)) * 0.32;

  let r = 86 + (114 - 86) * loam + (grain - 0.5) * 14;
  let g = 80 + (105 - 80) * loam + (grain - 0.5) * 12;
  let b = 65 + (86 - 65) * loam + (grain - 0.5) * 10;

  // Embedded angular limestone grit
  r += (132 - r) * pebbleMask * 0.72;
  g += (127 - g) * pebbleMask * 0.72;
  b += (114 - b) * pebbleMask * 0.72;

  r += (74 - r) * mossSpot;
  g += (90 - g) * mossSpot;
  b += (48 - b) * mossSpot;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.roughness = clamp(0.92 - pebbleMask * 0.1 + (grain - 0.5) * 0.04, 0.8, 0.95);
  out.height = clamp(0.54 + loam * 0.13 + grain * 0.05 + pebbleMask * 0.1, 0.52, 0.78);
}

/** Dire Layer 2: weathered irregular dark basalt flagstones with muted charcoal mortar & ash dust. */
export function sampleWeatheredBasaltFlagstone(
  u: number,
  v: number,
  out: GroundSurfaceSample,
): void {
  const warpX =
    (fbmPeriodic(u, v, 3, 3, 701) - 0.5) * 0.048 + (fbmPeriodic(u, v, 8, 8, 719) - 0.5) * 0.016;
  const warpY =
    (fbmPeriodic(u + 0.29, v - 0.21, 3, 3, 739) - 0.5) * 0.048 +
    (fbmPeriodic(u + 0.11, v + 0.37, 8, 8, 757) - 0.5) * 0.016;
  const cell = evalIrregularAshlarCell(wrap01(u + warpX), wrap01(v + warpY), DIRE_COURSES, 2029);

  const chip = valueNoisePeriodic(u, v, 20, 20, 769);
  const edgeChipNoise = fbmPeriodic(u - 0.13, v + 0.27, 14, 14, 839);
  const cornerDist = Math.hypot(
    Math.min(cell.lu, 1 - cell.lu) * cell.widthUV,
    Math.min(cell.lv, 1 - cell.lv) * cell.heightUV,
  );
  const chippedCorner =
    cell.idA > 0.52
      ? (1 - smoothstep(0.012, 0.044, cornerDist)) * smoothstep(0.5, 0.82, edgeChipNoise)
      : 0;
  const jointHalfW = Math.max(0.0024, 0.0044 + (chip - 0.5) * 0.0024 + chippedCorner * 0.005);
  const bevelW = 0.022;
  const stoneMask = smoothstep(jointHalfW - 0.0016, jointHalfW + 0.0036, cell.rawEdge);
  const bevel = smoothstep(jointHalfW, jointHalfW + bevelW, cell.rawEdge);
  const bevelCrest =
    bevel * (1 - smoothstep(jointHalfW + bevelW * 0.72, jointHalfW + bevelW * 1.9, cell.rawEdge));

  const tone = 74 + cell.idA * 30;
  const macroTone = fbmPeriodic(u, v, 5, 5, 787);
  const grain = fbmPeriodic(u, v, 14, 14, 811);
  const pit = valueNoisePeriodic(u, v, 48, 48, 829);
  const dampMask = smoothstep(0.58, 0.84, fbmPeriodic(u + 0.19, v - 0.23, 3, 3, 891));
  const warmIron = cell.idB > 0.62 ? 6 : 0;
  const varShift =
    (cell.idB - 0.5) * 20 + (macroTone - 0.5) * 16 + (grain - 0.5) * 12 - dampMask * 8;

  let hairline = 0;
  if (cell.idB > 0.5) {
    const ridge = ridgedFbmPeriodic(
      wrap01(u + cell.idA * 0.41),
      wrap01(v - cell.idB * 0.31),
      8,
      8,
      859,
    );
    hairline = smoothstep(0.82, 0.93, ridge) * bevel * 0.9;
  }

  let sr = tone + warmIron + varShift + bevelCrest * 11;
  let sg = tone + 3 + varShift * 0.98 + bevelCrest * 11;
  let sb = tone + 6 - warmIron * 0.5 + varShift * 0.96 + bevelCrest * 12;
  sr *= 1 - hairline * 0.48;
  sg *= 1 - hairline * 0.48;
  sb *= 1 - hairline * 0.46;

  // Deep charcoal mortar (#1e2024) + sparse ash crevice dust
  const ashMask = smoothstep(0.58, 0.82, fbmPeriodic(u - 0.23, v + 0.17, 4, 4, 881)) * 0.55;
  const mortarNoise = valueNoisePeriodic(u, v, 36, 36, 907);
  const mr = 30 + (mortarNoise - 0.5) * 10 + ashMask * 44;
  const mg = 32 + (mortarNoise - 0.5) * 10 + ashMask * 45;
  const mb = 36 + (mortarNoise - 0.5) * 10 + ashMask * 48;

  const tilt = ((cell.lu - 0.5) * (cell.idA - 0.5) + (cell.lv - 0.5) * (cell.idB - 0.5)) * 0.06;
  const stoneFaceH = clamp(
    0.78 +
      (cell.idA - 0.5) * 0.13 +
      tilt +
      (grain - 0.5) * 0.05 +
      (pit - 0.5) * 0.03 -
      hairline * 0.2,
    0.7,
    0.94,
  );
  const mortarH = 0.34 + mortarNoise * 0.06 + ashMask * 0.04;

  out.r = clamp(mr + (sr - mr) * stoneMask, 0, 255);
  out.g = clamp(mg + (sg - mg) * stoneMask, 0, 255);
  out.b = clamp(mb + (sb - mb) * stoneMask, 0, 255);
  const stoneRough = clamp(
    0.72 - dampMask * 0.14 + (grain - 0.5) * 0.12 + hairline * 0.14,
    0.58,
    0.86,
  );
  out.roughness = clamp(0.94 + (stoneRough - 0.94) * stoneMask, 0.58, 0.95);
  out.height = clamp(mortarH + (stoneFaceH - mortarH) * bevel - chippedCorner * 0.06, 0.32, 0.94);
}

/** Dire Layer 0: desaturated cool volcanic shale ground (`height 0.54..0.82`). */
export function sampleHarmonizedAshenShale(u: number, v: number, out: GroundSurfaceSample): void {
  const warp = (fbmPeriodic(u, v, 4, 4, 941) - 0.5) * 0.1;
  const strata = ridgedFbmPeriodic(wrap01(u + warp), wrap01(v - warp * 0.6), 5, 5, 967);
  const ash = fbmPeriodic(u - 0.2, v + 0.35, 6, 6, 991);
  const crevice = smoothstep(0.75, 0.93, strata);
  const leafNoise = fbmPeriodic(u + 0.17, v - 0.29, 7, 7, 1013);
  const leafMask = smoothstep(0.78, 0.9, leafNoise) * (0.3 + crevice * 0.7);

  let r = 68 + (96 - 68) * ash - crevice * 26;
  let g = 72 + (100 - 72) * ash - crevice * 28;
  let b = 78 + (106 - 78) * ash - crevice * 28;
  r += (124 - r) * leafMask * 0.72;
  g += (52 - g) * leafMask * 0.72;
  b += (44 - b) * leafMask * 0.72;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.roughness = clamp(0.84 + crevice * 0.1 + (ash - 0.5) * 0.04, 0.82, 0.95);
  out.height = clamp(0.56 + ash * 0.16 + (1 - crevice) * 0.08 - crevice * 0.08, 0.54, 0.82);
}

/** Dire Layer 1: muted scorched umber-rust earth (`height 0.50..0.76`). */
export function sampleHarmonizedScorchedEarth(
  u: number,
  v: number,
  out: GroundSurfaceSample,
): void {
  const dust = fbmPeriodic(u, v, 4, 4, 1039);
  const streak = smoothstep(0.6, 0.88, valueNoisePeriodic(u, v, 14, 6, 1063));
  const cracks = smoothstep(0.84, 0.95, ridgedFbmPeriodic(u, v, 8, 8, 1091));

  let r = 88 + (112 - 88) * dust + streak * 12;
  let g = 66 + (82 - 66) * dust + streak * 10;
  let b = 56 + (68 - 56) * dust + streak * 10;
  r *= 1 - cracks * 0.34;
  g *= 1 - cracks * 0.36;
  b *= 1 - cracks * 0.36;

  out.r = clamp(r, 0, 255);
  out.g = clamp(g, 0, 255);
  out.b = clamp(b, 0, 255);
  out.roughness = clamp(0.89 + cracks * 0.07 - dust * 0.03, 0.85, 0.96);
  out.height = clamp(0.52 + dust * 0.16 + streak * 0.06 - cracks * 0.06, 0.5, 0.76);
}

type QuadSampler = (u: number, v: number, out: GroundSurfaceSample) => void;

function bakeQuad(
  sampler: QuadSampler,
  normalGain: number,
  tileSize: number,
  atlasWidth: number,
  qx: number,
  qy: number,
  albedoData: Uint8Array,
  nhData: Uint8Array,
  heights: Float32Array,
  rough: Float32Array,
  sample: GroundSurfaceSample,
): void {
  for (let y = 0; y < tileSize; y++) {
    const v = (y + 0.5) / tileSize;
    for (let x = 0; x < tileSize; x++) {
      const u = (x + 0.5) / tileSize;
      sampler(u, v, sample);
      const lp = y * tileSize + x;
      heights[lp] = sample.height;
      rough[lp] = sample.roughness;
      const ai = ((qy + y) * atlasWidth + (qx + x)) * 4;
      albedoData[ai] = Math.round(sample.r);
      albedoData[ai + 1] = Math.round(sample.g);
      albedoData[ai + 2] = Math.round(sample.b);
      albedoData[ai + 3] = 255;
    }
  }

  // Wrapped 3×3 Sobel normal map matching @ure/renderer-core sign convention
  const hAt = (ix: number, iy: number): number => {
    const wx = ((ix % tileSize) + tileSize) % tileSize;
    const wy = ((iy % tileSize) + tileSize) % tileSize;
    return heights[wy * tileSize + wx] ?? 0.5;
  };
  for (let y = 0; y < tileSize; y++) {
    for (let x = 0; x < tileSize; x++) {
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);
      const nx = (tl + 2 * l + bl - (tr + 2 * r + br)) * 0.25 * normalGain;
      const ny = (tl + 2 * t + tr - (bl + 2 * b + br)) * 0.25 * normalGain;
      const invLen = 1 / Math.hypot(nx, ny, 1);

      const lp = y * tileSize + x;
      const ai = ((qy + y) * atlasWidth + (qx + x)) * 4;
      nhData[ai] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      nhData[ai + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      nhData[ai + 2] = Math.round(clamp(rough[lp] ?? 0.8, 0.04, 1) * 255);
      nhData[ai + 3] = Math.round(clamp(heights[lp] ?? 0.5, 0, 1) * 255);
    }
  }
}

/** Bake the P0 refactored `4×2` dual-biome ground atlas with zero extra GPU bindings. */
export function createRefactoredDualBiomeGroundAtlas(
  idPrefix: string,
  tileSize = 384,
  maxAnisotropy = 8,
): RefactoredDualBiomeGroundAtlas {
  const t = Math.max(16, Math.floor(tileSize));
  const atlasWidth = t * 4;
  const atlasHeight = t * 2;
  const albedoData = new Uint8Array(atlasWidth * atlasHeight * 4);
  const nhData = new Uint8Array(atlasWidth * atlasHeight * 4);
  const heights = new Float32Array(t * t);
  const rough = new Float32Array(t * t);
  const sample: GroundSurfaceSample = { r: 0, g: 0, b: 0, roughness: 0.8, height: 0.5 };
  const procSample: ProceduralSurfaceSample = {
    r: 0,
    g: 0,
    b: 0,
    metallic: 0,
    roughness: 0.8,
    height: 0.5,
  };
  const riverSampler: QuadSampler = (u, v, out) => {
    evaluateProceduralMaterialSample('riverbed-slate-shale', u, v, procSample);
    out.r = procSample.r;
    out.g = procSample.g;
    out.b = procSample.b;
    out.roughness = procSample.roughness;
    out.height = procSample.height;
  };

  // Biome A (Radiant): cols 0..1
  bakeQuad(
    sampleMossyHighlandTurf,
    2.2,
    t,
    atlasWidth,
    0,
    0,
    albedoData,
    nhData,
    heights,
    rough,
    sample,
  );
  bakeQuad(
    sampleWeatheredEarthGravel,
    2.5,
    t,
    atlasWidth,
    t,
    0,
    albedoData,
    nhData,
    heights,
    rough,
    sample,
  );
  bakeQuad(
    sampleAncientAshlarFlagstone,
    3.2,
    t,
    atlasWidth,
    0,
    t,
    albedoData,
    nhData,
    heights,
    rough,
    sample,
  );
  bakeQuad(riverSampler, 3.5, t, atlasWidth, t, t, albedoData, nhData, heights, rough, sample);

  // Biome B (Dire): cols 2..3 (copy shared riverbed quadrant from Biome A)
  bakeQuad(
    sampleHarmonizedAshenShale,
    2.8,
    t,
    atlasWidth,
    t * 2,
    0,
    albedoData,
    nhData,
    heights,
    rough,
    sample,
  );
  bakeQuad(
    sampleHarmonizedScorchedEarth,
    2.4,
    t,
    atlasWidth,
    t * 3,
    0,
    albedoData,
    nhData,
    heights,
    rough,
    sample,
  );
  bakeQuad(
    sampleWeatheredBasaltFlagstone,
    3.4,
    t,
    atlasWidth,
    t * 2,
    t,
    albedoData,
    nhData,
    heights,
    rough,
    sample,
  );
  const rowBytes = t * 4;
  for (let y = 0; y < t; y++) {
    const srcOff = ((t + y) * atlasWidth + t) * 4;
    const dstOff = ((t + y) * atlasWidth + t * 3) * 4;
    albedoData.copyWithin(dstOff, srcOff, srcOff + rowBytes);
    nhData.copyWithin(dstOff, srcOff, srcOff + rowBytes);
  }

  return {
    tileSize: t,
    biomeALayers: ['moss-grass', 'packed-dirt', 'stone-flagstone', 'riverbed-slate-shale'],
    biomeBLayers: [
      'ashen-shale-ground',
      'scorched-rust-earth',
      'fractured-basalt-paver',
      'riverbed-slate-shale',
    ],
    albedoAtlas: {
      id: `${idPrefix}:dual-albedo-atlas`,
      width: atlasWidth,
      height: atlasHeight,
      format: 'rgba8',
      colorSpace: 'linear',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy,
      data: albedoData,
    },
    normalHeightAtlas: {
      id: `${idPrefix}:dual-normal-height-atlas`,
      width: atlasWidth,
      height: atlasHeight,
      format: 'rgba8',
      colorSpace: 'linear',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: true,
      maxAnisotropy,
      data: nhData,
    },
  };
}
