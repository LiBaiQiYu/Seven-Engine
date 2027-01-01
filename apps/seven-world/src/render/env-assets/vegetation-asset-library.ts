import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { clamp, smoothstep, Quaternion, SeededRandom, Vector3, type Vec3Like } from '@ure/math';
import type { ForwardRenderer } from '@ure/renderer-core';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';

export type LeafClusterStyle =
  | 'olive-oak'
  | 'alpine-pine'
  | 'crimson-maple'
  | 'olive-shrub'
  | 'fern-frond'
  | 'wildflower-sprig'
  | 'broadleaf-rosette'
  | 'volcanic-scrub'
  | 'moss-cushion'
  | 'crimson-accent-sprig';

export interface BotanicalLeafCardBuffers {
  readonly size: number;
  readonly albedoData: Uint8Array;
  readonly normalData: Uint8Array;
  readonly mrData: Uint8Array;
}

export interface SculptedTreeMeshes {
  readonly trunk: Mesh;
  readonly canopy: Mesh;
}

interface MeshAcc {
  readonly pos: number[];
  readonly norm: number[];
  readonly uv: number[];
  readonly idx: number[];
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface StylePalette {
  readonly dark: Rgb;
  readonly mid: Rgb;
  readonly tip: Rgb;
  readonly twig: Rgb;
  readonly seed: number;
}

function createAcc(): MeshAcc {
  return { pos: [], norm: [], uv: [], idx: [] };
}

function finalizeAcc(acc: MeshAcc, id: string): Mesh {
  const vCount = acc.pos.length / 3;
  return new Mesh(id, id, [
    new MeshPrimitive({
      id: `${id}:0`,
      vertices: createInterleavedVertexBuffer(
        Float32Array.from(acc.pos),
        Float32Array.from(acc.norm),
        Float32Array.from(acc.uv),
      ),
      indices: createIndexArray(acc.idx, vCount),
    }),
  ]);
}

function getStylePalette(style: LeafClusterStyle): StylePalette {
  switch (style) {
    case 'olive-oak':
      return {
        dark: { r: 38, g: 56, b: 28 },
        mid: { r: 70, g: 92, b: 41 },
        tip: { r: 110, g: 130, b: 56 },
        twig: { r: 64, g: 50, b: 36 },
        seed: 601,
      };
    case 'alpine-pine':
      return {
        dark: { r: 29, g: 51, b: 36 },
        mid: { r: 52, g: 82, b: 56 },
        tip: { r: 82, g: 112, b: 74 },
        twig: { r: 58, g: 46, b: 34 },
        seed: 733,
      };
    case 'crimson-maple':
      return {
        dark: { r: 79, g: 23, b: 20 },
        mid: { r: 143, g: 44, b: 34 },
        tip: { r: 189, g: 72, b: 44 },
        twig: { r: 56, g: 38, b: 32 },
        seed: 857,
      };
    case 'fern-frond':
      return {
        dark: { r: 28, g: 52, b: 30 },
        mid: { r: 54, g: 88, b: 44 },
        tip: { r: 84, g: 118, b: 56 },
        twig: { r: 44, g: 58, b: 32 },
        seed: 1123,
      };
    case 'wildflower-sprig':
      return {
        dark: { r: 34, g: 58, b: 30 },
        mid: { r: 62, g: 92, b: 44 },
        tip: { r: 94, g: 122, b: 58 },
        twig: { r: 48, g: 64, b: 34 },
        seed: 1289,
      };
    case 'broadleaf-rosette':
      return {
        dark: { r: 24, g: 50, b: 30 },
        mid: { r: 48, g: 84, b: 44 },
        tip: { r: 82, g: 118, b: 58 },
        twig: { r: 38, g: 58, b: 30 },
        seed: 1361,
      };
    case 'crimson-accent-sprig':
      return {
        dark: { r: 62, g: 24, b: 30 },
        mid: { r: 118, g: 44, b: 54 },
        tip: { r: 158, g: 68, b: 74 },
        twig: { r: 54, g: 42, b: 34 },
        seed: 1607,
      };
    case 'volcanic-scrub':
      return {
        dark: { r: 59, g: 48, b: 44 },
        mid: { r: 99, g: 58, b: 44 },
        tip: { r: 138, g: 75, b: 50 },
        twig: { r: 48, g: 38, b: 34 },
        seed: 1429,
      };
    case 'moss-cushion':
      return {
        dark: { r: 47, g: 71, b: 34 },
        mid: { r: 85, g: 114, b: 52 },
        tip: { r: 122, g: 150, b: 72 },
        twig: { r: 44, g: 58, b: 30 },
        seed: 1511,
      };
    case 'olive-shrub':
      return {
        dark: { r: 42, g: 61, b: 30 },
        mid: { r: 76, g: 99, b: 45 },
        tip: { r: 115, g: 133, b: 60 },
        twig: { r: 62, g: 50, b: 36 },
        seed: 977,
      };
  }
}

function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  let n = Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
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
    sum += valueNoisePeriodic(u, v, rx, ry, seed + i * 29) * amp;
    rx *= 2;
    ry *= 2;
    amp *= 0.5;
  }
  return sum;
}

function voronoiPeriodic(
  u: number,
  v: number,
  cellsX: number,
  cellsY: number,
  seed: number,
): { d1: number; id: number } {
  const gx = u * cellsX;
  const gy = v * cellsY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  let d1 = 99;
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
        d1 = dist;
        id = hash2Periodic(cx, cy, cellsX, cellsY, seed + 43);
      }
    }
  }
  return { d1: Math.sqrt(d1), id };
}

function bakeSobelNormals(
  heights: Float32Array,
  size: number,
  strength: number,
  wrap: boolean,
): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const hAt = (ix: number, iy: number): number => {
    const wx = wrap ? ((ix % size) + size) % size : clamp(ix, 0, size - 1);
    const wy = wrap ? ((iy % size) + size) % size : clamp(iy, 0, size - 1);
    return heights[wy * size + wx] ?? 0.5;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx =
        (hAt(x + 1, y - 1) +
          2 * hAt(x + 1, y) +
          hAt(x + 1, y + 1) -
          (hAt(x - 1, y - 1) + 2 * hAt(x - 1, y) + hAt(x - 1, y + 1))) *
        strength;
      const dy =
        (hAt(x - 1, y + 1) +
          2 * hAt(x, y + 1) +
          hAt(x + 1, y + 1) -
          (hAt(x - 1, y - 1) + 2 * hAt(x, y - 1) + hAt(x + 1, y - 1))) *
        strength;
      const len = Math.hypot(-dx, -dy, 1) || 1;
      const o = (y * size + x) * 4;
      out[o] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

interface PaintState {
  readonly s: number;
  readonly albedo: Uint8Array;
  readonly solid: Uint8Array;
  readonly heights: Float32Array;
  readonly rough: Float32Array;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp(t, 0, 1);
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

function blendPixel(
  st: PaintState,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a: number,
  h: number,
  roughVal: number,
): void {
  if (x < 0 || x >= st.s || y < 0 || y >= st.s || a <= 0.002) return;
  const i = y * st.s + x;
  const o = i * 4;
  const oldA = (st.albedo[o + 3] ?? 0) / 255;
  if (oldA < 0.01) {
    st.albedo[o] = Math.round(clamp(r, 8, 240));
    st.albedo[o + 1] = Math.round(clamp(g, 8, 240));
    st.albedo[o + 2] = Math.round(clamp(b, 8, 240));
    st.albedo[o + 3] = Math.round(clamp(a, 0, 1) * 255);
    st.heights[i] = h;
    st.rough[i] = roughVal;
    if (a > 0.35) st.solid[i] = 1;
    return;
  }
  const srcA = clamp(a, 0, 1);
  const inv = 1 - srcA;
  st.albedo[o] = Math.round(clamp(r * srcA + (st.albedo[o] ?? 0) * inv, 8, 240));
  st.albedo[o + 1] = Math.round(clamp(g * srcA + (st.albedo[o + 1] ?? 0) * inv, 8, 240));
  st.albedo[o + 2] = Math.round(clamp(b * srcA + (st.albedo[o + 2] ?? 0) * inv, 8, 240));
  const outA = Math.max(oldA, srcA);
  st.albedo[o + 3] = Math.round(clamp(outA, 0, 1) * 255);
  if (srcA > 0.25) {
    st.heights[i] = h * srcA + (st.heights[i] ?? 0.3) * inv;
    st.rough[i] = roughVal * srcA + (st.rough[i] ?? 0.86) * inv;
    if (outA > 0.35) st.solid[i] = 1;
  }
}

function drawTwigSegment(
  st: PaintState,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r0: number,
  r1: number,
  col: Rgb,
): void {
  const s = st.s;
  const pad = Math.max(r0, r1) * s + 3;
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) * s - pad));
  const maxX = Math.min(s - 1, Math.ceil(Math.max(x0, x1) * s + pad));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) * s - pad));
  const maxY = Math.min(s - 1, Math.ceil(Math.max(y0, y1) * s + pad));
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy + 1e-8;
  const aa = 1.6 / s;

  for (let py = minY; py <= maxY; py++) {
    const v = (py + 0.5) / s;
    for (let px = minX; px <= maxX; px++) {
      const u = (px + 0.5) / s;
      const t = clamp(((u - x0) * dx + (v - y0) * dy) / l2, 0, 1);
      const dist = Math.hypot(u - (x0 + dx * t), v - (y0 + dy * t));
      const rad = r0 + (r1 - r0) * t;
      const a = 1 - smoothstep(Math.max(0, rad - aa), rad + aa, dist);
      if (a > 0.004) {
        const shade = 0.82 + (1 - dist / Math.max(rad, 1e-4)) * 0.25;
        blendPixel(st, px, py, col.r * shade, col.g * shade, col.b * shade, a, 0.34, 0.91);
      }
    }
  }
}

