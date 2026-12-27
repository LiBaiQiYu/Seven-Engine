import { clamp } from '@ure/math';

/** Shared deterministic DSP helpers for zero-external-asset procedural sound synthesis. */

export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

export function envAD(t: number, attack: number, decayRate: number): number {
  if (t <= 0) return 0;
  return Math.min(1, t / Math.max(0.0005, attack)) * Math.exp(-t * decayRate);
}

export function makeLoopCrossfade(samples: Float32Array, fadeRatio = 0.08): Float32Array {
  const n = samples.length;
  const fadeLen = Math.min(Math.floor(n * fadeRatio), Math.floor(n / 4));
  for (let i = 0; i < fadeLen; i++) {
    const t = i / fadeLen;
    const wA = Math.sin(t * Math.PI * 0.5);
    const wB = Math.cos(t * Math.PI * 0.5);
    const head = samples[i] ?? 0;
    const tail = samples[n - fadeLen + i] ?? 0;
    samples[i] = head * wA + tail * wB;
  }
  return samples;
}

export function normalizePeak(samples: Float32Array, peak = 0.85): Float32Array {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i] ?? 0);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 1e-5) {
    const s = peak / maxAbs;
    for (let i = 0; i < samples.length; i++) {
      samples[i] = clamp((samples[i] ?? 0) * s, -0.98, 0.98);
    }
  }
  return samples;
}

export function onePoleFilter(
  samples: Float32Array,
  cutoffHz: number,
  sr: number,
  highpass = false,
): void {
  const rc = 1 / (2 * Math.PI * clamp(cutoffHz, 20, sr * 0.45));
  const dt = 1 / sr;
  const alpha = dt / (rc + dt);
  let y = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i] ?? 0;
    y += alpha * (x - y);
    samples[i] = highpass ? x - y : y;
  }
}

export function resonantBandpass(
  samples: Float32Array,
  centerHz: number,
  q: number,
  sr: number,
): void {
  const w0 = (2 * Math.PI * clamp(centerHz, 40, sr * 0.45)) / sr;
  const alpha = Math.sin(w0) / (2 * Math.max(0.3, q));
  const b0 = alpha;
  const b2 = -alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * Math.cos(w0);
  const a2 = 1 - alpha;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i] ?? 0;
    const y0 = (b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    samples[i] = y0;
  }
}
