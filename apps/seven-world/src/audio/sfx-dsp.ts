import { clamp } from '@ure/math';

/**
 * Deterministic studio DSP primitives for zero-external-asset procedural MOBA synthesis.
 * Zero allocations inside per-sample hot loops; all pitch-varying oscillators use
 * phase accumulation (`phase += (2 * Math.PI * freq) / sr`) to avoid chirp folding.
 */

export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

/** Paul Kellet 3-pole pink noise generator (-3 dB/oct organic spectrum). */
export function createPinkNoise(seed: number): () => number {
  const rnd = makeRng(seed);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  return () => {
    const white = rnd();
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    return pink * 0.18;
  };
}

export function envAD(t: number, attack: number, decayRate: number): number {
  if (t <= 0) return 0;
  return Math.min(1, t / Math.max(0.0005, attack)) * Math.exp(-t * decayRate);
}

/** Smooth raised-cosine attack / sustain / release envelope. */
export function envAR(t: number, attack: number, releaseStart: number, releaseLen: number): number {
  if (t <= 0) return 0;
  const att = attack > 0 ? Math.min(1, t / attack) : 1;
  const attS = att < 1 ? 0.5 - 0.5 * Math.cos(att * Math.PI) : 1;
  if (t <= releaseStart) return attS;
  const rel = clamp((t - releaseStart) / Math.max(0.0005, releaseLen), 0, 1);
  return attS * (0.5 + 0.5 * Math.cos(rel * Math.PI));
}

/** Asymmetric anticipation-swell -> snap -> decay curve for whooshes and dashes. */
export function envWhoosh(u: number, peakPos = 0.42, sharpness = 1.6): number {
  if (u <= 0 || u >= 1) return 0;
  const p = clamp(peakPos, 0.08, 0.92);
  if (u < p) {
    const x = u / p;
    return Math.pow(Math.sin(x * Math.PI * 0.5), sharpness);
  }
  const x = (u - p) / (1 - p);
  return Math.pow(Math.cos(x * Math.PI * 0.5), sharpness * 1.15);
}

export function softClipTanh(x: number, drive = 1.2): number {
  return Math.tanh(x * drive) / Math.tanh(Math.max(0.2, drive));
}

/** First-order DC offset blocker (keeps `|mean| << 0.01`). */
export function dcBlock(samples: Float32Array, sr: number, cutoffHz = 28): Float32Array {
  const alpha = Math.exp((-2 * Math.PI * clamp(cutoffHz, 10, 120)) / Math.max(1000, sr));
  let xPrev = 0;
  let yPrev = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i] ?? 0;
    const y = alpha * (yPrev + x - xPrev);
    xPrev = x;
    yPrev = y;
    samples[i] = y;
  }
  return samples;
}

/** Backward-compatible in-place equal-power loop crossfade. */
export function makeLoopCrossfade(samples: Float32Array, fadeRatio = 0.08): Float32Array {
  const n = samples.length;
  const fadeLen = Math.min(Math.floor(n * fadeRatio), Math.floor(n / 4));
  if (fadeLen <= 1) return samples;
  for (let i = 0; i < fadeLen; i++) {
    const t = i / fadeLen;
    const wA = Math.sin(t * Math.PI * 0.5);
    const wB = Math.cos(t * Math.PI * 0.5);
    const head = samples[i] ?? 0;
    const tail = samples[n - fadeLen + i] ?? 0;
    samples[i] = head * wA + tail * wB;
  }
  // Smooth the final sample back toward samples[0] so in-place loops have tiny seam delta.
  const target = samples[0] ?? 0;
  const tailBlend = Math.min(16, fadeLen);
  for (let i = 0; i < tailBlend; i++) {
    const a = (i + 1) / tailBlend;
    const idx = n - tailBlend + i;
    samples[idx] = (samples[idx] ?? 0) * (1 - a) + target * a;
  }
  return samples;
}

/**
 * True overlap-add equal-power seamless loop: generates length `n` from an input of length
 * `n + fadeLen` where `[n, n + fadeLen)` wraps cleanly into `[0, fadeLen)`.
 */