function drawLeafShape(
  st: PaintState,
  cx: number,
  cy: number,
  len: number,
  wid: number,
  angle: number,
  pal: StylePalette,
  tone: number,
  shape: 'ovate' | 'needle' | 'maple' | 'pinna',
): void {
  const s = st.s;
  const reach = len * 1.15 + wid * 0.65;
  const minX = Math.max(0, Math.floor((cx - reach) * s - 2));
  const maxX = Math.min(s - 1, Math.ceil((cx + reach) * s + 2));
  const minY = Math.max(0, Math.floor((cy - reach) * s - 2));
  const maxY = Math.min(s - 1, Math.ceil((cy + reach) * s + 2));
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const aa = shape === 'needle' ? 1.15 / s : 1.8 / s;

  for (let py = minY; py <= maxY; py++) {
    const v = (py + 0.5) / s;
    for (let px = minX; px <= maxX; px++) {
      const u = (px + 0.5) / s;
      const rx = u - cx;
      const ry = v - cy;
      // Local leaf space: ly in [0, len] along axis, lx perpendicular
      const ly = rx * ca + ry * sa;
      const lx = -rx * sa + ry * ca;
      const t = ly / Math.max(len, 1e-5);
      if (t < -0.14 || t > 1.08) continue;

      let halfW = 0;
      let sdf = 1;
      if (shape === 'ovate') {
        const tc = clamp(t, 0, 1);
        const serrate = 1 + 0.1 * Math.sin(tc * Math.PI * 7.0);
        halfW = wid * 0.5 * Math.pow(Math.sin(Math.pow(tc, 0.78) * Math.PI), 0.85) * serrate;
        sdf = t < 0 || t > 1 ? Math.hypot(lx, Math.max(-ly, ly - len)) : Math.abs(lx) - halfW;
      } else if (shape === 'needle') {
        const tc = clamp(t, 0, 1);
        halfW = wid * 0.5 * (1 - tc * 0.72);
        sdf = t < 0 || t > 1 ? Math.hypot(lx, Math.max(-ly, ly - len)) : Math.abs(lx) - halfW;
      } else if (shape === 'pinna') {
        const tc = clamp(t, 0, 1);
        const notch = 1 + 0.16 * Math.sin(tc * Math.PI * 9.0);
        halfW = wid * 0.5 * Math.sin(Math.pow(tc, 0.65) * Math.PI) * (1 - tc * 0.25) * notch;
        sdf = t < 0 || t > 1 ? Math.hypot(lx, Math.max(-ly, ly - len)) : Math.abs(lx) - halfW;
      } else {
        // 5-pointed star-lobed maple leaf SDF in centered polar coordinates
        const mx = lx / Math.max(len * 0.54, 1e-4);
        const my = (ly - len * 0.44) / Math.max(len * 0.54, 1e-4);
        const r = Math.hypot(mx, my);
        const th = Math.atan2(mx, my);
        const lobes =
          0.32 +
          0.68 * Math.pow(Math.max(0, Math.cos(th * 2.5)), 0.75) * (Math.abs(th) < 2.25 ? 1 : 0.42);
        const edgeR = Math.max(0.18, lobes * (0.68 + 0.34 * Math.cos(th * 0.75)));
        sdf = (r - edgeR) * len * 0.48;
        halfW = Math.max(0.01, edgeR * len * 0.32);
      }

      const alpha = 1 - smoothstep(-aa, aa, sdf);
      if (alpha <= 0.004) continue;

      const absLat = Math.abs(lx) / Math.max(halfW, 1e-4);
      const midrib = 1 - smoothstep(0.02, 0.14, absLat);
      const vein =
        1 - smoothstep(0.0, 0.18, Math.abs(Math.sin((t * 6.5 - absLat * 1.4) * Math.PI)));
      const tipLight = clamp(tone * 0.55 + clamp(t, 0, 1) * 0.36 + (1 - absLat) * 0.14, 0, 1);
      let col =
        tipLight < 0.5
          ? mixRgb(pal.dark, pal.mid, tipLight * 2)
          : mixRgb(pal.mid, pal.tip, (tipLight - 0.5) * 2);
      if (shape !== 'needle') {
        const veinShade = 1 - midrib * 0.14 - vein * (1 - midrib) * 0.04;
        col = { r: col.r * veinShade, g: col.g * veinShade, b: col.b * veinShade };
      }
      const height = clamp(0.42 + tone * 0.24 + (1 - absLat) * 0.2 + midrib * 0.09, 0.2, 0.96);
      const roughVal = clamp(0.9 - tipLight * 0.12 + midrib * 0.04, 0.78, 0.92);
      blendPixel(st, px, py, col.r, col.g, col.b, alpha, height, roughVal);
    }
  }
}

/**
 * Multi-pass mipmap alpha-bleed dilation: fills every `alpha === 0` texel with nearest leaf RGB
 * (and remaining interior/border texels with the style's mid-leaf tone) so mipmaps never bleed black fringes.
 */
function dilateTransparentRgb(st: PaintState, fallback: Rgb): void {
  const s = st.s;
  const total = s * s;
  let filled = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if ((st.albedo[i * 4 + 3] ?? 0) >= 64) filled[i] = 1;
  }

  const nextFilled = new Uint8Array(total);
  const nextRgb = new Uint8Array(total * 3);
  for (let pass = 0; pass < 10; pass++) {
    nextFilled.set(filled);
    let changed = false;
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const idx = y * s + x;
        if (filled[idx] === 1) continue;
        let rs = 0;
        let gs = 0;
        let bs = 0;
        let cnt = 0;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = y + oy;
          if (ny < 0 || ny >= s) continue;
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nx = x + ox;
            if (nx < 0 || nx >= s) continue;
            const nIdx = ny * s + nx;
            if (filled[nIdx] === 1) {
              const no = nIdx * 4;
              rs += st.albedo[no] ?? 0;
              gs += st.albedo[no + 1] ?? 0;
              bs += st.albedo[no + 2] ?? 0;
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          nextRgb[idx * 3] = Math.round(rs / cnt);
          nextRgb[idx * 3 + 1] = Math.round(gs / cnt);
          nextRgb[idx * 3 + 2] = Math.round(bs / cnt);
          nextFilled[idx] = 1;
          changed = true;
        }
      }
    }
    if (!changed) break;
    for (let i = 0; i < total; i++) {
      if (filled[i] === 0 && nextFilled[i] === 1) {
        const o = i * 4;
        if ((st.albedo[o + 3] ?? 0) === 0) {
          st.albedo[o] = nextRgb[i * 3] ?? Math.round(fallback.r);
          st.albedo[o + 1] = nextRgb[i * 3 + 1] ?? Math.round(fallback.g);
          st.albedo[o + 2] = nextRgb[i * 3 + 2] ?? Math.round(fallback.b);
        }
      }
    }
    filled = nextFilled.slice();
  }

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if ((st.albedo[o + 3] ?? 0) === 0 && filled[i] === 0) {
      st.albedo[o] = Math.round(fallback.r);
      st.albedo[o + 1] = Math.round(fallback.g);
      st.albedo[o + 2] = Math.round(fallback.b);
    }
  }
}

function drawWildflowerBlossom(
  st: PaintState,
  cx: number,
  cy: number,
  radius: number,
  petalCol: Rgb,
  centerCol: Rgb,
  angleOffset: number,
): void {
  const s = st.s;
  const reach = radius * 1.45;
  const minX = Math.max(0, Math.floor((cx - reach) * s - 2));
  const maxX = Math.min(s - 1, Math.ceil((cx + reach) * s + 2));
  const minY = Math.max(0, Math.floor((cy - reach) * s - 2));
  const maxY = Math.min(s - 1, Math.ceil((cy + reach) * s + 2));
  const aa = 1.6 / s;

  for (let py = minY; py <= maxY; py++) {
    const v = (py + 0.5) / s;
    for (let px = minX; px <= maxX; px++) {
      const u = (px + 0.5) / s;
      const dx = u - cx;
      const dy = v - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > reach) continue;
      const th = Math.atan2(dy, dx) - angleOffset;
      const lobe = 0.62 + 0.38 * Math.pow(Math.max(0, Math.cos(th * 2.5)), 0.7);
      const petalR = radius * lobe;
      const pAlpha = 1 - smoothstep(petalR - aa, petalR + aa, dist);
      if (pAlpha > 0.004) {
        const shade = 0.84 + 0.2 * clamp(dist / Math.max(petalR, 1e-4), 0, 1);
        blendPixel(
          st,
          px,
          py,
          petalCol.r * shade,
          petalCol.g * shade,
          petalCol.b * shade,
          pAlpha,
          0.74,
          0.83,
        );
      }
      const coreR = radius * 0.32;
      const cAlpha = 1 - smoothstep(coreR - aa, coreR + aa, dist);
      if (cAlpha > 0.004) {
        blendPixel(st, px, py, centerCol.r, centerCol.g, centerCol.b, cAlpha, 0.86, 0.88);
      }
    }
  }
}

