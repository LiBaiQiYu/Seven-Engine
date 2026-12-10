import type { Matrix4 } from '@ure/math';

/**
 * Backend-agnostic Temporal Anti-Aliasing (TAA), Halton Sub-Pixel Jitter, and
 * Camera Motion Vector configuration (ADR-0021).
 */

export type TaaDebugView = 'final' | 'motion-vectors';

export interface TaaConfig {
  /** Master switch (default `false` so existing scenes remain unchanged unless opted in). */
  enabled: boolean;
  /** Sub-pixel Halton jitter scale in `[0, 1]` (default `1.0`). */
  jitterScale: number;
  /** Stationary history accumulation blend factor `[0.5, 0.96]` (default `0.88`). */
  historyWeight: number;
  /** YCoCg 3x3 neighborhood variance clip radius `[0.6, 2.0]` (default `1.1`, lower = less ghosting). */
  varianceGamma: number;
  /** Contrast-Adaptive Sharpening (CAS) strength `[0, 0.85]` preserving crisp details (default `0.28`). */
  sharpenStrength: number;
  /** Halton sample period (`8` or `16`, default `16`). */
  jitterPeriod: number;
  /** Diagnostic visualization (`'final'` or `'motion-vectors'`). */
  debugView: TaaDebugView;
}

export function createDefaultTaaConfig(): TaaConfig {
  return {
    enabled: false,
    jitterScale: 1.0,
    historyWeight: 0.88,
    varianceGamma: 1.1,
    sharpenStrength: 0.28,
    jitterPeriod: 16,
    debugView: 'final',
  };
}

/** Deterministic base-`base` Halton radical inverse in `[0, 1)`. */
export function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = Math.max(1, Math.floor(index));
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

export interface JitterOffset {
  /** Sub-pixel offset in pixel units `[-0.5, +0.5]`. */
  pixelX: number;
  pixelY: number;
  /** Equivalent clip-space NDC translation `[-1/W, +1/W]`. */
  ndcX: number;
  ndcY: number;
}

/**
 * Compute zero-allocation Halton (2, 3) sub-pixel jitter offset for `frameIndex` and physical viewport.
 */
export function computeHaltonJitter(
  frameIndex: number,
  physicalWidth: number,
  physicalHeight: number,
  period: number,
  scale: number,
  out: JitterOffset,
): JitterOffset {
  const p = Math.max(1, Math.min(32, Math.floor(period)));
  const sampleIdx = (Math.max(0, Math.floor(frameIndex)) % p) + 1;
  const px = (halton(sampleIdx, 2) - 0.5) * scale;
  const py = (halton(sampleIdx, 3) - 0.5) * scale;
  out.pixelX = px;
  out.pixelY = py;
  out.ndcX = (px * 2) / Math.max(1, physicalWidth);
  out.ndcY = (py * 2) / Math.max(1, physicalHeight);
  return out;
}

/**
 * Apply sub-pixel NDC translation `(ndcX, ndcY)` into a copy of column-major projection matrix `src`.
 * Works identically for both Perspective (`m[15] == 0`, translates `m[8], m[9]`) and Orthographic (`m[15] == 1`, translates `m[12], m[13]`).
 */
export function applyProjectionJitter(
  src: Matrix4,
  ndcX: number,
  ndcY: number,
  out: Matrix4,
): Matrix4 {
  out.copy(src);
  const e = out.elements;
  const isOrtho = Math.abs((e[15] ?? 0) - 1) < 1e-4;
  if (isOrtho) {
    e[12] = (e[12] ?? 0) + ndcX;
    e[13] = (e[13] ?? 0) + ndcY;
  } else {
    // Column-major perspective: clip.x = m0*x + m8*z, clip.w = -z => m8 -= ndcX shifts NDC by +ndcX
    e[8] = (e[8] ?? 0) - ndcX;
    e[9] = (e[9] ?? 0) - ndcY;
  }
  return out;
}
