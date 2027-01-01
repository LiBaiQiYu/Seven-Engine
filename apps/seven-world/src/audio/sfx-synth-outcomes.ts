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
  makeStereoSpread,
  normalizePeak,
  softClipTanh,
} from './sfx-dsp';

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
const COIN_SPARKLE: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.56, decay: 12 },
  { ratio: 2.34, amp: 0.34, decay: 18 },
  { ratio: 3.9, amp: 0.2, decay: 25 },
  { ratio: 5.2, amp: 0.1, decay: 34 },
];
const WOOD_CLICK: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.62, decay: 26 },
  { ratio: 2.1, amp: 0.3, decay: 38 },
];

type OutcomeKind =
  | 'cc-stun'
  | 'cc-root'
  | 'cc-silence'
  | 'hero-death'
  | 'minion-death'
  | 'respawn'
  | 'levelup'
  | 'rune-telegraph'
  | 'rune-capture';

function synthOutcome(kind: OutcomeKind, variant: number): AudioClipGenerator {
  return (sr) => {
    const dur =
      kind === 'hero-death'
        ? 1.05
        : kind === 'levelup'
          ? 0.88
          : kind === 'rune-capture'
            ? 0.82
            : kind === 'respawn'
              ? 0.72
              : kind === 'rune-telegraph'
                ? 0.65
                : kind === 'minion-death'
                  ? 0.24
                  : 0.36;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const seed = 0xb221 + kind.length * 251 + variant * 601;
    const pink = createPinkNoise(seed);
    const svf = new SvfFilter();
    const vShift = 0.95 + variant * 0.08;
    let p = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const pn = pink();
      if (kind === 'cc-stun') {
        p += (2 * Math.PI * (185 * Math.exp(-t * 14) + 65) * vShift) / sr;
        out[i] = Math.sin(p) * envAD(t, 0.002, 16) * 0.55;
      } else if (kind === 'cc-root') {
        svf.step(pn, 1450 * Math.exp(-t * 7) + 320, 1.8, sr);
        out[i] = svf.bp * envAD(t, 0.003, 14) * 1.1;
      } else if (kind === 'cc-silence') {
        const f = (860 * Math.exp(-t * 6.5) + 190) * vShift;
        p += (2 * Math.PI * f) / sr;
        svf.step(pn, 2200 * Math.exp(-t * 6) + 260, 2.2, sr);
        out[i] = Math.sin(p) * envAD(t, 0.004, 9.5) * 0.52 + svf.bp * envAD(t, 0.004, 12) * 0.6;
      } else if (kind === 'hero-death') {
        p += (2 * Math.PI * (145 * Math.exp(-t * 2.4) + 36)) / sr;
        svf.step(pn, 620 * Math.exp(-t * 1.8) + 110, 1.1, sr);
        out[i] = softClipTanh(
          Math.sin(p) * envAD(t, 0.008, 2.4) * 0.8 + svf.lp * envAD(t, 0.015, 3.2) * 1.2,
          1.5,
        );
      } else if (kind === 'minion-death') {
        p += (2 * Math.PI * (240 * Math.exp(-t * 14) + 72) * vShift) / sr;
        svf.step(pn, 1100 * Math.exp(-t * 10) + 260, 1.2, sr);
        out[i] = Math.sin(p) * envAD(t, 0.003, 18) * 0.55 + svf.bp * envAD(t, 0.003, 22) * 0.65;
      } else {
        svf.step(pn, 1200 + u * 1600, 1.8, sr);
        out[i] = svf.bp * envWhoosh(u, 0.35, 1.6) * 0.32;
      }
    }

    if (kind === 'cc-stun') addModalStrike(out, 0, 580 * vShift, STEEL_RING, 0.28, sr, 0.4, seed);
    else if (kind === 'cc-root')
      addModalStrike(out, 0, 320 * vShift, IRON_CHAIN, 0.22, sr, 0.44, seed);
    else if (kind === 'hero-death') {
      addModalStrike(out, 0, 146.83, BELL_PARTIALS, 1.0, sr, 0.48, 1);
      addModalStrike(out, 0, 220, BELL_PARTIALS, 0.9, sr, 0.26, 2);
    } else if (kind === 'respawn') {
      addKarplusStrong(out, 0, 293.66, 0.66, sr, 0.994, 0.32, 3, 0.6);
      addKarplusStrong(out, Math.round(sr * 0.08), 440, 0.58, sr, 0.994, 0.3, 4, 0.64);
      addModalStrike(out, Math.round(sr * 0.16), 587.33, BELL_PARTIALS, 0.55, sr, 0.34, 5);
    } else if (kind === 'levelup') {
      const fanfare = [440, 554.37, 659.25, 880];
      for (let k = 0; k < fanfare.length; k++) {
        addModalStrike(
          out,
          Math.round(sr * k * 0.075),
          fanfare[k] ?? 440,
          BELL_PARTIALS,
          0.62,
          sr,
          0.32 + k * 0.03,
          10 + k,
        );
        addKarplusStrong(
          out,
          Math.round(sr * k * 0.075),
          (fanfare[k] ?? 440) * 0.5,
          0.55,
          sr,
          0.992,
          0.24,
          20 + k,
          0.7,
        );
      }
    } else if (kind === 'rune-telegraph') {
      addModalStrike(out, 0, 523.25, BELL_PARTIALS, 0.58, sr, 0.38, 30);
      addModalStrike(out, Math.round(sr * 0.15), 783.99, BELL_PARTIALS, 0.48, sr, 0.34, 31);
    } else if (kind === 'rune-capture') {
      addModalStrike(out, 0, 523.25, BELL_PARTIALS, 0.75, sr, 0.38, 40);
      addModalStrike(out, Math.round(sr * 0.08), 783.99, BELL_PARTIALS, 0.68, sr, 0.36, 41);
      addModalStrike(out, Math.round(sr * 0.16), 1046.5, BELL_PARTIALS, 0.62, sr, 0.38, 42);
    }

    addMicroSpace(out, sr, 0.2, 1.3);
    dcBlock(out, sr);
    normalizePeak(out, kind === 'minion-death' ? 0.52 : 0.8);
    if (
      kind === 'levelup' ||
      kind === 'respawn' ||
      kind === 'rune-telegraph' ||
      kind === 'rune-capture'
    ) {
      return makeStereoSpread(out, sr, 9, 0.28);
    }
    return out;
  };
}

