import type { HdrEnvironmentSource } from './ibl-bake';

const PI = Math.PI;
const TWO_PI = Math.PI * 2;

/** Deterministic uniform white-furnace equirectangular HDR (`L(w) = radiance`) for IBL energy verification. */
export function createWhiteFurnaceHdr(
  width: number = 32,
  height: number = 16,
  radiance: number = 1.0,
): HdrEnvironmentSource {
  const w = Math.max(4, Math.floor(width));
  const h = Math.max(2, Math.floor(height));
  const data = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    data[o] = radiance;
    data[o + 1] = radiance;
    data[o + 2] = radiance;
    data[o + 3] = 1;
  }
  return { width: w, height: h, data };
}

function softbox(
  dx: number,
  dy: number,
  dz: number,
  lx: number,
  ly: number,
  lz: number,
  sharpness: number,
): number {
  const d = Math.max(0, dx * lx + dy * ly + dz * lz);
  return Math.pow(d, sharpness);
}

/** Deterministic high-dynamic-range studio softbox environment for PBR spheres and FM Radio metal. */
export function createStudioHdr(width: number = 128, height: number = 64): HdrEnvironmentSource {
  const w = Math.max(8, Math.floor(width));
  const h = Math.max(4, Math.floor(height));
  const data = new Float32Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const theta = ((y + 0.5) / h) * PI;
    const sinTheta = Math.sin(theta);
    const dy = Math.cos(theta);
    for (let x = 0; x < w; x++) {
      const phi = ((x + 0.5) / w - 0.5) * TWO_PI;
      const dx = sinTheta * Math.cos(phi);
      const dz = sinTheta * Math.sin(phi);

      const hemi = Math.max(0, Math.min(1, dy * 0.5 + 0.5));
      let r = 0.08 + 0.24 * hemi;
      let g = 0.09 + 0.26 * hemi;
      let b = 0.11 + 0.3 * hemi;

      // Overhead warm-white key softbox
      const key = softbox(dx, dy, dz, 0.36, 0.84, 0.41, 24);
      r += key * 9.5;
      g += key * 9.0;
      b += key * 8.2;

      // Cool cyan-blue rim strip on opposite side
      const rim = softbox(dx, dy, dz, -0.78, 0.32, -0.54, 18);
      r += rim * 2.4;
      g += rim * 4.2;
      b += rim * 6.8;

      // Warm amber accent panel on low right
      const fill = softbox(dx, dy, dz, 0.82, 0.18, -0.54, 14);
      r += fill * 4.6;
      g += fill * 3.1;
      b += fill * 1.9;

      // Ground bounce absorption
      if (dy < 0) {
        const floorFade = Math.max(0.18, 1 + dy * 0.85);
        r *= floorFade;
        g *= floorFade;
        b *= floorFade;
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

/** Deterministic coastal daylight HDR environment matching the Pelican coastal sky and sea palette. */
export function createCoastalHdr(width: number = 128, height: number = 64): HdrEnvironmentSource {
  const w = Math.max(8, Math.floor(width));
  const h = Math.max(4, Math.floor(height));
  const data = new Float32Array(w * h * 4);

  // Normalized sun direction (warm coastal afternoon)
  const sx = 0.58;
  const sy = 0.52;
  const sz = 0.627;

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
        const t = Math.pow(dy, 0.55);
        // Horizon misty teal-gold -> zenith crisp coastal azure
        r = 0.85 * (1 - t) + 0.14 * t;
        g = 0.92 * (1 - t) + 0.38 * t;
        b = 0.96 * (1 - t) + 0.82 * t;
        const sunDot = Math.max(0, dx * sx + dy * sy + dz * sz);
        const halo = Math.pow(sunDot, 16) * 1.4;
        const disc = Math.pow(sunDot, 220) * 18.0;
        r += halo * 1.05 + disc * 1.0;
        g += halo * 0.92 + disc * 0.94;
        b += halo * 0.72 + disc * 0.82;
      } else {
        // Coastal sunlit ocean reflection below horizon
        const depth = Math.min(1, -dy);
        r = 0.12 * (1 - depth) + 0.03 * depth;
        g = 0.34 * (1 - depth) + 0.12 * depth;
        b = 0.42 * (1 - depth) + 0.19 * depth;
        const glint = Math.pow(Math.max(0, dx * sx - dy * sy + dz * sz), 40) * 2.2;
        r += glint;
        g += glint * 0.92;
        b += glint * 0.78;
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
