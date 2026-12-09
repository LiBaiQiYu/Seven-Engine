import { ConfigurationError } from './errors';

/**
 * Deterministic accumulator time system with injected `Clock` (URE-TD-001 §5.4, §20.3).
 *
 * Guarantees:
 * - Decoupled simulation (`fixedUpdate`) and presentation (`update` / `render(alpha)`).
 * - Clamps anomalous frame spikes (tab switch / background suspend).
 * - Bounds fixed updates per frame to eliminate Spiral of Death.
 * - Zero dependency on browser globals (`window`).
 */

export interface Clock {
  /** Monotonic timestamp in milliseconds. */
  now(): number;
}

/** Platform-neutral high-resolution monotonic clock. */
export class SystemClock implements Clock {
  public now(): number {
    const perf = (globalThis as { performance?: { now?: () => number } }).performance;
    if (perf && typeof perf.now === 'function') {
      return perf.now();
    }
    return Date.now();
  }
}

/** Deterministic controllable clock for headless tests and simulations. */
export class ManualClock implements Clock {
  private currentMs: number;

  public constructor(initialMs: number = 0) {
    this.currentMs = initialMs;
  }

  public now(): number {
    return this.currentMs;
  }

  public set(timestampMs: number): void {
    this.currentMs = timestampMs;
  }

  public advance(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
}

export interface TimeSystemOptions {
  readonly fixedDeltaTime?: number | undefined;
  readonly maxFrameDelta?: number | undefined;
  readonly maxFixedStepsPerFrame?: number | undefined;
  readonly timeScale?: number | undefined;
}

export interface TimeStepResult {
  readonly deltaTime: number;
  readonly unscaledDeltaTime: number;
  readonly rawDeltaTime: number;
  readonly fixedStepsExecuted: number;
  readonly wasClamped: boolean;
  readonly droppedAccumulator: boolean;
  readonly alpha: number;
}

export class TimeSystem {
  private readonly _fixedDeltaTime: number;
  private readonly _maxFrameDelta: number;
  private readonly _maxFixedStepsPerFrame: number;

  private _timeScale: number;
  private _isPaused = false;
  private _deltaTime = 0;
  private _unscaledDeltaTime = 0;
  private _frameTime = 0;
  private _simulationTime = 0;
  private _unscaledTime = 0;
  private _frameCount = 0;
  private _fixedTickCount = 0;
  private _accumulator = 0;
  private _alpha = 0;

  public constructor(options: TimeSystemOptions = {}) {
    this._fixedDeltaTime = options.fixedDeltaTime ?? 1 / 60;
    this._maxFrameDelta = options.maxFrameDelta ?? 0.1;
    this._maxFixedStepsPerFrame = options.maxFixedStepsPerFrame ?? 5;
    this._timeScale = options.timeScale ?? 1;

    if (!Number.isFinite(this._fixedDeltaTime) || this._fixedDeltaTime <= 0) {
      throw new ConfigurationError('TimeSystem fixedDeltaTime must be finite and > 0.');
    }
    if (!Number.isFinite(this._maxFrameDelta) || this._maxFrameDelta <= 0) {
      throw new ConfigurationError('TimeSystem maxFrameDelta must be finite and > 0.');
    }
    if (!Number.isInteger(this._maxFixedStepsPerFrame) || this._maxFixedStepsPerFrame < 1) {
      throw new ConfigurationError('TimeSystem maxFixedStepsPerFrame must be an integer >= 1.');
    }
    if (!Number.isFinite(this._timeScale) || this._timeScale < 0) {
      throw new ConfigurationError('TimeSystem timeScale must be finite and >= 0.');
    }
  }

  /** Fixed simulation step duration in seconds. */
  public get fixedDeltaTime(): number {
    return this._fixedDeltaTime;
  }

  public get maxFrameDelta(): number {
    return this._maxFrameDelta;
  }

  public get maxFixedStepsPerFrame(): number {
    return this._maxFixedStepsPerFrame;
  }

  /** Scaled frame delta time in seconds (`0` while paused). */
  public get deltaTime(): number {
    return this._deltaTime;
  }

