import type { CubemapDesc, CubemapMipLevel, TextureDesc } from './handles';

const PI = Math.PI;
const TWO_PI = Math.PI * 2;
const F32_VIEW = new Float32Array(1);
const U32_VIEW = new Uint32Array(F32_VIEW.buffer);

/** Convert a 32-bit IEEE-754 float into a finite 16-bit IEEE-754 binary16 bit pattern. */
export function float32ToFloat16(value: number): number {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 0 : value > 0 ? 0x7bff : 0xfbff;
  if (value > 65504) value = 65504;
  else if (value < -65504) value = -65504;

  F32_VIEW[0] = value;
  const bits = U32_VIEW[0] ?? 0;
  const sign = (bits >>> 16) & 0x8000;
  let mantissa = bits & 0x007fffff;
  let exp = ((bits >>> 23) & 0xff) - 127 + 15;

  if (exp >= 31) return sign | 0x7bff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mantissa = (mantissa | 0x00800000) >>> (1 - exp);
    if (mantissa & 0x00001000) mantissa += 0x00002000;
    return sign | (mantissa >>> 13);
  }
  if (mantissa & 0x00001000) {
    mantissa += 0x00002000;
    if (mantissa & 0x00800000) {
      mantissa = 0;
      exp += 1;
      if (exp >= 31) return sign | 0x7bff;
    }
  }
  return sign | (exp << 10) | (mantissa >>> 13);
}

/** Decode a 16-bit IEEE-754 binary16 bit pattern back to a JavaScript number. */
export function float16ToFloat32(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exp = (half >>> 10) & 0x1f;
  const frac = half & 0x03ff;
  if (exp === 0) return sign * Math.pow(2, -14) * (frac / 1024);
  if (exp === 31) return frac === 0 ? sign * Infinity : NaN;
  return sign * Math.pow(2, exp - 15) * (1 + frac / 1024);
}

/** Linear equirectangular HDR environment image (structurally compatible with `@ure/assets` `HdrImageData`). */
export interface HdrEnvironmentSource {
  readonly width: number;
  readonly height: number;
  /** Tightly packed linear RGBA float32 pixels (`width * height * 4`). */
  readonly data: Float32Array;
}

export interface BakeHdrEnvironmentOptions {
  readonly id?: string | undefined;
  /** Base face size in pixels (power of two, default `64`). */
  readonly cubemapSize?: number | undefined;
  /** Number of roughness mip levels (default `5`: roughness 0, 0.25, 0.5, 0.75, 1.0). */
  readonly mipLevels?: number | undefined;
  /** Hammersley GGX samples per cubemap texel for rough mips (default `32`). */
  readonly prefilterSamples?: number | undefined;
  /** BRDF LUT resolution (default `64`). */
  readonly brdfLutSize?: number | undefined;
  /** BRDF LUT integration samples per texel (default `64`). */
  readonly brdfLutSamples?: number | undefined;
}

export interface BakedHdrEnvironment {
  readonly id: string;
  readonly prefilteredCubemap: CubemapDesc;
  /** L2 Spherical Harmonics diffuse irradiance (`9 * 3 = 27` floats, cosine-convolved and divided by `PI`). */
  readonly irradianceSh: Float32Array;
  /** Height-correlated Smith GGX split-sum BRDF LUT (`rgba16f`, R = scale, G = bias). */
  readonly brdfLut: TextureDesc;
}

function radicalInverseVdC(bits: number): number {
  let b = bits >>> 0;
  b = ((b << 16) | (b >>> 16)) >>> 0;
  b = (((b & 0x55555555) << 1) | ((b & 0xaaaaaaaa) >>> 1)) >>> 0;
  b = (((b & 0x33333333) << 2) | ((b & 0xcccccccc) >>> 2)) >>> 0;
  b = (((b & 0x0f0f0f0f) << 4) | ((b & 0xf0f0f0f0) >>> 4)) >>> 0;
  b = (((b & 0x00ff00ff) << 8) | ((b & 0xff00ff00) >>> 8)) >>> 0;
  return b * 2.3283064365386963e-10;
}

