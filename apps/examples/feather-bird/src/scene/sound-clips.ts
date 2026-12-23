// Pure deterministic PCM generators for the hummingbird + cloud-forest soundscape.
// Zero Web Audio / DOM coupling so every clip is testable in headless Node/Vitest.

export const FB_CLIPS = {
  forest: 'fb:forest-ambience',
  chirps: ['fb:chirp-0', 'fb:chirp-1', 'fb:chirp-2'] as const,
  wingHum: 'fb:wing-hum',
  wingFlick: 'fb:wing-flick',
  ruffle: 'fb:ruffle',
  preen: 'fb:preen-rustle',
  billSnap: 'fb:bill-snap',
  gnatBuzz: 'fb:gnat-buzz',
} as const;

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function clampSample(v: number): number {
  return v < -0.96 ? -0.96 : v > 0.96 ? 0.96 : v;
}

/** Seamless equal-power crossfade loop tail folded into the head. */
function makeSeamless(buf: Float32Array, fadeSamples: number): void {
  const n = Math.min(fadeSamples, buf.length >> 2);
  if (n <= 0) return;
  const tailStart = buf.length - n;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const wHead = Math.sin(t * Math.PI * 0.5);
    const wTail = Math.cos(t * Math.PI * 0.5);
    const head = buf[i] ?? 0;
    const tail = buf[tailStart + i] ?? 0;
    buf[i] = head * wHead + tail * wTail;
  }
}

/** 6.0s true-stereo cloud-forest breeze with decorrelated canopy air & subtle leaf rustle. */
export function synthForestAmbience(sampleRate: number): readonly [Float32Array, Float32Array] {
  const sr = Math.max(8000, sampleRate);
  const fade = Math.round(sr * 0.65);
  const len = Math.round(sr * 6.0);
  const rawLen = len + fade;
  const renderChannel = (seed: number, phaseOffset: number): Float32Array => {
    const rng = makeRng(seed);
    const raw = new Float32Array(rawLen);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let lpAir = 0;
    for (let i = 0; i < rawLen; i++) {
      const t = i / sr;
      const n = rng();
      // Gentle pink-ish noise for warm foliage breeze.
      b0 = 0.996 * b0 + n * 0.055;
      b1 = 0.978 * b1 + n * 0.085;
      b2 = 0.895 * b2 + n * 0.14;
      const swell = 0.62 + 0.38 * Math.sin(2 * Math.PI * 0.165 * t + phaseOffset);
      const canopy = (b0 + b1 * 0.65 + b2 * 0.25) * swell;
      // Soft high air shimmer representing distant damp leaves.
      lpAir += (n - lpAir) * 0.18;
      const shimmer =
        (lpAir - b2 * 0.5) *
        0.032 *
        (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.29 * t + phaseOffset * 1.7));
      raw[i] = clampSample((canopy * 0.55 + shimmer) * 0.68);
    }
    makeSeamless(raw, fade);
    return raw.subarray(0, len);
  };
  return [renderChannel(0x2c4a91, 0), renderChannel(0x7d19f3, 1.85)];
}

/** Crisp *Lampornis calolaemus* hummingbird syllable (42–56 ms FM arched/down-swept chirp). */
export function synthChirp(sampleRate: number, variant: 0 | 1 | 2): Float32Array {
  const sr = Math.max(8000, sampleRate);
  const dur = variant === 0 ? 0.044 : variant === 1 ? 0.052 : 0.048;
  const len = Math.max(128, Math.round(sr * dur));
  const out = new Float32Array(len);
  const rng = makeRng(0x9182 + variant * 131);
  const fStart = variant === 0 ? 5900 : variant === 1 ? 6550 : 5400;
  const fPeak = variant === 0 ? 7350 : variant === 1 ? 7650 : 6800;
  const fEnd = variant === 0 ? 5100 : variant === 1 ? 4700 : 4550;
  let phase = 0;
  let hpPrev = 0;

  for (let i = 0; i < len; i++) {
    const u = i / len;
    const attack = Math.min(1, u / 0.1);
    const release = Math.pow(Math.max(0, 1 - u), 1.45);
    const env = Math.sin(attack * Math.PI * 0.5) * release;
    const arch = Math.sin(u * Math.PI);
    const freq = fStart + (fPeak - fStart) * arch + (fEnd - fStart) * u * 0.85;
    phase += (2 * Math.PI * freq) / sr;
    const tone =
      Math.sin(phase) * 0.78 +
      Math.sin(phase * 1.998) * 0.16 * (1 - u * 0.4) +
      Math.sin(phase * 3.01) * 0.06;
    // Tiny syrinx breath transient on onset.
    const n = rng();
    const hp = n - hpPrev;
    hpPrev = n;
    const breath = hp * Math.exp(-u * 14) * 0.05;
    out[i] = clampSample((tone + breath) * env * 0.55);
  }
  return out;
}

