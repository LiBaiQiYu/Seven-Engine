import type { AudioClipGenerator } from '@ure/audio';
import {
  SvfFilter,
  createPinkNoise,
  dcBlock,
  envAD,
  envWhoosh,
  finalizeSeamlessLoop,
  makeRng,
  normalizePeak,
  softClipTanh,
} from './sfx-dsp';

function synthStereoWind(
  durSec: number,
  seed: number,
  cutoffHz: number,
  lfoHz: number,
): AudioClipGenerator {
  return (sr) => {
    const cycles = Math.max(1, Math.round(durSec * lfoHz));
    const exactLfo = cycles / durSec;
    const len = Math.max(512, Math.round(durSec * 1.16 * sr));
    const rawL = new Float32Array(len);
    const rawR = new Float32Array(len);
    const pinkL = createPinkNoise(seed);
    const pinkR = createPinkNoise(seed ^ 0x4b1d3);
    const svfL = new SvfFilter();
    const svfR = new SvfFilter();
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const wL = 0.68 + 0.32 * Math.sin(2 * Math.PI * exactLfo * t);
      const wR = 0.68 + 0.32 * Math.sin(2 * Math.PI * exactLfo * t + 0.85);
      svfL.step(pinkL(), cutoffHz * (0.72 + 0.42 * wL), 0.9, sr);
      svfR.step(pinkR(), cutoffHz * 1.07 * (0.72 + 0.42 * wR), 0.9, sr);
      rawL[i] = svfL.lp * wL;
      rawR[i] = svfR.lp * wR;
    }
    const left = finalizeSeamlessLoop(dcBlock(rawL, sr, 42), 0.14);
    const right = finalizeSeamlessLoop(dcBlock(rawR, sr, 42), 0.14);
    normalizePeak(left, 0.46);
    normalizePeak(right, 0.46);
    return [left, right];
  };
}

function synthWaterLoop(kind: 'river' | 'waterfall'): AudioClipGenerator {
  return (sr) => {
    const dur = kind === 'waterfall' ? 3.5 : 3.2;
    const len = Math.max(512, Math.round(dur * 1.16 * sr));
    const rawL = new Float32Array(len);
    const rawR = new Float32Array(len);
    const pinkL = createPinkNoise(kind === 'waterfall' ? 0xc011 : 0xc029);
    const pinkR = createPinkNoise(kind === 'waterfall' ? 0xc053 : 0xc071);
    const svfL = new SvfFilter();
    const svfR = new SvfFilter();
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = (t % dur) / dur;
      if (kind === 'waterfall') {
        const mod = 0.86 + 0.14 * Math.sin(2 * Math.PI * 2 * u);
        svfL.step(pinkL(), 1150 + 240 * Math.sin(2 * Math.PI * 1 * u), 0.75, sr);
        svfR.step(pinkR(), 1080 + 240 * Math.cos(2 * Math.PI * 1 * u), 0.75, sr);
        rawL[i] = svfL.lp * mod;
        rawR[i] = svfR.lp * mod;
      } else {
        const ripple =
          0.7 + 0.3 * Math.sin(2 * Math.PI * 3 * u + 0.6 * Math.sin(2 * Math.PI * 1 * u));
        svfL.step(pinkL(), 860 + 380 * ripple, 1.1, sr);
        svfR.step(pinkR(), 1080 + 360 * (1 - ripple * 0.5), 1.1, sr);
        rawL[i] = svfL.bp * ripple;
        rawR[i] = svfR.bp * (0.75 + 0.25 * ripple);
      }
    }
    const left = finalizeSeamlessLoop(dcBlock(rawL, sr, 75), 0.15);
    const right = finalizeSeamlessLoop(dcBlock(rawR, sr, 75), 0.15);
    normalizePeak(left, kind === 'waterfall' ? 0.58 : 0.44);
    normalizePeak(right, kind === 'waterfall' ? 0.58 : 0.44);
    return [left, right];
  };
}

function synthBrazierLoop(): AudioClipGenerator {
  return (sr) => {
    const dur = 2.6;
    const len = Math.max(512, Math.round(dur * 1.16 * sr));
    const raw = new Float32Array(len);
    const pink = createPinkNoise(0xd109);
    const rnd = makeRng(0xd188);
    const svf = new SvfFilter();
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = (t % dur) / dur;
      const flicker =
        0.68 + 0.32 * Math.sin(2 * Math.PI * 3 * u + 0.8 * Math.sin(2 * Math.PI * 1 * u));
      svf.step(pink(), 340 + 380 * flicker, 0.95, sr);
      const pop = Math.abs(rnd()) > 0.988 ? rnd() * 0.95 : 0;
      raw[i] = softClipTanh(svf.lp * flicker * 1.4 + pop, 1.25);
    }
    const out = finalizeSeamlessLoop(dcBlock(raw, sr, 95), 0.14);
    return normalizePeak(out, 0.52);
  };
}

function synthDireRumble(): AudioClipGenerator {
  return (sr) => {
    const dur = 4.0;
    const len = Math.max(512, Math.round(dur * 1.16 * sr));
    const rawL = new Float32Array(len);
    const rawR = new Float32Array(len);
    const pinkL = createPinkNoise(0xd231);
    const pinkR = createPinkNoise(0xd247);
    const svfL = new SvfFilter();
    const svfR = new SvfFilter();
    let p1 = 0;
    let p2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = (t % dur) / dur;
      const pulse = 0.72 + 0.28 * Math.sin(2 * Math.PI * 1 * u);
      p1 += (2 * Math.PI * 52) / sr;
      p2 += (2 * Math.PI * 78) / sr;
      const sub = (Math.sin(p1) * 0.18 + Math.sin(p2) * 0.08) * pulse;
      svfL.step(pinkL(), 210 + 90 * pulse, 1.0, sr);
      svfR.step(pinkR(), 230 + 90 * pulse, 1.0, sr);
      rawL[i] = svfL.lp * pulse + sub;
      rawR[i] = svfR.lp * pulse + sub * 0.95;
    }
    const left = finalizeSeamlessLoop(dcBlock(rawL, sr, 26), 0.15);
    const right = finalizeSeamlessLoop(dcBlock(rawR, sr, 26), 0.15);
    normalizePeak(left, 0.45);
    normalizePeak(right, 0.45);
    return [left, right];
  };
}