/** Generate a deterministic height-correlated Smith GGX split-sum BRDF LUT (`rgba16f`). */
export function generateBrdfLut(
  size: number = 64,
  sampleCount: number = 64,
  id: string = '__ure_brdf_lut__',
): TextureDesc {
  const dim = Math.max(8, Math.floor(size));
  const samples = Math.max(8, Math.floor(sampleCount));
  const data = new Uint16Array(dim * dim * 4);
  const halfOne = float32ToFloat16(1);

  for (let y = 0; y < dim; y++) {
    const roughness = Math.max((y + 0.5) / dim, 1e-4);
    const a = roughness * roughness;
    const a2 = a * a;
    for (let x = 0; x < dim; x++) {
      const nDotV = Math.max((x + 0.5) / dim, 1e-4);
      const vx = Math.sqrt(Math.max(0, 1 - nDotV * nDotV));
      const vz = nDotV;
      let scale = 0;
      let bias = 0;

      for (let i = 0; i < samples; i++) {
        const xi1 = i / samples;
        const xi2 = radicalInverseVdC(i);
        const phi = TWO_PI * xi1;
        const cosTheta = Math.sqrt((1 - xi2) / (1 + (a2 - 1) * xi2));
        const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
        const hx = sinTheta * Math.cos(phi);
        const hz = cosTheta;

        const vDotH = vx * hx + vz * hz;
        const lz = 2 * vDotH * hz - vz;
        if (lz > 0 && vDotH > 0) {
          const ggxV = lz * Math.sqrt(nDotV * nDotV * (1 - a2) + a2);
          const ggxL = nDotV * Math.sqrt(lz * lz * (1 - a2) + a2);
          const vSmith = 0.5 / Math.max(ggxV + ggxL, 1e-7);
          const vis = (4 * vSmith * lz * vDotH) / Math.max(hz, 1e-6);
          const fc = Math.pow(Math.max(0, 1 - vDotH), 5);
          scale += (1 - fc) * vis;
          bias += fc * vis;
        }
      }

      const idx = (y * dim + x) * 4;
      data[idx] = float32ToFloat16(Math.max(0, Math.min(1, scale / samples)));
      data[idx + 1] = float32ToFloat16(Math.max(0, Math.min(1, bias / samples)));
      data[idx + 2] = 0;
      data[idx + 3] = halfOne;
    }
  }

  return {
    id,
    width: dim,
    height: dim,
    format: 'rgba16f',
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data,
  };
}

function sampleEquirect(
  src: HdrEnvironmentSource,
  dx: number,
  dy: number,
  dz: number,
  out: Float32Array,
): void {
  const u = Math.atan2(dz, dx) / TWO_PI + 0.5;
  const v = Math.acos(Math.max(-1, Math.min(1, dy))) / PI;
  const fx = u * src.width - 0.5;
  const fy = v * src.height - 0.5;
  const x0 = ((Math.floor(fx) % src.width) + src.width) % src.width;
  const x1 = (x0 + 1) % src.width;
  const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(fy)));
  const y1 = Math.max(0, Math.min(src.height - 1, y0 + 1));
  const tx = fx - Math.floor(fx);
  const ty = Math.max(0, Math.min(1, fy - Math.floor(fy)));

  const d = src.data;
  const i00 = (y0 * src.width + x0) * 4;
  const i10 = (y0 * src.width + x1) * 4;
  const i01 = (y1 * src.width + x0) * 4;
  const i11 = (y1 * src.width + x1) * 4;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  out[0] = (d[i00] ?? 0) * w00 + (d[i10] ?? 0) * w10 + (d[i01] ?? 0) * w01 + (d[i11] ?? 0) * w11;
  out[1] =
    (d[i00 + 1] ?? 0) * w00 +
    (d[i10 + 1] ?? 0) * w10 +
    (d[i01 + 1] ?? 0) * w01 +
    (d[i11 + 1] ?? 0) * w11;
  out[2] =
    (d[i00 + 2] ?? 0) * w00 +
    (d[i10 + 2] ?? 0) * w10 +
    (d[i01 + 2] ?? 0) * w01 +
    (d[i11 + 2] ?? 0) * w11;
}

function cubeFaceDirection(face: number, u: number, v: number, out: Float32Array): void {
  let x = 0;
  let y = 0;
  let z = 0;
  if (face === 0) {
    x = 1;
    y = -v;
    z = -u;
  } else if (face === 1) {
    x = -1;
    y = -v;
    z = u;
  } else if (face === 2) {
    x = u;
    y = 1;
    z = v;
  } else if (face === 3) {
    x = u;
    y = -1;
    z = -v;
  } else if (face === 4) {
    x = u;
    y = -v;
    z = 1;
  } else {
    x = -u;
    y = -v;
    z = -1;
  }
  const inv = 1 / Math.hypot(x, y, z);
  out[0] = x * inv;
  out[1] = y * inv;
  out[2] = z * inv;
}