/**
 * Pure CPU RGBA alpha-cutout botanical leaf-spray texture generator (Iteration 02):
 * Produces genuine transparent sky/light gaps (`alpha = 0`), non-black mipmap alpha-bleed RGB,
 * Sobel midrib/vein relief normals, and matte metallic-roughness (`0.78..0.92`, `metallic = 0`).
 */
export function generateBotanicalLeafCardBuffers(
  style: LeafClusterStyle,
  size = 256,
): BotanicalLeafCardBuffers {
  const s = Math.max(16, Math.floor(size));
  const pal = getStylePalette(style);
  const rng = new SeededRandom(pal.seed * 13 + 7);
  const st: PaintState = {
    s,
    albedo: new Uint8Array(s * s * 4),
    solid: new Uint8Array(s * s),
    heights: new Float32Array(s * s).fill(0.32),
    rough: new Float32Array(s * s).fill(0.88),
  };

  if (style === 'wildflower-sprig') {
    // Basal olive rosette + 7 slender flower stalks tipped with muted cream & dusky-rose blossoms
    const stalks: readonly [number, number, number, number][] = [
      [0.48, 0.56, 0.22, 0.62],
      [0.5, 0.62, 0.34, 0.78],
      [0.52, 0.76, 0.48, 0.84],
      [0.51, 0.68, 0.64, 0.79],
      [0.53, 0.54, 0.78, 0.63],
      [0.47, 0.46, 0.31, 0.5],
      [0.53, 0.48, 0.68, 0.51],
    ];
    for (let i = 0; i < stalks.length; i++) {
      const sk = stalks[i];
      if (!sk) continue;
      const sx = 0.5 + (i - 3) * 0.025;
      drawTwigSegment(st, sx, 0.04, sk[2], sk[3], 0.011, 0.005, pal.twig);
    }
    const leaves: readonly [number, number, number, number, number][] = [
      [0.46, 0.14, 0.24, 0.085, 2.35],
      [0.54, 0.14, 0.25, 0.085, 0.78],
      [0.48, 0.2, 0.28, 0.09, 1.98],
      [0.52, 0.2, 0.27, 0.09, 1.15],
      [0.42, 0.26, 0.24, 0.08, 2.52],
      [0.58, 0.27, 0.24, 0.08, 0.62],
      [0.49, 0.28, 0.26, 0.082, 1.62],
      [0.37, 0.36, 0.2, 0.072, 2.15],
      [0.62, 0.38, 0.2, 0.072, 0.96],
    ];
    for (let i = 0; i < leaves.length; i++) {
      const lv = leaves[i];
      if (!lv) continue;
      drawLeafShape(st, lv[0], lv[1], lv[2], lv[3], lv[4], pal, 0.22 + (i % 4) * 0.22, 'ovate');
    }
    const cream: Rgb = { r: 222, g: 214, b: 184 };
    const rose: Rgb = { r: 196, g: 146, b: 142 };
    const pollen: Rgb = { r: 198, g: 158, b: 74 };
    const blooms: readonly [number, number, number, boolean][] = [
      [0.22, 0.62, 0.072, true],
      [0.34, 0.78, 0.084, false],
      [0.48, 0.84, 0.09, true],
      [0.64, 0.79, 0.082, true],
      [0.78, 0.63, 0.074, false],
      [0.31, 0.5, 0.068, false],
      [0.68, 0.51, 0.07, true],
    ];
    for (let i = 0; i < blooms.length; i++) {
      const bl = blooms[i];
      if (!bl) continue;
      drawWildflowerBlossom(st, bl[0], bl[1], bl[2], bl[3] ? cream : rose, pollen, i * 0.55);
    }
  } else if (style === 'crimson-accent-sprig') {
    // Basal dark olive leaves framing 8 dusty burgundy-wine accent leaves on short woody stems
    const oliveBase: StylePalette = {
      dark: { r: 30, g: 50, b: 28 },
      mid: { r: 52, g: 78, b: 40 },
      tip: { r: 78, g: 104, b: 52 },
      twig: pal.twig,
      seed: pal.seed,
    };
    const stalks: readonly [number, number, number, number][] = [
      [0.48, 0.08, 0.24, 0.56],
      [0.5, 0.06, 0.42, 0.78],
      [0.52, 0.06, 0.6, 0.76],
      [0.53, 0.09, 0.76, 0.54],
      [0.5, 0.1, 0.5, 0.62],
    ];
    for (let i = 0; i < stalks.length; i++) {
      const sk = stalks[i];
      if (!sk) continue;
      drawTwigSegment(st, sk[0], sk[1], sk[2], sk[3], 0.012, 0.005, pal.twig);
    }
    const baseLeaves: readonly [number, number, number, number, number, number][] = [
      [0.46, 0.1, 0.34, 0.16, 2.38, 0.28],
      [0.54, 0.1, 0.35, 0.16, 0.76, 0.3],
      [0.5, 0.12, 0.32, 0.15, 1.57, 0.45],
      [0.44, 0.16, 0.28, 0.13, 2.62, 0.22],
      [0.56, 0.17, 0.28, 0.13, 0.52, 0.25],
    ];
    for (let i = 0; i < baseLeaves.length; i++) {
      const lv = baseLeaves[i];
      if (!lv) continue;
      drawLeafShape(st, lv[0], lv[1], lv[2], lv[3], lv[4], oliveBase, lv[5], 'ovate');
    }
    const burgundyLeaves: readonly [number, number, number, number, number, number][] = [
      [0.36, 0.32, 0.34, 0.17, 2.15, 0.32],
      [0.64, 0.32, 0.34, 0.17, 0.99, 0.35],
      [0.43, 0.38, 0.36, 0.18, 1.88, 0.56],
      [0.57, 0.38, 0.36, 0.18, 1.26, 0.58],
      [0.29, 0.44, 0.3, 0.15, 2.38, 0.46],
      [0.71, 0.45, 0.3, 0.15, 0.78, 0.48],
      [0.48, 0.48, 0.34, 0.17, 1.66, 0.8],
      [0.52, 0.52, 0.32, 0.16, 1.44, 0.88],
    ];
    for (let i = 0; i < burgundyLeaves.length; i++) {
      const lv = burgundyLeaves[i];
      if (!lv) continue;
      drawLeafShape(st, lv[0], lv[1], lv[2], lv[3], lv[4], pal, lv[5], 'ovate');
    }
  } else if (style === 'broadleaf-rosette') {
    // 7 overlapping broad forest-green veined ovate leaves radiating from dark basal stem
    const blades: readonly [number, number, number, number, number, number][] = [
      [0.48, 0.08, 0.62, 0.34, 2.18, 0.32],
      [0.52, 0.08, 0.64, 0.35, 0.96, 0.34],
      [0.49, 0.1, 0.72, 0.38, 1.88, 0.5],
      [0.51, 0.1, 0.72, 0.37, 1.24, 0.54],
      [0.46, 0.12, 0.56, 0.32, 2.48, 0.25],
      [0.54, 0.12, 0.56, 0.32, 0.66, 0.28],
      [0.5, 0.14, 0.74, 0.36, 1.56, 0.8],
    ];
    for (let i = 0; i < blades.length; i++) {
      const b = blades[i];
      if (!b) continue;
      drawLeafShape(st, b[0], b[1], b[2], b[3], b[4], pal, b[5], 'ovate');
    }
  } else if (style === 'volcanic-scrub') {
    // 9 serrated scorched dark-charcoal/rust-ochre hardy volcanic fronds
    drawTwigSegment(st, 0.5, 0.04, 0.5, 0.64, 0.02, 0.008, pal.twig);
    const fronds: readonly [number, number, number, number, number, number][] = [
      [0.48, 0.09, 0.56, 0.17, 2.42, 0.2],
      [0.52, 0.09, 0.58, 0.18, 0.72, 0.24],
      [0.47, 0.14, 0.66, 0.18, 2.1, 0.42],
      [0.53, 0.14, 0.65, 0.17, 1.02, 0.44],
      [0.49, 0.2, 0.68, 0.18, 1.84, 0.66],
      [0.51, 0.2, 0.66, 0.18, 1.28, 0.62],
      [0.44, 0.18, 0.48, 0.14, 2.6, 0.34],
      [0.56, 0.18, 0.48, 0.14, 0.54, 0.36],
      [0.5, 0.24, 0.64, 0.17, 1.56, 0.88],
    ];
    for (let i = 0; i < fronds.length; i++) {
      const f = fronds[i];
      if (!f) continue;
      drawLeafShape(st, f[0], f[1], f[2], f[3], f[4], pal, f[5], 'pinna');
    }
  } else if (style === 'moss-cushion') {
    // Organic mottled moss pad with soft scalloped border & tiny upright gametophyte tufts
    for (let py = 0; py < s; py++) {
      const v = (py + 0.5) / s;
      for (let px = 0; px < s; px++) {
        const u = (px + 0.5) / s;
        const dx = u - 0.5;
        const dy = v - 0.5;
        const n1 = fbmPeriodic(u, v, 5, 5, pal.seed);
        const n2 = voronoiPeriodic(u, v, 14, 14, pal.seed + 37);
        const r = Math.hypot(dx * 1.05, dy * 1.18) + (n1 - 0.5) * 0.22;
        const alpha = 1 - smoothstep(0.32, 0.46, r);
        if (alpha <= 0.004) continue;
        const bump = clamp((1 - r / 0.48) * 0.55 + (1 - smoothstep(0.0, 0.48, n2.d1)) * 0.45, 0, 1);
        const col =
          bump < 0.5
            ? mixRgb(pal.dark, pal.mid, bump * 2)
            : mixRgb(pal.mid, pal.tip, (bump - 0.5) * 2);
        const shade = 0.86 + n2.id * 0.22;
        blendPixel(
          st,
          px,
          py,
          col.r * shade,
          col.g * shade,
          col.b * shade,
          alpha,
          0.35 + bump * 0.55,
          clamp(0.94 - bump * 0.08, 0.84, 0.95),
        );
      }
    }
    for (let i = 0; i < 14; i++) {
      const a = rng.nextFloat() * Math.PI * 2;
      const rad = Math.sqrt(rng.nextFloat()) * 0.24;
      const cx = 0.5 + Math.cos(a) * rad;
      const cy = 0.46 + Math.sin(a) * rad * 0.82;
      drawLeafShape(
        st,
        cx,
        cy,
        0.13 + rng.nextFloat() * 0.08,
        0.045 + rng.nextFloat() * 0.025,
        Math.PI * 0.5 + (rng.nextFloat() - 0.5) * 1.4,
        pal,
        0.5 + rng.nextFloat() * 0.45,
        'needle',
      );
    }
  } else if (style === 'fern-frond') {
    // Graceful arching central rachis + 14 pairs of tapering serrated fern pinnae
    const segs = 7;
    for (let k = 0; k < segs; k++) {
      const t0 = k / segs;
      const t1 = (k + 1) / segs;
      const x0 = 0.5 + Math.sin(t0 * Math.PI * 1.1) * 0.025;
      const y0 = 0.04 + t0 * 0.88;
      const x1 = 0.5 + Math.sin(t1 * Math.PI * 1.1) * 0.025;
      const y1 = 0.04 + t1 * 0.88;
      drawTwigSegment(st, x0, y0, x1, y1, 0.016 * (1 - t0 * 0.6), 0.016 * (1 - t1 * 0.6), pal.twig);
    }
    const pairs = 14;
    for (let i = 0; i < pairs; i++) {
      const t = i / (pairs - 1);
      const y = 0.1 + t * 0.79;
      const x = 0.5 + Math.sin(t * Math.PI * 1.1) * 0.025;
      const env = Math.sin(Math.pow(t, 0.72) * Math.PI * 0.94 + 0.12);
      const pLen = 0.09 + env * 0.31;
      const pWid = 0.042 + env * 0.052;
      for (const side of [-1, 1] as const) {
        const ang = Math.PI * 0.5 + side * (1.28 - t * 0.48) + (rng.nextFloat() - 0.5) * 0.08;
        drawLeafShape(st, x, y, pLen, pWid, ang, pal, 0.25 + t * 0.68, 'pinna');
      }
    }
    drawLeafShape(st, 0.5, 0.89, 0.1, 0.048, Math.PI * 0.5, pal, 0.92, 'pinna');
  } else if (style === 'alpine-pine') {
    // Drooping spruce branchlet with 26 fanning dense needle clusters
    drawTwigSegment(st, 0.5, 0.05, 0.5, 0.84, 0.022, 0.008, pal.twig);
    drawTwigSegment(st, 0.5, 0.26, 0.22, 0.54, 0.013, 0.005, pal.twig);
    drawTwigSegment(st, 0.5, 0.28, 0.78, 0.56, 0.013, 0.005, pal.twig);
    drawTwigSegment(st, 0.5, 0.52, 0.3, 0.76, 0.01, 0.004, pal.twig);
    drawTwigSegment(st, 0.5, 0.54, 0.71, 0.77, 0.01, 0.004, pal.twig);

    for (let i = 0; i < 28; i++) {
      const f = i / 27;
      const branchRoll = i % 3;
      const baseX =
        branchRoll === 0
          ? 0.5 + (rng.nextFloat() - 0.5) * 0.06
          : branchRoll === 1
            ? 0.5 - f * 0.26
            : 0.5 + f * 0.26;
      const baseY = 0.14 + f * 0.66;
      const side = i % 2 === 0 ? -1 : 1;
      const spread = 0.45 + rng.nextFloat() * 0.72;
      const ang = Math.PI * 0.5 + side * spread * (1.0 - f * 0.25);
      const nLen = 0.19 + (1 - f * 0.42) * 0.16 + rng.nextFloat() * 0.05;
      const nWid = 0.036 + rng.nextFloat() * 0.022;
      // Draw a mini 3-needle tuft at each node so silhouettes read crisp & spiky
      for (let k = -1; k <= 1; k++) {
        drawLeafShape(
          st,
          baseX,
          baseY,
          nLen * (k === 0 ? 1.0 : 0.84),
          nWid,
          ang + k * 0.21,
          pal,
          clamp(0.18 + f * 0.65 + k * 0.08 + rng.nextFloat() * 0.14, 0, 1),
          'needle',
        );
      }
    }
  } else if (style === 'crimson-maple') {
    // Dark twig + 16 distinct 5-lobed star maple leaves in deep autumn crimson-garnet
    drawTwigSegment(st, 0.5, 0.04, 0.49, 0.78, 0.018, 0.006, pal.twig);
    drawTwigSegment(st, 0.5, 0.26, 0.2, 0.52, 0.012, 0.005, pal.twig);
    drawTwigSegment(st, 0.5, 0.34, 0.8, 0.58, 0.012, 0.005, pal.twig);
    const leaves: readonly [number, number, number, number, number][] = [
      [0.24, 0.28, 0.25, 2.15, 0.22],
      [0.74, 0.26, 0.25, 0.95, 0.26],
      [0.16, 0.48, 0.26, 2.45, 0.4],
      [0.82, 0.49, 0.26, 0.65, 0.42],
      [0.34, 0.36, 0.28, 1.9, 0.35],
      [0.64, 0.38, 0.28, 1.2, 0.38],
      [0.49, 0.26, 0.26, 1.55, 0.18],
      [0.22, 0.66, 0.24, 2.05, 0.64],
      [0.76, 0.66, 0.25, 1.05, 0.66],
      [0.42, 0.56, 0.27, 1.72, 0.56],
      [0.58, 0.55, 0.27, 1.38, 0.6],
      [0.32, 0.75, 0.23, 1.85, 0.76],
      [0.66, 0.76, 0.23, 1.25, 0.78],
      [0.5, 0.69, 0.26, 1.55, 0.72],
      [0.49, 0.8, 0.21, 1.58, 0.9],
      [0.39, 0.46, 0.23, 2.2, 0.5],
    ];
    for (let i = 0; i < leaves.length; i++) {
      const lv = leaves[i];
      if (!lv) continue;
      drawLeafShape(st, lv[0], lv[1], lv[2], lv[2] * 0.95, lv[3], pal, lv[4], 'maple');
    }
  } else {
    // 'olive-oak' or 'olive-shrub': branching twig + 18 asymmetric pointed ovate leaves
    const isShrub = style === 'olive-shrub';
    drawTwigSegment(st, 0.5, 0.04, 0.5, 0.82, 0.02, 0.006, pal.twig);
    drawTwigSegment(st, 0.5, 0.24, 0.2, 0.54, 0.013, 0.005, pal.twig);
    drawTwigSegment(st, 0.5, 0.3, 0.8, 0.58, 0.013, 0.005, pal.twig);
    drawTwigSegment(st, 0.5, 0.5, 0.26, 0.76, 0.01, 0.004, pal.twig);
    drawTwigSegment(st, 0.5, 0.54, 0.74, 0.78, 0.01, 0.004, pal.twig);

    const nodes: readonly [number, number, number, number][] = isShrub
      ? [
          [0.27, 0.26, 2.35, 0.2],
          [0.73, 0.25, 0.78, 0.22],
          [0.37, 0.22, 1.98, 0.16],
          [0.62, 0.24, 1.18, 0.2],
          [0.18, 0.44, 2.55, 0.38],
          [0.82, 0.45, 0.58, 0.4],
          [0.34, 0.42, 2.15, 0.42],
          [0.65, 0.43, 0.96, 0.44],
          [0.49, 0.38, 1.62, 0.3],
          [0.22, 0.62, 2.28, 0.62],
          [0.77, 0.63, 0.85, 0.62],
          [0.38, 0.58, 1.92, 0.58],
          [0.62, 0.6, 1.22, 0.64],
          [0.49, 0.54, 1.48, 0.52],
          [0.31, 0.76, 1.88, 0.78],
          [0.69, 0.76, 1.26, 0.8],
          [0.48, 0.73, 1.56, 0.86],
          [0.52, 0.67, 1.72, 0.74],
        ]
      : [
          [0.28, 0.24, 2.4, 0.18],
          [0.72, 0.24, 0.74, 0.2],
          [0.41, 0.22, 1.96, 0.15],
          [0.6, 0.24, 1.16, 0.24],
          [0.19, 0.43, 2.52, 0.34],
          [0.81, 0.44, 0.62, 0.38],
          [0.35, 0.41, 2.05, 0.42],
          [0.65, 0.43, 1.04, 0.46],
          [0.5, 0.34, 1.54, 0.28],
          [0.23, 0.6, 2.2, 0.6],
          [0.77, 0.61, 0.92, 0.62],
          [0.39, 0.56, 1.88, 0.56],
          [0.62, 0.57, 1.26, 0.58],
          [0.5, 0.52, 1.62, 0.5],
          [0.32, 0.73, 1.84, 0.76],
          [0.68, 0.73, 1.32, 0.78],
          [0.5, 0.7, 1.52, 0.88],
          [0.46, 0.64, 1.76, 0.72],
          [0.55, 0.76, 1.42, 0.9],
        ];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n) continue;
      const len = (isShrub ? 0.2 : 0.23) + rng.nextFloat() * 0.08;
      const wid = len * (isShrub ? 0.58 : 0.54);
      drawLeafShape(st, n[0], n[1], len, wid, n[2], pal, n[3], 'ovate');
    }
  }

  // Dilate leaf RGB into transparent background pixels so mipmaps never create dark fringes
  dilateTransparentRgb(st, pal.mid);

  const mrData = new Uint8Array(s * s * 4);
  for (let i = 0; i < s * s; i++) {
    const o = i * 4;
    mrData[o] = 255;
    mrData[o + 1] = Math.round(clamp(st.rough[i] ?? 0.86, 0.78, 0.92) * 255);
    mrData[o + 2] = 0;
    mrData[o + 3] = 255;
  }
  const normalData = bakeSobelNormals(st.heights, s, 2.8, false);
  return { size: s, albedoData: st.albedo, normalData, mrData };
}