function synthMagicalHum(baseHz: number, seed: number): AudioClipGenerator {
  return (sr) => {
    const dur = 2.5;
    const len = Math.max(512, Math.round(dur * 1.16 * sr));
    const raw = new Float32Array(len);
    const pink = createPinkNoise(seed);
    const svf = new SvfFilter();
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = (t % dur) / dur;
      const breath = 0.7 + 0.3 * Math.sin(2 * Math.PI * 2 * u);
      p1 += (2 * Math.PI * baseHz) / sr;
      p2 += (2 * Math.PI * baseHz * 1.498) / sr;
      p3 += (2 * Math.PI * baseHz * 2.0) / sr;
      svf.step(pink(), baseHz * 2.4 + 220 * breath, 1.8, sr);
      raw[i] =
        (Math.sin(p1) * 0.32 + Math.sin(p2) * 0.2 + Math.sin(p3) * 0.1 + svf.bp * 0.45) * breath;
    }
    const out = finalizeSeamlessLoop(dcBlock(raw, sr, 45), 0.14);
    return normalizePeak(out, 0.42);
  };
}

function synthBirdChirp(variant: number): AudioClipGenerator {
  return (sr) => {
    const dur = 0.56;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    const base = 1860 + variant * 310;
    let p1 = 0;
    let p2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let s = 0;
      if (t < 0.14) {
        const f = base + Math.sin((t / 0.14) * Math.PI) * 520 + t * 1800;
        p1 += (2 * Math.PI * f) / sr;
        s += (Math.sin(p1) * 0.8 + Math.sin(p1 * 2) * 0.14) * envAD(t, 0.008, 16);
      }
      const t2 = t - 0.19;
      if (t2 > 0 && t2 < 0.26) {
        const f = base * 1.18 - t2 * 1350 + Math.sin(t2 * 38) * 65;
        p2 += (2 * Math.PI * Math.max(700, f)) / sr;
        s += (Math.sin(p2) * 0.8 + Math.sin(p2 * 2) * 0.12) * envAD(t2, 0.01, 10.5);
      }
      out[i] = s * 0.55;
    }
    dcBlock(out, sr);
    return normalizePeak(out, 0.46);
  };
}

function synthCricket(): AudioClipGenerator {
  return (sr) => {
    const dur = 0.65;
    const len = Math.max(256, Math.round(dur * sr));
    const out = new Float32Array(len);
    let p = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const chirp = Math.pow(Math.max(0, Math.sin(2 * Math.PI * 16 * t)), 3);
      p += (2 * Math.PI * (4120 + 60 * Math.sin(2 * Math.PI * 16 * t))) / sr;
      out[i] = Math.sin(p) * chirp * envAD(t, 0.02, 2.2);
    }
    dcBlock(out, sr);
    return normalizePeak(out, 0.36);
  };
}

function synthWaterDrop(): AudioClipGenerator {
  return (sr) => {
    const len = Math.round(0.19 * sr);
    const out = new Float32Array(len);
    let p = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const f = 820 + Math.pow(u, 0.75) * 1450;
      p += (2 * Math.PI * f) / sr;
      out[i] = Math.sin(p) * envAD(t, 0.002, 22);
    }
    dcBlock(out, sr);
    return normalizePeak(out, 0.42);
  };
}

function synthLavaBubble(): AudioClipGenerator {
  return (sr) => {
    const len = Math.round(0.32 * sr);
    const out = new Float32Array(len);
    const pink = createPinkNoise(0xe517);
    const svf = new SvfFilter();
    let p = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      const f = 115 + Math.pow(u, 0.7) * 260;
      p += (2 * Math.PI * f) / sr;
      svf.step(pink(), 320 + u * 480, 1.4, sr);
      out[i] = Math.sin(p) * envWhoosh(u, 0.58, 1.5) * 0.8 + svf.lp * envAD(t, 0.008, 14) * 0.5;
    }
    dcBlock(out, sr);
    return normalizePeak(out, 0.5);
  };
}

function synthBrushRustle(): AudioClipGenerator {
  return (sr) => {
    const len = Math.round(0.26 * sr);
    const out = new Float32Array(len);
    const pink = createPinkNoise(0xe771);
    const svf = new SvfFilter();
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const u = i / len;
      svf.step(pink(), 1900 + 1800 * Math.sin(u * Math.PI), 1.4, sr);
      out[i] = svf.bp * envWhoosh(u, 0.35, 1.5) * (0.65 + 0.35 * Math.sin(2 * Math.PI * 14 * t));
    }
    dcBlock(out, sr);
    return normalizePeak(out, 0.46);
  };
}

export function registerEnvSynthClips(
  register: (clipId: string, gen: AudioClipGenerator) => void,
): void {
  register('sw:env.wind.canyon', synthStereoWind(5.0, 0xd001, 460, 0.2));
  register('sw:env.biome.radiant', synthStereoWind(4.5, 0xd019, 980, 0.22));
  register('sw:env.biome.dire', synthDireRumble());
  register('sw:env.biome.river', synthStereoWind(4.2, 0xd041, 720, 0.24));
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
  register('sw:env.detail.wind.gust', synthStereoWind(2.8, 0xd999, 640, 0.36));
}