function shBasis(x: number, y: number, z: number, out: Float32Array): void {
  out[0] = 0.28209479177387814;
  out[1] = 0.4886025119029199 * y;
  out[2] = 0.4886025119029199 * z;
  out[3] = 0.4886025119029199 * x;
  out[4] = 1.0925484305920792 * x * y;
  out[5] = 1.0925484305920792 * y * z;
  out[6] = 0.31539156525252005 * (3 * z * z - 1);
  out[7] = 1.0925484305920792 * x * z;
  out[8] = 0.5462742152960396 * (x * x - y * y);
}

/** Evaluate cosine-convolved L2 SH diffuse irradiance (`E(N) / PI`) on CPU. */
export function evaluateIrradianceSh(
  sh: Float32Array,
  nx: number,
  ny: number,
  nz: number,
): [number, number, number] {
  const b = new Float32Array(9);
  shBasis(nx, ny, nz, b);
  let r = 0;
  let g = 0;
  let bl = 0;
  for (let k = 0; k < 9; k++) {
    const w = b[k] ?? 0;
    r += (sh[k * 3] ?? 0) * w;
    g += (sh[k * 3 + 1] ?? 0) * w;
    bl += (sh[k * 3 + 2] ?? 0) * w;
  }
  return [Math.max(0, r), Math.max(0, g), Math.max(0, bl)];
}

function projectIrradianceSh(src: HdrEnvironmentSource): Float32Array {
  const gw = Math.min(src.width, 128);
  const gh = Math.min(src.height, 64);
  const sh = new Float32Array(27);
  const basis = new Float32Array(9);
  const sample = new Float32Array(3);
  let totalOmega = 0;

  for (let y = 0; y < gh; y++) {
    const theta = ((y + 0.5) / gh) * PI;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    const dOmega = (TWO_PI / gw) * (PI / gh) * sinTheta;
    for (let x = 0; x < gw; x++) {
      const phi = ((x + 0.5) / gw - 0.5) * TWO_PI;
      const dx = sinTheta * Math.cos(phi);
      const dy = cosTheta;
      const dz = sinTheta * Math.sin(phi);
      sampleEquirect(src, dx, dy, dz, sample);
      shBasis(dx, dy, dz, basis);
      totalOmega += dOmega;
      for (let k = 0; k < 9; k++) {
        const w = (basis[k] ?? 0) * dOmega;
        sh[k * 3] = (sh[k * 3] ?? 0) + (sample[0] ?? 0) * w;
        sh[k * 3 + 1] = (sh[k * 3 + 1] ?? 0) + (sample[1] ?? 0) * w;
        sh[k * 3 + 2] = (sh[k * 3 + 2] ?? 0) + (sample[2] ?? 0) * w;
      }
    }
  }

  const norm = totalOmega > 0 ? (4 * PI) / totalOmega : 1;
  const bandWeights = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25];
  for (let k = 0; k < 9; k++) {
    const scale = norm * (bandWeights[k] ?? 0);
    sh[k * 3] = (sh[k * 3] ?? 0) * scale;
    sh[k * 3 + 1] = (sh[k * 3 + 1] ?? 0) * scale;
    sh[k * 3 + 2] = (sh[k * 3 + 2] ?? 0) * scale;
  }
  return sh;
}

