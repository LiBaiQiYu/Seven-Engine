import { EPSILON, saturate } from './scalar';
import type { ColorLike } from './types';

/** Convert a single sRGB channel `[0, 1]` to linear light space (IEC 61966-2-1). */
export function srgbToLinearChannel(c: number): number {
  if (c <= 0.04045) {
    return c / 12.92;
  }
  return Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Convert a single linear channel `[0, 1]` to sRGB display space (IEC 61966-2-1). */
export function linearToSrgbChannel(c: number): number {
  if (c <= 0.0031308) {
    return c * 12.92;
  }
  return 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/**
 * RGBA floating-point color container with linear/sRGB conversions for PBR pipelines.
 */
export class Color {
  public static readonly WHITE: Readonly<ColorLike> = Object.freeze({ r: 1, g: 1, b: 1, a: 1 });
  public static readonly BLACK: Readonly<ColorLike> = Object.freeze({ r: 0, g: 0, b: 0, a: 1 });
  public static readonly TRANSPARENT: Readonly<ColorLike> = Object.freeze({
    r: 0,
    g: 0,
    b: 0,
    a: 0,
  });

  public r: number;
  public g: number;
  public b: number;
  public a: number;

  public constructor(r: number = 1, g: number = 1, b: number = 1, a: number = 1) {
    this.r = r;
    this.g = g;
    this.b = b;
    this.a = a;
  }

  public set(r: number, g: number, b: number, a: number = this.a): this {
    this.r = r;
    this.g = g;
    this.b = b;
    this.a = a;
    return this;
  }

  public copy(c: ColorLike): this {
    this.r = c.r;
    this.g = c.g;
    this.b = c.b;
    this.a = c.a;
    return this;
  }

  public clone(): Color {
    return new Color(this.r, this.g, this.b, this.a);
  }

  /** Set RGB from 24-bit integer `0xRRGGBB` (sRGB byte values normalized to `[0, 1]`). */
  public fromHex(hex: number, alpha: number = 1): this {
    const h = Math.floor(hex);
    this.r = ((h >> 16) & 255) / 255;
    this.g = ((h >> 8) & 255) / 255;
    this.b = (h & 255) / 255;
    this.a = alpha;
    return this;
  }

  /** Pack RGB channels into 24-bit integer `0xRRGGBB`. */
  public toHex(): number {
    const r = Math.round(saturate(this.r) * 255);
    const g = Math.round(saturate(this.g) * 255);
    const b = Math.round(saturate(this.b) * 255);
    return (r << 16) | (g << 8) | b;
  }

  /** Convert RGB channels in-place from sRGB to linear space (alpha unchanged). */
  public convertSRGBToLinear(): this {
    this.r = srgbToLinearChannel(this.r);
    this.g = srgbToLinearChannel(this.g);
    this.b = srgbToLinearChannel(this.b);
    return this;
  }

  /** Convert RGB channels in-place from linear space to sRGB (alpha unchanged). */
  public convertLinearToSRGB(): this {
    this.r = linearToSrgbChannel(this.r);
    this.g = linearToSrgbChannel(this.g);
    this.b = linearToSrgbChannel(this.b);
    return this;
  }

  public multiply(c: ColorLike): this {
    this.r *= c.r;
    this.g *= c.g;
    this.b *= c.b;
    this.a *= c.a;
    return this;
  }

  public scaleRGB(s: number): this {
    this.r *= s;
    this.g *= s;
    this.b *= s;
    return this;
  }

  public lerp(target: ColorLike, t: number): this {
    this.r += (target.r - this.r) * t;
    this.g += (target.g - this.g) * t;
    this.b += (target.b - this.b) * t;
    this.a += (target.a - this.a) * t;
    return this;
  }

  public equals(c: ColorLike, epsilon: number = EPSILON): boolean {
    return (
      Math.abs(this.r - c.r) <= epsilon &&
      Math.abs(this.g - c.g) <= epsilon &&
      Math.abs(this.b - c.b) <= epsilon &&
      Math.abs(this.a - c.a) <= epsilon
    );
  }

  public fromArray(array: ArrayLike<number>, offset: number = 0): this {
    this.r = array[offset] ?? 0;
    this.g = array[offset + 1] ?? 0;
    this.b = array[offset + 2] ?? 0;
    this.a = array[offset + 3] ?? 1;
    return this;
  }

  public toArray<T extends Float32Array | number[]>(out: T, offset: number = 0): T {
    out[offset] = this.r;
    out[offset + 1] = this.g;
    out[offset + 2] = this.b;
    out[offset + 3] = this.a;
    return out;
  }
}
