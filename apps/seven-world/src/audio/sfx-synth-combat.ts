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
  makeRng,
  makeStereoSpread,
  normalizePeak,
  softClipTanh,
} from './sfx-dsp';

const STONE_PARTIALS: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.55, decay: 26 },
  { ratio: 1.84, amp: 0.32, decay: 38 },
  { ratio: 3.1, amp: 0.18, decay: 54 },
];
const WOOD_PARTIALS: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.65, decay: 20 },
  { ratio: 2.12, amp: 0.34, decay: 32 },
  { ratio: 3.45, amp: 0.14, decay: 46 },
];
const STEEL_PARTIALS: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.45, decay: 16 },
  { ratio: 2.756, amp: 0.32, decay: 24 },
  { ratio: 5.404, amp: 0.18, decay: 38 },
];
const COIN_PARTIALS: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.55, decay: 11 },
  { ratio: 2.32, amp: 0.32, decay: 16 },
  { ratio: 3.85, amp: 0.2, decay: 22 },
  { ratio: 5.18, amp: 0.12, decay: 30 },
];
const SHIELD_RING_PARTIALS: readonly ModalPartial[] = [
  { ratio: 1.0, amp: 0.5, decay: 13 },
  { ratio: 1.62, amp: 0.34, decay: 18 },
  { ratio: 2.74, amp: 0.22, decay: 25 },
  { ratio: 3.91, amp: 0.14, decay: 34 },
];

function synthFootstep(
  surface: 'stone' | 'dirt' | 'grass' | 'wood' | 'water',
  heavy: boolean,
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur = surface === 'water' ? 0.24 : heavy ? 0.16 : 0.12;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const seed = 0x3110 + variant * 977 + surface.charCodeAt(0) * 131 + (heavy ? 77 : 0);
    const pink = createPinkNoise(seed);
    const rnd = makeRng(seed ^ 0x55a1);
    const svf = new SvfFilter();
    const scale = (heavy ? 0.78 : 1.08) * (0.93 + variant * 0.065);
    let phase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const pn = pink();
      if (surface === 'stone') {
        svf.step(pn, (heavy ? 640 : 1200) + u * 500, 1.4, sr);
        out[i] = svf.bp * envAD(t, 0.002, 42) * 0.9;
      } else if (surface === 'dirt') {
        const f = (heavy ? 105 : 138) * scale * (0.55 + 0.45 * Math.exp(-t * 28));
        phase += (2 * Math.PI * f) / sr;
        svf.step(pn, (heavy ? 480 : 760) + rnd() * 140, 1.1, sr);
        out[i] =
          svf.lp * envAD(t, 0.005, 30) * 1.1 +
          Math.sin(phase) * envAD(t, 0.003, 32) * (heavy ? 0.55 : 0.3);
      } else if (surface === 'grass') {
        svf.step(pn, 2100 + u * 1500, 1.2, sr);
        out[i] = svf.bp * envWhoosh(u, 0.32, 1.5) * 1.1;
      } else if (surface === 'wood') {
        svf.step(pn, heavy ? 520 : 880, 1.6, sr);
        out[i] = svf.bp * envAD(t, 0.002, 44) * 0.65;
      } else {
        const f = (460 + 210 * Math.sin(t * 28 + variant)) * scale;
        phase += (2 * Math.PI * f) / sr;
        svf.step(pn, 720 + u * 1250, 1.35, sr);
        const drop = Math.sin(phase) * envAD(t, 0.006, 20) * 0.25;
        out[i] = svf.bp * envWhoosh(u, 0.24, 1.4) * 1.2 + drop;
      }
    }
    if (surface === 'stone')
      addModalStrike(out, 0, 175 * scale, STONE_PARTIALS, 0.09, sr, heavy ? 0.5 : 0.3, seed);
    if (surface === 'wood')
      addModalStrike(out, 0, 142 * scale, WOOD_PARTIALS, 0.11, sr, heavy ? 0.58 : 0.4, seed);
    dcBlock(out, sr);
    return normalizePeak(out, heavy ? 0.78 : 0.62);
  };
}

