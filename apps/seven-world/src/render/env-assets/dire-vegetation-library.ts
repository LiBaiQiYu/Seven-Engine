import {
  Mesh,
  MeshPrimitive,
  createIndexArray,
  createInterleavedVertexBuffer,
} from '@ure/geometry';
import { clamp, smoothstep, Quaternion, SeededRandom, Vector3, type Vec3Like } from '@ure/math';
import type { ForwardRenderer } from '@ure/renderer-core';
import type { UploadedPbrTextureSet } from '../stage1-pbr-cache';
import type { BotanicalLeafCardBuffers, SculptedTreeMeshes } from './vegetation-asset-library';

export type DireLeafCardStyle = 'dire-crimson-canopy' | 'dire-dark-shrub';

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

interface DirePalette {
  readonly dark: Rgb;
  readonly mid: Rgb;
  readonly tip: Rgb;
  readonly twig: Rgb;
  readonly seed: number;
}

interface PaintState {
  readonly s: number;
  readonly albedo: Uint8Array;
  readonly heights: Float32Array;
  readonly rough: Float32Array;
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

function getDirePalette(style: DireLeafCardStyle): DirePalette {
  if (style === 'dire-crimson-canopy') {
    return {
      dark: { r: 62, g: 19, b: 22 },
      mid: { r: 122, g: 34, b: 29 },
      tip: { r: 178, g: 67, b: 44 },
      twig: { r: 42, g: 34, b: 32 },
      seed: 2131,
    };
  }
  return {
    dark: { r: 44, g: 20, b: 29 },
    mid: { r: 92, g: 32, b: 42 },
    tip: { r: 141, g: 56, b: 52 },
    twig: { r: 38, g: 30, b: 30 },
    seed: 2273,
  };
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
    st.albedo[o] = Math.round(clamp(r, 10, 235));
    st.albedo[o + 1] = Math.round(clamp(g, 10, 235));
    st.albedo[o + 2] = Math.round(clamp(b, 10, 235));
    st.albedo[o + 3] = Math.round(clamp(a, 0, 1) * 255);
    st.heights[i] = h;
    st.rough[i] = roughVal;
    return;
  }
  const srcA = clamp(a, 0, 1);
  const inv = 1 - srcA;
  st.albedo[o] = Math.round(clamp(r * srcA + (st.albedo[o] ?? 0) * inv, 10, 235));
  st.albedo[o + 1] = Math.round(clamp(g * srcA + (st.albedo[o + 1] ?? 0) * inv, 10, 235));
  st.albedo[o + 2] = Math.round(clamp(b * srcA + (st.albedo[o + 2] ?? 0) * inv, 10, 235));
  st.albedo[o + 3] = Math.round(clamp(Math.max(oldA, srcA), 0, 1) * 255);
  if (srcA > 0.25) {
    st.heights[i] = h * srcA + (st.heights[i] ?? 0.3) * inv;
    st.rough[i] = roughVal * srcA + (st.rough[i] ?? 0.88) * inv;
  }
}

function drawTwig(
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
  const aa = 1.5 / s;

  for (let py = minY; py <= maxY; py++) {
    const v = (py + 0.5) / s;
    for (let px = minX; px <= maxX; px++) {
      const u = (px + 0.5) / s;
      const t = clamp(((u - x0) * dx + (v - y0) * dy) / l2, 0, 1);
      const dist = Math.hypot(u - (x0 + dx * t), v - (y0 + dy * t));
      const rad = r0 + (r1 - r0) * t;
      const a = 1 - smoothstep(Math.max(0, rad - aa), rad + aa, dist);
      if (a > 0.004) {
        const shade = 0.84 + (1 - dist / Math.max(rad, 1e-4)) * 0.24;
        blendPixel(st, px, py, col.r * shade, col.g * shade, col.b * shade, a, 0.34, 0.91);
      }
    }
  }
}

