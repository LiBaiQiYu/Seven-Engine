import {
  COLOR_LUT_SIZE,
  createColorGradingLutDesc,
  evaluateDayNightCycle,
  type ForwardRenderer,
  type RenderEnvironment,
  type TextureHandle,
} from '@ure/renderer-core';

export type DayNightMode = 'auto' | 'dusk' | 'night' | 'day';

export interface DayNightState {
  readonly mode: DayNightMode;
  readonly nightFactor: number;
  readonly duskFactor: number;
  readonly phaseLabel: string;
  readonly icon: string;
  readonly countdownLabel: string;
}

const CYCLE_DURATION_SEC = 600; // 10 min full cycle: Day 0:00 -> Night at 5:00 -> Day at 10:00

/**
 * Dota 2-inspired 5:00 day/dusk/moonlight-night atmosphere controller using `@ure/renderer-core`
 * dual 3D color-grading LUTs (`dota-day`, `dota-dusk`, `dota-night`), keeping the abyssal vista moody.
 */
export class Stage2DayNightController {
  private readonly lutDay: TextureHandle;
  private readonly lutDusk: TextureHandle;
  private readonly lutNight: TextureHandle;
  private mode: DayNightMode = 'auto';
  private lastAppliedT = -1;
  private lastMode: DayNightMode = 'auto';
  private currentState: DayNightState = {
    mode: 'auto',
    nightFactor: 0,
    duskFactor: 0,
    phaseLabel: '白昼',
    icon: '☀',
    countdownLabel: '5:00后进入夜晚',
  };

  public constructor(renderer: ForwardRenderer) {
    this.lutDay = renderer.uploadTexture(createColorGradingLutDesc('sw.s2.lut.day', 'dota-day'));
    this.lutDusk = renderer.uploadTexture(createColorGradingLutDesc('sw.s2.lut.dusk', 'dota-dusk'));
    this.lutNight = renderer.uploadTexture(
      createColorGradingLutDesc('sw.s2.lut.night', 'dota-night'),
    );
  }

  public getMode(): DayNightMode {
    return this.mode;
  }

  public setMode(mode: DayNightMode): void {
    this.mode = mode;
    this.lastAppliedT = -1;
  }

  public cycleMode(): DayNightMode {
    const order: readonly DayNightMode[] = ['auto', 'dusk', 'night', 'day'];
    const idx = order.indexOf(this.mode);
    const next = order[(idx + 1) % order.length] ?? 'auto';
    this.setMode(next);
    return next;
  }

  public getState(): DayNightState {
    return this.currentState;
  }

  public apply(env: RenderEnvironment, simTimeSec: number): DayNightState {
    const t =
      this.mode === 'day'
        ? 0.5
        : this.mode === 'dusk'
          ? 0.76
          : this.mode === 'night'
            ? 0.0
            : (0.5 + simTimeSec / CYCLE_DURATION_SEC) % 1;

    if (this.mode === this.lastMode && Math.abs(t - this.lastAppliedT) < 0.0015) {
      return this.currentState;
    }
    this.lastAppliedT = t;
    this.lastMode = this.mode;

    const sample = evaluateDayNightCycle(t, 213);
    const nf = sample.nightFactor;
    const dayW = 1 - nf;

    Object.assign(env.sun.direction, sample.sunDirection);
    Object.assign(env.sun.color, {
      r: sample.sunColor.r * (1 + 0.06 * dayW),
      g: sample.sunColor.g * (1 - 0.01 * dayW),
      b: sample.sunColor.b * (1 - 0.11 * dayW),
    });
    env.sun.intensity = sample.sunIntensity * (1.06 - nf * 0.36);

    // Cool blue-grey & muted lavender sky zenith/horizon in Daylight shifting to amber dusk / moonlight.
    Object.assign(env.sky.zenithColor, {
      r: sample.skyZenith.r * (0.28 + nf * 0.34) + 0.046 * dayW,
      g: sample.skyZenith.g * (0.34 + nf * 0.28) + 0.072 * dayW,
      b: sample.skyZenith.b * (0.44 + nf * 0.24) + 0.132 * dayW,
    });
    Object.assign(env.sky.horizonColor, {
      r: sample.skyHorizon.r * (0.28 + nf * 0.28) + 0.155 * dayW,
      g: sample.skyHorizon.g * (0.34 + nf * 0.26) + 0.205 * dayW,
      b: sample.skyHorizon.b * (0.44 + nf * 0.22) + 0.305 * dayW,
    });

    Object.assign(env.ambient.skyColor, {
      r: sample.ambientSky.r * 0.9,
      g: sample.ambientSky.g * 0.94,
      b: sample.ambientSky.b * 1.07,
    });
    Object.assign(env.ambient.groundColor, {
      r: sample.ambientGround.r * 1.12,
      g: sample.ambientGround.g * 1.04,
      b: sample.ambientGround.b * 0.9,
    });
    env.ambient.intensity = sample.ambientIntensity * (1.2 - nf * 0.4);
    env.ambient.iblIntensity = sample.iblIntensity * (0.86 - nf * 0.24);

    if (sample.lutPair === 'day-dusk') {
      env.postProcess.lutTextureA = this.lutDay;
      env.postProcess.lutTextureB = this.lutDusk;
    } else {
      env.postProcess.lutTextureA = this.lutDusk;
      env.postProcess.lutTextureB = this.lutNight;
    }
    env.postProcess.lutBlend = sample.lutBlend;
    env.postProcess.lutIntensity = 0.4 + nf * 0.32;
    env.postProcess.lutSize = COLOR_LUT_SIZE;
    env.postProcess.exposure = 1.0 - nf * 0.12;
    env.postProcess.bloomIntensity = 0.24 + nf * 0.16;

    const duskFactor = Math.max(0, Math.min(1, 1 - Math.abs(nf - 0.45) / 0.45));

    const cyclePos = simTimeSec % CYCLE_DURATION_SEC;
    const isNightAuto = cyclePos >= 300;
    const remainSec = Math.max(0, Math.ceil((isNightAuto ? 600 : 300) - cyclePos));
    const rm = Math.floor(remainSec / 60);
    const rs = remainSec % 60;
    const countdownLabel =
      this.mode === 'day'
        ? '手动·白昼'
        : this.mode === 'dusk'
          ? '手动·黄昏'
          : this.mode === 'night'
            ? '手动·月夜'
            : isNightAuto
              ? `${rm}:${String(rs).padStart(2, '0')}后进入白昼`
              : `${rm}:${String(rs).padStart(2, '0')}后进入夜晚`;

    const icon = nf > 0.62 ? '☾' : nf > 0.25 ? '🌇' : '☀';
    this.currentState = {
      mode: this.mode,
      nightFactor: nf,
      duskFactor,
      phaseLabel: sample.phaseLabel,
      icon,
      countdownLabel,
    };
    return this.currentState;
  }
}
