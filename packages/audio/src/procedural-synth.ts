import { clamp } from '@ure/math';

export type ProceduralSoundPreset =
  'move-click' | 'chime' | 'impact' | 'fire' | 'ice' | 'lightning' | 'blackhole' | 'nova' | 'cloak';

const PRESET_DURATIONS: Record<ProceduralSoundPreset, number> = {
  'move-click': 0.095,
  chime: 0.56,
  impact: 0.3,
  fire: 0.58,
  ice: 0.44,
  lightning: 0.46,
  blackhole: 0.92,
  nova: 0.54,
  cloak: 0.38,
};

/**
 * Deterministic PCM mono waveform synthesizer for zero-external-asset Web Audio SFX presets (ADR-0027).
 */
export function synthesizePresetPcm(
  preset: ProceduralSoundPreset,
  sampleRate: number,
): Float32Array {
  const dur = PRESET_DURATIONS[preset];
  const len = Math.max(64, Math.round(dur * sampleRate));
  const out = new Float32Array(len);
  let seed = 0x51a7c3;
  const nextNoise = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  let lp = 0;

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const u = i / len;
    let s = 0;

    if (preset === 'move-click') {
      const env = Math.exp(-t * 42) * Math.min(1, t / 0.004);
      const freq = 660 - u * 240;
      s =
        (Math.sin(2 * Math.PI * freq * t) * 0.72 + Math.sin(2 * Math.PI * freq * 1.98 * t) * 0.28) *
        env *
        0.42;
    } else if (preset === 'chime') {
      const env = Math.exp(-t * 5.2) * Math.min(1, t / 0.012);
      const env2 = Math.exp(-Math.max(0, t - 0.07) * 5.8) * (t >= 0.07 ? 1 : 0);
      s =
        (Math.sin(2 * Math.PI * 587.3 * t) * 0.45 + Math.sin(2 * Math.PI * 880 * t) * 0.32) * env +
        Math.sin(2 * Math.PI * 1174.7 * t) * 0.38 * env2;
      s *= 0.45;
    } else if (preset === 'impact') {
      const env = Math.exp(-t * 14) * Math.min(1, t / 0.005);
      const pitch = 190 * Math.exp(-t * 12) + 52;
      const n = nextNoise();
      lp += (n - lp) * 0.25;
      s = (Math.sin(2 * Math.PI * pitch * t) * 0.78 + lp * 0.55 * Math.exp(-t * 22)) * env * 0.65;
    } else if (preset === 'fire') {
      const env = Math.sin(Math.min(1, u * 4.5) * Math.PI * 0.5) * Math.pow(1 - u, 1.5);
      const n = nextNoise();
      lp += (n - lp) * 0.09;
      const crackle = Math.abs(n) > 0.94 ? n * 0.45 : 0;
      const rumble = Math.sin(2 * Math.PI * (92 - u * 35) * t) * 0.32;
      s = (lp * 1.45 + crackle + rumble) * env * 0.58;
    } else if (preset === 'ice') {
      const env = Math.exp(-t * 7.8) * Math.min(1, t / 0.004);
      const shimmer =
        Math.sin(2 * Math.PI * 1760 * t) * 0.34 +
        Math.sin(2 * Math.PI * 2489 * t) * 0.28 +
        Math.sin(2 * Math.PI * 3322 * t) * 0.22;
      const crack = nextNoise() * Math.exp(-t * 36) * 0.45;
      s = (shimmer + crack) * env * 0.44;
    } else if (preset === 'lightning') {
      const env = Math.exp(-t * 8.5) * Math.min(1, t / 0.003);
      const n = nextNoise();
      const snap = n * Math.exp(-t * 24) * 0.85;
      const buzz = Math.sin(2 * Math.PI * (420 + n * 160) * t) * 0.25 * Math.exp(-t * 11);
      const sub = Math.sin(2 * Math.PI * (110 * Math.exp(-t * 5) + 45) * t) * 0.55;
      s = (snap + buzz + sub) * env * 0.55;
    } else if (preset === 'blackhole') {
      const env = Math.min(1, t / 0.06) * Math.pow(1 - u, 0.9);
      const f = 54 + Math.sin(t * 7.5) * 9 - u * 16;
      const sub = Math.sin(2 * Math.PI * f * t) * 0.65;
      const over = Math.sin(2 * Math.PI * f * 2.02 * t) * 0.25;
      const n = nextNoise();
      lp += (n - lp) * 0.04;
      s = (sub + over + lp * 0.45) * env * 0.6;
    } else if (preset === 'nova') {
      const env = Math.exp(-t * 6.2) * Math.min(1, t / 0.006);
      const sweep = 460 * Math.exp(-t * 4.5) + 110;
      s =
        (Math.sin(2 * Math.PI * sweep * t) * 0.55 +
          Math.sin(2 * Math.PI * sweep * 1.5 * t) * 0.32 +
          nextNoise() * Math.exp(-t * 18) * 0.28) *
        env *
        0.52;
    } else {
      const env = Math.sin(Math.min(1, u * 3.5) * Math.PI * 0.5) * Math.pow(1 - u, 1.3);
      const f = 340 + u * 420;
      s =
        (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * (f * 1.25) * t) * 0.35) *
        env *
        0.38;
    }

    out[i] = clamp(s, -0.98, 0.98);
  }
  return out;
}

export function inferPresetFromClipId(clipId: string): ProceduralSoundPreset {
  const lower = clipId.toLowerCase();
  if (lower.includes('move') || lower.includes('click')) return 'move-click';
  if (lower.includes('fire') || lower.includes('heat')) return 'fire';
  if (lower.includes('ice') || lower.includes('frost')) return 'ice';
  if (lower.includes('light') || lower.includes('arc')) return 'lightning';
  if (lower.includes('blackhole') || lower.includes('void')) return 'blackhole';
  if (lower.includes('nova')) return 'nova';
  if (lower.includes('cloak') || lower.includes('shield')) return 'cloak';
  if (lower.includes('impact') || lower.includes('orb')) return 'impact';
  return 'chime';
}
