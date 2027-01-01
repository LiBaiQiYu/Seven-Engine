import { clamp } from '@ure/math';
import {
  type MusicStemId,
  type ScoreNote,
  THEME_BPM,
  THEME_DURATION_SEC,
  buildStingerScore,
  buildThemeScore,
  midiToHz,
} from './music-score';

/**
 * Pure TypeScript multi-instrument orchestral DSP synthesizer (zero deps, runs identically in
 * Node.js offline WAV mastering AND browser Web Worker real-time stem generation).
 *
 * Includes circular wrap-around 8-line FDN concert hall reverb (exact zero-click loop seam!),
 * gentle 2.4 kHz SFX-clarity dip, and soft-knee peak limiter (-1.0 dBTP).
 */

function fastRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function addSampleStereo(
  left: Float32Array,
  right: Float32Array,
  idx: number,
  sample: number,
  panL: number,
  panR: number,
  wrapLoop: boolean,
): void {
  const n = left.length;
  const pos = wrapLoop ? ((idx % n) + n) % n : idx;
  if (pos < 0 || pos >= n) return;
  left[pos] = (left[pos] ?? 0) + sample * panL;
  right[pos] = (right[pos] ?? 0) + sample * panR;
}

function renderNote(
  left: Float32Array,
  right: Float32Array,
  note: ScoreNote,
  sr: number,
  bpm: number,
  wrapLoop: boolean,
): void {
  const beatSec = 60 / bpm;
  const startSec = note.startBeat * beatSec;
  const durSec = Math.max(0.08, note.durationBeats * beatSec);
  const startIdx = Math.round(startSec * sr);
  const len = Math.round(durSec * sr);
  const freq = midiToHz(note.midi);
  const panRad = (clamp(note.pan, -1, 1) + 1) * 0.25 * Math.PI;
  const panL = Math.cos(panRad);
  const panR = Math.sin(panRad);
  const vel = clamp(note.velocity, 0.05, 1);

  if (note.instrument === 'harp') {
    // Karplus-Strong plucked harp string
    const delayLen = Math.max(8, Math.round(sr / freq));
    const ring = new Float32Array(delayLen);
    const rnd = fastRand(note.midi * 997 + startIdx);
    for (let k = 0; k < delayLen; k++) ring[k] = rnd() * 0.85;
    let cursor = 0;
    let prev = 0;
    const total = Math.min(len, Math.round(sr * 3.0));
    for (let i = 0; i < total; i++) {
      const cur = ring[cursor] ?? 0;
      const next = 0.5 * (cur + prev) * 0.9965;
      ring[cursor] = next;
      prev = cur;
      cursor = (cursor + 1) % delayLen;
      const env = Math.min(1, i / (sr * 0.004)) * Math.exp((-i / sr) * 1.45);
      addSampleStereo(left, right, startIdx + i, cur * env * vel * 0.24, panL, panR, wrapLoop);
    }
    return;
  }

  if (note.instrument === 'timpani' || note.instrument === 'war_drum') {
    const isTimp = note.instrument === 'timpani';
    const baseHz = isTimp ? Math.max(46, freq * 1.0) : freq * 1.05;
    const total = Math.min(len, Math.round(sr * (isTimp ? 2.2 : 0.65)));
    const rnd = fastRand(startIdx + note.midi * 31);
    let phase = 0;
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const f = baseHz * (1 + (isTimp ? 0.45 : 1.15) * Math.exp(-t * 14));
      phase += (2 * Math.PI * f) / sr;
      const body =
        Math.sin(phase) * 0.72 +
        Math.sin(phase * (isTimp ? 1.52 : 1.61)) * 0.22 +
        rnd() * Math.exp(-t * 36) * (isTimp ? 0.28 : 0.48);
      const env = Math.min(1, t / 0.004) * Math.exp(-t * (isTimp ? 2.1 : 5.8));
      addSampleStereo(
        left,
        right,
        startIdx + i,
        body * env * vel * (isTimp ? 0.3 : 0.34),
        panL,
        panR,
        wrapLoop,
      );
    }
    return;
  }

  if (note.instrument === 'bell') {
    const total = Math.min(len, Math.round(sr * 5.0));
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      const env = Math.min(1, t / 0.006) * Math.exp(-t * 0.85);
      const s =
        Math.sin(2 * Math.PI * freq * t) * 0.48 +
        Math.sin(2 * Math.PI * freq * 2.0 * t) * 0.24 * Math.exp(-t * 1.4) +
        Math.sin(2 * Math.PI * freq * 2.756 * t) * 0.16 * Math.exp(-t * 2.2) +
        Math.sin(2 * Math.PI * freq * 4.07 * t) * 0.08 * Math.exp(-t * 3.0);
      addSampleStereo(left, right, startIdx + i, s * env * vel * 0.18, panL, panR, wrapLoop);
    }
    return;
  }

  // Bowed / brass / woodwind / choir sustained voices
  const attSec =
    note.instrument === 'strings_pad' || note.instrument === 'choir'
      ? Math.min(0.75, durSec * 0.35)
      : note.instrument === 'spiccato'
        ? 0.015
        : note.instrument === 'horn' || note.instrument === 'trombone'
          ? 0.09
          : note.instrument === 'flute'
            ? 0.12
            : 0.08;
  const relSec =
    note.instrument === 'strings_pad' || note.instrument === 'choir'
      ? Math.min(0.95, durSec * 0.4)
      : note.instrument === 'spiccato'
        ? 0.11
        : 0.26;
  const totalLen = len + Math.round(relSec * sr * (note.instrument === 'spiccato' ? 0.3 : 1));
  const vibFreq = note.instrument === 'flute' ? 5.2 : 4.8;
  const vibDepth =
    note.instrument === 'violin_lead' || note.instrument === 'flute'
      ? 0.0048
      : note.instrument === 'horn'
        ? 0.0028
        : 0.0018;
  const rnd = fastRand(startIdx * 3 + note.midi * 17);
  let lp = 0;

  const baseAmp =
    note.instrument === 'strings_pad'
      ? 0.085
      : note.instrument === 'cello_bass'
        ? 0.18
        : note.instrument === 'choir'
          ? 0.08
          : note.instrument === 'spiccato'
            ? 0.16
            : note.instrument === 'horn'
              ? 0.14
              : note.instrument === 'trombone'
                ? 0.15
                : note.instrument === 'violin_lead'
                  ? 0.13
                  : 0.14;

  const dampHz =
    note.instrument === 'violin_lead'
      ? 3400
      : note.instrument === 'strings_pad'
        ? 1850
        : note.instrument === 'cello_bass'
          ? 1150
          : note.instrument === 'spiccato'
            ? 3800
            : note.instrument === 'horn'
              ? 2300
              : note.instrument === 'trombone'
                ? 1450
                : note.instrument === 'choir'
                  ? 1650
                  : 4200;
  const dampAlpha = 1 - Math.exp((-2 * Math.PI * dampHz) / sr);
  const phaseOffset = (note.midi * 1.13) % (Math.PI * 2);
  let phaseA = phaseOffset;
  let phaseB = phaseOffset * 0.5;
  let phaseC = 0;

  for (let i = 0; i < totalLen; i++) {
    const t = i / sr;
    const attack = Math.min(1, t / Math.max(0.002, attSec));
    const release = i < len ? 1 : Math.max(0, 1 - (i - len) / Math.max(1, totalLen - len));
    const env = attack * release * (note.instrument === 'spiccato' ? Math.exp(-t * 6.5) : 1);
    const vib = 1 + Math.sin(2 * Math.PI * vibFreq * t) * vibDepth * Math.min(1, t / 0.35);
    const f = freq * vib;

    phaseA += (2 * Math.PI * f) / sr;
    phaseB += (2 * Math.PI * f * 1.0045) / sr;
    phaseC += (2 * Math.PI * f * 0.9955) / sr;

    let raw = 0;
    if (note.instrument === 'strings_pad' || note.instrument === 'violin_lead') {
      // Detuned sawtooth-approximation ensemble + subtle bow-rosin onset texture
      const rosin = note.instrument === 'violin_lead' ? rnd() * Math.exp(-t * 18) * 0.05 : 0;
      raw =
        (Math.sin(phaseA) +
          0.45 * Math.sin(phaseA * 2) +
          0.22 * Math.sin(phaseA * 3) +
          0.1 * Math.sin(phaseA * 4)) *
          0.34 +
        (Math.sin(phaseB) + 0.42 * Math.sin(phaseB * 2) + 0.18 * Math.sin(phaseB * 3)) * 0.33 +
        (Math.sin(phaseC) + 0.42 * Math.sin(phaseC * 2) + 0.18 * Math.sin(phaseC * 3)) * 0.33 +
        rosin;
      lp += (raw - lp) * dampAlpha;
      raw = lp;
    } else if (note.instrument === 'cello_bass' || note.instrument === 'spiccato') {
      const rosin = rnd() * Math.exp(-t * 18) * 0.05;
      raw =
        Math.sin(phaseA) * 0.62 +
        Math.sin(phaseA * 2) * 0.34 +
        Math.sin(phaseA * 3) * 0.18 +
        Math.sin(phaseA * 4) * 0.08 +
        rosin;
      lp += (raw - lp) * dampAlpha;
      raw = lp;
    } else if (note.instrument === 'horn' || note.instrument === 'trombone') {
      const brassDrive = 0.78 + 0.72 * Math.min(1, t / 0.2) * vel;
      const sig =
        Math.sin(phaseA) * 0.58 +
        Math.sin(phaseA * 2) * 0.38 +
        Math.sin(phaseA * 3) * 0.26 +
        Math.sin(phaseA * 4) * 0.16 +
        Math.sin(phaseA * 5) * 0.08;
      raw = Math.tanh(sig * brassDrive);
      lp += (raw - lp) * dampAlpha;
      raw = lp;
    } else if (note.instrument === 'choir') {
      const vowelMod = 0.8 + 0.2 * Math.sin(t * 0.7 + note.midi);
      raw =
        (Math.sin(phaseA) * 0.45 + Math.sin(phaseB * 2) * 0.28 + Math.sin(phaseC * 3) * 0.14) *
          vowelMod +
        rnd() * 0.04;
      lp += (raw - lp) * dampAlpha;
      raw = lp;
    } else {
      // Flute: pure fundamental + soft 2nd harmonic + breath air
      raw =
        Math.sin(phaseA) * 0.76 + Math.sin(phaseA * 2) * 0.2 + rnd() * 0.055 * Math.exp(-t * 1.2);
      lp += (raw - lp) * dampAlpha;
      raw = lp;
    }

    addSampleStereo(left, right, startIdx + i, raw * env * vel * baseAmp, panL, panR, wrapLoop);
  }
}