/** Upload a pre-generated RGBA alpha-cutout botanical leaf-spray PBR texture buffer set. */
export function uploadBotanicalLeafCardPbr(
  renderer: ForwardRenderer,
  idPrefix: string,
  buf: BotanicalLeafCardBuffers,
): UploadedPbrTextureSet {
  return {
    albedo: renderer.uploadTexture({
      id: `${idPrefix}.card.albedo`,
      width: buf.size,
      height: buf.size,
      format: 'rgba8',
      colorSpace: 'srgb',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: buf.albedoData,
    }),
    normal: renderer.uploadTexture({
      id: `${idPrefix}.card.normal`,
      width: buf.size,
      height: buf.size,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: buf.normalData,
    }),
    mr: renderer.uploadTexture({
      id: `${idPrefix}.card.mr`,
      width: buf.size,
      height: buf.size,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: buf.mrData,
    }),
  };
}

/** Upload an RGBA alpha-cutout botanical leaf-spray PBR texture set (`clamp-to-edge` + mipmaps). */
export function createBotanicalLeafCardPbr(
  renderer: ForwardRenderer,
  idPrefix: string,
  style: LeafClusterStyle,
  size = 256,
): UploadedPbrTextureSet {
  return uploadBotanicalLeafCardPbr(
    renderer,
    idPrefix,
    generateBotanicalLeafCardBuffers(style, size),
  );
}