/** 1.4s seamless loop of hummingbird ~52 Hz wing-beat hum with harmonic flutter. */
export function synthWingHum(sampleRate: number): Float32Array {
  const sr = Math.max(8000, sampleRate);
  const len = Math.max(256, Math.round(sr * 1.4));
  const out = new Float32Array(len);
  const rng = makeRng(0x45a11);
  let lp = 0;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    // Exact integer cycle count inside 1.4s (73 / 1.4 ≈ 52.14 Hz) for click-free looping.
    const exactBeat = 73 / 1.4;
    const beatPhase = twoPi * exactBeat * t;
    const ampMod = 0.55 + 0.45 * Math.sin(beatPhase);
    const hum =
      Math.sin(beatPhase) * 0.52 +
      Math.sin(beatPhase * 2 + 0.35) * 0.28 +
      Math.sin(beatPhase * 3 + 0.9) * 0.14;
    const n = rng();
    lp += (n - lp) * 0.085;
    const flutter = lp * ampMod * 0.95;
    out[i] = clampSample((hum * 0.42 + flutter * 0.55) * 0.65);
  }
  return out;
}

/** 0.16s feathered double-whoosh for hops, startles, and wing shuffles. */
export function synthWingFlick(sampleRate: number): Float32Array {
  const sr = Math.max(8000, sampleRate);
  const len = Math.max(128, Math.round(sr * 0.16));
  const out = new Float32Array(len);
  const rng = makeRng(0x31b9c);
  let lp = 0;
  let hp = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const pulse1 = Math.sin(Math.min(1, u / 0.55) * Math.PI) ** 1.3;
    const pulse2 = u > 0.32 ? Math.sin(Math.min(1, (u - 0.32) / 0.68) * Math.PI) ** 1.4 * 0.72 : 0;
    const env = Math.max(pulse1, pulse2);
    const n = rng();
    lp += (n - lp) * (0.14 + u * 0.12);
    hp += (lp - hp) * 0.03;
    const band = lp - hp;
    out[i] = clampSample(band * env * 1.15);
  }
  return out;
}

/** 0.62s silky 14 Hz shivering feather rustle matching `RuffleLayer` shake rhythm. */
export function synthRuffle(sampleRate: number): Float32Array {
  const sr = Math.max(8000, sampleRate);
  const len = Math.max(256, Math.round(sr * 0.62));
  const out = new Float32Array(len);
  const rng = makeRng(0x883e1);
  let lp = 0;
  let hp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const u = i / len;
    const macro = Math.sin(Math.min(1, u / 0.22) * Math.PI * 0.5) * Math.pow(1 - u, 1.15);
    const shiver = 0.38 + 0.62 * Math.abs(Math.sin(Math.PI * 14 * t));
    const n = rng();
    lp += (n - lp) * 0.38;
    hp += (lp - hp) * 0.12;
    out[i] = clampSample((lp - hp) * macro * shiver * 1.15);
  }
  return out;
}

/** 0.13s delicate dry feather-barb zip/brush for preening nibbles. */
export function synthPreenRustle(sampleRate: number): Float32Array {
  const sr = Math.max(8000, sampleRate);
  const len = Math.max(128, Math.round(sr * 0.13));
  const out = new Float32Array(len);
  const rng = makeRng(0x612d7);
  let lp = 0;
  let hp = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const env = Math.sin(u * Math.PI) ** 1.4;
    const n = rng();
    lp += (n - lp) * 0.52;
    hp += (lp - hp) * 0.2;
    out[i] = clampSample((lp - hp) * env * 0.85);
  }
  return out;
}

/** 0.036s crisp keratin bill-click on strike/pick. */
export function synthBillSnap(sampleRate: number): Float32Array {
  const sr = Math.max(8000, sampleRate);
  const len = Math.max(64, Math.round(sr * 0.036));
  const out = new Float32Array(len);
  const rng = makeRng(0xaa17);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const env = Math.exp(-t * 140) * Math.min(1, t / 0.0012);
    const click =
      Math.sin(2 * Math.PI * 2450 * t) * 0.5 +
      Math.sin(2 * Math.PI * 4120 * t) * 0.3 +
      rng() * 0.35 * Math.exp(-t * 220);
    out[i] = clampSample(click * env * 0.6);
  }
  return out;
}

/** 0.8s seamless loop of delicate 190 Hz insect wing-buzz (matching `insects.ts` `WING_BEAT`). */
export function synthGnatBuzz(sampleRate: number): Float32Array {
  const sr = Math.max(8000, sampleRate);
  const len = Math.max(256, Math.round(sr * 0.8));
  const out = new Float32Array(len);
  const exactHz = 152 / 0.8; // 190.0 Hz exact integer cycles in 0.8s
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const wob = 1 + 0.04 * Math.sin(twoPi * 5 * t);
    const p = twoPi * exactHz * t;
    const buzz =
      (Math.sin(p) * 0.45 + Math.sin(p * 2 + 0.4) * 0.35 + Math.sin(p * 3 + 0.8) * 0.2) *
      (0.75 + 0.25 * Math.sin(twoPi * 12.5 * t)) *
      wob;
    out[i] = clampSample(buzz * 0.38);
  }
  return out;
}
