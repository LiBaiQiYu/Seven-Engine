import { Vector3, type Vec3Like } from '@ure/math';
import type { Mesh } from './mesh';
import type { IndexArray } from './types';

/** Mutable RGBA color target for allocation-free pixel buffer sampling. */
export interface MutableColorLike {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Reusable surface sample produced by `MeshSurfaceSampler.sample` (zero per-sample allocation). */
export interface SurfaceSample {
  readonly position: Vector3;
  readonly normal: Vector3;
  readonly uv: { x: number; y: number };
  readonly color: { r: number; g: number; b: number; a: number };
  triangleIndex: number;
}

/** Allocate a zero-initialized `SurfaceSample` scratch container. */
export function createSurfaceSample(): SurfaceSample {
  return {
    position: new Vector3(),
    normal: new Vector3(0, 1, 0),
    uv: { x: 0, y: 0 },
    color: { r: 1, g: 1, b: 1, a: 1 },
    triangleIndex: 0,
  };
}

/** Tightly packed RGBA8 pixel buffer for CPU UV color/density sampling (e.g. decoded glTF `baseColor`). */
export interface SurfacePixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
  /** When `true` (default), RGB channels are treated as IEC sRGB and linearized on sample. */
  readonly srgb?: boolean | undefined;
}

export interface SurfacePixelSampleOptions {
  readonly wrap?: 'repeat' | 'clamp' | undefined;
  readonly filter?: 'bilinear' | 'nearest' | undefined;
  /** Override buffer `srgb` flag when sampling (defaults to `buffer.srgb ?? true`). */
  readonly linearize?: boolean | undefined;
}

/** Precomputed IEC 61966-2-1 sRGB byte -> linear float LUT (immutable, zero runtime allocation). */
const SRGB_TO_LINEAR_LUT: Float32Array = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    lut[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }
  return lut;
})();

function wrapCoord(v: number, mode: 'repeat' | 'clamp'): number {
  if (mode === 'clamp') return v <= 0 ? 0 : v >= 1 ? 1 : v;
  const f = v - Math.floor(v);
  return f < 0 ? f + 1 : f;
}

function readChannel(
  data: Uint8Array | Uint8ClampedArray,
  idx: number,
  linearize: boolean,
  isAlpha: boolean,
): number {
  const byte = data[idx] ?? 0;
  if (isAlpha || !linearize) return byte / 255;
  return SRGB_TO_LINEAR_LUT[byte] ?? 0;
}

/**
 * Sample a packed RGBA8 pixel buffer at normalized UV coordinates, writing RGBA in `[0, 1]` to `out`.
 * Supports repeat/clamp wrapping, nearest/bilinear filtering, and IEC sRGB -> linear decoding.
 */
