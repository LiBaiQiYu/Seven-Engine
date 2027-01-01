import type { AudioClipGenerator } from '@ure/audio';
import {
  type ModalPartial,
  SvfFilter,
  addKarplusStrong,
  addMicroSpace,
  addModalStrike,
  createPinkNoise,
  dcBlock,
  envAD,
  envWhoosh,
  finalizeSeamlessLoop,
  makeRng,
  makeStereoSpread,
  normalizePeak,
  softClipTanh,
} from './sfx-dsp';

const ICE_PARTIALS: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.44, decay: 12 },
  { ratio: 1.58, amp: 0.34, decay: 16 },
  { ratio: 2.13, amp: 0.24, decay: 21 },
  { ratio: 2.91, amp: 0.16, decay: 26 },
  { ratio: 3.87, amp: 0.1, decay: 34 },
];
const BELL_PARTIALS: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.5, decay: 3.4 },
  { ratio: 2.0, amp: 0.28, decay: 4.8 },
  { ratio: 2.4, amp: 0.2, decay: 6.2 },
  { ratio: 3.0, amp: 0.15, decay: 7.5 },
  { ratio: 4.07, amp: 0.1, decay: 9.8 },
];
const STEEL_RING: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.42, decay: 10 },
  { ratio: 2.756, amp: 0.3, decay: 15 },
  { ratio: 5.404, amp: 0.18, decay: 22 },
];
const IRON_CHAIN: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.46, decay: 24 },
  { ratio: 2.28, amp: 0.32, decay: 32 },
  { ratio: 4.12, amp: 0.2, decay: 42 },
];
const STONE_CHUNK: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.58, decay: 18 },
  { ratio: 1.76, amp: 0.34, decay: 26 },
  { ratio: 2.95, amp: 0.2, decay: 36 },
];

type ElementalFamily =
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
  | 'stasis';

const NON_LOOP_FAMILIES: readonly ElementalFamily[] = [
  'fire-cast',
  'fire-hit',
  'frost-cast',
  'lightning-cast',
  'arcane-cast',
  'arcane-detonate',
  'nature-heal',
  'shadow-cast',
  'shadow-execute',
  'light-cast',
  'light-cleanse',
  'physical-shockwave',
  'physical-hook',
  'physical-cleave',
  'physical-wallslam',
  'warp-blink',
  'gravity-snare',
  'shield-apply',
  'shield-break',
];

const SINGLE_FAMILIES: readonly ElementalFamily[] = [
  'frost-loop',
  'shadow-loop',
  'light-loop',
  'physical-whirlwind',
  'hexgate-channel',
  'hexgate-launch',
  'hexgate-land',
  'stasis',
];

