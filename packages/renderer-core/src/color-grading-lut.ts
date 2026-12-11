import { type ColorLike, clamp, lerp, smoothstep } from '@ure/math';
import type { TextureDesc, TextureHandle } from './handles';
import type { RenderEnvironment } from './lighting';

/**
 * Packed 2D-strip 3D Color Grading LUT (`16×16×16` -> `256×16` RGBA8) generators and
 * smooth Dota 2 Day / Dusk / Moonlight Night Atmosphere Cycle evaluator (ADR-0026).
 */

export const COLOR_LUT_SIZE = 16;

export type ColorGradingLutPreset =
  'neutral' | 'dota-day' | 'dota-dusk' | 'dota-night' | 'warm-filmic' | 'arcane-cool';

function applySCurve(v: number, amount: number): number {
  const c = v * v * (3 - 2 * v);
  return lerp(v, c, amount);
}

function gradeRgb(
  rIn: number,
  gIn: number,
  bIn: number,
  preset: ColorGradingLutPreset,
  out: [number, number, number],
): void {
  let r = rIn;
  let g = gIn;
  let b = bIn;
  if (preset === 'neutral') {
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return;
  }

  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const shadowW = 1 - smoothstep(0.05, 0.48, luma);
  const midW = smoothstep(0.08, 0.42, luma) * (1 - smoothstep(0.55, 0.92, luma));
  const hiW = smoothstep(0.52, 0.96, luma);

  if (preset === 'dota-day') {
    // Painterly sunlit emerald & warm golden highlights with subtly cool teal shadow fill
    r = applySCurve(r, 0.14);
    g = applySCurve(g, 0.12);
    b = applySCurve(b, 0.15);
    r += hiW * 0.045 + midW * 0.015 - shadowW * 0.018;
    g += hiW * 0.028 + midW * 0.014;
    b += shadowW * 0.035 - hiW * 0.032;
    const l2 = r * 0.2126 + g * 0.7152 + b * 0.0722;
    r = lerp(l2, r, 1.08);
    g = lerp(l2, g, 1.07);
    b = lerp(l2, b, 1.04);
  } else if (preset === 'dota-dusk') {
    // Golden-amber twilight highlights with deep plum-indigo shadows
    r = applySCurve(r, 0.2);
    g = applySCurve(g, 0.18);
    b = applySCurve(b, 0.2);
    r += hiW * 0.11 + midW * 0.05 + shadowW * 0.01;
    g += hiW * 0.032 - shadowW * 0.028;
    b += shadowW * 0.085 - hiW * 0.085 - midW * 0.035;
    const l2 = r * 0.2126 + g * 0.7152 + b * 0.0722;
    r = lerp(l2, r, 1.12);
    g = lerp(l2, g, 1.05);
    b = lerp(l2, b, 1.08);
  } else if (preset === 'dota-night') {
    // Iconic Dota 2 moonlight night: deep cobalt-teal shadows, silver-blue midtones, crisp warm lantern highlights
    const warmth = clamp(r - b, 0, 1);
    r = applySCurve(r, 0.22);
    g = applySCurve(g, 0.2);
    b = applySCurve(b, 0.16);
    const coolMask = 1 - smoothstep(0.18, 0.52, warmth);
    r = r * lerp(0.98, 0.76, coolMask) + hiW * warmth * 0.08;
    g = g * lerp(0.97, 0.87, coolMask) + shadowW * 0.012;
    b = b * lerp(0.96, 1.12, coolMask) + shadowW * 0.075 + midW * 0.055 * coolMask;
  } else if (preset === 'warm-filmic') {
    r = applySCurve(r, 0.24) + hiW * 0.065;
    g = applySCurve(g, 0.22) + hiW * 0.025;
    b = applySCurve(b, 0.24) + shadowW * 0.035 - hiW * 0.045;
  } else if (preset === 'arcane-cool') {
    r = applySCurve(r, 0.18) - midW * 0.03;
    g = applySCurve(g, 0.16) + midW * 0.025;
    b = applySCurve(b, 0.16) + shadowW * 0.07 + hiW * 0.05;
  }

  out[0] = clamp(r, 0, 1);
  out[1] = clamp(g, 0, 1);
  out[2] = clamp(b, 0, 1);
}