/**
 * Backwards-compatible seamless opaque foliage PBR cluster generator.
 */
export function createLeafClusterPbrTexture(
  renderer: ForwardRenderer,
  idPrefix: string,
  style: LeafClusterStyle,
  size = 256,
): UploadedPbrTextureSet {
  const s = Math.max(16, Math.floor(size));
  const pal = getStylePalette(style);
  const albedoData = new Uint8Array(s * s * 4);
  const mrData = new Uint8Array(s * s * 4);
  const heights = new Float32Array(s * s);

  for (let y = 0; y < s; y++) {
    const v = y / s;
    for (let x = 0; x < s; x++) {
      const u = x / s;
      const macro = fbmPeriodic(u, v, 5, 5, pal.seed);
      const tuft = voronoiPeriodic(u, v, 11, 11, pal.seed + 19);
      const leaf = voronoiPeriodic(u + 0.17, v - 0.13, 22, 22, pal.seed + 41);
      const fine = valueNoisePeriodic(u, v, 40, 40, pal.seed + 67);
      const leafDome =
        smoothstep(0.54, 0.04, tuft.d1) * 0.56 + smoothstep(0.46, 0.02, leaf.d1) * 0.44;
      const lit = clamp(leafDome * 0.72 + macro * 0.34 + (fine - 0.5) * 0.12, 0, 1);
      const mid = smoothstep(0.22, 0.58, lit);
      const tip = smoothstep(0.6, 0.94, lit);
      const darkPocket = 1 - smoothstep(0.08, 0.38, lit);

      const r = pal.dark.r + (pal.mid.r - pal.dark.r) * mid + (pal.tip.r - pal.mid.r) * tip;
      const g = pal.dark.g + (pal.mid.g - pal.dark.g) * mid + (pal.tip.g - pal.mid.g) * tip;
      const b = pal.dark.b + (pal.mid.b - pal.dark.b) * mid + (pal.tip.b - pal.mid.b) * tip;
      const shade = 1 - darkPocket * 0.18;
      const o = (y * s + x) * 4;
      albedoData[o] = Math.round(clamp(r * shade, 10, 220));
      albedoData[o + 1] = Math.round(clamp(g * shade, 10, 220));
      albedoData[o + 2] = Math.round(clamp(b * shade, 10, 220));
      albedoData[o + 3] = 255;

      const rough = clamp(0.92 - tip * 0.14 + darkPocket * 0.04, 0.78, 0.92);
      mrData[o] = 255;
      mrData[o + 1] = Math.round(rough * 255);
      mrData[o + 2] = 0;
      mrData[o + 3] = 255;
      heights[y * s + x] = clamp(0.14 + lit * 0.78, 0.08, 0.96);
    }
  }

  const normalData = bakeSobelNormals(heights, s, 3.2, true);
  return {
    albedo: renderer.uploadTexture({
      id: `${idPrefix}.albedo`,
      width: s,
      height: s,
      format: 'rgba8',
      colorSpace: 'srgb',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: albedoData,
    }),
    normal: renderer.uploadTexture({
      id: `${idPrefix}.normal`,
      width: s,
      height: s,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: normalData,
    }),
    mr: renderer.uploadTexture({
      id: `${idPrefix}.mr`,
      width: s,
      height: s,
      format: 'rgba8',
      colorSpace: 'linear',
      wrapS: 'repeat',
      wrapT: 'repeat',
      minFilter: 'linear-mipmap-linear',
      magFilter: 'linear',
      generateMipmaps: true,
      maxAnisotropy: 4,
      data: mrData,
    }),
  };
}

function appendCurvedBranch(
  acc: MeshAcc,
  start: Vec3Like,
  end: Vec3Like,
  rBottom: number,
  rTop: number,
  sides: number,
  rings: number,
  bendAmp: number,
): void {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const len = Math.hypot(dx, dy, dz) || 1;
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

  const baseVert = acc.pos.length / 3;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const rad = rBottom + (rTop - rBottom) * t;
    const bend = Math.sin(t * Math.PI) * bendAmp;
    const cx = start.x + dx * t + ux * bend;
    const cy = start.y + dy * t + uy * bend;
    const cz = start.z + dz * t + uz * bend;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = ux * ca + vx * sa;
      const ny = uy * ca + vy * sa;
      const nz = uz * ca + vz * sa;
      acc.pos.push(cx + nx * rad, cy + ny * rad, cz + nz * rad);
      acc.norm.push(nx, ny, nz);
      acc.uv.push(s / sides, t * 2);
    }
  }

  const stride = sides + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sides; s++) {
      const a = baseVert + r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      acc.idx.push(a, b, c, b, d, c);
    }
  }
}

function appendRootButtress(acc: MeshAcc, angle: number, baseR: number, height: number): void {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  appendCurvedBranch(
    acc,
    { x: ca * baseR * 0.4, y: height, z: sa * baseR * 0.4 },
    { x: ca * baseR * 1.48, y: -0.24, z: sa * baseR * 1.48 },
    baseR * 0.38,
    baseR * 0.14,
    5,
    2,
    0.08,
  );
}

