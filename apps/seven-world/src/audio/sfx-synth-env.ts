import type { AudioClipGenerator } from '@ure/audio';
import {
  envAD,
  makeLoopCrossfade,
  makeRng,
  normalizePeak,
  onePoleFilter,
  resonantBandpass,
} from './sfx-dsp';

function synthStereoWind(
  durSec: number,
  seed: number,
  cutoffHz: number,
  lfoHz: number,
): AudioClipGenerator {
  return (sr) => {
    const len = Math.max(512, Math.round(durSec * sr));
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    const rndL = makeRng(seed);
    const rndR = makeRng(seed ^ 0x4b1d3);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const swell = 0.65 + 0.35 * Math.sin(2 * Math.PI * lfoHz * t);
      const swellR = 0.65 + 0.35 * Math.sin(2 * Math.PI * lfoHz * t + 0.9);
      left[i] = rndL() * swell;
      right[i] = rndR() * swellR;
    }
    onePoleFilter(left, cutoffHz, sr);
    onePoleFilter(right, cutoffHz * 1.08, sr);
    onePoleFilter(left, 65, sr, true);
    onePoleFilter(right, 65, sr, true);
    makeLoopCrossfade(left, 0.14);
    makeLoopCrossfade(right, 0.14);
    normalizePeak(left, 0.45);
    normalizePeak(right, 0.45);
    return [left, right];
  };
}

function synthWaterLoop(kind: 'river' | 'waterfall'): AudioClipGenerator {
  return (sr) => {
    const dur = kind === 'waterfall' ? 3.5 : 3.2;
    const len = Math.max(512, Math.round(dur * sr));
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    const rndL = makeRng(kind === 'waterfall' ? 0xc011 : 0xc029);
    const rndR = makeRng(kind === 'waterfall' ? 0xc053 : 0xc071);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const ripple =
        kind === 'waterfall'
          ? 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.6 * t)
          : 0.72 + 0.28 * Math.sin(2 * Math.PI * 0.9 * t + Math.sin(t * 2.1));
      left[i] = rndL() * ripple;
      right[i] =
        rndR() * (kind === 'waterfall' ? 0.85 + 0.15 * Math.cos(2 * Math.PI * 0.55 * t) : ripple);
    }
    if (kind === 'waterfall') {
      onePoleFilter(left, 1150, sr);
      onePoleFilter(right, 1080, sr);
      onePoleFilter(left, 90, sr, true);
      onePoleFilter(right, 90, sr, true);
    } else {
      resonantBandpass(left, 920, 0.75, sr);
      resonantBandpass(right, 1140, 0.75, sr);
    }
    makeLoopCrossfade(left, 0.15);
    makeLoopCrossfade(right, 0.15);
    normalizePeak(left, kind === 'waterfall' ? 0.58 : 0.44);
    normalizePeak(right, kind === 'waterfall' ? 0.58 : 0.44);
    return [left, right];
  };
}

function synthBrazierLoop(): AudioClipGenerator {
  return (sr) => {
    const dur = 2.6;
    const len = Math.max(512, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(0xd109);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const n = rnd();
      lp += (n - lp) * 0.08;
      const flicker = 0.7 + 0.3 * Math.sin(2 * Math.PI * 1.4 * t + Math.sin(t * 4.2));
      const pop = Math.abs(n) > 0.985 ? n * 1.8 : 0;
      out[i] = lp * flicker + pop * 0.35;
    }
    onePoleFilter(out, 110, sr, true);
    makeLoopCrossfade(out, 0.14);
    return normalizePeak(out, 0.52);
  };
}

function synthDireRumble(): AudioClipGenerator {
  return (sr) => {
    const dur = 4.0;
    const len = Math.max(512, Math.round(dur * sr));
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    const rndL = makeRng(0xd231);
    const rndR = makeRng(0xd247);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const pulse = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.25 * t);
      const sub = Math.sin(2 * Math.PI * 52 * t) * 0.18 + Math.sin(2 * Math.PI * 78 * t) * 0.08;
      left[i] = rndL() * pulse + sub;
      right[i] = rndR() * pulse + sub * 0.95;
    }
    onePoleFilter(left, 240, sr);
    onePoleFilter(right, 260, sr);
    makeLoopCrossfade(left, 0.16);
    makeLoopCrossfade(right, 0.16);
    normalizePeak(left, 0.45);
    normalizePeak(right, 0.45);
    return [left, right];
  };
}