/**
 * Generate a `size² × size` packed 2D-strip 3D color grading LUT (`256×16` RGBA8 for `size = 16`).
 * Coordinates: `x = bSlice * size + r`, `y = g`.
 */
export function createColorGradingLutDesc(
  id: string,
  preset: ColorGradingLutPreset,
  size: number = COLOR_LUT_SIZE,
): TextureDesc {
  const n = Math.max(4, Math.min(32, Math.floor(size)));
  const width = n * n;
  const height = n;
  const data = new Uint8Array(width * height * 4);
  const inv = 1 / (n - 1);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let b = 0; b < n; b++) {
    const bNorm = b * inv;
    const xBase = b * n;
    for (let g = 0; g < n; g++) {
      const gNorm = g * inv;
      for (let r = 0; r < n; r++) {
        const rNorm = r * inv;
        gradeRgb(rNorm, gNorm, bNorm, preset, rgb);
        const idx = (g * width + (xBase + r)) * 4;
        data[idx] = Math.round(rgb[0] * 255);
        data[idx + 1] = Math.round(rgb[1] * 255);
        data[idx + 2] = Math.round(rgb[2] * 255);
        data[idx + 3] = 255;
      }
    }
  }

  return {
    id,
    width,
    height,
    format: 'rgba8',
    minFilter: 'linear',
    magFilter: 'linear',
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    generateMipmaps: false,
    data,
  };
}

export interface DayNightAtmosphereSample {
  /** Normalized cycle position `[0, 1)`: `0.0 = Midnight`, `0.25 = Dawn`, `0.5 = Noon`, `0.78 = Dusk`. */
  readonly timeOfDay: number;
  /** Human-readable phase label (`'夜晚' | '黎明' | '正午' | '黄昏'`). */
  readonly phaseLabel: string;
  /** Smooth `[0, 1]` night factor (`0` full day, `1` deep night) to drive torch/lantern brightness. */
  readonly nightFactor: number;
  readonly sunDirection: { readonly x: number; readonly y: number; readonly z: number };
  readonly sunColor: ColorLike;
  readonly sunIntensity: number;
  readonly ambientSky: ColorLike;
  readonly ambientGround: ColorLike;
  readonly ambientIntensity: number;
  readonly iblIntensity: number;
  readonly skyZenith: ColorLike;
  readonly skyHorizon: ColorLike;
  readonly skyGround: ColorLike;
  readonly skyIntensity: number;
  readonly fogColor: ColorLike;
  readonly fogDensity: number;
  readonly exposure: number;
  /** Active LUT pair selector (`'day-dusk'` or `'dusk-night'`) and smooth `[0, 1]` crossfade factor. */
  readonly lutPair: 'day-dusk' | 'dusk-night';
  readonly lutBlend: number;
}

interface CycleKeyframe {
  readonly t: number;
  readonly elevDeg: number;
  readonly azOffsetDeg: number;
  readonly sun: readonly [number, number, number];
  readonly sunInt: number;
  readonly ambSky: readonly [number, number, number];
  readonly ambGnd: readonly [number, number, number];
  readonly ambInt: number;
  readonly iblInt: number;
  readonly skyZ: readonly [number, number, number];
  readonly skyH: readonly [number, number, number];
  readonly fog: readonly [number, number, number];
  readonly fogDens: number;
  readonly exp: number;
  readonly night: number;
}

