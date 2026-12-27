import type { AudioClipGenerator } from '@ure/audio';
import { clamp } from '@ure/math';
import { envAD, makeRng, normalizePeak, onePoleFilter, resonantBandpass } from './sfx-dsp';

function synthFootstep(
  surface: 'stone' | 'dirt' | 'grass' | 'wood' | 'water',
  heavy: boolean,
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur = surface === 'water' ? 0.22 : heavy ? 0.14 : 0.1;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(0x3110 + variant * 977 + surface.charCodeAt(0) * 131 + (heavy ? 77 : 0));
    const pitchScale = (heavy ? 0.72 : 1.12) * (0.94 + variant * 0.06);

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const n = rnd();
      let s = 0;
      if (surface === 'stone') {
        s =
          n * envAD(t, 0.002, 55) * 0.75 +
          Math.sin(2 * Math.PI * (165 * pitchScale) * t) *
            envAD(t, 0.002, 38) *
            (heavy ? 0.7 : 0.35);
      } else if (surface === 'dirt') {
        s =
          n * envAD(t, 0.006, 36) * 0.85 +
          Math.sin(2 * Math.PI * (95 * pitchScale) * t) *
            envAD(t, 0.004, 32) *
            (heavy ? 0.6 : 0.28);
      } else if (surface === 'grass') {
        s = n * envAD(t, 0.012, 26) * 0.75;
      } else if (surface === 'wood') {
        s =
          Math.sin(2 * Math.PI * (135 * pitchScale) * t) * envAD(t, 0.002, 24) * 0.8 +
          Math.sin(2 * Math.PI * (268 * pitchScale) * t) * envAD(t, 0.002, 36) * 0.4 +
          n * envAD(t, 0.003, 45) * 0.45;
      } else {
        // Shallow water splash step
        const splash =
          Math.sin(2 * Math.PI * (420 + 280 * Math.sin(t * 60)) * t) * envAD(t, 0.008, 16) * 0.22;
        s = n * envAD(t, 0.009, 14) * 0.8 + splash;
      }
      out[i] = s;
    }

    if (surface === 'stone') resonantBandpass(out, heavy ? 680 : 1280, 1.8, sr);
    else if (surface === 'dirt') onePoleFilter(out, heavy ? 620 : 980, sr);
    else if (surface === 'grass') onePoleFilter(out, 2400, sr, true);
    else if (surface === 'wood') resonantBandpass(out, heavy ? 320 : 480, 2.2, sr);
    else resonantBandpass(out, 1400 + variant * 240, 1.0, sr);

    return normalizePeak(out, heavy ? 0.78 : 0.62);
  };
}

function synthMeleeSwing(
  style: 'vanguard' | 'bruiser' | 'assassin' | 'minion',
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur =
      style === 'bruiser' ? 0.26 : style === 'vanguard' ? 0.22 : style === 'assassin' ? 0.13 : 0.12;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(0x5201 + variant * 409 + style.length * 61);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const n = rnd();
      const env = Math.sin(u * Math.PI) * Math.pow(1 - u, style === 'assassin' ? 0.9 : 1.3);
      const cut =
        style === 'assassin'
          ? 0.22 + u * 0.35
          : style === 'bruiser'
            ? 0.06 + Math.sin(u * Math.PI) * 0.14
            : 0.09 + Math.sin(u * Math.PI) * 0.18;
      lp += (n - lp) * cut;
      const ring =
        style === 'assassin'
          ? Math.sin(2 * Math.PI * (2200 - u * 600) * t) * envAD(t, 0.004, 24) * 0.24
          : style === 'vanguard'
            ? Math.sin(2 * Math.PI * (220 - u * 110) * t) * env * 0.35
            : Math.sin(2 * Math.PI * (145 - u * 70) * t) * env * 0.42;
      out[i] = (lp * 1.4 + ring) * env;
    }
    return normalizePeak(out, style === 'minion' ? 0.48 : 0.8);
  };
}

function synthRangedLaunch(
  style: 'bow' | 'arcane' | 'starlight' | 'minion' | 'siege',
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur = style === 'siege' ? 0.36 : style === 'bow' ? 0.16 : 0.22;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(0x6311 + variant * 571 + style.charCodeAt(0) * 19);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      if (style === 'bow') {
        const twang = Math.sin(2 * Math.PI * (210 - u * 90) * t) * envAD(t, 0.002, 24) * 0.55;
        const zip = rnd() * envAD(t, 0.004, 28) * 0.6;
        out[i] = twang + zip;
      } else if (style === 'arcane') {
        const f = 560 * Math.exp(-t * 6) + 210;
        out[i] =
          (Math.sin(2 * Math.PI * f * t) * 0.65 + Math.sin(2 * Math.PI * f * 1.5 * t) * 0.3) *
          envAD(t, 0.004, 15);
      } else if (style === 'starlight') {
        const f = 980 + u * 260;
        out[i] =
          (Math.sin(2 * Math.PI * f * t) * 0.5 +
            Math.sin(2 * Math.PI * f * 1.498 * t) * 0.35 +
            rnd() * 0.12) *
          envAD(t, 0.006, 12);
      } else if (style === 'siege') {
        const thump =
          Math.sin(2 * Math.PI * (120 * Math.exp(-t * 9) + 38) * t) * envAD(t, 0.004, 9);
        out[i] = thump * 0.85 + rnd() * envAD(t, 0.003, 18) * 0.55;
      } else {
        out[i] =
          (Math.sin(2 * Math.PI * (520 - u * 240) * t) * 0.55 + rnd() * 0.3) * envAD(t, 0.003, 28);
      }
    }
    return normalizePeak(out, style === 'minion' ? 0.45 : 0.78);
  };
}