export function samplePixelBuffer(
  buffer: SurfacePixelBuffer,
  u: number,
  v: number,
  out: MutableColorLike,
  options?: SurfacePixelSampleOptions,
): MutableColorLike {
  const w = buffer.width;
  const h = buffer.height;
  const data = buffer.data;
  if (w <= 0 || h <= 0 || data.length < w * h * 4) {
    out.r = 1;
    out.g = 1;
    out.b = 1;
    out.a = 1;
    return out;
  }
  const wrap = options?.wrap ?? 'repeat';
  const filter = options?.filter ?? 'bilinear';
  const linearize = options?.linearize ?? buffer.srgb ?? true;
  const uu = wrapCoord(u, wrap);
  const vv = wrapCoord(v, wrap);

  if (filter === 'nearest') {
    const px = Math.min(w - 1, Math.max(0, Math.floor(uu * w)));
    const py = Math.min(h - 1, Math.max(0, Math.floor(vv * h)));
    const o = (py * w + px) * 4;
    out.r = readChannel(data, o, linearize, false);
    out.g = readChannel(data, o + 1, linearize, false);
    out.b = readChannel(data, o + 2, linearize, false);
    out.a = readChannel(data, o + 3, linearize, true);
    return out;
  }

  const fx = uu * w - 0.5;
  const fy = vv * h - 0.5;
  const x0Raw = Math.floor(fx);
  const y0Raw = Math.floor(fy);
  const tx = fx - x0Raw;
  const ty = fy - y0Raw;
  const x1Raw = x0Raw + 1;
  const y1Raw = y0Raw + 1;
  const idxCoord = (c: number, size: number): number => {
    if (wrap === 'clamp') return c < 0 ? 0 : c >= size ? size - 1 : c;
    const m = c % size;
    return m < 0 ? m + size : m;
  };
  const x0 = idxCoord(x0Raw, w);
  const x1 = idxCoord(x1Raw, w);
  const y0 = idxCoord(y0Raw, h);
  const y1 = idxCoord(y1Raw, h);

  const o00 = (y0 * w + x0) * 4;
  const o10 = (y0 * w + x1) * 4;
  const o01 = (y1 * w + x0) * 4;
  const o11 = (y1 * w + x1) * 4;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  out.r =
    readChannel(data, o00, linearize, false) * w00 +
    readChannel(data, o10, linearize, false) * w10 +
    readChannel(data, o01, linearize, false) * w01 +
    readChannel(data, o11, linearize, false) * w11;
  out.g =
    readChannel(data, o00 + 1, linearize, false) * w00 +
    readChannel(data, o10 + 1, linearize, false) * w10 +
    readChannel(data, o01 + 1, linearize, false) * w01 +
    readChannel(data, o11 + 1, linearize, false) * w11;
  out.b =
    readChannel(data, o00 + 2, linearize, false) * w00 +
    readChannel(data, o10 + 2, linearize, false) * w10 +
    readChannel(data, o01 + 2, linearize, false) * w01 +
    readChannel(data, o11 + 2, linearize, false) * w11;
  out.a =
    readChannel(data, o00 + 3, linearize, true) * w00 +
    readChannel(data, o10 + 3, linearize, true) * w10 +
    readChannel(data, o01 + 3, linearize, true) * w01 +
    readChannel(data, o11 + 3, linearize, true) * w11;
  return out;
}

export interface MeshSurfaceSamplerOptions {
  /** Optional deterministic seed for internal Mulberry32 PRNG when no `rng` is passed to `sample`. */
  readonly seed?: number | undefined;
  /** Optional per-triangle sampling weight multiplier (return `<= 0` to exclude a triangle). */
  readonly triangleWeight?:
    ((triangleIndex: number, area: number, centroid: Vec3Like) => number) | undefined;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Area-weighted triangle surface sampler for `@ure/geometry` `Mesh` primitives (`GAP-A02` / `ADR-0133`).
 * Builds a cumulative distribution function (CDF) once, then draws zero-allocation barycentric
 * samples with interpolated position, normal, UV, and vertex color.
 */
export class MeshSurfaceSampler {
  public readonly triangleCount: number;
  public readonly totalArea: number;
  public readonly totalWeight: number;
  public readonly hasNormals: boolean;
  public readonly hasUv: boolean;
  public readonly hasColor: boolean;

  private readonly data: Float32Array;
  private readonly stride: number;
  private readonly posOffset: number;
  private readonly norOffset: number;
  private readonly uvOffset: number;
  private readonly colOffset: number;
  private readonly colComponents: number;
  private readonly indices: IndexArray | null;
  private readonly cdf: Float32Array;
  private readonly defaultRng: () => number;

  private constructor(
    data: Float32Array,
    stride: number,
    posOffset: number,
    norOffset: number,
    uvOffset: number,
    colOffset: number,
    colComponents: number,
    indices: IndexArray | null,
    cdf: Float32Array,
    triangleCount: number,
    totalArea: number,
    totalWeight: number,
    seed: number,
  ) {
    this.data = data;
    this.stride = stride;
    this.posOffset = posOffset;
    this.norOffset = norOffset;
    this.uvOffset = uvOffset;
    this.colOffset = colOffset;
    this.colComponents = colComponents;
    this.indices = indices;
    this.cdf = cdf;
    this.triangleCount = triangleCount;
    this.totalArea = totalArea;
    this.totalWeight = totalWeight;
    this.hasNormals = norOffset >= 0;
    this.hasUv = uvOffset >= 0;
    this.hasColor = colOffset >= 0;
    this.defaultRng = createMulberry32(seed);
  }