type FeedbackKind = 'hero-kill' | 'bounty' | 'draft-pick' | 'draft-reroll' | 'augment-pick';

function synthFeedback(kind: FeedbackKind): AudioClipGenerator {
  return (sr) => {
    const dur =
      kind === 'augment-pick'
        ? 0.92
        : kind === 'hero-kill'
          ? 0.88
          : kind === 'draft-pick'
            ? 0.62
            : kind === 'bounty'
              ? 0.38
              : 0.3;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const pink = createPinkNoise(0xc401 + kind.length * 193);
    const svf = new SvfFilter();
    let p = 0;

    if (kind === 'hero-kill') {
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        p += (2 * Math.PI * (155 * Math.exp(-t * 4.5) + 42)) / sr;
        out[i] = softClipTanh(Math.sin(p) * envAD(t, 0.004, 4.2) * 0.72, 1.45);
      }
      addModalStrike(out, 0, 146.83, BELL_PARTIALS, 0.85, sr, 0.42, 1);
      addModalStrike(out, Math.round(sr * 0.045), 587.33, BELL_PARTIALS, 0.78, sr, 0.34, 2);
      addModalStrike(out, Math.round(sr * 0.095), 880, BELL_PARTIALS, 0.72, sr, 0.32, 3);
    } else if (kind === 'bounty') {
      addModalStrike(out, 0, 2420, COIN_SPARKLE, 0.28, sr, 0.48, 10);
      addModalStrike(out, Math.round(sr * 0.055), 3120, COIN_SPARKLE, 0.3, sr, 0.42, 11);
      for (let i = 0; i < len; i++) {
        const u = i / len;
        svf.step(pink(), 3200 + u * 2200, 2.2, sr);
        out[i] = (out[i] ?? 0) + svf.bp * envWhoosh(u, 0.16, 1.5) * 0.2;
      }
    } else if (kind === 'draft-pick') {
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        p += (2 * Math.PI * (135 * Math.exp(-t * 9) + 52)) / sr;
        out[i] = softClipTanh(Math.sin(p) * envAD(t, 0.003, 7.2) * 0.65, 1.4);
      }
      addModalStrike(out, 0, 293.66, BELL_PARTIALS, 0.58, sr, 0.38, 20);
      addModalStrike(out, Math.round(sr * 0.025), 440, BELL_PARTIALS, 0.54, sr, 0.32, 21);
    } else if (kind === 'draft-reroll') {
      for (let i = 0; i < len; i++) {
        const u = i / len;
        svf.step(pink(), 700 + u * 1900, 1.9, sr);
        out[i] = svf.bp * envWhoosh(u, 0.36, 1.5) * 1.2;
      }
      addModalStrike(out, Math.round(sr * 0.09), 640, WOOD_CLICK, 0.07, sr, 0.4, 30);
    } else {
      const notes = [587.33, 739.99, 880, 1174.66];
      for (let k = 0; k < notes.length; k++) {
        const hz = notes[k] ?? 587.33;
        addKarplusStrong(out, Math.round(sr * k * 0.055), hz, 0.62, sr, 0.994, 0.28, 40 + k, 0.72);
        addModalStrike(
          out,
          Math.round(sr * k * 0.055),
          hz,
          BELL_PARTIALS,
          0.66,
          sr,
          0.26 + k * 0.03,
          50 + k,
        );
      }
    }

    addMicroSpace(out, sr, 0.22, 1.35);
    dcBlock(out, sr);
    normalizePeak(out, kind === 'draft-reroll' ? 0.64 : kind === 'bounty' ? 0.74 : 0.84);
    return makeStereoSpread(out, sr, 8.5, 0.28);
  };
}

export function registerOutcomeSynthClips(
  register: (clipId: string, gen: AudioClipGenerator) => void,
): void {
  for (const kind of ['cc-stun', 'cc-root', 'cc-silence', 'minion-death'] as const) {
    register(`sw:out.${kind}.0`, synthOutcome(kind, 0));
    register(`sw:out.${kind}.1`, synthOutcome(kind, 1));
  }
  for (const kind of [
    'hero-death',
    'respawn',
    'levelup',
    'rune-telegraph',
    'rune-capture',
  ] as const) {
    register(`sw:out.${kind}`, synthOutcome(kind, 0));
  }
  register('sw:out.hero-kill', synthFeedback('hero-kill'));
  register('sw:ui.bounty', synthFeedback('bounty'));
  register('sw:ui.draft-pick', synthFeedback('draft-pick'));
  register('sw:ui.draft-reroll', synthFeedback('draft-reroll'));
  register('sw:ui.augment-pick', synthFeedback('augment-pick'));
}
