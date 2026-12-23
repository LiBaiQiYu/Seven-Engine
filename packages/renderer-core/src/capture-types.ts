import type { FramebufferHandle } from './handles';

/**
 * Backend-agnostic cross-API frame capture / pixel readback contracts (ADR-0117).
 * All backends return tightly packed, top-down RGBA8 bytes (`width * height * 4`).
 */

/** Sub-rectangle in top-left physical pixel coordinates. */
export interface FrameCaptureRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FrameCaptureOptions {
  /** Offscreen framebuffer to read back, or `null` / omitted for the active display surface. */
  readonly target?: FramebufferHandle | null | undefined;
  /** Optional sub-rectangle (top-left origin, physical pixels). Clamped to target dimensions. */
  readonly region?: FrameCaptureRegion | undefined;
}

export interface FrameCaptureResult {
  readonly width: number;
  readonly height: number;
  /** Tightly packed, top-down RGBA8 pixels (`width * height * 4` bytes). */
  readonly data: Uint8Array;
  readonly format: 'rgba8';
}

/** Clamp and integer-align a requested top-left capture region to `[0, fullW] x [0, fullH]`. */
export function normalizeCaptureRegion(
  fullWidth: number,
  fullHeight: number,
  region?: FrameCaptureRegion,
): FrameCaptureRegion | null {
  const fw = Math.floor(fullWidth);
  const fh = Math.floor(fullHeight);
  if (fw <= 0 || fh <= 0) return null;
  if (!region) return { x: 0, y: 0, width: fw, height: fh };

  const x0 = Math.max(0, Math.min(fw, Math.floor(region.x)));
  const y0 = Math.max(0, Math.min(fh, Math.floor(region.y)));
  const x1 = Math.max(x0, Math.min(fw, Math.floor(region.x + region.width)));
  const y1 = Math.max(y0, Math.min(fh, Math.floor(region.y + region.height)));
  const width = x1 - x0;
  const height = y1 - y0;
  if (width <= 0 || height <= 0) return null;
  return { x: x0, y: y0, width, height };
}

/** Flip tightly packed RGBA8 rows vertically in-place (WebGL2 bottom-up -> top-down). */
export function flipRowsRgba8InPlace(data: Uint8Array, width: number, height: number): void {
  const rowBytes = width * 4;
  if (rowBytes <= 0 || height <= 1) return;
  const tmp = new Uint8Array(rowBytes);
  const half = height >> 1;
  for (let y = 0; y < half; y++) {
    const topOff = y * rowBytes;
    const botOff = (height - 1 - y) * rowBytes;
    tmp.set(data.subarray(topOff, topOff + rowBytes));
    data.copyWithin(topOff, botOff, botOff + rowBytes);
    data.set(tmp, botOff);
  }
}

/** Clamp a linear/normalized float in `[0, 1]` to an 8-bit unsigned byte. */
export function floatToUnorm8(value: number): number {
  if (!(value > 0)) return 0;
  if (value >= 1) return 255;
  return Math.round(value * 255);
}

/** Convert an IEEE-754 binary16 (half-float) bit pattern to a clamped `[0, 255]` unorm8 byte. */
export function halfFloatToUnorm8(bits: number): number {
  const sign = (bits >>> 15) & 0x1;
  const exp = (bits >>> 10) & 0x1f;
  const frac = bits & 0x3ff;
  if (sign !== 0) return 0;
  if (exp === 0) {
    if (frac === 0) return 0;
    return floatToUnorm8((frac / 1024) * 2 ** -14);
  }
  if (exp === 0x1f) {
    return frac === 0 ? 255 : 0;
  }
  return floatToUnorm8((1 + frac / 1024) * 2 ** (exp - 15));
}