/** Bake an equirectangular linear HDR image into a GGX prefiltered cubemap, L2 SH irradiance, and BRDF LUT. */
export function bakeHdrEnvironment(
  source: HdrEnvironmentSource,
  options: BakeHdrEnvironmentOptions = {},
): BakedHdrEnvironment {
  if (
    source.width < 2 ||
    source.height < 2 ||
    source.data.length < source.width * source.height * 4
  ) {
    throw new Error(
      'bakeHdrEnvironment requires a valid RGBA Float32Array equirectangular source.',
    );
  }
  const id = options.id ?? 'hdr-env';
  const baseSize = Math.max(4, Math.floor(options.cubemapSize ?? 64));
  const maxMips = Math.floor(Math.log2(baseSize)) + 1;
  const mipLevels = Math.max(1, Math.min(maxMips, Math.floor(options.mipLevels ?? 5)));
  const sampleCount = Math.max(8, Math.floor(options.prefilterSamples ?? 32));
  const halfOne = float32ToFloat16(1);

  const dir = new Float32Array(3);
  const sample = new Float32Array(3);
  const mips: CubemapMipLevel[] = [];

  for (let mip = 0; mip < mipLevels; mip++) {
    const size = Math.max(1, baseSize >> mip);
    const roughness = mipLevels > 1 ? mip / (mipLevels - 1) : 0;
    const a = roughness * roughness;
    const a2 = a * a;
    const faces: Uint16Array[] = [];

    for (let face = 0; face < 6; face++) {
      const buf = new Uint16Array(size * size * 4);
      for (let y = 0; y < size; y++) {
        const v = (2 * (y + 0.5)) / size - 1;
        for (let x = 0; x < size; x++) {
          const u = (2 * (x + 0.5)) / size - 1;
          cubeFaceDirection(face, u, v, dir);
          const nx = dir[0] ?? 0;
          const ny = dir[1] ?? 0;
          const nz = dir[2] ?? 1;

          let r = 0;
          let g = 0;
          let b = 0;
          if (roughness < 1e-4) {
            sampleEquirect(source, nx, ny, nz, sample);
            r = sample[0] ?? 0;
            g = sample[1] ?? 0;
            b = sample[2] ?? 0;
          } else {
            const upX = Math.abs(ny) < 0.999 ? 0 : 1;
            const upY = Math.abs(ny) < 0.999 ? 1 : 0;
            const upZ = 0;
            let tx = upY * nz - upZ * ny;
            let ty = upZ * nx - upX * nz;
            let tz = upX * ny - upY * nx;
            const tInv = 1 / Math.max(1e-6, Math.hypot(tx, ty, tz));
            tx *= tInv;
            ty *= tInv;
            tz *= tInv;
            const bx = ny * tz - nz * ty;
            const by = nz * tx - nx * tz;
            const bz = nx * ty - ny * tx;

            let totalWeight = 0;
            for (let i = 0; i < sampleCount; i++) {
              const xi1 = i / sampleCount;
              const xi2 = radicalInverseVdC(i);
              const phi = TWO_PI * xi1;
              const cosTheta = Math.sqrt((1 - xi2) / (1 + (a2 - 1) * xi2));
              const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
              const hxLocal = sinTheta * Math.cos(phi);
              const hyLocal = sinTheta * Math.sin(phi);
              const hx = tx * hxLocal + bx * hyLocal + nx * cosTheta;
              const hy = ty * hxLocal + by * hyLocal + ny * cosTheta;
              const hz = tz * hxLocal + bz * hyLocal + nz * cosTheta;
              const nDotH = nx * hx + ny * hy + nz * hz;
              const lx = 2 * nDotH * hx - nx;
              const ly = 2 * nDotH * hy - ny;
              const lz = 2 * nDotH * hz - nz;
              const nDotL = nx * lx + ny * ly + nz * lz;
              if (nDotL > 0) {
                sampleEquirect(source, lx, ly, lz, sample);
                r += (sample[0] ?? 0) * nDotL;
                g += (sample[1] ?? 0) * nDotL;
                b += (sample[2] ?? 0) * nDotL;
                totalWeight += nDotL;
              }
            }
            if (totalWeight > 0) {
              r /= totalWeight;
              g /= totalWeight;
              b /= totalWeight;
            }
          }

          const idx = (y * size + x) * 4;
          buf[idx] = float32ToFloat16(Math.max(0, r));
          buf[idx + 1] = float32ToFloat16(Math.max(0, g));
          buf[idx + 2] = float32ToFloat16(Math.max(0, b));
          buf[idx + 3] = halfOne;
        }
      }
      faces.push(buf);
    }

    mips.push({
      size,
      faces: [
        faces[0] as Uint16Array,
        faces[1] as Uint16Array,
        faces[2] as Uint16Array,
        faces[3] as Uint16Array,
        faces[4] as Uint16Array,
        faces[5] as Uint16Array,
      ],
    });
  }

  return {
    id,
    prefilteredCubemap: { id: `${id}:prefilter`, size: baseSize, format: 'rgba16f', mips },
    irradianceSh: projectIrradianceSh(source),
    brdfLut: generateBrdfLut(
      options.brdfLutSize ?? 64,
      options.brdfLutSamples ?? 64,
      `${id}:brdf-lut`,
    ),
  };
}