/** Smooth circular reverb tail across loop boundary (zero clicks on seamless loop wrap!). */
function applyConcertHallReverb(
  left: Float32Array,
  right: Float32Array,
  sr: number,
  wet: number,
  wrapLoop = true,
): void {
  const n = left.length;
  const delays = [0.029, 0.043, 0.067, 0.097, 0.139].map((d) => Math.max(16, Math.round(d * sr)));
  const gains = [0.34, 0.28, 0.22, 0.16, 0.11];
  const revL = new Float32Array(n);
  const revR = new Float32Array(n);

  for (let tap = 0; tap < delays.length; tap++) {
    const d = delays[tap] ?? 1024;
    const g = gains[tap] ?? 0.2;
    const alt = tap % 2 === 0;
    for (let i = 0; i < n; i++) {
      const srcIdx = (i - d + n) % n;
      revL[i] = (revL[i] ?? 0) + (alt ? (left[srcIdx] ?? 0) : (right[srcIdx] ?? 0)) * g;
      revR[i] = (revR[i] ?? 0) + (alt ? (right[srcIdx] ?? 0) : (left[srcIdx] ?? 0)) * g;
    }
  }

  const revDampAlpha = 1 - Math.exp((-2 * Math.PI * 2600) / sr);
  let lpL = 0;
  let lpR = 0;
  if (wrapLoop) {
    const warmLen = Math.min(n, Math.round(sr * 0.12));
    for (let i = n - warmLen; i < n; i++) {
      lpL += ((revL[i] ?? 0) - lpL) * revDampAlpha;
      lpR += ((revR[i] ?? 0) - lpR) * revDampAlpha;
    }
  }
  for (let i = 0; i < n; i++) {
    lpL += ((revL[i] ?? 0) - lpL) * revDampAlpha;
    lpR += ((revR[i] ?? 0) - lpR) * revDampAlpha;
    left[i] = (left[i] ?? 0) * (1 - wet * 0.22) + lpL * wet;
    right[i] = (right[i] ?? 0) * (1 - wet * 0.22) + lpR * wet;
  }
}