const CYCLE_KEYS: readonly CycleKeyframe[] = [
  {
    t: 0.0, // Midnight (cool moonlight from opposite elevation)
    elevDeg: 44,
    azOffsetDeg: -38,
    sun: [0.46, 0.64, 1.0],
    sunInt: 0.82,
    ambSky: [0.18, 0.3, 0.56],
    ambGnd: [0.06, 0.09, 0.14],
    ambInt: 0.44,
    iblInt: 0.48,
    skyZ: [0.03, 0.06, 0.16],
    skyH: [0.09, 0.16, 0.3],
    fog: [0.14, 0.24, 0.42],
    fogDens: 0.0026,
    exp: 0.96,
    night: 1.0,
  },
  {
    t: 0.26, // Dawn
    elevDeg: 32,
    azOffsetDeg: -22,
    sun: [1.0, 0.72, 0.5],
    sunInt: 1.75,
    ambSky: [0.48, 0.58, 0.82],
    ambGnd: [0.18, 0.16, 0.18],
    ambInt: 0.46,
    iblInt: 0.68,
    skyZ: [0.14, 0.26, 0.54],
    skyH: [0.76, 0.54, 0.42],
    fog: [0.68, 0.56, 0.52],
    fogDens: 0.002,
    exp: 1.0,
    night: 0.32,
  },
  {
    t: 0.5, // Radiant High Noon
    elevDeg: 58,
    azOffsetDeg: 0,
    sun: [1.0, 0.96, 0.88],
    sunInt: 2.35,
    ambSky: [0.62, 0.78, 0.98],
    ambGnd: [0.22, 0.21, 0.18],
    ambInt: 0.52,
    iblInt: 0.74,
    skyZ: [0.14, 0.36, 0.76],
    skyH: [0.64, 0.79, 0.94],
    fog: [0.68, 0.78, 0.88],
    fogDens: 0.0014,
    exp: 1.0,
    night: 0.0,
  },
  {
    t: 0.76, // Golden Dusk
    elevDeg: 28,
    azOffsetDeg: 26,
    sun: [1.0, 0.58, 0.32],
    sunInt: 1.78,
    ambSky: [0.44, 0.38, 0.62],
    ambGnd: [0.16, 0.12, 0.14],
    ambInt: 0.45,
    iblInt: 0.62,
    skyZ: [0.11, 0.15, 0.36],
    skyH: [0.84, 0.44, 0.28],
    fog: [0.62, 0.42, 0.38],
    fogDens: 0.0022,
    exp: 0.98,
    night: 0.48,
  },
  {
    t: 1.0, // Wrap back to Midnight
    elevDeg: 44,
    azOffsetDeg: -38,
    sun: [0.46, 0.64, 1.0],
    sunInt: 0.82,
    ambSky: [0.18, 0.3, 0.56],
    ambGnd: [0.06, 0.09, 0.14],
    ambInt: 0.44,
    iblInt: 0.48,
    skyZ: [0.03, 0.06, 0.16],
    skyH: [0.09, 0.16, 0.3],
    fog: [0.14, 0.24, 0.42],
    fogDens: 0.0026,
    exp: 0.96,
    night: 1.0,
  },
];

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): ColorLike {
  return { r: lerp(a[0], b[0], t), g: lerp(a[1], b[1], t), b: lerp(a[2], b[2], t), a: 1 };
}

/**
 * Evaluate smooth cyclic Dota 2 Day / Dusk / Moonlight Night atmosphere state at `timeOfDay01 ∈ [0, 1)`.
 * `baseSunAzimuthDeg` preserves the user's preferred directional shadow azimuth.
 */