function synthMeleeSwing(
  style: 'vanguard' | 'bruiser' | 'assassin' | 'minion',
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur =
      style === 'bruiser' ? 0.28 : style === 'vanguard' ? 0.24 : style === 'assassin' ? 0.16 : 0.14;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const seed = 0x5201 + variant * 409 + style.length * 61;
    const pink = createPinkNoise(seed);
    const svf = new SvfFilter();
    const vShift = 0.94 + variant * 0.06;
    let phase = 0;

    for (let i = 0; i < len; i++) {
      const u = i / len;
      const pn = pink();
      const wEnv = envWhoosh(u, style === 'assassin' ? 0.28 : 0.44, 1.65);
      const cut =
        style === 'assassin'
          ? (920 + 3200 * Math.sin(u * Math.PI)) * vShift
          : style === 'bruiser'
            ? (135 + 520 * Math.sin(u * Math.PI)) * vShift
            : style === 'vanguard'
              ? (185 + 740 * Math.sin(u * Math.PI)) * vShift
              : (440 + 1100 * Math.sin(u * Math.PI)) * vShift;
      svf.step(pn, cut, style === 'assassin' ? 2.2 : 1.7, sr);
      const fBody =
        style === 'bruiser'
          ? (125 - u * 55) * vShift
          : style === 'vanguard'
            ? (195 - u * 85) * vShift
            : (340 - u * 140) * vShift;
      phase += (2 * Math.PI * fBody) / sr;
      const body =
        style === 'minion' ? 0 : Math.sin(phase) * wEnv * (style === 'bruiser' ? 0.34 : 0.2);
      out[i] = softClipTanh(svf.bp * 2.1 * wEnv + body, style === 'bruiser' ? 1.6 : 1.15);
    }
    if (style === 'assassin')
      addModalStrike(
        out,
        Math.round(sr * 0.015),
        2250 * vShift,
        STEEL_PARTIALS,
        0.11,
        sr,
        0.16,
        seed,
      );
    else if (style === 'vanguard')
      addModalStrike(
        out,
        Math.round(sr * 0.04),
        520 * vShift,
        STEEL_PARTIALS,
        0.14,
        sr,
        0.12,
        seed,
      );
    addMicroSpace(out, sr, 0.14, 0.9);
    dcBlock(out, sr);
    return normalizePeak(out, style === 'minion' ? 0.48 : 0.82);
  };
}

function synthRangedLaunch(
  style: 'bow' | 'arcane' | 'starlight' | 'void' | 'minion' | 'siege',
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur = style === 'siege' ? 0.42 : style === 'void' ? 0.28 : style === 'bow' ? 0.2 : 0.24;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const seed = 0x6311 + variant * 571 + style.charCodeAt(0) * 19;
    const pink = createPinkNoise(seed);
    const svf = new SvfFilter();
    const vShift = 0.94 + variant * 0.06;
    let cPhase = 0;
    let mPhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const pn = pink();
      if (style === 'bow') {
        svf.step(pn, (2700 - u * 1500) * vShift, 2.0, sr);
        out[i] = svf.bp * envAD(t, 0.003, 22) * 1.4;
      } else if (style === 'arcane') {
        const fc = (540 * Math.exp(-t * 6.5) + 210) * vShift;
        const fm = fc * 2.02;
        mPhase += (2 * Math.PI * fm) / sr;
        cPhase += (2 * Math.PI * fc) / sr;
        const modIdx = 3.2 * Math.exp(-t * 14) + 0.35;
        svf.step(pn, 1800 * Math.exp(-t * 4) + 420, 1.5, sr);
        out[i] =
          Math.sin(cPhase + Math.sin(mPhase) * modIdx) * envAD(t, 0.003, 12) * 0.65 +
          svf.bp * envAD(t, 0.004, 18) * 0.6;
      } else if (style === 'starlight') {
        svf.step(pn, 2200 + u * 1200, 1.6, sr);
        out[i] = svf.bp * envWhoosh(u, 0.25, 1.5) * 0.45;
      } else if (style === 'void') {
        const fc = (240 * Math.exp(-t * 9) + 74) * vShift;
        mPhase += (2 * Math.PI * fc * 1.414) / sr;
        cPhase += (2 * Math.PI * fc) / sr;
        const modIdx = 2.6 * Math.exp(-t * 11) + 0.5;
        svf.step(pn, 480 * Math.exp(-t * 5) + 120, 1.8, sr);
        out[i] = softClipTanh(
          Math.sin(cPhase + Math.sin(mPhase) * modIdx) * envAD(t, 0.004, 9.5) * 0.72 +
            svf.lp * envAD(t, 0.006, 11) * 0.9,
          1.35,
        );
      } else if (style === 'siege') {
        const fSub = (135 * Math.exp(-t * 10) + 36) * vShift;
        cPhase += (2 * Math.PI * fSub) / sr;
        svf.step(pn, 1250 * Math.exp(-t * 5.2) + 180, 1.0, sr);
        out[i] = softClipTanh(
          Math.sin(cPhase) * envAD(t, 0.004, 7.5) * 0.9 + svf.lp * envAD(t, 0.002, 10) * 1.65,
          1.8,
        );
      } else {
        const fc = (520 * Math.exp(-t * 8) + 230) * vShift;
        cPhase += (2 * Math.PI * fc) / sr;
        svf.step(pn, 1600 - u * 800, 1.5, sr);
        out[i] =
          Math.sin(cPhase) * envAD(t, 0.003, 24) * 0.48 + svf.bp * envAD(t, 0.003, 26) * 0.55;
      }
    }
    if (style === 'bow') addKarplusStrong(out, 0, 175 * vShift, 0.16, sr, 0.985, 0.58, seed, 0.65);
    if (style === 'starlight')
      addModalStrike(out, 0, 760 * vShift, SHIELD_RING_PARTIALS, 0.22, sr, 0.48, seed);
    if (style === 'siege')
      addModalStrike(out, 0, 290 * vShift, STEEL_PARTIALS, 0.24, sr, 0.22, seed);
    addMicroSpace(out, sr, style === 'siege' ? 0.2 : 0.14, style === 'siege' ? 1.25 : 0.95);
    dcBlock(out, sr);
    return normalizePeak(out, style === 'minion' ? 0.46 : style === 'siege' ? 0.88 : 0.8);
  };
}

