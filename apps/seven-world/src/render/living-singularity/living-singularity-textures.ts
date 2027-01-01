import type { ForwardRenderer, TextureHandle } from '@ure/renderer-core';

export interface LivingSingularityTextures {
  readonly fluidFieldTex: TextureHandle;
  readonly whirlpoolFlowTex: TextureHandle;
}

function hash2Periodic(
  ix: number,
  iy: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const x = ((ix % periodX) + periodX) % periodX;
  const y = ((iy % periodY) + periodY) % periodY;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function tileableNoise(u: number, v: number, freqX: number, freqY: number, seed: number): number {
  const fx = u * freqX;
  const fy = v * freqY;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = smooth(fx - ix);
  const ty = smooth(fy - iy);
  const a = hash2Periodic(ix, iy, freqX, freqY, seed);
  const b = hash2Periodic(ix + 1, iy, freqX, freqY, seed);
  const c = hash2Periodic(ix, iy + 1, freqX, freqY, seed);
  const d = hash2Periodic(ix + 1, iy + 1, freqX, freqY, seed);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

function tileableVoronoiF1(
  u: number,
  v: number,
  cellsX: number,
  cellsY: number,
  seed: number,
): { f1: number; f2: number } {
  const fx = u * cellsX;
  const fy = v * cellsY;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  let f1 = 10;
  let f2 = 10;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const jx = 0.14 + 0.72 * hash2Periodic(cx, cy, cellsX, cellsY, seed);
      const jy = 0.14 + 0.72 * hash2Periodic(cx, cy, cellsX, cellsY, seed + 17);
      const px = cx + jx - fx;
      const py = cy + jy - fy;
      const dist = Math.sqrt(px * px + py * py);
      if (dist < f1) {
        f2 = f1;
        f1 = dist;
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }
  return { f1, f2 };
}

function clampByte(x: number): number {
  return Math.max(0, Math.min(255, Math.round(x * 255)));
}

/**
 * Generate the tileable anisotropic fluid field atlas (`RGBA8`):
 * - `R`: high-contrast anisotropic streamline ridges (wet tendon streaks, 4:1 V-stretched)
 * - `G`: elongated Voronoi tear field (`0` = tear hole core, `1` = tense bridge web)
 * - `B`: swirling cosmic nebula density (domain-warped FBM)
 * - `A`: sparse sharp pinpoint starfield
 */
export function generateFluidFieldPixels(size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Domain warp for organic liquid flow
      const wX = (tileableNoise(u, v, 4, 3, 11) - 0.5) * 0.14;
      const wY = (tileableNoise(u, v, 4, 4, 23) - 0.5) * 0.1;
      const uw = u + wX;
      const vw = v + wY;

      // R: sharp 4:1 anisotropic streamline striations (thin wet ribs over dark obsidian!)
      const s1 = tileableNoise(uw, vw, 12, 3, 31);
      const s2 = tileableNoise(uw + 0.17, vw - 0.08, 22, 5, 47);
      const s3 = tileableNoise(uw - 0.09, vw + 0.23, 36, 8, 59);
      const ridge1 = Math.pow(Math.max(0, 1 - Math.abs(s1 * 2 - 1)), 3.2);
      const ridge2 = Math.pow(Math.max(0, 1 - Math.abs(s2 * 2 - 1)), 3.6);
      const streaks = Math.min(1, ridge1 * 0.62 + ridge2 * 0.34 + s3 * 0.1);

      // G: smooth organic elongated Voronoi web for liquid fenestration holes (no zebra barcodes!)
      const v1 = tileableVoronoiF1(uw, vw, 5, 3, 71);
      const v2 = tileableVoronoiF1(u + 0.31 + wX * 0.6, v + 0.19 + wY * 0.6, 9, 4, 89);
      const cell = Math.min(1, Math.max(0, v1.f1 * 1.18));
      const tearField = Math.min(1, Math.max(0, cell * 0.72 + v2.f1 * 0.28));

      // B: high-contrast cosmic nebula veins surrounded by true pitch-black void
      const n1 = tileableNoise(uw, vw, 4, 4, 101);
      const n2 = tileableNoise(uw + n1 * 0.22, vw - n1 * 0.15, 7, 7, 113);
      const n3 = tileableNoise(u, v, 14, 14, 127);
      const nebulaRaw = Math.min(1, Math.max(0, n1 * 0.45 + n2 * 0.38 + n3 * 0.17));
      const nebula = Math.pow(nebulaRaw, 1.65);

      // A: ultra-sparse razor-tiny pinpoint stars (no polka dots!)
      const starCell = hash2Periodic(x, y, size, size, 193);
      const starCluster = tileableNoise(u, v, 5, 5, 149);
      const star =
        starCell > 0.9974 && starCluster > 0.44 ? Math.pow((starCell - 0.9974) / 0.0026, 0.55) : 0;

      const idx = (y * size + x) * 4;
      out[idx] = clampByte(streaks);
      out[idx + 1] = clampByte(tearField);
      out[idx + 2] = clampByte(nebula);
      out[idx + 3] = clampByte(star);
    }
  }
  return out;
}