  /** Build a sampler from a `Mesh` primitive, returning `null` if no positive-weight triangles exist. */
  public static fromMesh(
    mesh: Mesh,
    primitiveIndex: number = 0,
    options?: MeshSurfaceSamplerOptions,
  ): MeshSurfaceSampler | null {
    const prim = mesh.primitives[primitiveIndex];
    if (!prim) return null;
    const attrs = prim.vertices.attributes;
    const pos = attrs.find((a) => a.semantic === 'POSITION');
    if (!pos) return null;
    const nor = attrs.find((a) => a.semantic === 'NORMAL');
    const uv = attrs.find((a) => a.semantic === 'TEXCOORD_0');
    const col = attrs.find((a) => a.semantic === 'COLOR_0');
    const stride = Math.max(1, Math.floor(pos.strideBytes / 4));
    const posOffset = Math.floor(pos.offsetBytes / 4);
    const data = prim.vertices.data;
    const indices = prim.indices ?? null;
    const elemCount = indices ? indices.length : prim.vertices.vertexCount;
    const triCount = Math.floor(elemCount / 3);
    if (triCount <= 0) return null;

    const cdf = new Float32Array(triCount);
    const centroid = { x: 0, y: 0, z: 0 };
    const weightFn = options?.triangleWeight;
    let totalArea = 0;
    let totalWeight = 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = indices ? (indices[t * 3] ?? 0) : t * 3;
      const i1 = indices ? (indices[t * 3 + 1] ?? 0) : t * 3 + 1;
      const i2 = indices ? (indices[t * 3 + 2] ?? 0) : t * 3 + 2;
      const a = i0 * stride + posOffset;
      const b = i1 * stride + posOffset;
      const c = i2 * stride + posOffset;
      const ax = data[a] ?? 0;
      const ay = data[a + 1] ?? 0;
      const az = data[a + 2] ?? 0;
      const bx = data[b] ?? 0;
      const by = data[b + 1] ?? 0;
      const bz = data[b + 2] ?? 0;
      const cx = data[c] ?? 0;
      const cy = data[c + 1] ?? 0;
      const cz = data[c + 2] ?? 0;
      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;
      const area =
        Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx) * 0.5;
      totalArea += area;
      let w = area;
      if (weightFn && area > 0) {
        centroid.x = (ax + bx + cx) / 3;
        centroid.y = (ay + by + cy) / 3;
        centroid.z = (az + bz + cz) / 3;
        const mult = weightFn(t, area, centroid);
        w = mult > 0 && Number.isFinite(mult) ? area * mult : 0;
      }
      totalWeight += w;
      cdf[t] = totalWeight;
    }