function synthHit(
  kind: 'physical' | 'heavy' | 'magic' | 'true' | 'shield' | 'miss',
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur = kind === 'heavy' ? 0.34 : kind === 'miss' ? 0.16 : 0.24;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const seed = 0x7421 + variant * 613 + kind.charCodeAt(0) * 43;
    const pink = createPinkNoise(seed);
    const svf = new SvfFilter();
    const vShift = 0.94 + variant * 0.06;
    let cPhase = 0;
    let mPhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const pn = pink();
      if (kind === 'physical') {
        const f = (190 * Math.exp(-t * 16) + 56) * vShift;
        cPhase += (2 * Math.PI * f) / sr;
        svf.step(pn, 1450 * Math.exp(-t * 9) + 320, 1.1, sr);
        out[i] = softClipTanh(
          Math.sin(cPhase) * envAD(t, 0.0015, 19) * 0.72 + svf.bp * envAD(t, 0.001, 34) * 1.35,
          1.45,
        );
      } else if (kind === 'heavy') {
        const f = (145 * Math.exp(-t * 12) + 38) * vShift;
        cPhase += (2 * Math.PI * f) / sr;
        svf.step(pn, 1900 * Math.exp(-t * 7.5) + 210, 1.0, sr);
        out[i] = softClipTanh(
          Math.sin(cPhase) * envAD(t, 0.002, 10.5) * 0.95 + svf.lp * envAD(t, 0.0015, 18) * 1.6,
          1.9,
        );
      } else if (kind === 'magic') {
        const fc = (680 * Math.exp(-t * 5.5) + 240) * vShift;
        mPhase += (2 * Math.PI * fc * 2.5) / sr;
        cPhase += (2 * Math.PI * fc) / sr;
        svf.step(pn, 1850 - u * 1300, 1.8, sr);
        out[i] =
          Math.sin(cPhase + Math.sin(mPhase) * 2.4 * Math.exp(-t * 12)) *
            envAD(t, 0.002, 14) *
            0.6 +
          svf.bp * envAD(t, 0.003, 16) * 0.9;
      } else if (kind === 'true') {
        const f = (140 * Math.exp(-t * 14) + 68) * vShift;
        cPhase += (2 * Math.PI * f) / sr;
        svf.step(pn, 3200 - u * 1400, 2.0, sr);
        out[i] = softClipTanh(
          Math.sin(cPhase) * envAD(t, 0.0015, 15) * 0.68 + svf.hp * envAD(t, 0.001, 28) * 0.65,
          1.4,
        );
      } else if (kind === 'shield') {
        svf.step(pn, 1400 + u * 2200, 2.4, sr);
        out[i] = svf.bp * envAD(t, 0.002, 22) * 0.65;
      } else {
        svf.step(pn, (1500 - u * 820) * vShift, 1.8, sr);
        out[i] = svf.bp * envWhoosh(u, 0.35, 1.5) * 1.4;
      }
    }
    if (kind === 'physical')
      addModalStrike(out, 0, 620 * vShift, STEEL_PARTIALS, 0.08, sr, 0.12, seed);
    if (kind === 'heavy')
      addModalStrike(out, 0, 340 * vShift, STEEL_PARTIALS, 0.22, sr, 0.26, seed);
    if (kind === 'true') addModalStrike(out, 0, 1080 * vShift, STEEL_PARTIALS, 0.2, sr, 0.36, seed);
    if (kind === 'shield')
      addModalStrike(out, 0, 1120 * vShift, SHIELD_RING_PARTIALS, 0.2, sr, 0.56, seed);
    addMicroSpace(out, sr, kind === 'heavy' ? 0.2 : 0.14, kind === 'heavy' ? 1.2 : 0.9);
    dcBlock(out, sr);
    return normalizePeak(out, kind === 'heavy' ? 0.9 : 0.78);
  };
}

