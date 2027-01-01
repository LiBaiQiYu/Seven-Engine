import {
  bakeHdrEnvironment,
  type BakedHdrEnvironment,
  type CubemapHandle,
  type CubemapMipLevel,
  type ForwardRenderer,
  type HdrEnvironmentSource,
  type TextureHandle,
} from '@ure/renderer-core';
import type { GpuDeviceLike } from '@ure/renderer-webgpu';
import type { TexCacheDb } from './tex-cache-db';

const PI = Math.PI;
const TWO_PI = Math.PI * 2;
const CANYON_IBL_CACHE_KEY = 'ibl|canyon-v1|64x5|24';

export type CanyonIblSource = 'idb-cache' | 'webgpu-compute' | 'cpu';

export interface CanyonIblHandles {
  readonly envMap: CubemapHandle;
  readonly brdfLut: TextureHandle;
  readonly irradianceSh: Float32Array;
}

export interface AsyncCanyonIblResult extends CanyonIblHandles {
  readonly source: CanyonIblSource;
  readonly bakeMs: number;
}

export interface SerializedCanyonIbl {
  readonly id: string;
  readonly cubemapSize: number;
  readonly mips: readonly {
    readonly size: number;
    readonly faces: readonly Uint16Array[];
  }[];
  readonly brdfLutSize: number;
  readonly brdfLutData: Uint16Array;
  readonly irradianceSh: Float32Array;
}

export function serializeBakedHdrEnvironment(baked: BakedHdrEnvironment): SerializedCanyonIbl {
  const brdfRaw = baked.brdfLut.data;
  if (!(brdfRaw instanceof Uint16Array)) {
    throw new Error('Expected Uint16Array BRDF LUT data for rgba16f IBL serialization');
  }
  return {
    id: baked.id,
    cubemapSize: baked.prefilteredCubemap.size,
    mips: baked.prefilteredCubemap.mips.map((m) => ({
      size: m.size,
      faces: m.faces.map((f) => new Uint16Array(f)),
    })),
    brdfLutSize: baked.brdfLut.width,
    brdfLutData: new Uint16Array(brdfRaw),
    irradianceSh: new Float32Array(baked.irradianceSh),
  };
}