/**
 * Curved 3×3 arched botanical leaf-spray card (8 tris) with spherical-blended crown normals
 * (`72%` outward from `crownCenter` + `28%` `+Y` sky bias) so multi-card canopies read full & lush
 * from top-down MOBA `-45°` AND side silhouettes with zero paper-flat creases.
 */
function appendCurvedLeafCard(
  acc: MeshAcc,
  center: Vec3Like,
  width: number,
  length: number,
  yaw: number,
  pitch: number,
  roll: number,
  arch: number,
  crownCenter: Vec3Like,
): void {
  const q = new Quaternion().fromEuler(pitch, yaw, roll);
  const p = new Vector3();
  const baseVert = acc.pos.length / 3;

  for (let iy = 0; iy < 3; iy++) {
    const v = iy * 0.5; // 0, 0.5, 1.0
    const lz = (v - 0.12) * length;
    const archY = Math.sin(v * Math.PI) * arch - v * v * arch * 0.28;
    for (let ix = 0; ix < 3; ix++) {
      const u = ix * 0.5; // 0, 0.5, 1.0
      const lx = (u - 0.5) * width;
      const cupY = -(Math.abs(u - 0.5) * 2) * Math.abs(arch) * 0.35;
      p.set(lx, archY + cupY, lz);
      q.rotateVector3(p, p);
      const wx = center.x + p.x;
      const wy = center.y + p.y;
      const wz = center.z + p.z;
      acc.pos.push(wx, wy, wz);

      // Outward canopy-blended normal (72% radial from crown center + 28% +Y)
      const ox = wx - crownCenter.x;
      const oy = wy - crownCenter.y;
      const oz = wz - crownCenter.z;
      const oLen = Math.hypot(ox, oy, oz) || 1;
      const nx = (ox / oLen) * 0.72;
      const ny = (oy / oLen) * 0.72 + 0.28;
      const nz = (oz / oLen) * 0.72;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      acc.norm.push(nx / nLen, ny / nLen, nz / nLen);
      acc.uv.push(u, v);
    }
  }

  for (let iy = 0; iy < 2; iy++) {
    for (let ix = 0; ix < 2; ix++) {
      const a = baseVert + iy * 3 + ix;
      const b = a + 1;
      const c = a + 3;
      const d = c + 1;
      acc.idx.push(a, c, b, b, c, d);
    }
  }
}

/** Species A: Tall gnarled oak (`7.8m`) with 6 primary boughs, 14 twigs & ~44 curved leaf-spray cards. */
export function buildTallCanopyOakMesh(id: string): SculptedTreeMeshes {
  const rng = new SeededRandom(1401);
  const trunk = createAcc();
  const canopy = createAcc();
  const h = 7.8;
  const crownCenter = { x: 0.12, y: 5.5, z: -0.05 };

  for (let r = 0; r < 5; r++) {
    appendRootButtress(trunk, (r / 5) * Math.PI * 2 + 0.3, 0.5, 1.45);
  }
  appendCurvedBranch(
    trunk,
    { x: 0, y: -0.12, z: 0 },
    { x: 0.16, y: h * 0.45, z: -0.1 },
    0.46,
    0.25,
    7,
    4,
    0.24,
  );

  const limbs = 6;
  for (let i = 0; i < limbs; i++) {
    const ang = (i / limbs) * Math.PI * 2 + (rng.nextFloat() - 0.5) * 0.35;
    const spread = 2.05 + rng.nextFloat() * 1.15;
    const tipY = h * (0.62 + (i % 3) * 0.12 + rng.nextFloat() * 0.05);
    const startY = h * (0.34 + (i % 2) * 0.09);
    const ex = Math.cos(ang) * spread;
    const ez = Math.sin(ang) * spread;
    appendCurvedBranch(
      trunk,
      { x: 0.1, y: startY, z: -0.06 },
      { x: ex, y: tipY, z: ez },
      0.2,
      0.065,
      5,
      3,
      0.24,
    );

    // 2–3 secondary twigs per bough (14 total) with 1 fuller card per twig
    const twigs = i < 2 ? 3 : 2;
    for (let tw = 0; tw < twigs; tw++) {
      const f = 0.58 + (tw / twigs) * 0.36;
      const sx = 0.1 + (ex - 0.1) * f;
      const sy = startY + (tipY - startY) * f;
      const sz = -0.06 + (ez + 0.06) * f;
      const tAng = ang + (tw % 2 === 0 ? 0.65 : -0.68) + (rng.nextFloat() - 0.5) * 0.25;
      const tLen = 0.9 + rng.nextFloat() * 0.6;
      const tx = sx + Math.cos(tAng) * tLen;
      const ty = sy + 0.45 + rng.nextFloat() * 0.5;
      const tz = sz + Math.sin(tAng) * tLen;
      appendCurvedBranch(
        trunk,
        { x: sx, y: sy, z: sz },
        { x: tx, y: ty, z: tz },
        0.07,
        0.026,
        4,
        2,
        0.1,
      );

      appendCurvedLeafCard(
        canopy,
        { x: tx, y: ty + 0.04, z: tz },
        2.5 + rng.nextFloat() * 0.38,
        2.65 + rng.nextFloat() * 0.38,
        tAng + 0.25 + (rng.nextFloat() - 0.5) * 0.35,
        -0.22 + (rng.nextFloat() - 0.5) * 0.26,
        (rng.nextFloat() - 0.5) * 0.42,
        0.4,
        crownCenter,
      );
    }
    // Outer limb apex fan
    appendCurvedLeafCard(
      canopy,
      { x: ex * 0.94, y: tipY + 0.14, z: ez * 0.94 },
      2.7,
      2.8,
      ang + (rng.nextFloat() - 0.5) * 0.4,
      -0.18,
      (rng.nextFloat() - 0.5) * 0.35,
      0.42,
      crownCenter,
    );
  }
  // Crown apex irregular multi-tier sprays (26 total cards)
  const apexCards: readonly [number, number, number, number, number, number][] = [
    [0.15, h * 0.92, -0.08, 0.2, -0.35, 0.15],
    [-0.55, h * 0.89, 0.35, 2.2, -0.24, -0.22],
    [0.65, h * 0.88, 0.42, -0.9, -0.2, 0.24],
    [0.08, h * 0.84, -0.78, 3.1, -0.28, -0.15],
    [0.42, h * 0.95, 0.12, 1.35, -0.42, 0.22],
    [-0.38, h * 0.93, -0.36, -2.15, -0.36, -0.18],
  ];
  for (const [cx, cy, cz, yaw, pitch, roll] of apexCards) {
    appendCurvedLeafCard(
      canopy,
      { x: cx, y: cy, z: cz },
      2.72,
      2.82,
      yaw,
      pitch,
      roll,
      0.44,
      crownCenter,
    );
  }

  return { trunk: finalizeAcc(trunk, `${id}.trunk`), canopy: finalizeAcc(canopy, `${id}.canopy`) };
}

/** Species B: Tiered mountain conifer/pine (`6.8m`) with 7 drooping whorls & ~38 needle-fan cards. */
export function buildMediumForestConiferMesh(id: string): SculptedTreeMeshes {
  const rng = new SeededRandom(2503);
  const trunk = createAcc();
  const canopy = createAcc();
  const h = 6.8;
  const crownCenter = { x: 0.04, y: 3.6, z: -0.02 };

  for (let r = 0; r < 4; r++) {
    appendRootButtress(trunk, (r / 4) * Math.PI * 2 + 0.5, 0.35, 1.0);
  }
  appendCurvedBranch(
    trunk,
    { x: 0, y: -0.12, z: 0 },
    { x: 0.06, y: h * 0.95, z: -0.04 },
    0.32,
    0.055,
    6,
    5,
    0.1,
  );

  const tierCounts: readonly number[] = [5, 5, 4, 4, 3, 3];
  for (let t = 0; t < tierCounts.length; t++) {
    const f = t / (tierCounts.length - 1);
    const y = h * (0.28 + f * 0.63);
    const rad = 2.38 * (1 - f * 0.64);
    const fronds = tierCounts[t] ?? 3;
    for (let k = 0; k < fronds; k++) {
      const ang = (k / fronds) * Math.PI * 2 + t * 0.68 + (rng.nextFloat() - 0.5) * 0.28;
      const dist = rad * (0.58 + rng.nextFloat() * 0.22);
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;
      appendCurvedBranch(
        trunk,
        { x: 0, y: y + 0.14, z: 0 },
        { x: bx, y: y - 0.34, z: bz },
        0.072,
        0.022,
        4,
        2,
        0.05,
      );
      // Outward-drooping fuller needle fan card anchored at bough origin
      appendCurvedLeafCard(
        canopy,
        { x: Math.cos(ang) * 0.25, y: y + 0.08, z: Math.sin(ang) * 0.25 },
        rad * 1.06 + 0.62,
        rad * 1.32 + 0.52,
        Math.PI * 0.5 - ang, // local +Z points along (cos(ang), sin(ang))
        0.44 + (1 - f) * 0.16, // drooping alpine bough pitch
        (rng.nextFloat() - 0.5) * 0.22,
        0.26,
        crownCenter,
      );
    }
  }
  // 2 spire tip needle cards (26 total cards)
  for (let s = 0; s < 2; s++) {
    const ang = s * Math.PI + 0.35;
    appendCurvedLeafCard(
      canopy,
      { x: 0.05, y: h * 0.89, z: -0.03 },
      1.2,
      1.6,
      ang,
      -0.82,
      (rng.nextFloat() - 0.5) * 0.18,
      0.18,
      crownCenter,
    );
  }

  return { trunk: finalizeAcc(trunk, `${id}.trunk`), canopy: finalizeAcc(canopy, `${id}.canopy`) };
}