function synthTower(
  kind:
    | 'lockon'
    | 'fire'
    | 'hit-hero'
    | 'hit-minion'
    | 'struct-hit'
    | 'struct-backdoor'
    | 'destroy'
    | 'nexus-destroy',
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur =
      kind === 'nexus-destroy'
        ? 2.1
        : kind === 'destroy'
          ? 1.35
          : kind === 'fire'
            ? 0.52
            : kind === 'lockon'
              ? 0.42
              : 0.28;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const seed = 0x8811 + kind.length * 317 + variant * 733;
    const pink = createPinkNoise(seed);
    const rnd = makeRng(seed ^ 0x19d3);
    const svf = new SvfFilter();
    const vShift = 0.96 + variant * 0.08;
    let phase = 0;

    if (kind === 'lockon') {
      addModalStrike(out, 0, 784, SHIELD_RING_PARTIALS, 0.24, sr, 0.42, 11);
      addModalStrike(out, Math.round(sr * 0.11), 1046.5, SHIELD_RING_PARTIALS, 0.28, sr, 0.5, 22);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        phase += (2 * Math.PI * 118) / sr;
        out[i] = (out[i] ?? 0) + Math.sin(phase) * envAD(t, 0.008, 9) * 0.22;
      }
      dcBlock(out, sr);
      normalizePeak(out, 0.78);
      return makeStereoSpread(out, sr, 8, 0.26);
    }

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const pn = pink();
      if (kind === 'fire') {
        const inCharge = t < 0.04;
        const f = inCharge
          ? 280 + (t / 0.04) * 520
          : (240 * Math.exp(-(t - 0.04) * 8) + 44) * vShift;
        phase += (2 * Math.PI * f) / sr;
        svf.step(pn, inCharge ? 1800 : 1650 * Math.exp(-(t - 0.04) * 6) + 210, 1.35, sr);
        const body = inCharge
          ? Math.sin(phase) * (t / 0.04) * 0.35
          : Math.sin(phase) * envAD(t - 0.04, 0.004, 7.2) * 0.85;
        out[i] = softClipTanh(
          body + svf.bp * (inCharge ? 0.4 : envAD(t - 0.04, 0.002, 11) * 1.45),
          1.65,
        );
      } else if (kind === 'hit-hero') {
        phase += (2 * Math.PI * (145 * Math.exp(-t * 10) + 40) * vShift) / sr;
        svf.step(pn, 1400 * Math.exp(-t * 7) + 180, 1.2, sr);
        out[i] = softClipTanh(
          Math.sin(phase) * envAD(t, 0.002, 9.5) * 0.92 + svf.lp * envAD(t, 0.002, 14) * 1.6,
          1.75,
        );
      } else if (kind === 'hit-minion') {
        phase += (2 * Math.PI * (205 * Math.exp(-t * 15) + 64) * vShift) / sr;
        svf.step(pn, 1200 * Math.exp(-t * 10) + 280, 1.3, sr);
        out[i] = Math.sin(phase) * envAD(t, 0.002, 16) * 0.65 + svf.bp * envAD(t, 0.002, 24) * 0.85;
      } else if (kind === 'struct-hit') {
        phase += (2 * Math.PI * (128 * Math.exp(-t * 12) + 48) * vShift) / sr;
        svf.step(pn, 1100 * Math.exp(-t * 8) + 260, 1.25, sr);
        const grit = Math.abs(rnd()) > 0.96 ? rnd() * envAD(t, 0.005, 14) * 0.35 : 0;
        out[i] = softClipTanh(
          Math.sin(phase) * envAD(t, 0.002, 15) * 0.68 + svf.bp * envAD(t, 0.002, 20) * 1.1 + grit,
          1.4,
        );
      } else if (kind === 'struct-backdoor') {
        phase += (2 * Math.PI * 165 * vShift) / sr;
        svf.step(pn, 2100 * Math.exp(-t * 10) + 520, 2.0, sr);
        out[i] = Math.sin(phase) * envAD(t, 0.003, 14) * 0.32 + svf.bp * envAD(t, 0.002, 18) * 0.7;
      } else {
        const isNexus = kind === 'nexus-destroy';
        phase += (2 * Math.PI * (96 * Math.exp(-t * 2.2) + 28)) / sr;
        const rumble = Math.sin(phase) * envAD(t, 0.008, isNexus ? 1.25 : 2.1) * 0.95;
        svf.step(pn, (isNexus ? 820 : 680) * Math.exp(-t * 1.4) + 120, 1.0, sr);
        const crumble = svf.lp * envAD(t, 0.015, isNexus ? 1.4 : 2.2) * 1.85;
        const rockCrack = Math.abs(rnd()) > 0.985 && u < 0.7 ? rnd() * (1 - u) * 0.85 : 0;
        out[i] = softClipTanh(rumble + crumble + rockCrack, 1.6);
      }
    }
    if (kind === 'struct-hit')
      addModalStrike(out, 0, 215 * vShift, STONE_PARTIALS, 0.16, sr, 0.35, seed);
    if (kind === 'struct-backdoor')
      addModalStrike(out, 0, 680 * vShift, STEEL_PARTIALS, 0.24, sr, 0.45, seed);
    if (kind === 'destroy' || kind === 'nexus-destroy') {
      const boulders = kind === 'nexus-destroy' ? 6 : 4;
      for (let b = 0; b < boulders; b++) {
        addModalStrike(
          out,
          Math.round(sr * (0.04 + b * 0.17)),
          140 + (b % 3) * 45,
          STONE_PARTIALS,
          0.32,
          sr,
          0.24,
          seed + b,
        );
      }
      if (kind === 'nexus-destroy') {
        addModalStrike(out, 0, 293.66, SHIELD_RING_PARTIALS, 1.8, sr, 0.36, 99);
        addModalStrike(out, Math.round(sr * 0.06), 440, SHIELD_RING_PARTIALS, 1.7, sr, 0.28, 100);
        addModalStrike(
          out,
          Math.round(sr * 0.12),
          587.33,
          SHIELD_RING_PARTIALS,
          1.6,
          sr,
          0.22,
          101,
        );
        addMicroSpace(out, sr, 0.28, 1.8);
        dcBlock(out, sr);
        normalizePeak(out, 0.92);
        return makeStereoSpread(out, sr, 12, 0.32);
      }
    }
    addMicroSpace(out, sr, 0.22, 1.4);
    dcBlock(out, sr);
    return normalizePeak(out, kind === 'destroy' ? 0.88 : 0.82);
  };
}