function synthMagicalHum(baseHz: number, seed: number): AudioClipGenerator {
  return (sr) => {
    const dur = 2.5;
    const len = Math.max(512, Math.round(dur * sr));
    const out = new Float32Array(len);
    const rnd = makeRng(seed);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      lp += (rnd() - lp) * 0.06;
      const breath = 0.7 + 0.3 * Math.sin(2 * Math.PI * 0.8 * t);
      out[i] =
        (Math.sin(2 * Math.PI * baseHz * t) * 0.32 +
          Math.sin(2 * Math.PI * baseHz * 1.498 * t) * 0.2 +
          Math.sin(2 * Math.PI * baseHz * 2 * t) * 0.1 +
          lp * 0.28) *
        breath;
    }
    makeLoopCrossfade(out, 0.14);
    return normalizePeak(out, 0.42);
  };
}

function synthBirdChirp(variant: number): AudioClipGenerator {
  return (sr) => {
    const dur = 0.55;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const base = 1850 + variant * 310;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const s1 = t < 0.14 ? Math.sin(2 * Math.PI * (base + t * 2400) * t) * envAD(t, 0.008, 16) : 0;
      const t2 = t - 0.19;
      const s2 =
        t2 > 0 && t2 < 0.24
          ? Math.sin(2 * Math.PI * (base * 1.18 - t2 * 1400) * t2) * envAD(t2, 0.01, 10)
          : 0;
      out[i] = (s1 + s2) * 0.5;
    }
    return normalizePeak(out, 0.48);
  };
}

function synthCricket(): AudioClipGenerator {
  return (sr) => {
    const dur = 0.65;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const chirp = Math.pow(Math.max(0, Math.sin(2 * Math.PI * 16 * t)), 3);
      out[i] = Math.sin(2 * Math.PI * 4120 * t) * chirp * envAD(t, 0.02, 2.2);
    }
    return normalizePeak(out, 0.34);
  };
}

function synthWaterDrop(): AudioClipGenerator {
  return (sr) => {
    const len = Math.round(0.18 * sr);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const f = 920 + t * 3400;
      out[i] = Math.sin(2 * Math.PI * f * t) * envAD(t, 0.002, 24);
    }
    return normalizePeak(out, 0.42);
  };
}

function synthLavaBubble(): AudioClipGenerator {
  return (sr) => {
    const len = Math.round(0.32 * sr);
    const out = new Float32Array(len);
    const rnd = makeRng(0xe517);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const f = 140 + Math.pow(t / 0.32, 0.6) * 280;
      out[i] =
        Math.sin(2 * Math.PI * f * t) * envAD(t, 0.015, 11) + rnd() * envAD(t, 0.008, 22) * 0.25;
    }
    onePoleFilter(out, 620, sr);
    return normalizePeak(out, 0.5);
  };
}

function synthBrushRustle(): AudioClipGenerator {
  return (sr) => {
    const len = Math.round(0.24 * sr);
    const out = new Float32Array(len);
    const rnd = makeRng(0xe771);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      out[i] = rnd() * Math.sin(u * Math.PI) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 14 * t));
    }
    resonantBandpass(out, 2800, 1.3, sr);
    return normalizePeak(out, 0.45);
  };
}

export function registerEnvSynthClips(
  register: (clipId: string, gen: AudioClipGenerator) => void,
): void {
  register('sw:env.wind.canyon', synthStereoWind(5.0, 0xd001, 460, 0.2));
  register('sw:env.biome.radiant', synthStereoWind(4.5, 0xd019, 980, 0.26));
  register('sw:env.biome.dire', synthDireRumble());
  register('sw:env.biome.river', synthStereoWind(4.2, 0xd041, 720, 0.31));
  register('sw:env.waterfall', synthWaterLoop('waterfall'));
  register('sw:env.river.flow', synthWaterLoop('river'));
  register('sw:env.brazier.fire', synthBrazierLoop());
  register('sw:env.shrine.hum', synthMagicalHum(220, 0xd311));
  register('sw:env.rune.hum', synthMagicalHum(293.66, 0xd329));
  register('sw:env.brush.rustle', synthBrushRustle());
  register('sw:env.detail.bird.0', synthBirdChirp(0));
  register('sw:env.detail.bird.1', synthBirdChirp(1));
  register('sw:env.detail.bird.2', synthBirdChirp(2));
  register('sw:env.detail.cricket', synthCricket());
  register('sw:env.detail.waterdrop', synthWaterDrop());
  register('sw:env.detail.lava.bubble', synthLavaBubble());
  register('sw:env.detail.wind.gust', synthStereoWind(2.8, 0xd999, 640, 0.38));
}