/** Species C: Slender windswept leaning cliffside accent tree (`4.6m`, ~22 cards). */
export function buildSmallCliffAccentTreeMesh(id: string): SculptedTreeMeshes {
  const rng = new SeededRandom(1811);
  const trunk = createAcc();
  const canopy = createAcc();
  const crownCenter = { x: 0.85, y: 3.25, z: 0.18 };

  appendRootButtress(trunk, 0.2, 0.26, 0.72);
  appendRootButtress(trunk, 2.4, 0.24, 0.6);
  appendRootButtress(trunk, 4.3, 0.24, 0.6);
  appendCurvedBranch(
    trunk,
    { x: 0, y: -0.1, z: 0 },
    { x: 0.88, y: 2.38, z: 0.34 },
    0.23,
    0.125,
    6,
    4,
    0.34,
  );

  const tips: readonly [number, number, number, number, number, number][] = [
    [0.84, 2.3, 0.32, 1.65, 3.85, 0.58],
    [0.56, 1.85, 0.16, -0.45, 2.95, -0.52],
    [1.15, 2.95, 0.42, 0.72, 4.25, -0.68],
    [1.25, 3.1, 0.46, 1.15, 3.4, 1.25],
  ];
  for (let i = 0; i < tips.length; i++) {
    const t = tips[i];
    if (!t) continue;
    appendCurvedBranch(
      trunk,
      { x: t[0], y: t[1], z: t[2] },
      { x: t[3], y: t[4], z: t[5] },
      0.11,
      0.036,
      5,
      3,
      0.18,
    );
    const cards = i === 0 ? 7 : 5;
    for (let k = 0; k < cards; k++) {
      const ang = (k / cards) * Math.PI * 2 + i * 0.7;
      appendCurvedLeafCard(
        canopy,
        {
          x: t[3] + Math.cos(ang) * 0.35,
          y: t[4] + (rng.nextFloat() - 0.3) * 0.42,
          z: t[5] + Math.sin(ang) * 0.35,
        },
        1.75 + rng.nextFloat() * 0.4,
        1.9 + rng.nextFloat() * 0.4,
        ang + 0.4,
        -0.2 + (rng.nextFloat() - 0.5) * 0.38,
        (rng.nextFloat() - 0.5) * 0.42,
        0.3,
        crownCenter,
      );
    }
  }

  return { trunk: finalizeAcc(trunk, `${id}.trunk`), canopy: finalizeAcc(canopy, `${id}.canopy`) };
}

/** Species D: Sculpted crimson ornamental maple (`5.8m`, 5 forked boughs & ~36 crimson fan cards). */
export function buildCrimsonOrnamentalMapleMesh(id: string): SculptedTreeMeshes {
  const rng = new SeededRandom(3613);
  const trunk = createAcc();
  const canopy = createAcc();
  const crownCenter = { x: 0.2, y: 4.1, z: -0.1 };

  for (let r = 0; r < 4; r++) {
    appendRootButtress(trunk, (r / 4) * Math.PI * 2 + 0.1, 0.38, 1.05);
  }
  appendCurvedBranch(
    trunk,
    { x: 0, y: -0.1, z: 0 },
    { x: 0.3, y: 2.52, z: -0.12 },
    0.34,
    0.19,
    7,
    4,
    0.26,
  );

  const boughs: readonly [number, number, number][] = [
    [2.25, 3.88, 0.92],
    [-1.85, 4.12, 1.28],
    [0.55, 4.58, -2.02],
    [-1.55, 3.55, -1.45],
    [1.55, 4.92, -0.58],
  ];
  for (let i = 0; i < boughs.length; i++) {
    const b = boughs[i];
    if (!b) continue;
    const [ex, ey, ez] = b;
    appendCurvedBranch(
      trunk,
      { x: 0.26, y: 2.35, z: -0.1 },
      { x: ex, y: ey, z: ez },
      0.16,
      0.052,
      5,
      3,
      0.22,
    );
    const yaw = Math.atan2(ex, ez);
    // Forked secondary twig
    const fYaw = yaw + (i % 2 === 0 ? 0.72 : -0.72);
    const fx = ex * 0.68 + Math.sin(fYaw) * 0.85;
    const fy = ey + 0.42;
    const fz = ez * 0.68 + Math.cos(fYaw) * 0.85;
    appendCurvedBranch(
      trunk,
      { x: ex * 0.56 + 0.12, y: 2.35 + (ey - 2.35) * 0.56, z: ez * 0.56 - 0.05 },
      { x: fx, y: fy, z: fz },
      0.075,
      0.025,
      4,
      2,
      0.1,
    );

    // 4 wide layered horizontal-tiered crimson maple fan cards per bough
    for (let k = 0; k < 4; k++) {
      const a = yaw + (k / 4) * Math.PI * 2;
      const cx = k < 2 ? ex + Math.sin(a) * 0.52 : fx + Math.sin(a) * 0.46;
      const cy = (k < 2 ? ey : fy) + 0.06 + (k % 2) * 0.2;
      const cz = k < 2 ? ez + Math.cos(a) * 0.52 : fz + Math.cos(a) * 0.46;
      appendCurvedLeafCard(
        canopy,
        { x: cx, y: cy, z: cz },
        2.42 + rng.nextFloat() * 0.24,
        2.48 + rng.nextFloat() * 0.24,
        a,
        -0.08 + (rng.nextFloat() - 0.5) * 0.28,
        (rng.nextFloat() - 0.5) * 0.34,
        0.36,
        crownCenter,
      );
    }
  }
  // 4 upper crown tier cards (24 total)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    appendCurvedLeafCard(
      canopy,
      { x: 0.15 + Math.sin(a) * 0.65, y: 5.18 + (i % 2) * 0.26, z: -0.15 + Math.cos(a) * 0.65 },
      2.52,
      2.56,
      a,
      -0.16,
      (rng.nextFloat() - 0.5) * 0.28,
      0.34,
      crownCenter,
    );
  }

  return { trunk: finalizeAcc(trunk, `${id}.trunk`), canopy: finalizeAcc(canopy, `${id}.canopy`) };
}

/** Shrub 1: Irregular asymmetric bush with 11 fuller curved alpha-cutout leaf cards (~1.2m tall). */
export function buildLargeShrubMesh(id: string): Mesh {
  const rng = new SeededRandom(4409);
  const acc = createAcc();
  const crown = { x: 0, y: 0.42, z: 0 };

  for (let i = 0; i < 11; i++) {
    const ang = (i / 11) * Math.PI * 2 + (rng.nextFloat() - 0.5) * 0.35;
    const ring = i < 7 ? 0.32 + rng.nextFloat() * 0.26 : 0.08 + rng.nextFloat() * 0.18;
    const hBase = i < 7 ? 0.14 + rng.nextFloat() * 0.22 : 0.42 + rng.nextFloat() * 0.22;
    appendCurvedLeafCard(
      acc,
      { x: Math.cos(ang) * ring, y: hBase, z: Math.sin(ang) * ring },
      1.22 + rng.nextFloat() * 0.42,
      1.36 + rng.nextFloat() * 0.42,
      Math.PI * 0.5 - ang,
      i < 7 ? 0.32 + rng.nextFloat() * 0.26 : -0.35 + rng.nextFloat() * 0.28,
      (rng.nextFloat() - 0.5) * 0.42,
      0.26,
      crown,
    );
  }
  return finalizeAcc(acc, id);
}

/** Shrub 2: Low wall/cliff-hugging irregular shrub with 7 fuller curved alpha-cutout leaf cards (~0.75m tall). */
export function buildMediumShrubMesh(id: string): Mesh {
  const rng = new SeededRandom(4919);
  const acc = createAcc();
  const crown = { x: 0, y: 0.25, z: 0 };

  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2 + (rng.nextFloat() - 0.5) * 0.35;
    const ring = i < 4 ? 0.2 + rng.nextFloat() * 0.2 : 0.04 + rng.nextFloat() * 0.14;
    const hBase = i < 4 ? 0.1 + rng.nextFloat() * 0.14 : 0.28 + rng.nextFloat() * 0.16;
    appendCurvedLeafCard(
      acc,
      { x: Math.cos(ang) * ring, y: hBase, z: Math.sin(ang) * ring },
      0.92 + rng.nextFloat() * 0.32,
      1.04 + rng.nextFloat() * 0.32,
      Math.PI * 0.5 - ang,
      i < 4 ? 0.38 + rng.nextFloat() * 0.24 : -0.22 + rng.nextFloat() * 0.26,
      (rng.nextFloat() - 0.5) * 0.36,
      0.22,
      crown,
    );
  }
  return finalizeAcc(acc, id);
}