function synthUi(
  kind: 'move' | 'attack' | 'buy' | 'sell' | 'click' | 'denied',
): AudioClipGenerator {
  return (sr) => {
    const dur =
      kind === 'buy'
        ? 0.42
        : kind === 'sell'
          ? 0.28
          : kind === 'denied'
            ? 0.2
            : kind === 'attack'
              ? 0.11
              : 0.075;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const pink = createPinkNoise(0x9091 + kind.length * 41);
    if (kind === 'move') {
      addModalStrike(out, 0, 520, WOOD_PARTIALS, 0.06, sr, 0.52, 1);
      addModalStrike(out, 0, 1180, WOOD_PARTIALS, 0.04, sr, 0.16, 2);
    } else if (kind === 'attack') {
      addModalStrike(out, 0, 920, STEEL_PARTIALS, 0.09, sr, 0.42, 3);
      addModalStrike(out, 0, 260, WOOD_PARTIALS, 0.06, sr, 0.28, 4);
    } else if (kind === 'buy') {
      const notes = [2120, 2540, 2920, 3260];
      for (let c = 0; c < notes.length; c++) {
        addModalStrike(
          out,
          Math.round(sr * c * 0.048),
          notes[c] ?? 2400,
          COIN_PARTIALS,
          0.26,
          sr,
          0.32 - c * 0.03,
          10 + c,
        );
      }
    } else if (kind === 'sell') {
      addModalStrike(out, 0, 140, WOOD_PARTIALS, 0.09, sr, 0.35, 20);
      addModalStrike(out, Math.round(sr * 0.05), 2480, COIN_PARTIALS, 0.18, sr, 0.28, 21);
      addModalStrike(out, Math.round(sr * 0.11), 1960, COIN_PARTIALS, 0.16, sr, 0.24, 22);
    } else if (kind === 'denied') {
      addModalStrike(out, 0, 195, WOOD_PARTIALS, 0.09, sr, 0.48, 30);
      addModalStrike(out, Math.round(sr * 0.075), 148, WOOD_PARTIALS, 0.11, sr, 0.52, 31);
    } else {
      addModalStrike(out, 0, 760, WOOD_PARTIALS, 0.04, sr, 0.42, 40);
      for (let i = 0; i < Math.min(len, Math.round(sr * 0.015)); i++) {
        out[i] = (out[i] ?? 0) + pink() * envAD(i / sr, 0.001, 220) * 0.3;
      }
    }
    dcBlock(out, sr);
    normalizePeak(out, kind === 'click' ? 0.56 : 0.68);
    return makeStereoSpread(out, sr, 5.5, 0.2);
  };
}

