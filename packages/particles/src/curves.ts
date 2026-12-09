import { clamp } from '@ure/math';
import type { ColorStop, ScalarStop } from './types';

/** Evaluate a sorted `ScalarStop[]` curve at normalized lifetime `t` in `[0, 1]` with zero allocations. */
export function evaluateScalarCurve(stops: readonly ScalarStop[], t: number): number {
  const n = stops.length;
  if (n === 0) return 1;
  const first = stops[0];
  if (!first) return 1;
  if (n === 1 || t <= first.time) return first.value;
  const last = stops[n - 1];
  if (!last || t >= last.time) return last ? last.value : first.value;

  for (let i = 0; i < n - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (!a || !b) continue;
    if (t >= a.time && t <= b.time) {
      const span = b.time - a.time;
      const u = span > 1e-6 ? (t - a.time) / span : 0;
      return a.value + (b.value - a.value) * u;
    }
  }
  return last.value;
}

/** Evaluate a sorted `ColorStop[]` gradient directly into `out[offset..offset+3]` with zero allocations. */
export function evaluateColorCurve(
  stops: readonly ColorStop[],
  t: number,
  out: Float32Array,
  offset: number,
): void {
  const n = stops.length;
  if (n === 0) {
    out[offset] = 1;
    out[offset + 1] = 1;
    out[offset + 2] = 1;
    out[offset + 3] = 1;
    return;
  }
  const first = stops[0];
  if (!first) return;
  if (n === 1 || t <= first.time) {
    out[offset] = first.color.r;
    out[offset + 1] = first.color.g;
    out[offset + 2] = first.color.b;
    out[offset + 3] = first.color.a;
    return;
  }
  const last = stops[n - 1];
  if (!last || t >= last.time) {
    const c = last ? last.color : first.color;
    out[offset] = c.r;
    out[offset + 1] = c.g;
    out[offset + 2] = c.b;
    out[offset + 3] = c.a;
    return;
  }

  const ct = clamp(t, 0, 1);
  for (let i = 0; i < n - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (!a || !b) continue;
    if (ct >= a.time && ct <= b.time) {
      const span = b.time - a.time;
      const u = span > 1e-6 ? (ct - a.time) / span : 0;
      out[offset] = a.color.r + (b.color.r - a.color.r) * u;
      out[offset + 1] = a.color.g + (b.color.g - a.color.g) * u;
      out[offset + 2] = a.color.b + (b.color.b - a.color.b) * u;
      out[offset + 3] = a.color.a + (b.color.a - a.color.a) * u;
      return;
    }
  }
}