export function finalizeSeamlessLoop(samples: Float32Array, fadeRatio = 0.14): Float32Array {
  const total = samples.length;
  const fadeLen = Math.max(32, Math.min(Math.floor(total * fadeRatio), Math.floor(total / 3)));
  const outLen = Math.max(256, total - fadeLen);
  const out = new Float32Array(outLen);
  out.set(samples.subarray(0, outLen));
  for (let i = 0; i < fadeLen; i++) {
    const t = i / fadeLen;
    const wA = Math.sin(t * Math.PI * 0.5);
    const wB = Math.cos(t * Math.PI * 0.5);
    out[i] = (samples[i] ?? 0) * wA + (samples[outLen + i] ?? 0) * wB;
  }
  return out;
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

/** Unconditionally stable Cytomic TPT State-Variable Filter supporting per-sample sweeps. */
export class SvfFilter {
  public lp = 0;
  public bp = 0;
  public hp = 0;
  private ic1eq = 0;
  private ic2eq = 0;

  public reset(): void {
    this.lp = 0;
    this.bp = 0;
    this.hp = 0;
    this.ic1eq = 0;
    this.ic2eq = 0;
  }

  public step(x: number, cutoffHz: number, q: number, sr: number): void {
    const fc = clamp(cutoffHz, 25, sr * 0.42);
    const g = Math.tan((Math.PI * fc) / sr);
    const k = 1 / clamp(q, 0.5, 20);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = x - this.ic2eq;
    const v1 = a1 * this.ic1eq + a2 * v3;
    const v2 = this.ic2eq + a2 * this.ic1eq + a3 * v3;
    this.ic1eq = 2 * v1 - this.ic1eq;
    this.ic2eq = 2 * v2 - this.ic2eq;
    this.lp = v2;
    this.bp = v1;
    this.hp = x - k * v1 - v2;
  }
}

export interface ModalPartial {
  readonly ratio: number;
  readonly amp: number;
  readonly decay: number;
}

/** Additive inharmonic modal resonator strike for realistic steel, shields, bells, ice & stone. */
export function addModalStrike(
  out: Float32Array,
  startIdx: number,
  baseHz: number,
  partials: readonly ModalPartial[],
  durSec: number,
  sr: number,
  gain = 1,
  detuneSeed = 0,
): void {
  const n = out.length;
  const count = Math.min(n - startIdx, Math.round(durSec * sr));
  if (count <= 0 || startIdx >= n) return;
  const rnd = makeRng(0x51a7 ^ detuneSeed);
  for (let p = 0; p < partials.length; p++) {
    const part = partials[p];
    if (!part) continue;
    const detune = detuneSeed !== 0 ? 1 + rnd() * 0.008 : 1;
    const hz = baseHz * part.ratio * detune;
    if (hz <= 15 || hz >= sr * 0.44) continue;
    const dPhase = (2 * Math.PI * hz) / sr;
    const decayPerSample = Math.exp(-part.decay / sr);
    let amp = part.amp * gain;
    let phase = detuneSeed !== 0 ? (rnd() + 1) * Math.PI : 0;
    const attSamples = Math.max(1, Math.round(0.002 * sr));
    for (let i = 0; i < count; i++) {
      const idx = startIdx + i;
      if (idx < 0) continue;
      const att = i < attSamples ? i / attSamples : 1;
      out[idx] = (out[idx] ?? 0) + Math.sin(phase) * amp * att;
      phase += dPhase;
      amp *= decayPerSample;
      if (amp < 1e-4 && i > attSamples) break;
    }
  }
}

/** Karplus-Strong waveguide plucked/struck string for bowstrings, chains, shields & harp chimes. */
export function addKarplusStrong(
  out: Float32Array,
  startIdx: number,
  freqHz: number,
  durSec: number,
  sr: number,
  damping = 0.994,
  gain = 0.5,
  seed = 1,
  brightness = 0.5,
): void {
  const n = out.length;
  const count = Math.min(n - startIdx, Math.round(durSec * sr));
  if (count <= 0 || startIdx >= n) return;
  const delayLen = clamp(Math.round(sr / clamp(freqHz, 45, sr * 0.25)), 6, 4096);
  const ring = new Float32Array(delayLen);
  const rnd = makeRng(0x7c33 + seed * 997);
  let lp = 0;
  const b = clamp(brightness, 0.1, 1);
  for (let k = 0; k < delayLen; k++) {
    const w = rnd();
    lp += (w - lp) * b;
    ring[k] = lp;
  }
  let cursor = 0;
  let prev = 0;
  const damp = clamp(damping, 0.9, 0.999);
  for (let i = 0; i < count; i++) {
    const cur = ring[cursor] ?? 0;
    const next = 0.5 * (cur + prev) * damp;
    ring[cursor] = next;
    prev = cur;
    cursor = (cursor + 1) % delayLen;
    const idx = startIdx + i;
    if (idx >= 0) out[idx] = (out[idx] ?? 0) + cur * gain;
  }
}

/** Subtle 4-tap damped early-reflection micro-space giving mono 3D SFX natural body. */
export function addMicroSpace(
  samples: Float32Array,
  sr: number,
  wet = 0.15,
  roomScale = 1.0,
): Float32Array {
  const n = samples.length;
  const copy = new Float32Array(samples);
  const delays = [6.7, 11.3, 17.9, 26.1];
  const gains = [0.46, 0.34, 0.24, 0.15];
  let lp = 0;
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let t = 0; t < delays.length; t++) {
      const d = Math.round(((delays[t] ?? 10) * roomScale * sr) / 1000);
      if (i >= d) acc += (copy[i - d] ?? 0) * (gains[t] ?? 0.2);
    }
    lp += (acc - lp) * 0.35;
    samples[i] = (copy[i] ?? 0) + lp * wet;
  }
  return samples;
}

/** Subtle Haas/early-reflection stereo spreader for non-spatial UI, alert & stinger clips. */
export function makeStereoSpread(
  mono: Float32Array,
  sr: number,
  delayMs = 7.5,
  wet = 0.24,
): [Float32Array, Float32Array] {
  const n = mono.length;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const dL = Math.max(4, Math.round((delayMs * 0.8 * sr) / 1000));
  const dR = Math.max(6, Math.round((delayMs * 1.25 * sr) / 1000));
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const dry = mono[i] ?? 0;
    const reflL = i >= dL ? (mono[i - dL] ?? 0) : 0;
    const reflR = i >= dR ? (mono[i - dR] ?? 0) : 0;
    const l = dry * (1 - wet * 0.25) + reflL * wet - reflR * wet * 0.3;
    const r = dry * (1 - wet * 0.25) + reflR * wet - reflL * wet * 0.3;
    left[i] = l;
    right[i] = r;
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
  }
  if (peak > 0.92) {
    const s = 0.92 / peak;
    for (let i = 0; i < n; i++) {
      left[i] = (left[i] ?? 0) * s;
      right[i] = (right[i] ?? 0) * s;
    }
  }
  return [left, right];
}
