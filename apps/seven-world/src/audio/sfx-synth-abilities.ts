import type { AudioClipGenerator } from '@ure/audio';
import { envAD, makeLoopCrossfade, makeRng, normalizePeak, resonantBandpass } from './sfx-dsp';

function synthElemental(
  family:
    | 'fire-cast'
    | 'fire-hit'
    | 'frost-cast'
    | 'frost-loop'
    | 'lightning-cast'
    | 'arcane-cast'
    | 'arcane-detonate'
    | 'nature-heal'
    | 'shadow-cast'
    | 'shadow-loop'
    | 'shadow-execute'
    | 'light-cast'
    | 'light-loop'
    | 'light-cleanse'
    | 'physical-shockwave'
    | 'physical-hook'
    | 'physical-cleave'
    | 'physical-whirlwind'
    | 'physical-wallslam'
    | 'warp-blink'
    | 'hexgate-channel'
    | 'hexgate-launch'
    | 'hexgate-land'
    | 'gravity-snare'
    | 'shield-apply'
    | 'shield-break'
    | 'stasis',
): AudioClipGenerator {
  return (sr) => {
    const isLoop = family.endsWith('-loop') || family === 'physical-whirlwind';
    const dur = isLoop
      ? 2.0
      : family === 'physical-wallslam' || family === 'shadow-execute' || family === 'hexgate-launch'
        ? 0.56
        : family === 'hexgate-channel'
          ? 0.45
          : family === 'stasis'
            ? 0.85
            : 0.42;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(
      0x9a11 +
        family.length * 419 +
        family.charCodeAt(0) * 131 +
        family.charCodeAt(family.length - 1) * 37,
    );
    let lp = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const n = rnd();
      lp += (n - lp) * 0.1;

      if (family === 'fire-cast' || family === 'fire-hit') {
        const rumble = Math.sin(2 * Math.PI * (96 - u * 40) * t) * 0.45;
        const crackle = Math.abs(n) > 0.94 ? n * 0.65 : 0;
        out[i] =
          (lp * 1.6 + rumble + crackle) *
          Math.sin(Math.min(1, u * 4) * Math.PI * 0.5) *
          Math.pow(1 - u, 1.4);
      } else if (family === 'frost-cast') {
        out[i] =
          (Math.sin(2 * Math.PI * 1660 * t) * 0.35 +
            Math.sin(2 * Math.PI * 2489 * t) * 0.25 +
            n * 0.4 * envAD(t, 0.004, 24)) *
          envAD(t, 0.005, 8);
      } else if (family === 'frost-loop') {
        const shimmer =
          Math.sin(2 * Math.PI * 1318.5 * t) * 0.06 +
          Math.sin(2 * Math.PI * 1975 * t + Math.sin(t * 3)) * 0.04;
        out[i] = lp * (0.6 + 0.35 * Math.sin(u * Math.PI * 4)) + shimmer;
      } else if (family === 'lightning-cast') {
        out[i] =
          n * envAD(t, 0.002, 22) * 0.9 +
          Math.sin(2 * Math.PI * (340 + n * 180) * t) * envAD(t, 0.002, 12) * 0.35 +
          Math.sin(2 * Math.PI * (120 * Math.exp(-t * 6) + 42) * t) * envAD(t, 0.004, 8) * 0.6;
      } else if (family === 'arcane-cast') {
        const f = 360 + Math.sin(u * Math.PI) * 320;
        out[i] =
          (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(2 * Math.PI * f * 1.5 * t) * 0.35) *
          envAD(t, 0.008, 7);
      } else if (family === 'arcane-detonate') {
        out[i] =
          Math.sin(2 * Math.PI * (240 * Math.exp(-t * 8) + 52) * t) * envAD(t, 0.004, 8) * 0.8 +
          n * envAD(t, 0.003, 16) * 0.55 +
          Math.sin(2 * Math.PI * 880 * t) * envAD(t, 0.005, 14) * 0.25;
      } else if (family === 'nature-heal') {
        const a = Math.sin(2 * Math.PI * 523.25 * t) * envAD(t, 0.02, 6);
        const b = Math.sin(2 * Math.PI * 659.25 * t) * envAD(Math.max(0, t - 0.05), 0.02, 5.5);
        const c = Math.sin(2 * Math.PI * 783.99 * t) * envAD(Math.max(0, t - 0.1), 0.02, 5);
        out[i] = (a + b + c) * 0.38;
      } else if (family === 'shadow-cast') {
        const f = 220 * Math.exp(-t * 3.5) + 75;
        out[i] = (Math.sin(2 * Math.PI * f * t) * 0.55 + lp * 0.9) * envAD(t, 0.015, 7);
      } else if (family === 'shadow-loop') {
        out[i] =
          (Math.sin(2 * Math.PI * 110 * t + Math.sin(t * 5) * 0.5) * 0.18 + lp * 0.75) *
          (0.7 + 0.3 * Math.sin(u * Math.PI * 2));
      } else if (family === 'shadow-execute') {
        const slice = n * envAD(t, 0.002, 22) * 0.85;
        const drop =
          Math.sin(2 * Math.PI * (340 * Math.exp(-t * 9) + 46) * t) * envAD(t, 0.004, 6.5) * 0.9;
        out[i] = slice + drop;
      } else if (family === 'light-cast') {
        out[i] =
          (Math.sin(2 * Math.PI * 587.33 * t) * 0.4 +
            Math.sin(2 * Math.PI * 880 * t) * 0.35 +
            Math.sin(2 * Math.PI * 1174.66 * t) * 0.25) *
          envAD(t, 0.012, 6);
      } else if (family === 'light-loop') {
        out[i] =
          (Math.sin(2 * Math.PI * 293.66 * t) * 0.22 +
            Math.sin(2 * Math.PI * 440 * t) * 0.18 +
            Math.sin(2 * Math.PI * 587.33 * t) * 0.12) *
          (0.65 + 0.35 * Math.sin(u * Math.PI * 2));
      } else if (family === 'light-cleanse') {
        const chord =
          Math.sin(2 * Math.PI * 784 * t) * 0.35 +
          Math.sin(2 * Math.PI * 1046.5 * t) * 0.32 +
          Math.sin(2 * Math.PI * 1568 * t) * 0.25;
        out[i] = chord * envAD(t, 0.01, 6) + n * envAD(t, 0.005, 22) * 0.22;
      } else if (family === 'physical-shockwave') {
        out[i] =
          Math.sin(2 * Math.PI * (160 * Math.exp(-t * 7) + 42) * t) * envAD(t, 0.005, 7) * 0.85 +
          lp * 1.1 * envAD(t, 0.01, 9);
      } else if (family === 'physical-hook') {
        out[i] =
          (Math.sin(2 * Math.PI * (520 - u * 310) * t) * 0.42 +
            Math.sin(2 * Math.PI * 1450 * t) * 0.22 +
            n * 0.55) *
          envAD(t, 0.004, 12);
      } else if (family === 'physical-cleave') {
        out[i] =
          Math.sin(2 * Math.PI * (145 * Math.exp(-t * 10) + 36) * t) * envAD(t, 0.004, 8) +
          n * envAD(t, 0.004, 15) * 0.7;
      } else if (family === 'physical-whirlwind') {
        out[i] =
          lp * 1.2 * (0.55 + 0.45 * Math.sin(u * Math.PI * 10)) +
          Math.sin(2 * Math.PI * 95 * t) * 0.2;
      } else if (family === 'physical-wallslam') {
        const sub =
          Math.sin(2 * Math.PI * (115 * Math.exp(-t * 8) + 34) * t) * envAD(t, 0.003, 6.2);
        const crack = n * envAD(t, 0.002, 16) * 0.9;
        const rattle = Math.sin(2 * Math.PI * 240 * t) * envAD(t, 0.008, 18) * 0.35;
        out[i] = sub + crack + rattle;
      } else if (family === 'warp-blink') {
        const f = 260 + u * 680;
        out[i] =
          (Math.sin(2 * Math.PI * f * t) * 0.55 + Math.sin(2 * Math.PI * f * 0.5 * t) * 0.35) *
          envAD(t, 0.005, 11);
      } else if (family === 'hexgate-channel') {
        const f = 220 + u * 440;
        out[i] =
          (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * f * 1.5 * t)) *
          Math.sin(u * Math.PI * 0.5);
      } else if (family === 'hexgate-launch') {
        const f = 180 + Math.pow(u, 0.7) * 860;
        out[i] = (Math.sin(2 * Math.PI * f * t) * 0.55 + lp * 0.75) * Math.sin(u * Math.PI);
      } else if (family === 'hexgate-land') {
        out[i] =
          Math.sin(2 * Math.PI * (150 * Math.exp(-t * 8) + 42) * t) * envAD(t, 0.005, 8) +
          Math.sin(2 * Math.PI * 523.25 * t) * envAD(t, 0.006, 9) * 0.32;
      } else if (family === 'gravity-snare') {
        const f = 180 * Math.exp(-t * 3) + 52;
        out[i] =
          (Math.sin(2 * Math.PI * f * t) * 0.65 + Math.sin(2 * Math.PI * f * 2.02 * t) * 0.25) *
          envAD(t, 0.01, 6.5);
      } else if (family === 'shield-apply') {
        out[i] =
          (Math.sin(2 * Math.PI * 440 * t) * 0.38 +
            Math.sin(2 * Math.PI * 660 * t) * 0.32 +
            Math.sin(2 * Math.PI * 880 * t) * 0.2) *
          envAD(t, 0.015, 7);
      } else if (family === 'shield-break') {
        out[i] =
          n * envAD(t, 0.002, 16) * 0.75 +
          Math.sin(2 * Math.PI * (1120 - u * 540) * t) * envAD(t, 0.002, 14) * 0.45;
      } else {
        // Golden stasis clock chime
        out[i] =
          (Math.sin(2 * Math.PI * 523.25 * t) * 0.4 +
            Math.sin(2 * Math.PI * 1046.5 * t) * 0.3 +
            Math.sin(2 * Math.PI * 1567.98 * t) * 0.22) *
          envAD(t, 0.008, 3.2);
      }
    }

    if (family === 'frost-loop') resonantBandpass(out, 2100, 1.4, sr);
    if (family === 'shield-break') resonantBandpass(out, 2800, 1.6, sr);
    if (isLoop) makeLoopCrossfade(out, 0.12);
    return normalizePeak(out, isLoop ? 0.55 : 0.84);
  };
}