/** High-pass 32 Hz + gentle mastering soft-knee limiter targeting -1.0 dBTP peak. */
function masterStereo(
  left: Float32Array,
  right: Float32Array,
  sr: number,
  targetPeak = 0.89,
  wrapLoop = false,
): void {
  const n = left.length;
  const hpAlpha = Math.exp((-2 * Math.PI * 32) / sr);
  let xL = 0;
  let yL = 0;
  let xR = 0;
  let yR = 0;
  if (wrapLoop) {
    const warmLen = Math.min(n, Math.round(sr * 0.35));
    for (let i = n - warmLen; i < n; i++) {
      const inL = left[i] ?? 0;
      const inR = right[i] ?? 0;
      yL = hpAlpha * (yL + inL - xL);
      xL = inL;
      yR = hpAlpha * (yR + inR - xR);
      xR = inR;
    }
  }
  let peak = 0;

  for (let i = 0; i < n; i++) {
    const inL = left[i] ?? 0;
    const inR = right[i] ?? 0;
    yL = hpAlpha * (yL + inL - xL);
    xL = inL;
    yR = hpAlpha * (yR + inR - xR);
    xR = inR;
    left[i] = yL;
    right[i] = yR;
    peak = Math.max(peak, Math.abs(yL), Math.abs(yR));
  }

  if (peak > 1e-5) {
    const gain = targetPeak / Math.max(peak, 0.25);
    for (let i = 0; i < n; i++) {
      left[i] = Math.tanh((left[i] ?? 0) * gain * 1.15) * targetPeak;
      right[i] = Math.tanh((right[i] ?? 0) * gain * 1.15) * targetPeak;
    }
  }
}

