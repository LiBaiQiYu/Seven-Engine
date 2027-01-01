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
  normalizePeak,
  softClipTanh,
} from './sfx-dsp';

const STONE_ROCK: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.56, decay: 16 },
  { ratio: 1.82, amp: 0.34, decay: 25 },
  { ratio: 3.12, amp: 0.2, decay: 36 },
];
const STEEL_BLADE: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.44, decay: 13 },
  { ratio: 2.756, amp: 0.3, decay: 19 },
  { ratio: 5.4, amp: 0.16, decay: 28 },
];
const VOID_BELL: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.48, decay: 4.5 },
  { ratio: 1.414, amp: 0.34, decay: 6.2 },
  { ratio: 2.31, amp: 0.24, decay: 8.5 },
  { ratio: 3.17, amp: 0.14, decay: 12 },
];
const SKY_BELL: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.46, decay: 3.0 },
  { ratio: 2.0, amp: 0.28, decay: 4.5 },
  { ratio: 2.99, amp: 0.2, decay: 6.2 },
  { ratio: 4.2, amp: 0.12, decay: 8.8 },
];

type SigKind =
  | 'vanguard-shockwave'
  | 'vanguard-quake-prep'
  | 'vanguard-quake-boom'
  | 'vanguard-leap'
  | 'physical-hook-latch'
  | 'bruiser-rush'
  | 'bruiser-cleave-prep'
  | 'bruiser-roar'
  | 'arcane-silence-prep'
  | 'gravity-lock'
  | 'bow-pierce'
  | 'bow-pierce-hit'
  | 'bow-flare'
  | 'bow-roll'
  | 'bow-volley-cast'
  | 'bow-volley-loop'
  | 'shadow-shuriken'
  | 'shadow-shuriken-hit'
  | 'shadow-step'
  | 'shadow-smoke'
  | 'light-sanctuary'
  | 'light-hit'
  | 'arcane-hit'
  | 'void-malefice'
  | 'void-summon'
  | 'void-pulse-cast'
  | 'void-pulse-loop'
  | 'void-blackhole-open'
  | 'void-blackhole-loop'
  | 'void-blackhole-collapse'
  | 'void-blink'
  | 'warp-force'
  | 'radar-scan'
  | 'projectile-wall'
  | 'windup-physical'
  | 'windup-arcane'
  | 'windup-void';

const DUAL_VARIANT_SIGS: readonly SigKind[] = [
  'vanguard-shockwave',
  'vanguard-quake-prep',
  'vanguard-quake-boom',
  'vanguard-leap',
  'physical-hook-latch',
  'bruiser-rush',
  'bruiser-cleave-prep',
  'bruiser-roar',
  'arcane-silence-prep',
  'gravity-lock',
  'bow-pierce',
  'bow-pierce-hit',
  'bow-flare',
  'bow-roll',
  'bow-volley-cast',
  'shadow-shuriken',
  'shadow-shuriken-hit',
  'shadow-step',
  'shadow-smoke',
  'light-sanctuary',
  'light-hit',
  'arcane-hit',
  'void-malefice',
  'void-summon',
  'void-pulse-cast',
  'void-blink',
  'warp-force',
  'radar-scan',
  'projectile-wall',
];

const SINGLE_SIGS: readonly SigKind[] = [
  'bow-volley-loop',
  'void-pulse-loop',
  'void-blackhole-open',
  'void-blackhole-loop',
  'void-blackhole-collapse',
  'windup-physical',
  'windup-arcane',
  'windup-void',
];