function synthElemental(family: ElementalFamily, variant: number): AudioClipGenerator {
  return (sr) => {
    const isLoop = family.endsWith('-loop') || family === 'physical-whirlwind';
    const baseDur =
      family === 'light-loop'
        ? 2.4
        : isLoop
          ? 2.2
          : family === 'stasis'
            ? 1.05
            : family === 'shadow-execute' || family === 'physical-wallslam'
              ? 0.64
              : family === 'hexgate-launch' || family === 'hexgate-channel'
                ? 0.56
                : family === 'light-cleanse' || family === 'arcane-detonate'
                  ? 0.58
                  : 0.48;
    const totalDur = isLoop ? baseDur * 1.18 : baseDur;
    const len = Math.max(256, Math.round(totalDur * sr));
    const buf = new Float32Array(len);
    const seed = 0x9a11 + variant * 811 + family.length * 419 + family.charCodeAt(0) * 131;
    const pink = createPinkNoise(seed);
    const rnd = makeRng(seed ^ 0x3b71);
    const svf = new SvfFilter();
    const svf2 = new SvfFilter();
    const vShift = 0.95 + variant * 0.095;
    let p1 = 0;
    let p2 = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const pn = pink();
      const wn = rnd();
      const lfoU = (t % baseDur) / baseDur;

      if (family === 'fire-cast' || family === 'fire-hit') {
        const wEnv = envWhoosh(u, 0.24, 1.45);
        const fSub = (family === 'fire-hit' ? 128 : 98) * Math.exp(-t * 4.5) * vShift + 38;
        p1 += (2 * Math.PI * fSub) / sr;
        svf.step(pn, (180 + 1850 * wEnv) * vShift, 1.15, sr);
        const crackle = Math.abs(wn) > 0.965 ? wn * wEnv * 0.95 : 0;
        buf[i] = softClipTanh(svf.bp * 2.1 * wEnv + Math.sin(p1) * wEnv * 0.5 + crackle, 1.5);
      } else if (family === 'frost-cast') {
        svf.step(pn, (1200 + 2600 * (1 - u)) * vShift, 1.7, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.22, 1.5) * 1.15;
      } else if (family === 'frost-loop') {
        const swell = 0.65 + 0.35 * Math.sin(2 * Math.PI * 2 * lfoU);
        svf.step(pn, 1450 + 850 * Math.sin(2 * Math.PI * 1 * lfoU), 2.1, sr);
        const glint = Math.abs(wn) > 0.996 ? wn * 0.3 : 0;
        svf2.step(glint, 4200, 3.0, sr);
        buf[i] = svf.bp * swell * 1.1 + svf2.bp * 0.6;
      } else if (family === 'lightning-cast') {
        const arc = Math.abs(wn) > 0.9 ? wn * envAD(t, 0.002, 15) * 1.2 : 0;
        svf.step(arc + pn * 0.45, (3200 * Math.exp(-t * 4) + 650) * vShift, 2.2, sr);
        const fSub = (135 * Math.exp(-t * 7) + 38) * vShift;
        p1 += (2 * Math.PI * fSub) / sr;
        p2 += (2 * Math.PI * (fSub * 2.1 + wn * 55)) / sr;
        buf[i] = softClipTanh(
          svf.bp * 1.4 +
            Math.sin(p1) * envAD(t, 0.004, 5.5) * 0.65 +
            Math.sin(p2) * envAD(t, 0.002, 14) * 0.25,
          1.7,
        );
      } else if (family === 'arcane-cast') {
        const fc = (360 + 340 * Math.sin(u * Math.PI * 0.85)) * vShift;
        p2 += (2 * Math.PI * fc * 1.5) / sr;
        p1 += (2 * Math.PI * fc) / sr;
        const idx = 2.8 * Math.exp(-t * 7) + 0.5;
        svf.step(pn, 1400 + 1800 * Math.sin(u * Math.PI), 2.0, sr);
        buf[i] =
          Math.sin(p1 + Math.sin(p2) * idx) * envWhoosh(u, 0.22, 1.4) * 0.55 +
          svf.bp * envWhoosh(u, 0.3, 1.5) * 0.8;
      } else if (family === 'arcane-detonate') {
        const intake = t < 0.038;
        if (intake) {
          svf.step(pn, 380 + (t / 0.038) * 2200, 1.8, sr);
          buf[i] = svf.bp * (t / 0.038) * 0.9;
        } else {
          const td = t - 0.038;
          p1 += (2 * Math.PI * (240 * Math.exp(-td * 9) + 46) * vShift) / sr;
          svf.step(pn, 2200 * Math.exp(-td * 5.5) + 240, 1.3, sr);
          buf[i] = softClipTanh(
            Math.sin(p1) * envAD(td, 0.003, 6.2) * 0.9 + svf.bp * envAD(td, 0.002, 11) * 1.35,
            1.65,
          );
        }
      } else if (family === 'nature-heal') {
        svf.step(pn, 1200 + 1400 * Math.sin(u * Math.PI), 1.8, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.38, 1.5) * 0.65;
      } else if (family === 'shadow-cast') {
        const fc = (220 * Math.exp(-t * 3.8) + 64) * vShift;
        p2 += (2 * Math.PI * fc * 1.414) / sr;
        p1 += (2 * Math.PI * fc) / sr;
        svf.step(pn, 900 * Math.exp(-t * 2.5) + 220, 1.6, sr);
        buf[i] = softClipTanh(
          (Math.sin(p1 + Math.sin(p2) * 1.4) * 0.45 + svf.bp * 1.4) * envWhoosh(u, 0.25, 1.4),
          1.35,
        );
      } else if (family === 'shadow-loop') {
        const swell = 0.68 + 0.32 * Math.sin(2 * Math.PI * 1 * lfoU);
        p1 += (2 * Math.PI * 55) / sr;
        svf.step(pn, 540 + 360 * Math.sin(2 * Math.PI * 2 * lfoU), 1.8, sr);
        buf[i] = svf.bp * swell * 1.15 + Math.sin(p1) * 0.16 * swell;
      } else if (family === 'shadow-execute') {
        const td = Math.max(0, t - 0.03);
        p1 += (2 * Math.PI * (260 * Math.exp(-td * 8) + 36) * vShift) / sr;
        svf.step(pn, 1800 + 2600 * Math.exp(-t * 14), 2.4, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(td, 0.004, 5.2) * 0.92 + svf.hp * envAD(t, 0.002, 16) * 0.9,
          1.7,
        );
      } else if (family === 'light-cast') {
        svf.step(pn, 2100 + 1600 * Math.sin(u * Math.PI), 1.9, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.3, 1.5) * 0.52;
      } else if (family === 'light-loop') {
        const b = 0.7 + 0.3 * Math.sin(2 * Math.PI * 1 * lfoU);
        p1 += (2 * Math.PI * 293.66) / sr;
        p2 += (2 * Math.PI * 440) / sr;
        svf.step(pn, 1400 + 600 * Math.sin(2 * Math.PI * 2 * lfoU), 2.0, sr);
        buf[i] = (Math.sin(p1) * 0.24 + Math.sin(p2) * 0.16 + svf.bp * 0.32) * b;
      } else if (family === 'light-cleanse') {
        svf.step(pn, 1400 + u * 2900, 2.2, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.34, 1.4) * 0.85;
      } else if (family === 'physical-shockwave') {
        p1 += (2 * Math.PI * (165 * Math.exp(-t * 8) + 42) * vShift) / sr;
        svf.step(pn, 1300 * Math.exp(-t * 5.2) + 180, 1.15, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.003, 6.8) * 0.85 + svf.lp * envAD(t, 0.004, 8.5) * 1.4,
          1.65,
        );
      } else if (family === 'physical-hook') {
        p1 += (2 * Math.PI * (420 * Math.exp(-t * 7) + 135) * vShift) / sr;
        svf.step(pn, 2200 * Math.exp(-t * 3.8) + 520, 1.7, sr);
        buf[i] = Math.sin(p1) * envAD(t, 0.003, 12) * 0.42 + svf.bp * envWhoosh(u, 0.22, 1.5) * 1.1;
      } else if (family === 'physical-cleave') {
        p1 += (2 * Math.PI * (145 * Math.exp(-t * 10) + 36) * vShift) / sr;
        svf.step(pn, 1650 * Math.exp(-t * 6) + 210, 1.1, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.003, 7.5) * 0.88 + svf.bp * envAD(t, 0.003, 12) * 1.4,
          1.75,
        );
      } else if (family === 'physical-whirlwind') {
        const spin = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * lfoU), 1.4);
        p1 += (2 * Math.PI * (88 + 26 * Math.sin(2 * Math.PI * 4 * lfoU))) / sr;
        svf.step(pn, 380 + 960 * spin, 1.6, sr);
        buf[i] = softClipTanh(svf.bp * 1.55 * spin + Math.sin(p1) * 0.24 * spin, 1.25);
      } else if (family === 'physical-wallslam') {
        p1 += (2 * Math.PI * (120 * Math.exp(-t * 8.5) + 32) * vShift) / sr;
        svf.step(pn, 1850 * Math.exp(-t * 5) + 180, 1.0, sr);
        const grit = Math.abs(wn) > 0.96 && u < 0.75 ? wn * (1 - u) * 0.75 : 0;
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.002, 5.2) * 0.95 + svf.lp * envAD(t, 0.002, 8.2) * 1.6 + grit,
          1.9,
        );
      } else if (family === 'warp-blink') {
        if (t < 0.025) {
          svf.step(pn, 600 + (t / 0.025) * 2400, 1.8, sr);
          buf[i] = svf.bp * (t / 0.025) * 0.65;
        } else {
          const td = t - 0.025;
          p1 += (2 * Math.PI * (920 * Math.exp(-td * 16) + 180) * vShift) / sr;
          svf.step(pn, 2800 * Math.exp(-td * 8) + 420, 1.7, sr);
          buf[i] = Math.sin(p1) * envAD(td, 0.002, 13) * 0.6 + svf.bp * envAD(td, 0.002, 15) * 0.95;
        }
      } else if (family === 'hexgate-channel') {
        const f = 190 + u * 440;
        p1 += (2 * Math.PI * f) / sr;
        p2 += (2 * Math.PI * f * 1.5) / sr;
        svf.step(pn, 420 + u * 2100, 2.1, sr);
        buf[i] =
          (Math.sin(p1) * 0.38 + Math.sin(p2) * 0.24 + svf.bp * 0.6) * Math.sin(u * Math.PI * 0.5);
      } else if (family === 'hexgate-launch') {
        const f = 175 + Math.pow(u, 0.72) * 920;
        p1 += (2 * Math.PI * f) / sr;
        svf.step(pn, 520 + u * 2800, 1.6, sr);
        buf[i] = softClipTanh(
          (Math.sin(p1) * 0.52 + svf.bp * 1.25) * envWhoosh(u, 0.55, 1.4),
          1.45,
        );
      } else if (family === 'hexgate-land') {
        p1 += (2 * Math.PI * (155 * Math.exp(-t * 8) + 40)) / sr;
        svf.step(pn, 1450 * Math.exp(-t * 6) + 220, 1.3, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.003, 7.2) * 0.86 + svf.lp * envAD(t, 0.003, 12) * 1.15,
          1.5,
        );
      } else if (family === 'gravity-snare') {
        const f = (190 * Math.exp(-t * 4) + 50) * vShift;
        p1 += (2 * Math.PI * f) / sr;
        p2 += (2 * Math.PI * f * 2.02) / sr;
        svf.step(pn, 950 * Math.exp(-t * 3.5) + 180, 2.0, sr);
        buf[i] = (Math.sin(p1) * 0.58 + Math.sin(p2) * 0.26 + svf.bp * 0.65) * envAD(t, 0.008, 6.2);
      } else if (family === 'shield-apply') {
        svf.step(pn, 1100 + u * 1800, 2.2, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.28, 1.5) * 0.55;
      } else if (family === 'shield-break') {
        p1 += (2 * Math.PI * (420 * Math.exp(-t * 7) + 90) * vShift) / sr;
        svf.step(pn, 3400 * Math.exp(-t * 5) + 480, 1.9, sr);
        buf[i] = Math.sin(p1) * envAD(t, 0.002, 10) * 0.42 + svf.bp * envAD(t, 0.001, 13) * 1.1;
      } else {
        // Stasis hourglass shimmer bed
        svf.step(pn, 2200 + 800 * Math.sin(u * Math.PI), 2.5, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.14, 1.4) * 0.35;
      }
    }

    // Add physical-modeling transient/modal layers
    if (family === 'frost-cast') {
      for (let k = 0; k < 4; k++) {
        addModalStrike(
          buf,
          Math.round(sr * k * 0.032),
          (1180 + k * 210) * vShift,
          ICE_PARTIALS,
          0.34,
          sr,
          0.24,
          seed + k,
        );
      }
    } else if (family === 'arcane-detonate') {
      for (let k = 0; k < 3; k++) {
        addModalStrike(
          buf,
          Math.round(sr * (0.04 + k * 0.02)),
          (920 + k * 310) * vShift,
          ICE_PARTIALS,
          0.36,
          sr,
          0.26,
          seed + k,
        );
      }
    } else if (family === 'nature-heal') {
      addKarplusStrong(buf, 0, 587.33 * vShift, 0.44, sr, 0.992, 0.34, seed, 0.6);
      addKarplusStrong(
        buf,
        Math.round(sr * 0.065),
        880 * vShift,
        0.38,
        sr,
        0.992,
        0.3,
        seed + 1,
        0.62,
      );
      addKarplusStrong(
        buf,
        Math.round(sr * 0.13),
        1318.5 * vShift,
        0.32,
        sr,
        0.992,
        0.26,
        seed + 2,
        0.65,
      );
    } else if (family === 'shadow-execute') {
      addModalStrike(buf, 0, 1780 * vShift, STEEL_RING, 0.36, sr, 0.34, seed);
    } else if (family === 'light-cast') {
      addModalStrike(buf, 0, 587.33 * vShift, BELL_PARTIALS, 0.44, sr, 0.38, seed);
      addModalStrike(
        buf,
        Math.round(sr * 0.04),
        880 * vShift,
        BELL_PARTIALS,
        0.4,
        sr,
        0.26,
        seed + 1,
      );
    } else if (family === 'light-cleanse') {
      const notes = [587.33, 880, 1174.66, 1760];
      for (let k = 0; k < notes.length; k++) {
        addKarplusStrong(
          buf,
          Math.round(sr * k * 0.042),
          (notes[k] ?? 880) * vShift,
          0.4,
          sr,
          0.993,
          0.28,
          seed + k,
          0.7,
        );
      }
    } else if (family === 'physical-hook') {
      for (let k = 0; k < 4; k++) {
        addModalStrike(
          buf,
          Math.round(sr * (0.02 + k * 0.055)),
          (1080 + k * 140) * vShift,
          IRON_CHAIN,
          0.11,
          sr,
          0.28,
          seed + k,
        );
      }
    } else if (family === 'physical-wallslam') {
      for (let k = 0; k < 3; k++) {
        addModalStrike(
          buf,
          Math.round(sr * (0.01 + k * 0.06)),
          (145 + k * 52) * vShift,
          STONE_CHUNK,
          0.28,
          sr,
          0.32,
          seed + k,
        );
      }
    } else if (family === 'hexgate-land') {
      addModalStrike(buf, 0, 523.25, BELL_PARTIALS, 0.42, sr, 0.3, seed);
    } else if (family === 'shield-apply') {
      addModalStrike(buf, 0, 523.25 * vShift, BELL_PARTIALS, 0.38, sr, 0.34, seed);
      addModalStrike(
        buf,
        Math.round(sr * 0.03),
        783.99 * vShift,
        BELL_PARTIALS,
        0.34,
        sr,
        0.24,
        seed + 1,
      );
    } else if (family === 'shield-break') {
      for (let k = 0; k < 5; k++) {
        addModalStrike(
          buf,
          Math.round(sr * k * 0.018),
          (1100 + k * 280) * vShift,
          ICE_PARTIALS,
          0.28,
          sr,
          0.24,
          seed + k,
        );
      }
    } else if (family === 'stasis') {
      addModalStrike(buf, 0, 523.25, BELL_PARTIALS, 1.0, sr, 0.44, 10);
      addModalStrike(buf, Math.round(sr * 0.025), 1046.5, BELL_PARTIALS, 0.92, sr, 0.28, 11);
      addModalStrike(buf, Math.round(sr * 0.05), 1567.98, BELL_PARTIALS, 0.85, sr, 0.2, 12);
    } else if (family === 'frost-loop') {
      addModalStrike(buf, Math.round(sr * 0.45), 1975.5, ICE_PARTIALS, 0.45, sr, 0.14, 7);
      addModalStrike(buf, Math.round(sr * 1.35), 2637, ICE_PARTIALS, 0.38, sr, 0.12, 8);
    }

    const out = isLoop ? finalizeSeamlessLoop(dcBlock(buf, sr), 0.15) : buf;
    if (!isLoop) {
      addMicroSpace(out, sr, 0.18, 1.15);
      dcBlock(out, sr);
    }
    normalizePeak(out, isLoop ? 0.54 : family === 'shadow-execute' ? 0.88 : 0.82);
    if (family === 'stasis') return makeStereoSpread(out, sr, 10, 0.3);
    return out;
  };
}

import { registerOutcomeSynthClips } from './sfx-synth-outcomes';

export function registerAbilitySynthClips(
  register: (clipId: string, gen: AudioClipGenerator) => void,
): void {
  for (const fam of NON_LOOP_FAMILIES) {
    register(`sw:skill.${fam}.0`, synthElemental(fam, 0));
    register(`sw:skill.${fam}.1`, synthElemental(fam, 1));
  }
  for (const fam of SINGLE_FAMILIES) {
    register(`sw:skill.${fam}`, synthElemental(fam, 0));
  }
  registerOutcomeSynthClips(register);
}