  /** Clamped unscaled frame delta time in seconds (`0` while paused). */
  public get unscaledDeltaTime(): number {
    return this._unscaledDeltaTime;
  }

  /** Raw measured duration of the most recent frame in seconds. */
  public get frameTime(): number {
    return this._frameTime;
  }

  /** Accumulated fixed simulation time in seconds. */
  public get simulationTime(): number {
    return this._simulationTime;
  }

  /** Total unscaled elapsed active time in seconds. */
  public get unscaledTime(): number {
    return this._unscaledTime;
  }

  public get frameCount(): number {
    return this._frameCount;
  }

  /** Monotonic count of executed fixed simulation ticks (URE-TD-001 §20.3). */
  public get fixedTickCount(): number {
    return this._fixedTickCount;
  }

  /** Interpolation alpha `[0, 1)` representing remaining accumulator fraction for rendering. */
  public get alpha(): number {
    return this._alpha;
  }

  public get timeScale(): number {
    return this._timeScale;
  }

  public get isPaused(): boolean {
    return this._isPaused;
  }

  public setTimeScale(scale: number): void {
    if (!Number.isFinite(scale) || scale < 0) {
      throw new ConfigurationError(`timeScale must be finite and >= 0, got ${scale}.`);
    }
    this._timeScale = scale;
  }

  public setPaused(paused: boolean): void {
    this._isPaused = paused;
  }

  /** Drop accumulated residual time (used on resume after long background pauses). */
  public resetAccumulator(): void {
    this._accumulator = 0;
    this._alpha = 0;
  }

  /**
   * Advance one frame by `rawDeltaSeconds` and invoke `onFixedUpdate` zero or more times.
   */
  public step(
    rawDeltaSeconds: number,
    onFixedUpdate?: (fixedDeltaTime: number, tick: number) => void,
  ): TimeStepResult {
    const sanitizedRaw =
      Number.isFinite(rawDeltaSeconds) && rawDeltaSeconds > 0 ? rawDeltaSeconds : 0;

    this._frameTime = sanitizedRaw;
    this._frameCount++;

    if (this._isPaused) {
      this._deltaTime = 0;
      this._unscaledDeltaTime = 0;
      return {
        deltaTime: 0,
        unscaledDeltaTime: 0,
        rawDeltaTime: sanitizedRaw,
        fixedStepsExecuted: 0,
        wasClamped: false,
        droppedAccumulator: false,
        alpha: this._alpha,
      };
    }

    const wasClamped = sanitizedRaw > this._maxFrameDelta;
    const clampedUnscaled = wasClamped ? this._maxFrameDelta : sanitizedRaw;
    const scaled = clampedUnscaled * this._timeScale;

    this._unscaledDeltaTime = clampedUnscaled;
    this._deltaTime = scaled;
    this._unscaledTime += clampedUnscaled;
    this._accumulator += scaled;

    // Sub-nanosecond tolerance eliminates IEEE-754 subtraction drift (e.g. 16.6666666666657ms vs 1/60s)
    // that otherwise causes 60Hz fixed-step stutter at high uptime.
    const stepEpsilon = this._fixedDeltaTime * 1e-7;
    let steps = 0;
    while (
      this._accumulator + stepEpsilon >= this._fixedDeltaTime &&
      steps < this._maxFixedStepsPerFrame
    ) {
      this._accumulator = Math.max(0, this._accumulator - this._fixedDeltaTime);
      this._fixedTickCount++;
      this._simulationTime += this._fixedDeltaTime;
      steps++;
      onFixedUpdate?.(this._fixedDeltaTime, this._fixedTickCount);
    }

    let droppedAccumulator = false;
    if (this._accumulator + stepEpsilon >= this._fixedDeltaTime) {
      // Spiral-of-death guard: discard excess backlog beyond step budget.
      this._accumulator = 0;
      droppedAccumulator = true;
    }

    this._alpha = this._accumulator / this._fixedDeltaTime;

    return {
      deltaTime: scaled,
      unscaledDeltaTime: clampedUnscaled,
      rawDeltaTime: sanitizedRaw,
      fixedStepsExecuted: steps,
      wasClamped,
      droppedAccumulator,
      alpha: this._alpha,
    };
  }
}
