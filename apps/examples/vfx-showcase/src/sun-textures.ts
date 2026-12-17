import { clamp } from '@ure/math';

export interface ProceduralTextureBytes {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

/** Offline fallback marbled plasma patch for surface-aligned solar particles. */
export function createFallbackSurfaceSprite(size: number = 128): ProceduralTextureBytes {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const r = Math.hypot(u * 2 - 1, v * 2 - 1);
      const radial = Math.pow(clamp(1 - r, 0, 1), 1.85);
      const w1 = fbm(u * 4.5 + 2.1, v * 4.5 + 3.4, 4);
      const w2 = fbm(u * 9.0 + w1 * 2.4, v * 9.0 - w1 * 2.2, 4);
      const a = Math.round(clamp(radial * (0.3 + 0.8 * Math.pow(w2 * 1.25, 1.3)), 0, 1) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = a;
    }
  }
  return { width: size, height: size, data };
}

/** Offline fallback wispy prominence arc sprite. */
export function createFallbackFlareSprite(size: number = 128): ProceduralTextureBytes {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const nx = u * 2 - 1;
      const ny = v * 2 - 1;
      const ring = Math.abs(Math.hypot(nx, ny) - 0.68);
      const wisp = fbm(u * 6.5 + 3.1, v * 6.5 + 1.4, 4);
      const a = Math.round(clamp(Math.exp(-ring * ring * 26.0) * wisp * 1.3, 0, 1) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = a;
    }
  }
  return { width: size, height: size, data };
}

/** Offline fallback soft radial corona glow sprite. */
export function createFallbackCoronaSprite(size: number = 128): ProceduralTextureBytes {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const r2 = (u * 2 - 1) ** 2 + (v * 2 - 1) ** 2;
      const a = Math.round(clamp(Math.exp(-r2 * 4.2) * Math.max(0, 1 - r2), 0, 1) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = a;
    }
  }
  return { width: size, height: size, data };
}