function synthOutcome(
  kind:
    | 'cc-stun'
    | 'cc-root'
    | 'cc-silence'
    | 'hero-death'
    | 'minion-death'
    | 'respawn'
    | 'levelup'
    | 'rune-telegraph'
    | 'rune-capture',
): AudioClipGenerator {
  return (sr) => {
    const dur =
      kind === 'hero-death'
        ? 0.95
        : kind === 'levelup'
          ? 0.72
          : kind === 'rune-capture'
            ? 0.68
            : kind === 'respawn'
              ? 0.58
              : 0.36;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(0xb221 + kind.length * 251);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      if (kind === 'cc-stun') {
        out[i] =
          (Math.sin(2 * Math.PI * 360 * t) * 0.45 +
            Math.sin(2 * Math.PI * 720 * t) * 0.3 +
            rnd() * 0.22) *
          envAD(t, 0.003, 12);
      } else if (kind === 'cc-root') {
        out[i] = (Math.sin(2 * Math.PI * 190 * t) * 0.5 + rnd() * 0.35) * envAD(t, 0.004, 14);
      } else if (kind === 'cc-silence') {
        out[i] = Math.sin(2 * Math.PI * (820 - u * 480) * t) * envAD(t, 0.004, 11);
      } else if (kind === 'hero-death') {
        out[i] =
          Math.sin(2 * Math.PI * (210 * Math.exp(-t * 2.5) + 46) * t) * envAD(t, 0.01, 2.8) * 0.75 +
          Math.sin(2 * Math.PI * 293.66 * Math.pow(0.75, u) * t) * envAD(t, 0.02, 3.2) * 0.3 +
          rnd() * envAD(t, 0.01, 6.0) * 0.32;
      } else if (kind === 'minion-death') {
        out[i] =
          Math.sin(2 * Math.PI * (240 - u * 160) * t) * envAD(t, 0.004, 15) * 0.55 +
          rnd() * envAD(t, 0.004, 20) * 0.35;
      } else if (kind === 'respawn') {
        const f = 293.66 + u * 293.66;
        out[i] =
          (Math.sin(2 * Math.PI * f * t) * 0.45 + Math.sin(2 * Math.PI * f * 1.5 * t) * 0.28) *
          Math.sin(u * Math.PI);
      } else if (kind === 'levelup') {
        const a = Math.sin(2 * Math.PI * 440 * t) * envAD(t, 0.008, 5.5) * 0.35;
        const b =
          t > 0.08
            ? Math.sin(2 * Math.PI * 554.37 * (t - 0.08)) * envAD(t - 0.08, 0.008, 5.0) * 0.35
            : 0;
        const c =
          t > 0.16
            ? Math.sin(2 * Math.PI * 659.25 * (t - 0.16)) * envAD(t - 0.16, 0.008, 4.5) * 0.38
            : 0;
        const d =
          t > 0.25
            ? Math.sin(2 * Math.PI * 880 * (t - 0.25)) * envAD(t - 0.25, 0.01, 3.8) * 0.45
            : 0;
        out[i] = a + b + c + d;
      } else if (kind === 'rune-telegraph') {
        out[i] =
          (Math.sin(2 * Math.PI * 523.25 * t) + 0.5 * Math.sin(2 * Math.PI * 783.99 * t)) *
          Math.sin(u * Math.PI) *
          0.45;
      } else {
        const a = Math.sin(2 * Math.PI * 523.25 * t) * envAD(t, 0.01, 4.5) * 0.4;
        const b =
          t > 0.09
            ? Math.sin(2 * Math.PI * 783.99 * (t - 0.09)) * envAD(t - 0.09, 0.01, 4.0) * 0.45
            : 0;
        const c =
          t > 0.18
            ? Math.sin(2 * Math.PI * 1046.5 * (t - 0.18)) * envAD(t - 0.18, 0.01, 3.4) * 0.5
            : 0;
        out[i] = a + b + c;
      }
    }
    return normalizePeak(out, kind === 'minion-death' ? 0.52 : 0.8);
  };
}