function synthHeroSig(kind: SigKind, variant: number): AudioClipGenerator {
  return (sr) => {
    const isLoop = kind.endsWith('-loop');
    const baseDur =
      kind === 'void-blackhole-loop'
        ? 2.8
        : kind === 'void-pulse-loop'
          ? 2.4
          : kind === 'bow-volley-loop'
            ? 2.2
            : kind === 'void-blackhole-open'
              ? 1.15
              : kind === 'void-blackhole-collapse'
                ? 0.85
                : kind === 'light-sanctuary'
                  ? 0.82
                  : kind === 'vanguard-quake-prep' || kind === 'vanguard-quake-boom'
                    ? 0.65
                    : kind.startsWith('windup-')
                      ? 0.16
                      : kind === 'projectile-wall'
                        ? 0.22
                        : 0.48;
    const totalDur = isLoop ? baseDur * 1.16 : baseDur;
    const len = Math.max(256, Math.round(totalDur * sr));
    const buf = new Float32Array(len);
    const seed = 0xa441 + variant * 757 + kind.length * 389 + kind.charCodeAt(0) * 97;
    const pink = createPinkNoise(seed);
    const rnd = makeRng(seed ^ 0x2c91);
    const svf = new SvfFilter();
    const svf2 = new SvfFilter();
    const vShift = 0.94 + variant * 0.11;
    let p1 = 0;
    let p2 = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const pn = pink();
      const wn = rnd();
      const lu = (t % baseDur) / baseDur;

      if (kind === 'vanguard-shockwave') {
        p1 += (2 * Math.PI * (145 * Math.exp(-t * 7.5) + 38) * vShift) / sr;
        svf.step(pn, 1400 * Math.exp(-t * 4.5) + 190, 1.15, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.003, 6.2) * 0.9 + svf.lp * envAD(t, 0.005, 8) * 1.45,
          1.7,
        );
      } else if (kind === 'vanguard-quake-prep') {
        p1 += (2 * Math.PI * (48 + u * 44) * vShift) / sr;
        svf.step(pn, 220 + u * 780, 1.6, sr);
        const grit = Math.abs(wn) > 0.97 ? wn * u * 0.7 : 0;
        buf[i] =
          (Math.sin(p1) * 0.45 + svf.bp * 1.3 + grit) *
          Math.pow(u, 0.7) *
          (1 - Math.max(0, (u - 0.92) / 0.08));
      } else if (kind === 'vanguard-quake-boom') {
        p1 += (2 * Math.PI * (115 * Math.exp(-t * 6.5) + 32) * vShift) / sr;
        svf.step(pn, 1600 * Math.exp(-t * 4.2) + 150, 1.0, sr);
        const debris = Math.abs(wn) > 0.96 && u < 0.8 ? wn * (1 - u) * 0.8 : 0;
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.002, 4.8) * 0.98 + svf.lp * envAD(t, 0.004, 6.5) * 1.7 + debris,
          1.9,
        );
      } else if (kind === 'vanguard-leap' || kind === 'bruiser-rush') {
        const isRush = kind === 'bruiser-rush';
        const w = envWhoosh(u, isRush ? 0.34 : 0.42, 1.5);
        p1 +=
          (2 *
            Math.PI *
            ((isRush ? 118 : 160) + (isRush ? 85 : 140) * Math.sin(u * Math.PI)) *
            vShift) /
          sr;
        svf.step(pn, (isRush ? 320 : 540) + (isRush ? 1100 : 1800) * w, 1.45, sr);
        buf[i] = softClipTanh(svf.bp * 1.8 * w + Math.sin(p1) * w * 0.42, isRush ? 1.65 : 1.3);
      } else if (kind === 'physical-hook-latch') {
        p1 += (2 * Math.PI * (175 * Math.exp(-t * 14) + 52) * vShift) / sr;
        svf.step(pn, 1900 * Math.exp(-t * 9) + 380, 1.8, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.002, 14) * 0.72 + svf.bp * envAD(t, 0.002, 16) * 1.25,
          1.6,
        );
      } else if (kind === 'bruiser-cleave-prep') {
        svf.step(pn, (240 + u * 1650) * vShift, 1.9, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.78, 1.4) * 1.45;
      } else if (kind === 'bruiser-roar') {
        p1 += (2 * Math.PI * (96 * Math.exp(-t * 4) + 54) * vShift) / sr;
        p2 += (2 * Math.PI * (144 * Math.exp(-t * 4) + 81) * vShift) / sr;
        svf.step(pn, 420 + 680 * envWhoosh(u, 0.3, 1.5), 1.8, sr);
        buf[i] = softClipTanh(
          (Math.sin(p1) * 0.65 + Math.sin(p2) * 0.32 + svf.bp * 1.2) * envWhoosh(u, 0.2, 1.35),
          1.7,
        );
      } else if (kind === 'arcane-silence-prep') {
        svf.step(pn, (260 + u * 1800) * vShift, 2.2, sr);
        p1 += (2 * Math.PI * (240 + u * 480) * vShift) / sr;
        buf[i] =
          (svf.bp * 1.15 + Math.sin(p1) * 0.22) *
          Math.pow(u, 0.85) *
          (1 - Math.max(0, (u - 0.94) / 0.06));
      } else if (kind === 'gravity-lock') {
        p1 += (2 * Math.PI * (340 * Math.exp(-t * 11) + 74) * vShift) / sr;
        svf.step(pn, 2100 * Math.exp(-t * 7) + 340, 2.2, sr);
        buf[i] = Math.sin(p1) * envAD(t, 0.002, 10) * 0.65 + svf.bp * envAD(t, 0.003, 14) * 0.95;
      } else if (kind === 'bow-pierce') {
        svf.step(pn, (3600 * Math.exp(-t * 5.2) + 820) * vShift, 2.4, sr);
        p1 += (2 * Math.PI * (1400 * Math.exp(-t * 6) + 520) * vShift) / sr;
        buf[i] = svf.bp * envAD(t, 0.002, 11) * 1.5 + Math.sin(p1) * envAD(t, 0.004, 18) * 0.24;
      } else if (kind === 'bow-pierce-hit') {
        p1 += (2 * Math.PI * (170 * Math.exp(-t * 15) + 55) * vShift) / sr;
        svf.step(pn, 3100 * Math.exp(-t * 10) + 460, 2.1, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.0015, 16) * 0.78 + svf.bp * envAD(t, 0.001, 28) * 1.45,
          1.55,
        );
      } else if (kind === 'arcane-hit') {
        const fc = (720 * Math.exp(-t * 8) + 260) * vShift;
        p2 += (2 * Math.PI * fc * 2.02) / sr;
        p1 += (2 * Math.PI * fc) / sr;
        svf.step(pn, 2600 - u * 1600, 2.2, sr);
        buf[i] =
          Math.sin(p1 + Math.sin(p2) * 3.0 * Math.exp(-t * 11)) * envAD(t, 0.002, 12) * 0.62 +
          svf.bp * envAD(t, 0.003, 14) * 0.95;
      } else if (kind === 'shadow-shuriken-hit') {
        svf.step(pn, (2600 - u * 1650) * vShift, 2.3, sr);
        p1 += (2 * Math.PI * (260 * Math.exp(-t * 18) + 70) * vShift) / sr;
        buf[i] = softClipTanh(
          svf.bp * envAD(t, 0.0015, 22) * 1.4 + Math.sin(p1) * envAD(t, 0.002, 19) * 0.48,
          1.45,
        );
      } else if (kind === 'light-hit') {
        svf.step(pn, 2900 - u * 1200, 2.0, sr);
        buf[i] = svf.bp * envAD(t, 0.002, 16) * 0.82;
      } else if (kind === 'bow-flare') {
        const ascent = 520 + Math.pow(u, 0.8) * 1850;
        p1 += (2 * Math.PI * ascent * vShift) / sr;
        svf.step(pn, 900 + u * 2400, 1.8, sr);
        buf[i] =
          svf.bp * envWhoosh(u, 0.18, 1.4) * 0.9 + Math.sin(p1) * envWhoosh(u, 0.45, 1.7) * 0.25;
      } else if (kind === 'bow-roll') {
        svf.step(pn, (580 + 1400 * Math.sin(u * Math.PI)) * vShift, 1.6, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.36, 1.5) * 1.4;
      } else if (kind === 'bow-volley-cast') {
        svf.step(pn, 2100 + 1100 * Math.sin(u * Math.PI), 1.9, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.3, 1.4) * 1.1;
      } else if (kind === 'bow-volley-loop') {
        // 10 discrete falling-arrow whistles staggered across baseDur with circular wrap
        let z = 0;
        for (let k = 0; k < 10; k++) {
          const dt = (lu - ((k * 0.1 + (k % 3) * 0.017) % 1) + 1) % 1;
          if (dt < 0.042) {
            const w = dt / 0.042;
            z += Math.sin(w * Math.PI) * (0.65 + (k % 3) * 0.14);
          }
        }
        svf.step(pn, 950 + 2450 * Math.min(1, z * 0.85), 2.5, sr);
        buf[i] = svf.bp * (0.28 + z * 0.92);
      } else if (kind === 'shadow-shuriken') {
        const spin = 0.55 + 0.45 * Math.sin(2 * Math.PI * 19 * t);
        svf.step(pn, (2200 + 1600 * spin) * vShift, 2.5, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.2, 1.4) * 1.35 * spin;
      } else if (kind === 'shadow-step') {
        svf.step(pn, (2800 * Math.exp(-t * 6) + 520) * vShift, 1.8, sr);
        p1 += (2 * Math.PI * (240 * Math.exp(-t * 10) + 64) * vShift) / sr;
        buf[i] = svf.bp * envAD(t, 0.002, 12) * 1.25 + Math.sin(p1) * envAD(t, 0.003, 11) * 0.55;
      } else if (kind === 'shadow-smoke') {
        p1 += (2 * Math.PI * (150 * Math.exp(-t * 12) + 46) * vShift) / sr;
        svf.step(pn, 2100 * Math.exp(-t * 2.5) + 420, 1.25, sr);
        buf[i] = Math.sin(p1) * envAD(t, 0.003, 12) * 0.5 + svf.bp * envWhoosh(u, 0.14, 1.3) * 1.45;
      } else if (kind === 'light-sanctuary') {
        svf.step(pn, 1500 + 1200 * Math.sin(u * Math.PI), 2.1, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.35, 1.4) * 0.45;
      } else if (kind === 'void-malefice') {
        const f = (128 * Math.exp(-t * 6) + 42) * vShift;
        p2 += (2 * Math.PI * f * 1.414) / sr;
        p1 += (2 * Math.PI * f) / sr;
        svf.step(pn, 1200 * Math.exp(-t * 5) + 180, 1.8, sr);
        buf[i] = softClipTanh(
          Math.sin(p1 + Math.sin(p2) * 2.2 * Math.exp(-t * 8)) * envAD(t, 0.003, 5.8) * 0.8 +
            svf.bp * envAD(t, 0.002, 10) * 1.15,
          1.65,
        );
      } else if (kind === 'void-summon') {
        const f = (110 + 180 * Math.sin(u * Math.PI * 0.7)) * vShift;
        p2 += (2 * Math.PI * f * 1.414) / sr;
        p1 += (2 * Math.PI * f) / sr;
        svf.step(pn, 380 + 1800 * Math.sin(u * Math.PI), 2.3, sr);
        buf[i] = softClipTanh(
          (Math.sin(p1 + Math.sin(p2) * 1.8) * 0.48 + svf.bp * 1.2) * envWhoosh(u, 0.3, 1.45),
          1.4,
        );
      } else if (kind === 'void-pulse-cast') {
        p1 += (2 * Math.PI * (140 * Math.exp(-t * 5) + 38) * vShift) / sr;
        svf.step(pn, 1100 * Math.exp(-t * 3.8) + 140, 1.6, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.008, 4.8) * 0.85 + svf.lp * envAD(t, 0.01, 6.2) * 1.45,
          1.55,
        );
      } else if (kind === 'void-pulse-loop') {
        const pulse = 0.62 + 0.38 * Math.sin(2 * Math.PI * 2 * lu);
        p1 += (2 * Math.PI * 48) / sr;
        p2 += (2 * Math.PI * 72) / sr;
        svf.step(pn, 320 + 280 * Math.sin(2 * Math.PI * 2 * lu), 2.0, sr);
        const hawking = Math.abs(wn) > 0.9965 ? wn * 0.45 : 0;
        svf2.step(hawking, 2800, 3.0, sr);
        buf[i] = softClipTanh(
          (Math.sin(p1) * 0.4 + Math.sin(p2) * 0.16 + svf.bp * 0.95) * pulse + svf2.bp * 0.55,
          1.3,
        );
      } else if (kind === 'void-blackhole-open') {
        if (t < 0.09) {
          svf.step(pn, 320 + (t / 0.09) * 2400, 2.0, sr);
          buf[i] = svf.bp * Math.pow(t / 0.09, 1.3) * 1.1;
        } else {
          const td = t - 0.09;
          const f = 148 * Math.exp(-td * 3.8) + 34;
          p2 += (2 * Math.PI * f * 1.414) / sr;
          p1 += (2 * Math.PI * f) / sr;
          svf.step(pn, 1450 * Math.exp(-td * 2.4) + 125, 1.7, sr);
          buf[i] = softClipTanh(
            Math.sin(p1 + Math.sin(p2) * 1.6 * Math.exp(-td * 2.2)) * envAD(td, 0.005, 2.0) * 0.95 +
              svf.lp * envAD(td, 0.004, 3.1) * 1.7,
            1.8,
          );
        }
      } else if (kind === 'void-blackhole-loop') {
        const beat = Math.sin(2 * Math.PI * 1 * lu);
        const orb = Math.sin(2 * Math.PI * 2 * lu);
        p1 += (2 * Math.PI * (38 + 3 * beat)) / sr;
        p2 += (2 * Math.PI * (57 + 4.5 * orb)) / sr;
        const harm =
          Math.sin(2 * Math.PI * 114 * lu * baseDur + orb * 0.85) * 0.14 +
          Math.sin(2 * Math.PI * 161 * lu * baseDur - beat * 0.7) * 0.11;
        const crush = 0.82 + 0.18 * Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * 3 * lu), 2);
        svf.step(pn, 220 + 190 * orb, 2.2, sr);
        svf2.step(pn, 760 + 520 * Math.cos(2 * Math.PI * 3 * lu), 2.8, sr);
        buf[i] = softClipTanh(
          (Math.sin(p1) * 0.4 +
            Math.sin(p2) * 0.24 +
            harm +
            svf.bp * 1.05 +
            svf2.bp * (0.42 + 0.22 * beat)) *
            crush,
          1.45,
        );
      } else if (kind === 'void-blackhole-collapse') {
        const f = 54 + 210 * Math.exp(-t * 5.2);
        p1 += (2 * Math.PI * f) / sr;
        svf.step(pn, 2400 * Math.exp(-t * 4.0) + 180, 1.6, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.004, 3.4) * 0.92 + svf.bp * envAD(t, 0.003, 5.2) * 1.35,
          1.75,
        );
      } else if (kind === 'void-blink') {
        p1 += (2 * Math.PI * (540 * Math.exp(-t * 14) + 72) * vShift) / sr;
        svf.step(pn, 1900 * Math.exp(-t * 6) + 260, 2.0, sr);
        buf[i] = softClipTanh(
          Math.sin(p1) * envAD(t, 0.002, 10) * 0.65 + svf.bp * envAD(t, 0.003, 12) * 0.95,
          1.35,
        );
      } else if (kind === 'warp-force') {
        svf.step(pn, (620 + 2200 * Math.sin(u * Math.PI)) * vShift, 1.6, sr);
        p1 += (2 * Math.PI * (240 + 420 * u) * vShift) / sr;
        buf[i] = (svf.bp * 1.4 + Math.sin(p1) * 0.28) * envWhoosh(u, 0.25, 1.4);
      } else if (kind === 'radar-scan') {
        svf.step(pn, (1400 + u * 2400) * vShift, 2.6, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.3, 1.5) * 0.65;
      } else if (kind === 'projectile-wall') {
        svf.step(pn, 1650 * Math.exp(-t * 12) + 340, 1.6, sr);
        buf[i] = svf.bp * envAD(t, 0.001, 24) * 1.1;
      } else {
        // Subtle 160ms cast-point windups
        const cut =
          kind === 'windup-void'
            ? 480 + u * 900
            : kind === 'windup-physical'
              ? 320 + u * 640
              : 900 + u * 1900;
        svf.step(pn, cut, 2.1, sr);
        buf[i] = svf.bp * envWhoosh(u, 0.72, 1.4) * 0.9;
      }
    }

    // Physical modeling overlays
    if (kind === 'vanguard-shockwave' || kind === 'vanguard-quake-boom') {
      for (let k = 0; k < 3; k++) {
        addModalStrike(
          buf,
          Math.round(sr * (0.01 + k * 0.07)),
          (145 + k * 48) * vShift,
          STONE_ROCK,
          0.26,
          sr,
          0.28,
          seed + k,
        );
      }
    } else if (kind === 'vanguard-leap') {
      addModalStrike(buf, Math.round(sr * 0.05), 659.25 * vShift, SKY_BELL, 0.36, sr, 0.24, seed);
    } else if (kind === 'physical-hook-latch') {
      addModalStrike(buf, 0, 740 * vShift, STEEL_BLADE, 0.22, sr, 0.48, seed);
    } else if (kind === 'gravity-lock') {
      addModalStrike(buf, 0, 520 * vShift, VOID_BELL, 0.32, sr, 0.34, seed);
    } else if (kind === 'bow-pierce') {
      addKarplusStrong(buf, 0, 185 * vShift, 0.22, sr, 0.988, 0.56, seed, 0.72);
      addModalStrike(buf, Math.round(sr * 0.01), 1650 * vShift, STEEL_BLADE, 0.22, sr, 0.22, seed);
    } else if (kind === 'bow-pierce-hit') {
      addModalStrike(buf, 0, 1480 * vShift, STEEL_BLADE, 0.2, sr, 0.34, seed);
    } else if (kind === 'arcane-hit') {
      addModalStrike(buf, 0, 1046.5 * vShift, SKY_BELL, 0.24, sr, 0.3, seed);
    } else if (kind === 'shadow-shuriken-hit') {
      addModalStrike(buf, 0, 2240 * vShift, STEEL_BLADE, 0.14, sr, 0.36, seed);
    } else if (kind === 'light-hit') {
      addModalStrike(buf, 0, 987.77 * vShift, SKY_BELL, 0.3, sr, 0.42, seed);
    } else if (kind === 'bow-volley-loop') {
      for (let k = 0; k < 10; k++) {
        const at = Math.round(sr * baseDur * ((k * 0.1 + (k % 3) * 0.017 + 0.044) % 1));
        addModalStrike(buf, at, 260 + (k % 4) * 78, STONE_ROCK, 0.085, sr, 0.26, seed + k);
      }
    } else if (kind === 'bow-flare') {
      addModalStrike(buf, Math.round(sr * 0.14), 1046.5 * vShift, SKY_BELL, 0.32, sr, 0.32, seed);
    } else if (kind === 'bow-roll') {
      addModalStrike(buf, Math.round(sr * 0.12), 1420 * vShift, STEEL_BLADE, 0.06, sr, 0.16, seed);
    } else if (kind === 'bow-volley-cast') {
      for (let k = 0; k < 5; k++) {
        addKarplusStrong(
          buf,
          Math.round(sr * k * 0.036),
          (170 + k * 14) * vShift,
          0.16,
          sr,
          0.985,
          0.28,
          seed + k,
          0.65,
        );
      }
    } else if (kind === 'shadow-shuriken') {
      addModalStrike(buf, 0, 2150 * vShift, STEEL_BLADE, 0.2, sr, 0.26, seed);
    } else if (kind === 'shadow-step') {
      addModalStrike(buf, Math.round(sr * 0.04), 1860 * vShift, STEEL_BLADE, 0.22, sr, 0.3, seed);
    } else if (kind === 'light-sanctuary') {
      addModalStrike(buf, 0, 293.66 * vShift, SKY_BELL, 0.78, sr, 0.34, seed);
      addModalStrike(buf, Math.round(sr * 0.04), 440 * vShift, SKY_BELL, 0.72, sr, 0.28, seed + 1);
      addKarplusStrong(
        buf,
        Math.round(sr * 0.08),
        880 * vShift,
        0.62,
        sr,
        0.994,
        0.26,
        seed + 2,
        0.68,
      );
    } else if (kind === 'void-malefice') {
      addModalStrike(buf, 0, 196 * vShift, VOID_BELL, 0.42, sr, 0.36, seed);
    } else if (kind === 'void-summon') {
      addModalStrike(buf, Math.round(sr * 0.03), 311.13 * vShift, VOID_BELL, 0.4, sr, 0.32, seed);
    } else if (kind === 'void-blackhole-open') {
      addModalStrike(buf, Math.round(sr * 0.09), 110, VOID_BELL, 0.95, sr, 0.34, 7);
    } else if (kind === 'void-blink') {
      addModalStrike(buf, 0, 293.66 * vShift, VOID_BELL, 0.3, sr, 0.28, seed);
    } else if (kind === 'radar-scan') {
      addModalStrike(buf, 0, 880 * vShift, SKY_BELL, 0.36, sr, 0.36, seed);
      addModalStrike(
        buf,
        Math.round(sr * 0.11),
        1318.5 * vShift,
        SKY_BELL,
        0.3,
        sr,
        0.26,
        seed + 1,
      );
    } else if (kind === 'projectile-wall') {
      addModalStrike(buf, 0, 310 * vShift, STONE_ROCK, 0.14, sr, 0.44, seed);
      addModalStrike(buf, 0, 1480 * vShift, STEEL_BLADE, 0.07, sr, 0.16, seed + 1);
    }

    const out = isLoop ? finalizeSeamlessLoop(dcBlock(buf, sr), 0.15) : buf;
    if (!isLoop) {
      addMicroSpace(out, sr, 0.18, 1.25);
      dcBlock(out, sr);
    }
    return normalizePeak(
      out,
      isLoop
        ? 0.56
        : kind === 'void-blackhole-open' || kind === 'vanguard-quake-boom'
          ? 0.9
          : kind.startsWith('windup-')
            ? 0.58
            : 0.82,
    );
  };
}

export function registerHeroSignatureSynthClips(
  register: (clipId: string, gen: AudioClipGenerator) => void,
): void {
  for (const kind of DUAL_VARIANT_SIGS) {
    register(`sw:sig.${kind}.0`, synthHeroSig(kind, 0));
    register(`sw:sig.${kind}.1`, synthHeroSig(kind, 1));
  }
  for (const kind of SINGLE_SIGS) {
    register(`sw:sig.${kind}`, synthHeroSig(kind, 0));
  }
}