export function deserializeBakedHdrEnvironment(raw: unknown): BakedHdrEnvironment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    typeof obj.cubemapSize !== 'number' ||
    typeof obj.brdfLutSize !== 'number' ||
    !Array.isArray(obj.mips) ||
    obj.mips.length === 0 ||
    !(obj.brdfLutData instanceof Uint16Array) ||
    !(obj.irradianceSh instanceof Float32Array)
  ) {
    return null;
  }
  if (obj.brdfLutData.length !== obj.brdfLutSize * obj.brdfLutSize * 4) return null;
  if (obj.irradianceSh.length < 27) return null;

  const mips: CubemapMipLevel[] = [];
  for (const item of obj.mips) {
    if (!item || typeof item !== 'object') return null;
    const m = item as Record<string, unknown>;
    if (typeof m.size !== 'number' || !Array.isArray(m.faces) || m.faces.length !== 6) {
      return null;
    }
    const expectedLen = m.size * m.size * 4;
    const faces: Uint16Array[] = [];
    for (const f of m.faces) {
      if (!(f instanceof Uint16Array) || f.length !== expectedLen) return null;
      faces.push(f);
    }
    mips.push({
      size: m.size,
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
    id: obj.id,
    prefilteredCubemap: {
      id: `${obj.id}:prefilter`,
      size: obj.cubemapSize,
      format: 'rgba16f',
      mips,
    },
    irradianceSh: obj.irradianceSh,
    brdfLut: {
      id: `${obj.id}:brdf-lut`,
      width: obj.brdfLutSize,
      height: obj.brdfLutSize,
      format: 'rgba16f',
      minFilter: 'linear',
      magFilter: 'linear',
      wrapS: 'clamp-to-edge',
      wrapT: 'clamp-to-edge',
      generateMipmaps: false,
      data: obj.brdfLutData,
    },
  };
}

/**
 * Deterministic outdoor canyon equirectangular HDR environment tailored to Rift Gorge:
 * - Upper hemisphere: crisp slate-azure zenith descending into warm-gold / lavender mist horizon
 *   with sun halo & compact disc aligned to `(-0.52, 0.78, -0.34)` matching `env.sun.direction`.
 * - Lower hemisphere: subtle limestone/moss bounce fading into deep slate-canyon chasm shadow,
 *   eliminating harsh indoor studio softbox reflections on metallic armor, bronze trim, and river water.
 */
export function createCanyonSkyHdr(width = 128, height = 64): HdrEnvironmentSource {
  const w = Math.max(8, Math.floor(width));
  const h = Math.max(4, Math.floor(height));
  const data = new Float32Array(w * h * 4);

  const sunLen = Math.hypot(-0.52, 0.78, -0.34);
  const sx = -0.52 / sunLen;
  const sy = 0.78 / sunLen;
  const sz = -0.34 / sunLen;

  // Soft cool opposite-side canyon sky fill
  const fillLen = Math.hypot(0.55, 0.45, 0.65);
  const fx = 0.55 / fillLen;
  const fy = 0.45 / fillLen;
  const fz = 0.65 / fillLen;

  for (let y = 0; y < h; y++) {
    const theta = ((y + 0.5) / h) * PI;
    const sinTheta = Math.sin(theta);
    const dy = Math.cos(theta);
    for (let x = 0; x < w; x++) {
      const phi = ((x + 0.5) / w - 0.5) * TWO_PI;
      const dx = sinTheta * Math.cos(phi);
      const dz = sinTheta * Math.sin(phi);

      let r = 0;
      let g = 0;
      let b = 0;
      if (dy >= 0) {
        const elev = Math.pow(dy, 0.58);
        // Mist horizon (warm-grey/lavender) -> cool azure-slate zenith
        r = 0.76 * (1 - elev) + 0.16 * elev;
        g = 0.8 * (1 - elev) + 0.3 * elev;
        b = 0.86 * (1 - elev) + 0.56 * elev;

        const sunDot = Math.max(0, dx * sx + dy * sy + dz * sz);
        const halo = Math.pow(sunDot, 12) * 0.95;
        const disc = Math.pow(sunDot, 160) * 11.5;
        r += halo * 1.08 + disc * 1.05;
        g += halo * 0.95 + disc * 0.96;
        b += halo * 0.76 + disc * 0.82;

        const fillDot = Math.max(0, dx * fx + dy * fy + dz * fz);
        const fill = Math.pow(fillDot, 5) * 0.28;
        r += fill * 0.68;
        g += fill * 0.8;
        b += fill * 0.98;
      } else {
        const depth = Math.min(1, -dy);
        // Warm Radiant limestone/moss bounce transitioning to deep Dire chasm shadow
        const radBias = Math.max(0, Math.min(1, 0.5 - dx * 0.5));
        const bounceR = 0.24 * radBias + 0.14 * (1 - radBias);
        const bounceG = 0.23 * radBias + 0.11 * (1 - radBias);
        const bounceB = 0.19 * radBias + 0.14 * (1 - radBias);
        r = bounceR * (1 - depth) + 0.07 * depth;
        g = bounceG * (1 - depth) + 0.09 * depth;
        b = bounceB * (1 - depth) + 0.12 * depth;
      }

      const o = (y * w + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 1;
    }
  }
  return { width: w, height: h, data };
}

export function bakeCanyonIbl(renderer: ForwardRenderer): CanyonIblHandles {
  const baked = bakeHdrEnvironment(createCanyonSkyHdr(128, 64), {
    id: 'sw.canyon',
    cubemapSize: 64,
    mipLevels: 5,
    prefilterSamples: 24,
    brdfLutSize: 64,
    brdfLutSamples: 24,
  });
  return {
    envMap: renderer.uploadCubemap(baked.prefilteredCubemap),
    brdfLut: renderer.uploadTexture(baked.brdfLut),
    irradianceSh: baked.irradianceSh,
  };
}

/**
 * Async Canyon IBL initializer: IndexedDB cache -> WebGPU Compute bake -> CPU fallback.
 */
export async function bakeCanyonIblAsync(
  renderer: ForwardRenderer,
  gpuDevice: GpuDeviceLike | null,
  cacheDb?: TexCacheDb | null,
): Promise<AsyncCanyonIblResult> {
  const t0 = performance.now();
  const bakeOpts = {
    id: 'sw.canyon',
    cubemapSize: 64,
    mipLevels: 5,
    prefilterSamples: 24,
    brdfLutSize: 64,
    brdfLutSamples: 24,
  };

  if (cacheDb?.isOpen()) {
    const cachedRaw = await cacheDb.get<unknown>(CANYON_IBL_CACHE_KEY);
    const cached = deserializeBakedHdrEnvironment(cachedRaw);
    if (cached) {
      return {
        envMap: renderer.uploadCubemap(cached.prefilteredCubemap),
        brdfLut: renderer.uploadTexture(cached.brdfLut),
        irradianceSh: cached.irradianceSh,
        source: 'idb-cache',
        bakeMs: Math.round(performance.now() - t0),
      };
    }
  }

  let baked: BakedHdrEnvironment | null = null;
  let source: CanyonIblSource = 'cpu';
  const hdr = createCanyonSkyHdr(128, 64);

  if (gpuDevice) {
    try {
      const { bakeHdrEnvironmentWebGPU, supportsWebGpuComputeBake } =
        await import('@ure/renderer-webgpu');
      if (supportsWebGpuComputeBake(gpuDevice)) {
        baked = await bakeHdrEnvironmentWebGPU(gpuDevice, hdr, bakeOpts);
        source = 'webgpu-compute';
      }
    } catch (err) {
      console.warn('[SevenWorld] WebGPU Compute IBL failed, falling back to CPU bake.', err);
    }
  }

  if (!baked) {
    baked = bakeHdrEnvironment(hdr, bakeOpts);
    source = 'cpu';
  }

  if (cacheDb?.isOpen()) {
    try {
      await cacheDb.put(CANYON_IBL_CACHE_KEY, serializeBakedHdrEnvironment(baked));
    } catch {
      // Ignore IDB persistence failures.
    }
  }

  return {
    envMap: renderer.uploadCubemap(baked.prefilteredCubemap),
    brdfLut: renderer.uploadTexture(baked.brdfLut),
    irradianceSh: baked.irradianceSh,
    source,
    bakeMs: Math.round(performance.now() - t0),
  };
}