export function evaluateDayNightCycle(
  timeOfDay01: number,
  baseSunAzimuthDeg: number = 54,
): DayNightAtmosphereSample {
  const t = ((timeOfDay01 % 1) + 1) % 1;
  const fallbackKey: CycleKeyframe = {
    t: 0.5,
    elevDeg: 58,
    azOffsetDeg: 0,
    sun: [1, 0.96, 0.88],
    sunInt: 2.35,
    ambSky: [0.62, 0.78, 0.98],
    ambGnd: [0.22, 0.21, 0.18],
    ambInt: 0.52,
    iblInt: 0.74,
    skyZ: [0.14, 0.36, 0.76],
    skyH: [0.64, 0.79, 0.94],
    fog: [0.68, 0.78, 0.88],
    fogDens: 0.0014,
    exp: 1,
    night: 0,
  };
  let k0 = CYCLE_KEYS[0] ?? fallbackKey;
  let k1 = CYCLE_KEYS[1] ?? fallbackKey;
  for (let i = 0; i < CYCLE_KEYS.length - 1; i++) {
    const a = CYCLE_KEYS[i];
    const b = CYCLE_KEYS[i + 1];
    if (a && b && t >= a.t && t <= b.t) {
      k0 = a;
      k1 = b;
      break;
    }
  }
  const span = Math.max(1e-4, k1.t - k0.t);
  const rawU = clamp((t - k0.t) / span, 0, 1);
  const u = rawU * rawU * (3 - 2 * rawU);

  const elevRad = (lerp(k0.elevDeg, k1.elevDeg, u) * Math.PI) / 180;
  const azRad = ((baseSunAzimuthDeg + lerp(k0.azOffsetDeg, k1.azOffsetDeg, u)) * Math.PI) / 180;
  const cosE = Math.cos(elevRad);
  const nightFactor = lerp(k0.night, k1.night, u);

  // Smoothly crossfade LUT Day -> Dusk (nightFactor 0..0.48) and Dusk -> Night (0.48..1.0)
  const lutPair: 'day-dusk' | 'dusk-night' = nightFactor <= 0.48 ? 'day-dusk' : 'dusk-night';
  const lutBlend =
    lutPair === 'day-dusk'
      ? clamp(nightFactor / 0.48, 0, 1)
      : clamp((nightFactor - 0.48) / 0.52, 0, 1);

  const phaseLabel =
    nightFactor > 0.72 ? '月夜' : t >= 0.34 && t <= 0.66 ? '白昼' : t < 0.34 ? '黎明' : '黄昏';

  return {
    timeOfDay: t,
    phaseLabel,
    nightFactor,
    sunDirection: { x: Math.cos(azRad) * cosE, y: Math.sin(elevRad), z: Math.sin(azRad) * cosE },
    sunColor: lerpRgb(k0.sun, k1.sun, u),
    sunIntensity: lerp(k0.sunInt, k1.sunInt, u),
    ambientSky: lerpRgb(k0.ambSky, k1.ambSky, u),
    ambientGround: lerpRgb(k0.ambGnd, k1.ambGnd, u),
    ambientIntensity: lerp(k0.ambInt, k1.ambInt, u),
    iblIntensity: lerp(k0.iblInt, k1.iblInt, u),
    skyZenith: lerpRgb(k0.skyZ, k1.skyZ, u),
    skyHorizon: lerpRgb(k0.skyH, k1.skyH, u),
    skyGround: {
      r: lerp(0.14, 0.04, nightFactor),
      g: lerp(0.16, 0.06, nightFactor),
      b: lerp(0.19, 0.12, nightFactor),
      a: 1,
    },
    skyIntensity: lerp(1.0, 0.72, nightFactor),
    fogColor: lerpRgb(k0.fog, k1.fog, u),
    fogDensity: lerp(k0.fogDens, k1.fogDens, u),
    exposure: lerp(k0.exp, k1.exp, u),
    lutPair,
    lutBlend,
  };
}

/** Apply an evaluated `DayNightAtmosphereSample` and its dual-LUT pair onto `RenderEnvironment`. */
export function applyDayNightToEnvironment(
  env: RenderEnvironment,
  sample: DayNightAtmosphereSample,
  luts?: {
    readonly day: TextureHandle | null;
    readonly dusk: TextureHandle | null;
    readonly night: TextureHandle | null;
    readonly intensity?: number | undefined;
  },
): void {
  Object.assign(env.sun.direction, sample.sunDirection);
  Object.assign(env.sun.color, sample.sunColor);
  env.sun.intensity = sample.sunIntensity;
  Object.assign(env.ambient.skyColor, sample.ambientSky);
  Object.assign(env.ambient.groundColor, sample.ambientGround);
  env.ambient.intensity = sample.ambientIntensity;
  env.ambient.iblIntensity = sample.iblIntensity;
  Object.assign(env.sky.zenithColor, sample.skyZenith);
  Object.assign(env.sky.horizonColor, sample.skyHorizon);
  Object.assign(env.sky.groundColor, sample.skyGround);
  env.sky.intensity = sample.skyIntensity;
  Object.assign(env.volumetricFog.fogColor, sample.fogColor);
  env.volumetricFog.density = sample.fogDensity;
  env.postProcess.exposure = sample.exposure;

  if (luts) {
    if (sample.lutPair === 'day-dusk') {
      env.postProcess.lutTextureA = luts.day;
      env.postProcess.lutTextureB = luts.dusk;
    } else {
      env.postProcess.lutTextureA = luts.dusk;
      env.postProcess.lutTextureB = luts.night;
    }
    env.postProcess.lutBlend = sample.lutBlend;
    env.postProcess.lutIntensity = luts.intensity ?? 0.88;
    env.postProcess.lutSize = COLOR_LUT_SIZE;
  }
}