/** Groundcover 3: 8 radiating 3-segment arched fern frond cards mapping 1:1 onto `'fern-frond'` alpha cutout. */
export function buildFernGroundcoverMesh(id: string): Mesh {
  const acc = createAcc();
  const fronds = 8;
  for (let f = 0; f < fronds; f++) {
    const ang = (f / fronds) * Math.PI * 2 + (f % 2) * 0.24;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const sideX = -sa;
    const sideZ = ca;
    const len = 0.72 + (f % 3) * 0.18;
    const width = 0.44 + (f % 2) * 0.1;
    const baseV = acc.pos.length / 3;
    const segs = 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = t * len;
      const height = 0.04 + Math.sin(t * Math.PI * 0.78) * 0.46 - t * t * 0.16;
      const cx = ca * dist;
      const cz = sa * dist;
      const hw = width * 0.5;
      acc.pos.push(cx + sideX * hw, height, cz + sideZ * hw);
      acc.pos.push(cx - sideX * hw, height, cz - sideZ * hw);
      acc.norm.push(ca * 0.28, 0.96, sa * 0.28);
      acc.norm.push(ca * 0.28, 0.96, sa * 0.28);
      acc.uv.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const a = baseV + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      acc.idx.push(a, c, b, b, c, d);
    }
  }
  return finalizeAcc(acc, id);
}

/**
 * Low outward-tilted 4-card skirt clump (`0.34–0.54 m` tall) mapping 1:1 onto
 * `'fern-frond'` or `'wildflower-sprig'` alpha-cutout cards to soften tactical brush edges.
 */
export function buildBrushSkirtClumpMesh(id: string): Mesh {
  const acc = createAcc();
  const cards = 4;
  for (let i = 0; i < cards; i++) {
    const ang = (i / cards) * Math.PI * 2 + (i % 2 === 0 ? 0.14 : -0.18);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const sideX = -sa;
    const sideZ = ca;
    const len = 0.56 + (i % 2) * 0.16;
    const maxH = 0.34 + (i % 3) * 0.1;
    const width = 0.44 + (i % 2) * 0.08;
    const baseV = acc.pos.length / 3;
    const segs = 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = 0.04 + t * len;
      const height = 0.02 + Math.sin(t * Math.PI * 0.72) * maxH - t * t * 0.06;
      const cx = ca * dist;
      const cz = sa * dist;
      const hw = width * 0.5;
      acc.pos.push(cx + sideX * hw, height, cz + sideZ * hw);
      acc.pos.push(cx - sideX * hw, height, cz - sideZ * hw);
      acc.norm.push(ca * 0.38, 0.92, sa * 0.38);
      acc.norm.push(ca * 0.38, 0.92, sa * 0.38);
      acc.uv.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const a = baseV + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      acc.idx.push(a, c, b, b, c, d);
    }
  }
  return finalizeAcc(acc, id);
}

/**
 * Low layered 6-card broadleaf rosette (`0.28–0.46 m` tall) mapping 1:1 onto
 * `'broadleaf-rosette'` or `'volcanic-scrub'` alpha-cutout textures.
 */
export function buildBroadleafPlantMesh(id: string): Mesh {
  const acc = createAcc();
  const cards = 6;
  for (let i = 0; i < cards; i++) {
    const ang = (i / cards) * Math.PI * 2 + (i % 2 === 0 ? 0.16 : -0.2);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const sideX = -sa;
    const sideZ = ca;
    const len = 0.48 + (i % 3) * 0.11;
    const maxH = 0.28 + (i % 2) * 0.18;
    const width = 0.36 + (i % 2) * 0.1;
    const baseV = acc.pos.length / 3;
    const segs = 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = 0.02 + t * len;
      const height = 0.02 + Math.sin(t * Math.PI * 0.74) * maxH - t * t * 0.05;
      const cx = ca * dist;
      const cz = sa * dist;
      const hw = width * 0.5;
      acc.pos.push(cx + sideX * hw, height, cz + sideZ * hw);
      acc.pos.push(cx - sideX * hw, height, cz - sideZ * hw);
      acc.norm.push(ca * 0.34, 0.94, sa * 0.34);
      acc.norm.push(ca * 0.34, 0.94, sa * 0.34);
      acc.uv.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const a = baseV + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      acc.idx.push(a, c, b, b, c, d);
    }
  }
  return finalizeAcc(acc, id);
}

/**
 * Ground-hugging irregular multi-dome moss cushion (`0.06–0.18 m` tall) with soft upward
 * normals and UV mapping onto `'moss-cushion'` alpha cutouts (zero flat square decals).
 */
export function buildMossCushionMesh(id: string): Mesh {
  const acc = createAcc();
  const lobes: readonly [number, number, number, number, number][] = [
    [0.0, 0.0, 0.52, 0.16, 0.0],
    [0.24, 0.16, 0.36, 0.11, 0.7],
    [-0.22, -0.14, 0.34, 0.09, 2.1],
  ];
  for (let l = 0; l < lobes.length; l++) {
    const lb = lobes[l];
    if (!lb) continue;
    const [ox, oz, rad, peakH, rot] = lb;
    const baseV = acc.pos.length / 3;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (let iy = 0; iy < 3; iy++) {
      const v = iy * 0.5;
      for (let ix = 0; ix < 3; ix++) {
        const u = ix * 0.5;
        const lx = (u - 0.5) * rad * 2;
        const lz = (v - 0.5) * rad * 2;
        const rx = lx * c - lz * s;
        const rz = lx * s + lz * c;
        const dist = Math.hypot(u - 0.5, v - 0.5) * 2;
        const y = 0.02 + Math.max(0, 1 - dist * dist * 0.92) * peakH;
        acc.pos.push(ox + rx, y, oz + rz);
        const nx = rx * 0.65;
        const nz = rz * 0.65;
        const ny = 1.0;
        const len = Math.hypot(nx, ny, nz) || 1;
        acc.norm.push(nx / len, ny / len, nz / len);
        acc.uv.push(u, v);
      }
    }
    for (let iy = 0; iy < 2; iy++) {
      for (let ix = 0; ix < 2; ix++) {
        const a = baseV + iy * 3 + ix;
        const b = a + 1;
        const cIdx = a + 3;
        const d = cIdx + 1;
        acc.idx.push(a, cIdx, b, b, cIdx, d);
      }
    }
  }
  return finalizeAcc(acc, id);
}

/**
 * Multi-layered 7-card overhanging broadleaf & trailing vine drape cluster (`~1.4m` wide)
 * arching forward along `+Z` and drooping softly from `y=+0.26m` down to `y=-1.05m`
 * with upward-biased normals (`ny >= 0.45`) so cliff lips read plush and lushly draped.
 */
export function buildCliffOverhangFoliageMesh(id: string): Mesh {
  const acc = createAcc();
  const cards: readonly [number, number, number, number, number, number, number][] = [
    // [offsetX, startY, startZ, width, reachZ, dropY, yawOffset]
    [0.0, 0.24, -0.06, 0.72, 1.06, 0.92, 0.0],
    [-0.44, 0.18, -0.1, 0.62, 0.94, 0.82, -0.28],
    [0.44, 0.2, -0.1, 0.62, 0.92, 0.88, 0.26],
    [-0.2, 0.12, 0.04, 0.56, 1.14, 1.16, -0.12],
    [0.22, 0.14, 0.04, 0.56, 1.1, 1.08, 0.14],
    [-0.58, 0.26, -0.18, 0.52, 0.68, 0.52, -0.45],
    [0.58, 0.26, -0.18, 0.52, 0.7, 0.56, 0.44],
  ];
  const segs = 4;
  for (let i = 0; i < cards.length; i++) {
    const cDef = cards[i];
    if (!cDef) continue;
    const [ox, sy, sz, width, reachZ, dropY, yaw] = cDef;
    const ca = Math.cos(yaw);
    const sa = Math.sin(yaw);
    const sideX = ca;
    const sideZ = -sa;
    const baseV = acc.pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = t * reachZ;
      const cx = ox + sa * dist;
      const cz = sz + ca * dist;
      const cy = sy + Math.sin(t * Math.PI * 0.55) * 0.12 - Math.pow(t, 1.65) * dropY;
      const hw = width * 0.5 * (0.94 + 0.12 * Math.sin(t * Math.PI));
      const nx = sa * (0.38 + t * 0.28);
      const nz = ca * (0.38 + t * 0.28);
      const ny = 0.88 - t * 0.26;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      acc.pos.push(cx - sideX * hw, cy, cz - sideZ * hw);
      acc.pos.push(cx + sideX * hw, cy, cz + sideZ * hw);
      acc.norm.push(nx / nLen, ny / nLen, nz / nLen);
      acc.norm.push(nx / nLen, ny / nLen, nz / nLen);
      acc.uv.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const a = baseV + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      acc.idx.push(a, c, b, b, c, d);
    }
  }
  return finalizeAcc(acc, id);
}