export function registerCombatSynthClips(
  register: (clipId: string, gen: AudioClipGenerator) => void,
): void {
  const surfaces = ['stone', 'dirt', 'grass', 'wood', 'water'] as const;
  for (const s of surfaces) {
    for (let v = 0; v < 3; v++) {
      register(`sw:step.${s}.l.${v}`, synthFootstep(s, false, v));
      register(`sw:step.${s}.h.${v}`, synthFootstep(s, true, v));
    }
  }
  register('sw:step.stop', synthFootstep('dirt', false, 2));

  for (const style of ['vanguard', 'bruiser', 'assassin', 'minion'] as const) {
    for (let v = 0; v < 3; v++) register(`sw:melee.${style}.${v}`, synthMeleeSwing(style, v));
  }
  for (const style of ['bow', 'arcane', 'starlight', 'void'] as const) {
    for (let v = 0; v < 3; v++) register(`sw:ranged.${style}.${v}`, synthRangedLaunch(style, v));
  }
  for (const style of ['minion', 'siege'] as const) {
    for (let v = 0; v < 2; v++) register(`sw:ranged.${style}.${v}`, synthRangedLaunch(style, v));
  }
  for (const kind of ['physical', 'heavy', 'magic', 'true', 'shield', 'miss'] as const) {
    for (let v = 0; v < 3; v++) register(`sw:hit.${kind}.${v}`, synthHit(kind, v));
  }
  register('sw:tower.lockon', synthTower('lockon', 0));
  register('sw:tower.hit-minion', synthTower('hit-minion', 0));
  register('sw:tower.destroy', synthTower('destroy', 0));
  register('sw:tower.nexus-destroy', synthTower('nexus-destroy', 0));
  for (const kind of ['fire', 'hit-hero', 'struct-hit', 'struct-backdoor'] as const) {
    for (let v = 0; v < 2; v++) register(`sw:tower.${kind}.${v}`, synthTower(kind, v));
  }
  for (const kind of ['move', 'attack', 'buy', 'sell', 'click', 'denied'] as const) {
    register(`sw:ui.${kind}`, synthUi(kind));
  }
}