const ABILITY_FAMILIES = [
  'fire-cast',
  'fire-hit',
  'frost-cast',
  'frost-loop',
  'lightning-cast',
  'arcane-cast',
  'arcane-detonate',
  'nature-heal',
  'shadow-cast',
  'shadow-loop',
  'shadow-execute',
  'light-cast',
  'light-loop',
  'light-cleanse',
  'physical-shockwave',
  'physical-hook',
  'physical-cleave',
  'physical-whirlwind',
  'physical-wallslam',
  'warp-blink',
  'hexgate-channel',
  'hexgate-launch',
  'hexgate-land',
  'gravity-snare',
  'shield-apply',
  'shield-break',
  'stasis',
] as const;

const OUTCOMES = [
  'cc-stun',
  'cc-root',
  'cc-silence',
  'hero-death',
  'minion-death',
  'respawn',
  'levelup',
  'rune-telegraph',
  'rune-capture',
] as const;

export function registerAbilitySynthClips(
  register: (clipId: string, gen: AudioClipGenerator) => void,
): void {
  for (const fam of ABILITY_FAMILIES) {
    register(`sw:skill.${fam}`, synthElemental(fam));
  }
  for (const out of OUTCOMES) {
    register(`sw:out.${out}`, synthOutcome(out));
  }
}