function drawJaggedLeaf(
  st: PaintState,
  cx: number,
  cy: number,
  len: number,
  wid: number,
  angle: number,
  pal: DirePalette,
  tone: number,
): void {
  const s = st.s;
  const reach = len * 1.15 + wid * 0.65;
  const minX = Math.max(0, Math.floor((cx - reach) * s - 2));
  const maxX = Math.min(s - 1, Math.ceil((cx + reach) * s + 2));
  const minY = Math.max(0, Math.floor((cy - reach) * s - 2));
  const maxY = Math.min(s - 1, Math.ceil((cy + reach) * s + 2));
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const aa = 1.7 / s;

  for (let py = minY; py <= maxY; py++) {
    const v = (py + 0.5) / s;
    for (let px = minX; px <= maxX; px++) {
      const u = (px + 0.5) / s;
      const rx = u - cx;
      const ry = v - cy;
      const ly = rx * ca + ry * sa;
      const lx = -rx * sa + ry * ca;
      const t = ly / Math.max(len, 1e-5);
      if (t < -0.1 || t > 1.06) continue;
      const tc = clamp(t, 0, 1);
      const serrate = 1 + 0.22 * Math.sin(tc * Math.PI * 8.0);
      const halfW = wid * 0.5 * Math.pow(Math.sin(Math.pow(tc, 0.72) * Math.PI), 0.78) * serrate;
      const sdf = t < 0 || t > 1 ? Math.hypot(lx, Math.max(-ly, ly - len)) : Math.abs(lx) - halfW;
      const alpha = 1 - smoothstep(-aa, aa, sdf);
      if (alpha <= 0.004) continue;
      const absLat = Math.abs(lx) / Math.max(halfW, 1e-4);
      const midrib = 1 - smoothstep(0.02, 0.14, absLat);
      const tipLight = clamp(tone * 0.52 + tc * 0.36 + (1 - absLat) * 0.12, 0, 1);
      let col =
        tipLight < 0.5
          ? mixRgb(pal.dark, pal.mid, tipLight * 2)
          : mixRgb(pal.mid, pal.tip, (tipLight - 0.5) * 2);
      const veinShade = 1 - midrib * 0.16;
      col = { r: col.r * veinShade, g: col.g * veinShade, b: col.b * veinShade };
      blendPixel(
        st,
        px,
        py,
        col.r,
        col.g,
        col.b,
        alpha,
        clamp(0.42 + tone * 0.22 + (1 - absLat) * 0.18, 0.2, 0.96),
        clamp(0.91 - tipLight * 0.1, 0.8, 0.92),
      );
    }
  }
}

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
      if (filled[i] === 0 && nextFilled[i] === 1 && (st.albedo[i * 4 + 3] ?? 0) === 0) {
        const o = i * 4;
        st.albedo[o] = nextRgb[i * 3] ?? Math.round(fallback.r);
        st.albedo[o + 1] = nextRgb[i * 3 + 1] ?? Math.round(fallback.g);
        st.albedo[o + 2] = nextRgb[i * 3 + 2] ?? Math.round(fallback.b);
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

function bakeSobelNormals(heights: Float32Array, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const hAt = (ix: number, iy: number): number => {
    const wx = clamp(ix, 0, size - 1);
    const wy = clamp(iy, 0, size - 1);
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

/**
 * Pure CPU alpha-cutout Dire botanical card generator (non-black mipmap bleed, matte PBR).
 */
export function generateDireBotanicalCardBuffers(
  style: DireLeafCardStyle,
  size = 256,
): BotanicalLeafCardBuffers {
  const s = Math.max(16, Math.floor(size));
  const pal = getDirePalette(style);
  const rng = new SeededRandom(pal.seed * 17 + 11);
  const st: PaintState = {
    s,
    albedo: new Uint8Array(s * s * 4),
    heights: new Float32Array(s * s).fill(0.32),
    rough: new Float32Array(s * s).fill(0.88),
  };

  if (style === 'dire-crimson-canopy') {
    // Crooked charred bough + 17 jagged serrated deep-garnet/burnt-crimson/warm-rust leaves
    drawTwig(st, 0.5, 0.04, 0.46, 0.78, 0.02, 0.006, pal.twig);
    drawTwig(st, 0.48, 0.28, 0.2, 0.54, 0.013, 0.005, pal.twig);
    drawTwig(st, 0.48, 0.34, 0.78, 0.58, 0.013, 0.005, pal.twig);
    drawTwig(st, 0.47, 0.54, 0.26, 0.78, 0.01, 0.004, pal.twig);
    const leaves: readonly [number, number, number, number, number][] = [
      [0.24, 0.24, 0.24, 2.35, 0.2],
      [0.74, 0.26, 0.24, 0.76, 0.24],
      [0.39, 0.22, 0.25, 1.98, 0.18],
      [0.62, 0.24, 0.25, 1.15, 0.22],
      [0.18, 0.45, 0.26, 2.52, 0.4],
      [0.82, 0.46, 0.25, 0.62, 0.42],
      [0.34, 0.4, 0.28, 2.1, 0.36],
      [0.66, 0.42, 0.27, 1.0, 0.44],
      [0.49, 0.34, 0.26, 1.56, 0.3],
      [0.22, 0.62, 0.24, 2.26, 0.62],
      [0.76, 0.63, 0.24, 0.86, 0.64],
      [0.38, 0.56, 0.27, 1.92, 0.58],
      [0.61, 0.58, 0.26, 1.24, 0.62],
      [0.48, 0.52, 0.25, 1.62, 0.54],
      [0.32, 0.74, 0.22, 1.88, 0.78],
      [0.67, 0.74, 0.22, 1.28, 0.8],
      [0.48, 0.72, 0.24, 1.56, 0.92],
    ];
    for (let i = 0; i < leaves.length; i++) {
      const lv = leaves[i];
      if (!lv) continue;
      const len = lv[2] + rng.nextFloat() * 0.05;
      drawJaggedLeaf(st, lv[0], lv[1], len, len * 0.52, lv[3], pal, lv[4]);
    }
  } else {
    // Thorny dark-plum & burgundy bramble twigs + spikes + 13 clustered serrated leaves
    drawTwig(st, 0.5, 0.04, 0.32, 0.78, 0.022, 0.007, pal.twig);
    drawTwig(st, 0.5, 0.06, 0.72, 0.74, 0.02, 0.006, pal.twig);
    drawTwig(st, 0.42, 0.32, 0.16, 0.58, 0.013, 0.004, pal.twig);
    drawTwig(st, 0.62, 0.34, 0.86, 0.62, 0.013, 0.004, pal.twig);
    // Sharp dark thorns jutting off main stems
    drawTwig(st, 0.4, 0.28, 0.31, 0.34, 0.009, 0.002, pal.twig);
    drawTwig(st, 0.6, 0.26, 0.69, 0.32, 0.009, 0.002, pal.twig);
    drawTwig(st, 0.36, 0.5, 0.26, 0.56, 0.008, 0.002, pal.twig);
    drawTwig(st, 0.67, 0.52, 0.77, 0.58, 0.008, 0.002, pal.twig);

    const leaves: readonly [number, number, number, number, number][] = [
      [0.24, 0.28, 0.21, 2.38, 0.22],
      [0.74, 0.28, 0.2, 0.8, 0.24],
      [0.44, 0.24, 0.22, 1.88, 0.18],
      [0.58, 0.25, 0.22, 1.24, 0.2],
      [0.2, 0.48, 0.22, 2.55, 0.4],
      [0.82, 0.49, 0.21, 0.6, 0.42],
      [0.37, 0.44, 0.23, 2.05, 0.38],
      [0.64, 0.45, 0.23, 1.08, 0.44],
      [0.5, 0.42, 0.21, 1.56, 0.34],
      [0.29, 0.64, 0.21, 2.15, 0.64],
      [0.71, 0.65, 0.21, 0.96, 0.66],
      [0.49, 0.62, 0.22, 1.54, 0.68],
      [0.47, 0.76, 0.2, 1.62, 0.86],
    ];
    for (let i = 0; i < leaves.length; i++) {
      const lv = leaves[i];
      if (!lv) continue;
      drawJaggedLeaf(st, lv[0], lv[1], lv[2], lv[2] * 0.54, lv[3], pal, lv[4]);
    }
  }

  dilateTransparentRgb(st, pal.mid);

  const mrData = new Uint8Array(s * s * 4);
  for (let i = 0; i < s * s; i++) {
    const o = i * 4;
    mrData[o] = 255;
    mrData[o + 1] = Math.round(clamp(st.rough[i] ?? 0.88, 0.8, 0.92) * 255);
    mrData[o + 2] = 0;
    mrData[o + 3] = 255;
  }
  return {
    size: s,
    albedoData: st.albedo,
    normalData: bakeSobelNormals(st.heights, s, 2.9),
    mrData,
  };
}

/** Upload a pre-generated RGBA alpha-cutout Dire botanical card PBR texture buffer set. */
export function uploadDireBotanicalCardPbr(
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

export function createDireBotanicalCardPbr(
  renderer: ForwardRenderer,
  idPrefix: string,
  style: DireLeafCardStyle,
  size = 256,
): UploadedPbrTextureSet {
  return uploadDireBotanicalCardPbr(
    renderer,
    idPrefix,
    generateDireBotanicalCardBuffers(style, size),
  );
}

function appendBranch(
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

function appendRoot(acc: MeshAcc, angle: number, baseR: number, h: number): void {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  appendBranch(
    acc,
    { x: ca * baseR * 0.36, y: h, z: sa * baseR * 0.36 },
    { x: ca * baseR * 1.56, y: -0.26, z: sa * baseR * 1.56 },
    baseR * 0.36,
    baseR * 0.13,
    5,
    2,
    0.1,
  );
}

function appendCurvedCard(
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
    const v = iy * 0.5;
    const lz = (v - 0.12) * length;
    const archY = Math.sin(v * Math.PI) * arch - v * v * arch * 0.3;
    for (let ix = 0; ix < 3; ix++) {
      const u = ix * 0.5;
      const lx = (u - 0.5) * width;
      const cupY = -Math.abs(u - 0.5) * 2 * Math.abs(arch) * 0.35;
      p.set(lx, archY + cupY, lz);
      q.rotateVector3(p, p);
      const wx = center.x + p.x;
      const wy = center.y + p.y;
      const wz = center.z + p.z;
      acc.pos.push(wx, wy, wz);
      const ox = wx - crownCenter.x;
      const oy = wy - crownCenter.y;
      const oz = wz - crownCenter.z;
      const oLen = Math.hypot(ox, oy, oz) || 1;
      const nx = (ox / oLen) * 0.7;
      const ny = (oy / oLen) * 0.7 + 0.3;
      const nz = (oz / oLen) * 0.7;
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

/** 1. Gnarled Dire Crimson Tree (`6.4m`, 4 roots, 5 twisted boughs, 11 twigs & ~26 garnet cards). */
export function buildDireCrimsonTreeMesh(id: string): SculptedTreeMeshes {
  const rng = new SeededRandom(7103);
  const trunk = createAcc();
  const canopy = createAcc();
  const crown = { x: 0.25, y: 4.4, z: -0.15 };

  for (let r = 0; r < 4; r++) {
    appendRoot(trunk, (r / 4) * Math.PI * 2 + 0.35, 0.44, 1.3);
  }
  appendBranch(
    trunk,
    { x: 0, y: -0.14, z: 0 },
    { x: 0.34, y: 2.7, z: -0.2 },
    0.42,
    0.22,
    7,
    4,
    0.34,
  );

  const boughs: readonly [number, number, number][] = [
    [2.3, 4.15, 1.15],
    [-1.95, 4.35, 1.2],
    [0.65, 5.1, -2.05],
    [-1.75, 3.85, -1.55],
    [1.65, 5.45, -0.52],
  ];
  for (let i = 0; i < boughs.length; i++) {
    const b = boughs[i];
    if (!b) continue;
    const [ex, ey, ez] = b;
    appendBranch(
      trunk,
      { x: 0.28, y: 2.55, z: -0.16 },
      { x: ex, y: ey, z: ez },
      0.18,
      0.055,
      5,
      3,
      0.28,
    );
    const yaw = Math.atan2(ex, ez);
    const forks = i < 1 ? 3 : 2;
    for (let f = 0; f < forks; f++) {
      const fYaw = yaw + (f % 2 === 0 ? 0.68 : -0.72) + (rng.nextFloat() - 0.5) * 0.25;
      const t = 0.52 + f * 0.2;
      const sx = 0.28 + (ex - 0.28) * t;
      const sy = 2.55 + (ey - 2.55) * t;
      const sz = -0.16 + (ez + 0.16) * t;
      const tx = sx + Math.sin(fYaw) * 0.95;
      const ty = sy + 0.35 + rng.nextFloat() * 0.45;
      const tz = sz + Math.cos(fYaw) * 0.95;
      appendBranch(
        trunk,
        { x: sx, y: sy, z: sz },
        { x: tx, y: ty, z: tz },
        0.08,
        0.025,
        4,
        2,
        0.14,
      );
      appendCurvedCard(
        canopy,
        { x: tx, y: ty + 0.06, z: tz },
        2.15 + rng.nextFloat() * 0.35,
        2.35 + rng.nextFloat() * 0.35,
        fYaw + (rng.nextFloat() - 0.5) * 0.4,
        -0.12 + (rng.nextFloat() - 0.5) * 0.28,
        (rng.nextFloat() - 0.5) * 0.38,
        0.34,
        crown,
      );
    }
    // Outer drooping bough card
    appendCurvedCard(
      canopy,
      { x: ex * 0.92, y: ey + 0.12, z: ez * 0.92 },
      2.3,
      2.45,
      yaw,
      0.08 + (rng.nextFloat() - 0.5) * 0.2,
      (rng.nextFloat() - 0.5) * 0.32,
      0.38,
      crown,
    );
  }

  // Asymmetric high crown cards (21 total)
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    appendCurvedCard(
      canopy,
      { x: 0.22 + Math.sin(a) * 0.72, y: 5.5 + (i % 2) * 0.4, z: -0.18 + Math.cos(a) * 0.72 },
      2.2,
      2.38,
      a,
      -0.22,
      (rng.nextFloat() - 0.5) * 0.3,
      0.32,
      crown,
    );
  }
  return { trunk: finalizeAcc(trunk, `${id}.trunk`), canopy: finalizeAcc(canopy, `${id}.canopy`) };
}

/** 2. Lightning-split Charred Dire Tree (`5.8m`, twisted jagged bare limbs + 8 sparse relic cards). */
export function buildDireCharredTreeMesh(id: string): SculptedTreeMeshes {
  const rng = new SeededRandom(7529);
  const trunk = createAcc();
  const canopy = createAcc();
  const crown = { x: -0.2, y: 4.1, z: 0.15 };

  for (let r = 0; r < 4; r++) {
    appendRoot(trunk, (r / 4) * Math.PI * 2 + 0.65, 0.38, 1.12);
  }
  appendBranch(
    trunk,
    { x: 0, y: -0.14, z: 0 },
    { x: -0.28, y: 3.15, z: 0.18 },
    0.36,
    0.16,
    6,
    4,
    0.36,
  );
  // Split jagged spire top + 4 twisted clawed limbs
  const limbs: readonly [number, number, number, number, number, number][] = [
    [-0.24, 3.05, 0.14, -1.45, 5.4, 0.92],
    [-0.18, 2.75, 0.12, 1.85, 4.65, -0.84],
    [-0.12, 2.35, 0.08, -1.85, 3.7, -1.35],
    [-0.22, 2.95, 0.16, 0.95, 5.65, 1.25],
    [-0.28, 3.1, 0.18, -0.45, 4.85, -1.75],
  ];
  for (let i = 0; i < limbs.length; i++) {
    const l = limbs[i];
    if (!l) continue;
    appendBranch(
      trunk,
      { x: l[0], y: l[1], z: l[2] },
      { x: l[3], y: l[4], z: l[5] },
      0.13,
      0.032,
      5,
      3,
      0.24,
    );
    // Secondary dead fork claw
    const mx = (l[0] + l[3]) * 0.55;
    const my = (l[1] + l[4]) * 0.55;
    const mz = (l[2] + l[5]) * 0.55;
    appendBranch(
      trunk,
      { x: mx, y: my, z: mz },
      {
        x: mx + (rng.nextFloat() - 0.5) * 1.1,
        y: my + 0.72 + rng.nextFloat() * 0.45,
        z: mz + (rng.nextFloat() - 0.5) * 1.1,
      },
      0.06,
      0.018,
      4,
      2,
      0.1,
    );
    if (i < 4) {
      for (let k = 0; k < 2; k++) {
        appendCurvedCard(
          canopy,
          { x: l[3] * (0.86 + k * 0.14), y: l[4] - k * 0.3, z: l[5] * (0.86 + k * 0.14) },
          1.35 + rng.nextFloat() * 0.35,
          1.55 + rng.nextFloat() * 0.35,
          Math.atan2(l[3], l[5]) + (k === 0 ? -0.45 : 0.55),
          0.32 + rng.nextFloat() * 0.2,
          (rng.nextFloat() - 0.5) * 0.3,
          0.26,
          crown,
        );
      }
    }
  }
  return { trunk: finalizeAcc(trunk, `${id}.trunk`), canopy: finalizeAcc(canopy, `${id}.canopy`) };
}

/** 3. Dark Plum / Burgundy Asymmetric Dire Shrub (`1.0m` tall, 9 layered curved cards). */
export function buildDireDarkShrubMesh(id: string): Mesh {
  const rng = new SeededRandom(7877);
  const acc = createAcc();
  const crown = { x: 0, y: 0.38, z: 0 };
  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + (rng.nextFloat() - 0.5) * 0.36;
    const ring = i < 6 ? 0.28 + rng.nextFloat() * 0.22 : 0.08 + rng.nextFloat() * 0.14;
    const hBase = i < 6 ? 0.12 + rng.nextFloat() * 0.18 : 0.36 + rng.nextFloat() * 0.2;
    appendCurvedCard(
      acc,
      { x: Math.cos(ang) * ring, y: hBase, z: Math.sin(ang) * ring },
      1.06 + rng.nextFloat() * 0.34,
      1.2 + rng.nextFloat() * 0.32,
      Math.PI * 0.5 - ang,
      i < 6 ? 0.34 + rng.nextFloat() * 0.24 : -0.28 + rng.nextFloat() * 0.22,
      (rng.nextFloat() - 0.5) * 0.4,
      0.24,
      crown,
    );
  }
  return finalizeAcc(acc, id);
}

/** 4. Spiky arching Dire Thorn Bush (`0.95m` tall, crisscross thorny sprays — distinct from Dark Shrub). */
export function buildDireThornBushMesh(id: string): Mesh {
  const rng = new SeededRandom(8011);
  const acc = createAcc();
  const crown = { x: 0, y: 0.45, z: 0 };
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + (rng.nextFloat() - 0.5) * 0.42;
    const tall = i % 2 === 0;
    appendCurvedCard(
      acc,
      { x: Math.cos(ang) * (tall ? 0.14 : 0.32), y: tall ? 0.18 : 0.08, z: Math.sin(ang) * 0.2 },
      0.72 + rng.nextFloat() * 0.24,
      tall ? 1.32 + rng.nextFloat() * 0.28 : 1.05 + rng.nextFloat() * 0.24,
      Math.PI * 0.5 - ang + (rng.nextFloat() - 0.5) * 0.5,
      tall ? -0.52 + rng.nextFloat() * 0.24 : 0.26 + rng.nextFloat() * 0.24,
      (rng.nextFloat() - 0.5) * 0.5,
      0.32,
      crown,
    );
  }
  return finalizeAcc(acc, id);
}