function synthHit(
  kind: 'physical' | 'heavy' | 'magic' | 'true' | 'shield' | 'miss',
  variant: number,
): AudioClipGenerator {
  return (sr) => {
    const dur = kind === 'heavy' ? 0.28 : kind === 'miss' ? 0.14 : 0.19;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(0x7421 + variant * 613 + kind.charCodeAt(0) * 43);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const n = rnd();
      if (kind === 'physical') {
        out[i] =
          Math.sin(2 * Math.PI * (195 * Math.exp(-t * 16) + 60) * t) * envAD(t, 0.002, 22) * 0.7 +
          n * envAD(t, 0.001, 42) * 0.55;
      } else if (kind === 'heavy') {
        out[i] =
          Math.sin(2 * Math.PI * (140 * Math.exp(-t * 11) + 42) * t) * envAD(t, 0.003, 12) * 0.9 +
          Math.sin(2 * Math.PI * 310 * t) * envAD(t, 0.002, 28) * 0.3 +
          n * envAD(t, 0.002, 25) * 0.65;
      } else if (kind === 'magic') {
        out[i] =
          (Math.sin(2 * Math.PI * (640 - u * 260) * t) * 0.5 +
            Math.sin(2 * Math.PI * (960 - u * 310) * t) * 0.35 +
            n * 0.28) *
          envAD(t, 0.003, 18);
      } else if (kind === 'true') {
        out[i] =
          (Math.sin(2 * Math.PI * 1320 * t) * 0.38 +
            Math.sin(2 * Math.PI * 1980 * t) * 0.28 +
            Math.sin(2 * Math.PI * 82 * t) * 0.6) *
          envAD(t, 0.002, 16);
      } else if (kind === 'shield') {
        out[i] =
          (Math.sin(2 * Math.PI * 1240 * t) * 0.45 +
            Math.sin(2 * Math.PI * 1860 * t) * 0.32 +
            n * 0.16) *
          envAD(t, 0.002, 22);
      } else {
        // Whoosh miss
        out[i] = n * Math.sin(u * Math.PI) * 0.45;
      }
    }
    if (kind === 'miss') resonantBandpass(out, 1100, 1.5, sr);
    return normalizePeak(out, kind === 'heavy' ? 0.88 : 0.76);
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
): AudioClipGenerator {
  return (sr) => {
    const dur =
      kind === 'nexus-destroy'
        ? 1.8
        : kind === 'destroy'
          ? 1.15
          : kind === 'fire'
            ? 0.45
            : kind === 'lockon'
              ? 0.35
              : 0.24;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(0x8811 + kind.length * 317);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const n = rnd();
      lp += (n - lp) * 0.14;
      if (kind === 'lockon') {
        // Urgent crisp warning ping
        const pulse =
          (Math.sin(2 * Math.PI * 880 * t) + 0.45 * Math.sin(2 * Math.PI * 1318.5 * t)) *
          envAD(t, 0.004, 10);
        const pulse2 =
          t > 0.12
            ? Math.sin(2 * Math.PI * 1174.7 * (t - 0.12)) * envAD(t - 0.12, 0.004, 12) * 0.7
            : 0;
        out[i] = (pulse + pulse2) * 0.65;
      } else if (kind === 'fire') {
        const sub = Math.sin(2 * Math.PI * (155 * Math.exp(-t * 7) + 46) * t) * envAD(t, 0.005, 8);
        const charge = Math.sin(2 * Math.PI * (420 + u * 220) * t) * envAD(t, 0.008, 12) * 0.35;
        out[i] = sub * 0.8 + charge + lp * envAD(t, 0.003, 14) * 0.7;
      } else if (kind === 'hit-hero') {
        out[i] =
          Math.sin(2 * Math.PI * (120 * Math.exp(-t * 10) + 40) * t) * envAD(t, 0.003, 11) +
          n * envAD(t, 0.002, 24) * 0.6;
      } else if (kind === 'hit-minion') {
        out[i] =
          Math.sin(2 * Math.PI * (180 * Math.exp(-t * 14) + 60) * t) * envAD(t, 0.003, 16) * 0.7 +
          n * envAD(t, 0.002, 28) * 0.4;
      } else if (kind === 'struct-hit') {
        out[i] =
          Math.sin(2 * Math.PI * 130 * t) * envAD(t, 0.003, 16) * 0.65 +
          n * envAD(t, 0.002, 30) * 0.55;
      } else if (kind === 'struct-backdoor') {
        // Metallic deflected clang
        out[i] =
          (Math.sin(2 * Math.PI * 690 * t) * 0.4 +
            Math.sin(2 * Math.PI * 1120 * t) * 0.35 +
            n * 0.2) *
          envAD(t, 0.002, 18);
      } else {
        // Stone collapse + deep resonant boom
        const boom =
          Math.sin(2 * Math.PI * (92 * Math.exp(-t * 2.4) + 28) * t) *
          envAD(t, 0.01, kind === 'nexus-destroy' ? 1.5 : 2.6);
        const crumble = lp * envAD(t, 0.02, kind === 'nexus-destroy' ? 1.8 : 2.8) * 1.1;
        const chime =
          kind === 'nexus-destroy'
            ? Math.sin(2 * Math.PI * 293.66 * t) * envAD(t, 0.04, 1.4) * 0.35
            : 0;
        out[i] = clamp(boom * 0.9 + crumble + chime, -1.5, 1.5);
      }
    }
    return normalizePeak(out, kind === 'nexus-destroy' ? 0.92 : 0.84);
  };
}