    if (totalWeight <= 1e-12) return null;
    return new MeshSurfaceSampler(
      data,
      stride,
      posOffset,
      nor ? Math.floor(nor.offsetBytes / 4) : -1,
      uv ? Math.floor(uv.offsetBytes / 4) : -1,
      col ? Math.floor(col.offsetBytes / 4) : -1,
      col ? col.components : 0,
      indices,
      cdf,
      triCount,
      totalArea,
      totalWeight,
      options?.seed ?? 1,
    );
  }

  /** Draw one area-weighted random surface sample into `out` with zero allocations. */
  public sample(out: SurfaceSample, rng: () => number = this.defaultRng): SurfaceSample {
    const target = rng() * this.totalWeight;
    let lo = 0;
    let hi = this.triangleCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.cdf[mid] ?? 0) < target) lo = mid + 1;
      else hi = mid;
    }
    const tri = lo;
    const indices = this.indices;
    const i0 = indices ? (indices[tri * 3] ?? 0) : tri * 3;
    const i1 = indices ? (indices[tri * 3 + 1] ?? 0) : tri * 3 + 1;
    const i2 = indices ? (indices[tri * 3 + 2] ?? 0) : tri * 3 + 2;
    const s1 = Math.sqrt(rng());
    const r2 = rng();
    const w0 = 1 - s1;
    const w1 = s1 * (1 - r2);
    const w2 = s1 * r2;
    const d = this.data;
    const stride = this.stride;
    const o0 = i0 * stride;
    const o1 = i1 * stride;
    const o2 = i2 * stride;
    const po = this.posOffset;
    const ax = d[o0 + po] ?? 0;
    const ay = d[o0 + po + 1] ?? 0;
    const az = d[o0 + po + 2] ?? 0;
    const bx = d[o1 + po] ?? 0;
    const by = d[o1 + po + 1] ?? 0;
    const bz = d[o1 + po + 2] ?? 0;
    const cx = d[o2 + po] ?? 0;
    const cy = d[o2 + po + 1] ?? 0;
    const cz = d[o2 + po + 2] ?? 0;

    out.triangleIndex = tri;
    out.position.set(
      ax * w0 + bx * w1 + cx * w2,
      ay * w0 + by * w1 + cy * w2,
      az * w0 + bz * w1 + cz * w2,
    );

    if (this.norOffset >= 0) {
      const no = this.norOffset;
      out.normal.set(
        (d[o0 + no] ?? 0) * w0 + (d[o1 + no] ?? 0) * w1 + (d[o2 + no] ?? 0) * w2,
        (d[o0 + no + 1] ?? 0) * w0 + (d[o1 + no + 1] ?? 0) * w1 + (d[o2 + no + 1] ?? 0) * w2,
        (d[o0 + no + 2] ?? 0) * w0 + (d[o1 + no + 2] ?? 0) * w1 + (d[o2 + no + 2] ?? 0) * w2,
      );
    } else {
      out.normal.set(0, 0, 0);
    }
    if (out.normal.lengthSq() < 1e-10) {
      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;
      out.normal.set(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
    }
    if (out.normal.lengthSq() < 1e-12) out.normal.set(0, 1, 0);
    else out.normal.normalize();

    if (this.uvOffset >= 0) {
      const uo = this.uvOffset;
      out.uv.x = (d[o0 + uo] ?? 0) * w0 + (d[o1 + uo] ?? 0) * w1 + (d[o2 + uo] ?? 0) * w2;
      out.uv.y =
        (d[o0 + uo + 1] ?? 0) * w0 + (d[o1 + uo + 1] ?? 0) * w1 + (d[o2 + uo + 1] ?? 0) * w2;
    } else {
      out.uv.x = 0;
      out.uv.y = 0;
    }

    if (this.colOffset >= 0) {
      const co = this.colOffset;
      out.color.r = (d[o0 + co] ?? 1) * w0 + (d[o1 + co] ?? 1) * w1 + (d[o2 + co] ?? 1) * w2;
      out.color.g =
        (d[o0 + co + 1] ?? 1) * w0 + (d[o1 + co + 1] ?? 1) * w1 + (d[o2 + co + 1] ?? 1) * w2;
      out.color.b =
        (d[o0 + co + 2] ?? 1) * w0 + (d[o1 + co + 2] ?? 1) * w1 + (d[o2 + co + 2] ?? 1) * w2;
      out.color.a =
        this.colComponents >= 4
          ? (d[o0 + co + 3] ?? 1) * w0 + (d[o1 + co + 3] ?? 1) * w1 + (d[o2 + co + 3] ?? 1) * w2
          : 1;
    } else {
      out.color.r = 1;
      out.color.g = 1;
      out.color.b = 1;
      out.color.a = 1;
    }
    return out;
  }

  /** Draw `count` samples using a single reused `SurfaceSample` instance. */
  public sampleMany(
    count: number,
    visitor: (sample: Readonly<SurfaceSample>, index: number) => void,
    rng?: () => number,
  ): void {
    const scratch = createSurfaceSample();
    const safe = Math.max(0, Math.floor(count));
    for (let i = 0; i < safe; i++) {
      visitor(this.sample(scratch, rng), i);
    }
  }
}
