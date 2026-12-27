import type { TextureDesc } from './handles';
import { PROC_TWO_PI, fbmPeriodic, valueNoisePeriodic } from './procedural-noise';

/**
 * Procedural CPU texture generators (checkerboard albedo, beveled tile normal map,
 * and seamless periodic river/ocean water normal maps) without external image dependencies.
 */

export function createCheckerTextureDesc(
  id: string,
  size: number = 64,
  squares: number = 8,
  colorA: readonly [number, number, number, number] = [230, 234, 240, 255],
  colorB: readonly [number, number, number, number] = [74, 88, 112, 255],
): TextureDesc {
  const data = new Uint8Array(size * size * 4);
  const cell = Math.max(1, Math.floor(size / squares));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const useA = ((Math.floor(x / cell) + Math.floor(y / cell)) & 1) === 0;
      const c = useA ? colorA : colorB;
      const idx = (y * size + x) * 4;
      data[idx] = c[0];
      data[idx + 1] = c[1];
      data[idx + 2] = c[2];
      data[idx + 3] = c[3];
    }
  }
  return {
    id,
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
    data,
  };
}

/**
 * Generate a crisp tangent-space beveled-panel normal map (`RGBA8`, neutral = `(128, 128, 255)`).
 */
export function createBevelNormalMapDesc(
  id: string,
  size: number = 128,
  tiles: number = 4,
  strength: number = 2.0,
): TextureDesc {
  const heights = new Float32Array(size * size);
  const tileSize = size / tiles;
  const bevel = tileSize * 0.16;

  for (let y = 0; y < size; y++) {
    const ty = y % tileSize;
    const dy = Math.min(ty, tileSize - 1 - ty);
    for (let x = 0; x < size; x++) {
      const tx = x % tileSize;
      const dx = Math.min(tx, tileSize - 1 - tx);
      const edgeDist = Math.min(dx, dy);
      const h = edgeDist < bevel ? edgeDist / bevel : 1.0;
      heights[y * size + x] = h;
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;

      const hL = heights[y * size + xPrev] ?? 0;
      const hR = heights[y * size + xNext] ?? 0;
      const hD = heights[yPrev * size + x] ?? 0;
      const hU = heights[yNext * size + x] ?? 0;

      const nx = (hL - hR) * strength;
      const ny = (hD - hU) * strength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  return {
    id,
    width: size,
    height: size,
    format: 'rgba8',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
    data,
  };
}

export interface WaterNormalMapOptions {
  /** Texture resolution per side (default `256`). */
  readonly size?: number | undefined;
  /** `'river'` generates elongated silky downstream current wavelets; `'ocean'` is isotropic. */
  readonly style?: 'river' | 'ocean' | undefined;
  /** Finite-difference slope normal gain (default `2.2`). */
  readonly strength?: number | undefined;
  /** Elongation ratio for `'river'` style wavelets (default `2.4`). */
  readonly anisotropy?: number | undefined;
  /** Deterministic periodic noise seed (default `37`). */
  readonly seed?: number | undefined;
}

/**
 * Generate a strictly periodic linear tangent-space water normal map (`RGBA8`, `maxAnisotropy: 8`).
 * Zero seam discontinuity across `[0, 1]^2` UV borders in both `'river'` and `'ocean'` styles.
 */
export function createWaterNormalMapDesc(
  id: string,
  options: WaterNormalMapOptions = {},
): TextureDesc {
  const size = Math.max(16, Math.round(options.size ?? 256));
  const style = options.style ?? 'river';
  const strength = Math.max(0.2, options.strength ?? 2.2);
  const aniso = Math.max(1, Math.round(options.anisotropy ?? 2.4));
  const seed = options.seed ?? 37;

  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const warpX = (fbmPeriodic(u, v, 4, seed) - 0.5) * 0.14;
      const warpY = (fbmPeriodic(u + 0.31, v + 0.17, 4, seed + 23.7) - 0.5) * 0.1;
      const wu = u + warpX;
      const wv = v + warpY;

      if (style === 'river') {
        const broad = valueNoisePeriodic(wu, wv, 4 * aniso, 2, seed + 51.3) * 0.34;
        const mid = valueNoisePeriodic(wu + 0.13, wv - 0.21, 8 * aniso, 4, seed + 79.1) * 0.32;
        const fine = valueNoisePeriodic(wu - 0.19, wv + 0.37, 16, 6, seed + 107.9) * 0.22;
        const ribbon =
          Math.sin((wu * 4 * aniso + Math.sin(wv * PROC_TWO_PI * 2) * 0.42) * PROC_TWO_PI) * 0.06 +
          Math.sin((wu * 2 * aniso - Math.cos(wv * PROC_TWO_PI) * 0.35) * PROC_TWO_PI) * 0.06;
        heights[y * size + x] = broad + mid + fine + ribbon;
      } else {
        const broad = fbmPeriodic(wu, wv, 6, seed + 51.3) * 0.52;
        const fine = valueNoisePeriodic(wu, wv, 12, 12, seed + 89.7) * 0.34;
        const micro = valueNoisePeriodic(wu + 0.41, wv - 0.27, 24, 24, seed + 131.3) * 0.14;
        heights[y * size + x] = broad + fine + micro;
      }
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;
      const nx = ((heights[y * size + xPrev] ?? 0) - (heights[y * size + xNext] ?? 0)) * strength;
      const ny = ((heights[yPrev * size + x] ?? 0) - (heights[yNext * size + x] ?? 0)) * strength;
      const invLen = 1 / Math.hypot(nx, ny, 1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  return {
    id,
    width: size,
    height: size,
    format: 'rgba8',
    colorSpace: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    generateMipmaps: true,
    maxAnisotropy: 8,
    data,
  };
}