/**
 * Generate radial logarithmic-spiral accretion disk & chest whirlpool map (`RGBA8`):
 * - `R`: swirling spiral plasma arms
 * - `G`: fine concentric radial shear streaks
 * - `B`: sharp photon ring radial envelope
 * - `A`: high-frequency angular turbulence
 */
export function generateWhirlpoolFlowPixels(size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const r = Math.min(1, Math.hypot(dx, dy) * 2);
      const ang = Math.atan2(dy, dx);
      const angNorm = (ang + Math.PI) / (Math.PI * 2);
      const logR = Math.log(Math.max(r, 0.03));

      const warp = (tileableNoise(angNorm, r, 6, 6, 211) - 0.5) * 0.7;
      const armA = 0.5 + 0.5 * Math.sin(ang * 3 - logR * 8.5 + warp * 4.2);
      const armB = 0.5 + 0.5 * Math.cos(ang * 5 - logR * 11.5 - warp * 3.1);
      const armC = 0.5 + 0.5 * Math.sin(ang * 2 + logR * 5.0 + warp * 2.5);
      const spiral = Math.pow(armA * 0.52 + armB * 0.31 + armC * 0.17, 1.35);

      const shear = 0.5 + 0.5 * Math.sin(r * 46 + warp * 5.0 + ang * 2);
      const ringEnv =
        Math.exp(-Math.pow((r - 0.33) * 14, 2)) + 0.32 * Math.exp(-Math.pow((r - 0.44) * 6.5, 2));
      const turb = tileableNoise(angNorm, r * 1.4, 10, 10, 223);

      const idx = (y * size + x) * 4;
      out[idx] = clampByte(spiral);
      out[idx + 1] = clampByte(shear);
      out[idx + 2] = clampByte(Math.min(1, ringEnv));
      out[idx + 3] = clampByte(turb);
    }
  }
  return out;
}

/** Bake and upload all procedural Living Singularity textures (`< 1.5 MB` total). */
export function createLivingSingularityTextures(
  renderer: ForwardRenderer,
): LivingSingularityTextures {
  const fluidSize = 256;
  const fluidFieldTex = renderer.uploadTexture({
    id: 'sw.ls.tex.fluidField',
    width: fluidSize,
    height: fluidSize,
    format: 'rgba8',
    colorSpace: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    minFilter: 'linear',
    magFilter: 'linear',
    generateMipmaps: false,
    data: generateFluidFieldPixels(fluidSize),
  });
  const wpSize = 256;
  const whirlpoolFlowTex = renderer.uploadTexture({
    id: 'sw.ls.tex.whirlpoolFlow',
    width: wpSize,
    height: wpSize,
    format: 'rgba8',
    colorSpace: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    minFilter: 'linear',
    magFilter: 'linear',
    generateMipmaps: false,
    data: generateWhirlpoolFlowPixels(wpSize),
  });
  return { fluidFieldTex, whirlpoolFlowTex };
}