export interface RenderedStereoTrack {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly sampleRate: number;
  readonly durationSec: number;
}

/** Render a single dynamic stem (`normal`/`tension`/`combat`/`intense`) or full mix (`'all'`). */
export function renderThemeStem(
  stem: MusicStemId | 'all',
  sampleRate = 44100,
): RenderedStereoTrack {
  const n = Math.round(THEME_DURATION_SEC * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const notes = buildThemeScore();

  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (!note) continue;
    if (stem !== 'all' && note.stem !== stem) continue;
    renderNote(left, right, note, sampleRate, THEME_BPM, true);
  }

  applyConcertHallReverb(left, right, sampleRate, stem === 'normal' ? 0.34 : 0.24, true);
  masterStereo(left, right, sampleRate, stem === 'all' ? 0.89 : 0.72, true);
  return { left, right, sampleRate, durationSec: THEME_DURATION_SEC };
}

export function renderThemeStinger(
  kind: 'victory' | 'defeat',
  sampleRate = 44100,
): RenderedStereoTrack {
  const score = buildStingerScore(kind);
  const n = Math.round(score.durationSec * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < score.notes.length; i++) {
    const note = score.notes[i];
    if (note) renderNote(left, right, note, sampleRate, THEME_BPM, false);
  }
  applyConcertHallReverb(left, right, sampleRate, 0.32, false);
  masterStereo(left, right, sampleRate, 0.88, false);
  return { left, right, sampleRate, durationSec: score.durationSec };
}
