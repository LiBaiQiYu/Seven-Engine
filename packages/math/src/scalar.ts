/**
 * Scalar constants and branch-light numeric utilities.
 * All angular operations operate in radians unless explicitly named otherwise.
 */

export const EPSILON = 1e-6;
export const PI = Math.PI;
export const TWO_PI = Math.PI * 2;
export const HALF_PI = Math.PI * 0.5;
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

/** Convert degrees to radians. */
export function degToRad(degrees: number): number {
  return degrees * DEG_TO_RAD;
}

/** Convert radians to degrees. */
export function radToDeg(radians: number): number {
  return radians * RAD_TO_DEG;
}

/** Clamp `value` into `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Clamp `value` into `[0, 1]`. */
export function saturate(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Linear interpolation between `a` and `b` by parameter `t`. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse linear interpolation returning unclamped parameter `t` (0 when `a === b`). */
export function inverseLerp(a: number, b: number, value: number): number {
  const denom = b - a;
  if (Math.abs(denom) <= EPSILON) {
    return 0;
  }
  return (value - a) / denom;
}

/** Hermite smoothstep interpolation across `[edge0, edge1]`. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = saturate(inverseLerp(edge0, edge1, x));
  return t * t * (3 - 2 * t);
}

/** Compare two numbers within absolute tolerance `epsilon`. */
export function approxEqual(a: number, b: number, epsilon: number = EPSILON): boolean {
  return Math.abs(a - b) <= epsilon;
}

/** Check whether a positive integer is an exact power of two. */
export function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

/** Return the smallest power of two >= `value` (minimum 1). */
export function nextPowerOfTwo(value: number): number {
  if (value <= 1) {
    return 1;
  }
  let n = Math.ceil(value) - 1;
  n |= n >> 1;
  n |= n >> 2;
  n |= n >> 4;
  n |= n >> 8;
  n |= n >> 16;
  return n + 1;
}

/** Wrap an angle in radians into `[-PI, PI)`. */
export function wrapAngle(radians: number): number {
  const wrapped = ((((radians + PI) % TWO_PI) + TWO_PI) % TWO_PI) - PI;
  return wrapped;
}
