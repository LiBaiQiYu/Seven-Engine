import { clamp, smoothstep } from '@ure/math';
import type { TextureDesc } from '@ure/renderer-core';

/** World-to-tile multiplier across the 36m x 36m arena (`3.0m` per seamless tile). */
export const ARENA_POM_UV_SCALE = 12.0;

/** Default POM vertical relief depth (`scale` in UV-scaled tangent space). */
export const DEFAULT_ARENA_POM_SCALE = 0.075;

const ROWS = 4;
const COLS = 4;
const TWO_PI = Math.PI * 2;

export interface FlagstoneSample {
  /** Normalized surface elevation `[0, 1]` (`0` = deep mortar crevice, `1` = raised stone crown). */
  readonly height: number;
  /** Mortar joint mask `[0, 1]` (`1` = inside recessed mortar crack, `0` = on solid stone). */
  readonly mortar: number;
  /** Deterministic per-slab shade variation `[-1, 1]` for natural stone block diversity. */
  readonly slabTone: number;
}

function hashCell(ix: number, iy: number): number {
  const x = ((ix % COLS) + COLS) % COLS;
  const y = ((iy % ROWS) + ROWS) % ROWS;
  const s = Math.sin(x * 127.1 + y * 311.7 + 19.37) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Evaluate a 100%-seamless staggered ancient-temple flagstone relief pattern (`u, v` repeat modulo `1`).
 * Shared identically by BOTH the `512x512` POM heightmap and the macro terrain splat texture so
 * carved stone mortar joints, chipped bevels, and albedo variation stay pixel-locked under parallax.
 */
export function sampleArenaGroundRelief(uRaw: number, vRaw: number): FlagstoneSample {
  const u = ((uRaw % 1) + 1) % 1;
  const v = ((vRaw % 1) + 1) % 1;

  // Periodic organic hand-hewn edge wobble (zero seam across 0..1 boundaries)
  const wobbleX =
    Math.sin(v * TWO_PI * 4 + 0.6) * 0.011 + Math.cos(v * TWO_PI * 8 - u * TWO_PI * 2) * 0.0045;
  const wobbleY =
    Math.sin(u * TWO_PI * 4 + 1.9) * 0.011 + Math.cos(u * TWO_PI * 8 + v * TWO_PI * 2) * 0.0045;

  const gy = ((((v + wobbleY) * ROWS) % ROWS) + ROWS) % ROWS;
  const row = Math.floor(gy);
  const fy = gy - row;

  // Even row count guarantees running-bond half-brick stagger wraps cleanly across v = 0 / 1
  const stagger = (row & 1) === 1 ? 0.5 : 0.0;
  const gx = ((((u + wobbleX) * COLS + stagger) % COLS) + COLS) % COLS;
  const col = Math.floor(gx);
  const fx = gx - col;

  const hCell = hashCell(col, row);
  const hCell2 = hashCell(col + 3, row + 1);

  // Distance to closest mortar border inside the stone cell `[0..0.5]`
  const edgeX = Math.min(fx, 1 - fx);
  const edgeY = Math.min(fy, 1 - fy);
  const edgeDist = Math.min(edgeX, edgeY);

  // Corner rounding softens rectangular intersections into weathered temple flagstones
  const cornerDist = Math.hypot(Math.max(0, 0.14 - edgeX), Math.max(0, 0.14 - edgeY));
  const shapedEdge = edgeDist - Math.max(0, cornerDist - 0.055) * 0.42;

  // Deep recessed mortar channel (`0..0.068`) -> steep chamfered stone bevel (`0.068..0.175`) -> raised face
  const bevel = smoothstep(0.058, 0.175, shapedEdge);
  const mortar = 1 - smoothstep(0.042, 0.115, shapedEdge);

  // Subtle periodic stone chisel & weathering micro-relief (all frequencies integer multiples of 2π)
  const grainA =
    Math.sin(u * TWO_PI * 10 + v * TWO_PI * 6) * 0.5 +
    Math.cos(u * TWO_PI * 14 - v * TWO_PI * 12) * 0.5;
  const grainB = Math.sin(u * TWO_PI * 22 - v * TWO_PI * 18 + hCell * 6.28);
  const pebbleGrit =
    (Math.sin(u * TWO_PI * 28 + v * TWO_PI * 24) * 0.5 + 0.5) *
    (Math.cos(u * TWO_PI * 20 - v * TWO_PI * 30) * 0.5 + 0.5);

  // Subtle carved diagonal fracture across select slabs for tactile depth
  const crackMask =
    hCell2 > 0.62
      ? 1 - smoothstep(0.012, 0.042, Math.abs(fx - 0.52 + (fy - 0.48) * 0.55 + grainA * 0.03))
      : 0;

  const slabBaseHeight = 0.72 + hCell * 0.24;
  const crownDome = Math.sin(fx * Math.PI) * Math.sin(fy * Math.PI) * 0.055;
  const mortarBed = 0.07 + pebbleGrit * 0.08;
  const rawHeight =
    mortarBed +
    (slabBaseHeight + crownDome + grainA * 0.032 + grainB * 0.014 - mortarBed) * bevel -
    crackMask * 0.24 * bevel;

  return {
    height: clamp(rawHeight, 0.02, 1.0),
    mortar: clamp(mortar + crackMask * 0.55 * bevel, 0, 1),
    slabTone: hCell * 2 - 1,
  };
}

/**
 * Generate a seamless `512x512` tiled RGBA8 heightmap (`R = height`, `G = bevel`, `B = mortar`)
 * for WebGL2 Steep Parallax Occlusion Mapping on `4174` Elevation Arena terrain.
 */
export function buildArenaParallaxHeightTexture(): TextureDesc {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const v = (py + 0.5) / size;
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const sample = sampleArenaGroundRelief(u, v);
      const hByte = clamp(Math.round(sample.height * 255), 0, 255);
      const mByte = clamp(Math.round(sample.mortar * 255), 0, 255);
      const idx = (py * size + px) * 4;
      data[idx] = hByte;
      data[idx + 1] = hByte;
      data[idx + 2] = mByte;
      data[idx + 3] = 255;
    }
  }

  return {
    id: 'arena:terrain-pom-height',
    width: size,
    height: size,
    format: 'rgba8',
    data,
    minFilter: 'linear-mipmap-linear',
    magFilter: 'linear',
    wrapS: 'repeat',
    wrapT: 'repeat',
    generateMipmaps: true,
  };
}