function synthUi(
  kind: 'move' | 'attack' | 'buy' | 'sell' | 'click' | 'denied',
): AudioClipGenerator {
  return (sr) => {
    const dur = kind === 'buy' ? 0.34 : kind === 'sell' ? 0.25 : 0.14;
    const len = Math.max(128, Math.round(dur * sr));
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      if (kind === 'move') {
        out[i] =
          (Math.sin(2 * Math.PI * (640 - t * 1400) * t) * 0.7 +
            Math.sin(2 * Math.PI * 1240 * t) * 0.2) *
          envAD(t, 0.003, 36);
      } else if (kind === 'attack') {
        out[i] =
          (Math.sin(2 * Math.PI * 440 * t) * 0.55 + Math.sin(2 * Math.PI * 660 * t) * 0.35) *
          envAD(t, 0.002, 26);
      } else if (kind === 'buy') {
        // Warm gold coin arpeggio
        const c1 = Math.sin(2 * Math.PI * 1046.5 * t) * envAD(t, 0.003, 18) * 0.45;
        const c2 =
          t > 0.055
            ? Math.sin(2 * Math.PI * 1318.5 * (t - 0.055)) * envAD(t - 0.055, 0.003, 14) * 0.45
            : 0;
        const c3 =
          t > 0.11
            ? Math.sin(2 * Math.PI * 1568 * (t - 0.11)) * envAD(t - 0.11, 0.003, 10) * 0.5
            : 0;
        out[i] = c1 + c2 + c3;
      } else if (kind === 'sell') {
        const c1 = Math.sin(2 * Math.PI * 987.8 * t) * envAD(t, 0.003, 20) * 0.4;
        const c2 =
          t > 0.06
            ? Math.sin(2 * Math.PI * 784 * (t - 0.06)) * envAD(t - 0.06, 0.003, 18) * 0.4
            : 0;
        out[i] = c1 + c2;
      } else if (kind === 'denied') {
        out[i] =
          (Math.sin(2 * Math.PI * 185 * t) + 0.4 * Math.sin(2 * Math.PI * 175 * t)) *
          envAD(t, 0.004, 18);
      } else {
        out[i] = Math.sin(2 * Math.PI * 820 * t) * envAD(t, 0.002, 42);
      }
    }
    return normalizePeak(out, 0.65);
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
    for (let v = 0; v < 2; v++) register(`sw:melee.${style}.${v}`, synthMeleeSwing(style, v));
  }
  for (const style of ['bow', 'arcane', 'starlight', 'minion', 'siege'] as const) {
    for (let v = 0; v < 2; v++) register(`sw:ranged.${style}.${v}`, synthRangedLaunch(style, v));
  }
  for (const kind of ['physical', 'heavy', 'magic', 'true', 'shield', 'miss'] as const) {
    for (let v = 0; v < 2; v++) register(`sw:hit.${kind}.${v}`, synthHit(kind, v));
  }
  for (const kind of [
    'lockon',
    'fire',
    'hit-hero',
    'hit-minion',
    'struct-hit',
    'struct-backdoor',
    'destroy',
    'nexus-destroy',
  ] as const) {
    register(`sw:tower.${kind}`, synthTower(kind));
  }
  for (const kind of ['move', 'attack', 'buy', 'sell', 'click', 'denied'] as const) {
    register(`sw:ui.${kind}`, synthUi(kind));
  }
}
